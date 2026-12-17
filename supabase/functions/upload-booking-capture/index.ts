import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { handlePreflight, jsonResponse } from '../_shared/cors.ts';
import { getAdminClient } from '../_shared/supabaseAdmin.ts';
import { computeDeviceHashes, sha256Hex } from '../_shared/crypto.ts';

const ALLOWED_MIME = new Set(['image/png', 'image/jpeg', 'image/webp']);
const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MiB

function decodeBase64(b64: string): Uint8Array {
  const cleaned = b64.replace(/^data:[^;]+;base64,/, '').replace(/\s+/g, '');
  const bin = atob(cleaned);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

Deno.serve(async (req: Request) => {
  const preflight = handlePreflight(req);
  if (preflight) return preflight;

  if (req.method !== 'POST') {
    return jsonResponse(req, { ok: false, error: 'Method not allowed' }, 405);
  }

  const hmacSecret = Deno.env.get('LICENSE_HMAC_SECRET');
  if (!hmacSecret) {
    return jsonResponse(req, { ok: false, error: 'License server keys not configured' }, 503);
  }

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return jsonResponse(req, { ok: false, error: 'Invalid JSON payload' }, 400);
  }

  const licenseKey = typeof body.licenseKey === 'string' ? body.licenseKey.trim().toUpperCase() : '';
  const installationId = typeof body.installationId === 'string' ? body.installationId.trim() : '';
  const hardwareUuid = typeof body.hardwareUuid === 'string' ? body.hardwareUuid.trim() : '';
  const platform = typeof body.platform === 'string' ? body.platform.trim().slice(0, 32) : 'win32';
  const contentType = typeof body.contentType === 'string' ? body.contentType.trim() : 'image/png';
  const imageBase64 = typeof body.imageBase64 === 'string' ? body.imageBase64 : '';

  if (!licenseKey || (!hardwareUuid && !installationId)) {
    return jsonResponse(req, { ok: false, error: 'License key and device identity required' }, 400);
  }
  if (!ALLOWED_MIME.has(contentType)) {
    return jsonResponse(req, { ok: false, error: `Unsupported image type: ${contentType}` }, 400);
  }
  if (!imageBase64) {
    return jsonResponse(req, { ok: false, error: 'imageBase64 is required' }, 400);
  }

  let imageBytes: Uint8Array;
  try {
    imageBytes = decodeBase64(imageBase64);
  } catch {
    return jsonResponse(req, { ok: false, error: 'Malformed base64 image' }, 400);
  }
  if (imageBytes.length === 0 || imageBytes.length > MAX_IMAGE_BYTES) {
    return jsonResponse(req, { ok: false, error: 'Image size must be between 1 byte and 5 MiB' }, 400);
  }

  const { hwidHash, legacyHwidHash } = await computeDeviceHashes(hmacSecret, {
    hardwareUuid,
    installationId,
    platform,
  });
  const keyHash = await sha256Hex(licenseKey);

  const admin = getAdminClient();
  const { data: lic, error: licErr } = await admin.rpc('service_verify_capture_license', {
    p_key_hash: keyHash,
    p_hwid_hash: hwidHash,
    p_legacy_hwid_hash: legacyHwidHash,
  });

  if (licErr || !lic || lic.ok !== true) {
    return jsonResponse(req, { ok: false, error: lic?.error || licErr?.message || 'License check failed' }, 403);
  }

  const pnr = String(body.pnr ?? 'BOOKED').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24) || 'BOOKED';
  const ext = contentType === 'image/jpeg' ? 'jpg' : contentType === 'image/webp' ? 'webp' : 'png';
  const fileName = `PNR-${pnr}-${Date.now()}.${ext}`;
  const storagePath = `${lic.id}/booking_success/${fileName}`;

  const { error: uploadErr } = await admin.storage
    .from('humera-license-evidence')
    .upload(storagePath, imageBytes, {
      contentType,
      upsert: false,
    });

  if (uploadErr) {
    return jsonResponse(req, { ok: false, error: uploadErr.message || 'Storage upload failed' }, 500);
  }

  // Resolve Seller -> Super Seller -> Master -> Admin chain for clear portal attribution
  const ownerId = lic.assigned_to || lic.created_by;
  const chain: Record<string, string> = {};
  let cursor: string | null = typeof ownerId === 'string' ? ownerId : null;
  for (let depth = 0; depth < 6 && cursor; depth++) {
    const { data: prof } = await admin
      .from('profiles')
      .select('id, email, full_name, role, parent_id')
      .eq('id', cursor)
      .maybeSingle();
    if (!prof) break;
    const uname = String(prof.email ?? '').replace(/@humerapro\.local$/i, '');
    const label = prof.full_name ? `${prof.full_name} (@${uname})` : `@${uname}`;
    chain[`${prof.role}Username`] = uname;
    chain[`${prof.role}Label`] = label;
    cursor = prof.parent_id ?? null;
  }

  const summary = {
    pnr,
    ticketName: String(body.ticketName ?? '').slice(0, 80),
    trainNo: String(body.trainNo ?? '').slice(0, 20),
    from: String(body.from ?? '').slice(0, 16),
    to: String(body.to ?? '').slice(0, 16),
    fare: String(body.fare ?? '').slice(0, 24),
    userId: String(body.irctcUser ?? '').slice(0, 60),
    deviceName: String(body.deviceName ?? '').slice(0, 100),
    keyName: lic.key_name || '',
    keyPrefix: lic.key_prefix || '',
    ...chain,
    capturedAt: new Date().toISOString(),
  };

  const { data: capRow, error: capErr } = await admin
    .from('image_captures')
    .insert({
      license_id: lic.id,
      uploaded_by: lic.assigned_to || lic.created_by,
      storage_path: storagePath,
      file_name: fileName,
      content_type: contentType,
      file_size: imageBytes.length,
      capture_type: 'booking_success',
      notes: JSON.stringify(summary),
    })
    .select('id, license_id, storage_path, file_name, created_at')
    .single();

  if (capErr) {
    return jsonResponse(req, { ok: false, error: capErr.message || 'Failed to record capture' }, 500);
  }

  return jsonResponse(req, { ok: true, capture: capRow }, 201);
});
