import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { handlePreflight, jsonResponse } from '../_shared/cors.ts';
import { getAdminClient } from '../_shared/supabaseAdmin.ts';

Deno.serve(async (req: Request) => {
  const preflight = handlePreflight(req);
  if (preflight) return preflight;

  if (req.method !== 'GET') {
    return jsonResponse(req, { ok: false, error: 'Method not allowed' }, 405);
  }

  const url = new URL(req.url);
  const channel = (url.searchParams.get('channel') || 'stable').trim();

  const admin = getAdminClient();
  const { data, error } = await admin.rpc('get_latest_release', { p_channel: channel });
  if (error) {
    return jsonResponse(req, { ok: false, error: error.message }, 500);
  }

  const resp = jsonResponse(req, { ok: true, release: data ?? null }, 200);
  resp.headers.set('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');
  resp.headers.set('Pragma', 'no-cache');
  return resp;
});
