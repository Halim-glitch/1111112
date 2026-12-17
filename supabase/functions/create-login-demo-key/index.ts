import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { handlePreflight, jsonResponse } from '../_shared/cors.ts';
import { getAdminClient } from '../_shared/supabaseAdmin.ts';
import { sha256Hex } from '../_shared/crypto.ts';

const ALPHANUM = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function generateRandomAlphanumKey(minLen = 8, maxLen = 10): string {
  const span = maxLen - minLen + 1;
  const lenBytes = new Uint8Array(1);
  crypto.getRandomValues(lenBytes);
  const length = minLen + (lenBytes[0] % span);
  const buf = new Uint8Array(length);
  crypto.getRandomValues(buf);
  let out = '';
  for (let i = 0; i < length; i++) {
    out += ALPHANUM[buf[i] % ALPHANUM.length];
  }
  return out;
}

function extractClientIp(req: Request): string {
  const fwd = req.headers.get('x-forwarded-for') || req.headers.get('cf-connecting-ip') || '';
  return fwd.split(',')[0]?.trim() || 'unknown';
}

Deno.serve(async (req: Request) => {
  const preflight = handlePreflight(req);
  if (preflight) return preflight;

  if (req.method !== 'POST') {
    return jsonResponse(req, { ok: false, error: 'Method not allowed' }, 405);
  }

  const admin = getAdminClient();
  const ip = extractClientIp(req);

  for (let attempt = 0; attempt < 5; attempt++) {
    const key = generateRandomAlphanumKey(8, 10);
    const keyHash = await sha256Hex(key);
    const { data, error } = await admin.rpc('service_create_login_demo_key', {
      p_ip_address: ip,
      p_key: key,
      p_key_hash: keyHash,
      p_duration_days: null,
    });
    if (!error && data?.ok) {
      return jsonResponse(req, data, 200);
    }
    const msg = error?.message || 'Failed to generate demo key';
    if (msg.includes('LOGIN_DEMO_DISABLED')) {
      return jsonResponse(req, { ok: false, error: 'Demo key creation is currently disabled by the Owner.' }, 403);
    }
    if (msg.includes('RATE_LIMITED')) {
      return jsonResponse(req, { ok: false, error: msg.replace(/^RATE_LIMITED:\s*/, '') }, 429);
    }
    if (!msg.includes('duplicate') && !msg.includes('unique')) {
      return jsonResponse(req, { ok: false, error: msg }, 400);
    }
  }

  return jsonResponse(req, { ok: false, error: 'Could not generate a unique demo key. Please try again.' }, 500);
});
