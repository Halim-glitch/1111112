import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { handlePreflight, jsonResponse } from '../_shared/cors.ts';
import { getAdminClient, getUserClient } from '../_shared/supabaseAdmin.ts';

const ALLOWED_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'application/pdf',
  'text/plain',
]);
const ALLOWED_CAPTURE_TYPES = new Set([
  'booking_success',
  'verification_screenshot',
  'activation_evidence',
  'failure_evidence',
  'device_record',
  'note_attachment',
]);
const MAX_FILE_SIZE = 10 * 1024 * 1024; // 10 MiB

Deno.serve(async (req: Request) => {
  const preflight = handlePreflight(req);
  if (preflight) return preflight;

  if (req.method !== 'POST') {
    return jsonResponse(req, { ok: false, error: 'Method not allowed' }, 405);
  }

  const authHeader = req.headers.get('authorization') ?? '';
  if (!authHeader.startsWith('Bearer ')) {
    return jsonResponse(req, { ok: false, error: 'Missing Authorization header' }, 401);
  }

  const userClient = getUserClient(authHeader);
  const admin = getAdminClient();
  const jwt = authHeader.slice('Bearer '.length).trim();

  const { data: authData, error: userErr } = await admin.auth.getUser(jwt);
  if (userErr || !authData?.user) {
    return jsonResponse(req, { ok: false, error: 'Invalid or expired token' }, 401);
  }
  const { data: activeOk } = await userClient.rpc('current_user_is_active');
  if (activeOk !== true) {
    return jsonResponse(req, { ok: false, error: 'Account or upline branch is blocked' }, 403);
  }

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return jsonResponse(req, { ok: false, error: 'Invalid JSON body' }, 400);
  }

  const action = String(body.action ?? 'download');

  if (action === 'download_batch') {
    const captureIds = Array.isArray(body.captureIds)
      ? body.captureIds.filter((x): x is string => typeof x === 'string' && x.trim().length > 0).slice(0, 200)
      : [];
    if (captureIds.length === 0) {
      return jsonResponse(req, { ok: true, urls: {} }, 200);
    }

    // RPC enforces branch isolation & active status for all 5 roles
    const { data: allowedRows, error: allowedErr } = await userClient.rpc('get_booking_success_captures');
    if (allowedErr) {
      return jsonResponse(req, { ok: false, error: allowedErr.message }, 400);
    }
    const allowedSet = new Set((allowedRows ?? []).map((r: { id: string }) => r.id));
    const authorizedIds = captureIds.filter((id) => allowedSet.has(id));
    if (authorizedIds.length === 0) {
      return jsonResponse(req, { ok: true, urls: {} }, 200);
    }

    const { data: captures, error: capListErr } = await admin
      .from('image_captures')
      .select('id, storage_path')
      .in('id', authorizedIds);

    if (capListErr) {
      return jsonResponse(req, { ok: false, error: capListErr.message }, 400);
    }

    const urls: Record<string, string> = {};
    for (const c of captures ?? []) {
      const { data: signed } = await admin.storage
        .from('humera-license-evidence')
        .createSignedUrl(c.storage_path, 600);
      if (signed?.signedUrl) {
        urls[c.id] = signed.signedUrl;
      }
    }
    return jsonResponse(req, { ok: true, urls }, 200);
  }

  if (action === 'delete_captures' || action === 'cleanup_captures') {
    // RPC enforces branch isolation for all authorized roles
    const { data: visibleRows, error: listErr } = await userClient.rpc('get_booking_success_captures');
    if (listErr) {
      return jsonResponse(req, { ok: false, error: listErr.message }, 400);
    }
    let candidateIds: string[] = [];
    if (action === 'delete_captures') {
      const reqIds = new Set(
        Array.isArray(body.captureIds)
          ? body.captureIds.filter((x): x is string => typeof x === 'string' && x.trim().length > 0).slice(0, 200)
          : [],
      );
      candidateIds = (visibleRows ?? []).filter((r: { id: string }) => reqIds.has(r.id)).map((r: { id: string }) => r.id);
    } else {
      const deleteAll = body.deleteAll === true;
      const olderThanHours = Number(body.olderThanHours ?? 0);
      if (!deleteAll && (!Number.isFinite(olderThanHours) || olderThanHours <= 0)) {
        return jsonResponse(req, { ok: false, error: 'Specify olderThanHours > 0 or deleteAll: true' }, 400);
      }
      const cutoffMs = Date.now() - olderThanHours * 3600 * 1000;
      candidateIds = (visibleRows ?? [])
        .filter((r: { created_at: string }) => deleteAll || Date.parse(r.created_at) <= cutoffMs)
        .slice(0, 500)
        .map((r: { id: string }) => r.id);
    }

    if (candidateIds.length === 0) {
      return jsonResponse(req, { ok: true, deletedCount: 0 }, 200);
    }

    const { data: targets, error: tgtErr } = await admin
      .from('image_captures')
      .select('id, storage_path')
      .in('id', candidateIds);

    if (tgtErr) {
      return jsonResponse(req, { ok: false, error: tgtErr.message }, 500);
    }
    if (!targets || targets.length === 0) {
      return jsonResponse(req, { ok: true, deletedCount: 0 }, 200);
    }

    const paths = targets.map((t) => t.storage_path).filter(Boolean);
    for (let i = 0; i < paths.length; i += 100) {
      await admin.storage.from('humera-license-evidence').remove(paths.slice(i, i + 100));
    }

    const ids = targets.map((t) => t.id);
    for (let i = 0; i < ids.length; i += 100) {
      const { error: delErr } = await admin.from('image_captures').delete().in('id', ids.slice(i, i + 100));
      if (delErr) {
        return jsonResponse(req, { ok: false, error: delErr.message }, 500);
      }
    }

    await admin.from('system_audit_logs').insert({
      actor_id: authData.user.id,
      action: 'BOOKING_CAPTURES_CLEANED',
      target_type: 'image_capture',
      target_id: action,
      details: { deleted_count: ids.length, deleteAll: body.deleteAll === true, olderThanHours: body.olderThanHours ?? null },
    });

    return jsonResponse(req, { ok: true, deletedCount: ids.length }, 200);
  }

  const licenseId = typeof body.licenseId === 'string' ? body.licenseId.trim() : '';

  if (!licenseId) {
    return jsonResponse(req, { ok: false, error: 'licenseId is required' }, 400);
  }

  // Enforce branch isolation via caller-scoped RPC
  const { data: canAccess, error: accessErr } = await userClient.rpc('can_access_license', {
    p_license_id: licenseId,
  });
  if (accessErr || canAccess !== true) {
    return jsonResponse(req, { ok: false, error: 'Forbidden: license is outside your branch' }, 403);
  }

  if (action === 'upload') {
    const fileName = String(body.fileName ?? 'evidence.png')
      .replace(/[^a-zA-Z0-9._-]/g, '_')
      .replace(/\.\.+/g, '_')
      .replace(/^\.+/, '')
      .slice(0, 120) || 'evidence.png';
    const contentType = String(body.contentType ?? '');
    const fileSize = Number(body.fileSize ?? 0);
    const captureType = String(body.captureType ?? 'verification_screenshot');

    if (!ALLOWED_MIME_TYPES.has(contentType)) {
      return jsonResponse(req, { ok: false, error: `Unsupported MIME type: ${contentType}` }, 400);
    }
    if (!ALLOWED_CAPTURE_TYPES.has(captureType)) {
      return jsonResponse(req, { ok: false, error: `Unsupported capture type: ${captureType}` }, 400);
    }
    if (!Number.isFinite(fileSize) || fileSize <= 0 || fileSize > MAX_FILE_SIZE) {
      return jsonResponse(req, { ok: false, error: 'File size must be between 1 byte and 10 MiB' }, 400);
    }

    const storagePath = `${licenseId}/${captureType}/${Date.now()}-${crypto.randomUUID().slice(0, 8)}-${fileName}`;
    const { data: uploadData, error: uploadErr } = await admin.storage
      .from('humera-license-evidence')
      .createSignedUploadUrl(storagePath);

    if (uploadErr || !uploadData) {
      return jsonResponse(req, { ok: false, error: uploadErr?.message || 'Failed to create upload URL' }, 500);
    }

    return jsonResponse(req, {
      ok: true,
      storagePath,
      signedUrl: uploadData.signedUrl,
      token: uploadData.token,
    }, 200);
  }

  if (action === 'download') {
    const captureId = typeof body.captureId === 'string' ? body.captureId.trim() : '';
    if (!captureId) {
      return jsonResponse(req, { ok: false, error: 'captureId is required for download' }, 400);
    }

    const { data: capture, error: capErr } = await admin
      .from('image_captures')
      .select('id, license_id, storage_path')
      .eq('id', captureId)
      .eq('license_id', licenseId)
      .single();

    if (capErr || !capture) {
      return jsonResponse(req, { ok: false, error: 'Evidence record not found or forbidden' }, 404);
    }

    const { data: signedData, error: signErr } = await admin.storage
      .from('humera-license-evidence')
      .createSignedUrl(capture.storage_path, 120);

    if (signErr || !signedData?.signedUrl) {
      return jsonResponse(req, { ok: false, error: signErr?.message || 'Could not sign URL' }, 500);
    }

    return jsonResponse(req, { ok: true, signedUrl: signedData.signedUrl, expiresInSeconds: 120 }, 200);
  }

  return jsonResponse(req, { ok: false, error: 'Unknown action' }, 400);
});
