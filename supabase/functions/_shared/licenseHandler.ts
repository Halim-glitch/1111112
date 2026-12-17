import { handlePreflight, jsonResponse } from './cors.ts';
import { getAdminClient } from './supabaseAdmin.ts';
import { computeDeviceHashes, sha256Hex, signResponseEd25519 } from './crypto.ts';

const MAX_SKEW_MS = 15 * 60 * 1000;

function extractClientIp(req: Request): string {
  const fwd = req.headers.get('x-forwarded-for') || req.headers.get('cf-connecting-ip') || '';
  return fwd.split(',')[0]?.trim() || 'unknown';
}

export async function handleLicenseRequest(
  req: Request,
  mode: 'activate' | 'verify',
): Promise<Response> {
  const preflight = handlePreflight(req);
  if (preflight) return preflight;

  if (req.method !== 'POST') {
    return jsonResponse(req, { ok: false, code: 'METHOD_NOT_ALLOWED', message: 'Use POST.' }, 405);
  }

  const hmacSecret = Deno.env.get('LICENSE_HMAC_SECRET');
  const signingKey = Deno.env.get('LICENSE_SIGNING_PRIVATE_KEY_PKCS8');
  if (!hmacSecret || !signingKey) {
    return jsonResponse(
      req,
      { ok: false, code: 'SERVICE_UNAVAILABLE', message: 'License server security keys are not configured.' },
      503,
    );
  }

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return jsonResponse(req, { ok: false, code: 'INVALID_REQUEST', message: 'Invalid JSON payload.' }, 400);
  }

  const licenseKey = typeof body.licenseKey === 'string' ? body.licenseKey.trim().toUpperCase() : '';
  const installationId = typeof body.installationId === 'string' ? body.installationId.trim() : '';
  const hardwareUuid = typeof body.hardwareUuid === 'string' ? body.hardwareUuid.trim() : '';
  const deviceName = typeof body.deviceName === 'string' ? body.deviceName.trim().slice(0, 120) : '';
  const appVersion = typeof body.appVersion === 'string' ? body.appVersion.trim().slice(0, 64) : 'unknown';
  const platform = typeof body.platform === 'string' ? body.platform.trim().slice(0, 32) : 'win32';
  const requestId =
    typeof body.requestId === 'string' && body.requestId.trim()
      ? body.requestId.trim().slice(0, 128)
      : crypto.randomUUID();

  let clientTimestampIso: string | null = null;
  if (body.timestamp !== undefined && body.timestamp !== null && body.timestamp !== '') {
    const parsedMs = typeof body.timestamp === 'number'
      ? body.timestamp
      : Date.parse(String(body.timestamp));
    if (!Number.isFinite(parsedMs) || Math.abs(Date.now() - parsedMs) > MAX_SKEW_MS) {
      return jsonResponse(
        req,
        {
          ok: false,
          code: 'STALE_REQUEST',
          message: 'Verification request timestamp is missing, invalid, or outside the allowed clock skew window.',
          requestId,
        },
        400,
      );
    }
    clientTimestampIso = new Date(parsedMs).toISOString();
  }

  if (!licenseKey) {
    return jsonResponse(req, { ok: false, code: 'LICENSE_INVALID', message: 'License key is required.', requestId }, 400);
  }
  if (!hardwareUuid && !installationId) {
    return jsonResponse(
      req,
      { ok: false, code: 'INSTALLATION_ID_MISSING', message: 'Device identity is required.', requestId },
      400,
    );
  }

  let hwidHash: string;
  let legacyHwidHash: string | null;
  try {
    const hashes = await computeDeviceHashes(hmacSecret, { hardwareUuid, installationId, platform });
    hwidHash = hashes.hwidHash;
    legacyHwidHash = hashes.legacyHwidHash;
  } catch (err) {
    return jsonResponse(
      req,
      { ok: false, code: 'INSTALLATION_ID_MISSING', message: (err as Error).message, requestId },
      400,
    );
  }

  const keyHash = await sha256Hex(licenseKey);
  const admin = getAdminClient();
  const { data, error } = await admin.rpc('service_process_license_check', {
    p_mode: mode,
    p_key_hash: keyHash,
    p_hwid_hash: hwidHash,
    p_legacy_hwid_hash: legacyHwidHash,
    p_device_name: deviceName || null,
    p_installation_id: installationId || null,
    p_request_id: requestId,
    p_ip_address: extractClientIp(req),
    p_app_version: appVersion,
    p_platform: platform,
    p_client_timestamp: clientTimestampIso,
  });

  if (error || !data) {
    return jsonResponse(
      req,
      {
        ok: false,
        code: 'SERVICE_UNAVAILABLE',
        message: 'Verification failed temporarily.',
        requestId,
      },
      500,
    );
  }

  const result = data as Record<string, unknown>;
  const serverTimestamp = new Date().toISOString();
  const ok = result.ok === true;
  const code = String(result.code ?? (ok ? 'LICENSE_VALID' : 'LICENSE_INVALID'));
  const status = ok ? 'ACTIVE' : String(result.status ?? 'REJECTED');
  const leftDays = typeof result.leftDays === 'number' ? result.leftDays : null;
  const expiresAt = result.expiresAt ?? null;
  const serverTime = result.serverTime ?? serverTimestamp;
  const offlineGraceHours = typeof result.offlineGraceHours === 'number' ? result.offlineGraceHours : 0;

  const canonicalToSign = {
    ok,
    code,
    status,
    leftDays,
    expiresAt,
    serverTime,
    offlineGraceHours,
    requestId,
    timestamp: serverTimestamp,
    hwidHash,
  };

  const signature = await signResponseEd25519(signingKey, canonicalToSign);

  const responseBody: Record<string, unknown> = {
    ok,
    code,
    status,
    message: ok ? 'License verified.' : String(result.reason ?? 'License rejected.'),
    requestId,
    timestamp: serverTimestamp,
    expiresAt,
    serverTime,
    leftDays,
    offlineGraceHours,
    hwidHash,
    signature,
    keyId: 'humera-ed25519-v1',
  };

  if (ok && result.News !== undefined) {
    responseBody.News = result.News;
  }
  if (ok) {
    const supportTelegram = typeof result.supportTelegram === 'string' ? result.supportTelegram : '';
    const supportWhatsapp = typeof result.supportWhatsapp === 'string' ? result.supportWhatsapp : '';
    responseBody.supportTelegram = supportTelegram;
    responseBody.supportWhatsapp = supportWhatsapp;
    responseBody.supportLinks = {
      telegram: supportTelegram,
      whatsapp: supportWhatsapp,
    };
  }

  const httpStatus = ok ? 200 : code === 'REPLAY_DETECTED' ? 409 : result.rejected ? 403 : 400;
  return jsonResponse(req, responseBody, httpStatus);
}
