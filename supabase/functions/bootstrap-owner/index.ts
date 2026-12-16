import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { handlePreflight, jsonResponse } from '../_shared/cors.ts';
import { getAdminClient } from '../_shared/supabaseAdmin.ts';
import { constantTimeEqual } from '../_shared/crypto.ts';

Deno.serve(async (req: Request) => {
  const preflight = handlePreflight(req);
  if (preflight) return preflight;

  if (req.method !== 'POST') {
    return jsonResponse(req, { ok: false, error: 'Method not allowed' }, 405);
  }

  const bootstrapSecret = Deno.env.get('OWNER_BOOTSTRAP_SECRET');
  if (!bootstrapSecret) {
    return jsonResponse(req, { ok: false, error: 'OWNER_BOOTSTRAP_SECRET is not configured.' }, 503);
  }

  const providedSecret = req.headers.get('x-bootstrap-secret') ?? '';
  if (!providedSecret || !constantTimeEqual(providedSecret, bootstrapSecret)) {
    return jsonResponse(req, { ok: false, error: 'Forbidden: invalid bootstrap secret.' }, 403);
  }

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return jsonResponse(req, { ok: false, error: 'Invalid JSON body' }, 400);
  }

  const rawIdent =
    typeof body.username === 'string' && body.username.trim()
      ? body.username.trim().toLowerCase()
      : typeof body.email === 'string'
        ? body.email.trim().toLowerCase()
        : '';
  const email = rawIdent.includes('@')
    ? rawIdent
    : /^[a-z0-9][a-z0-9._-]{1,48}$/.test(rawIdent)
      ? `${rawIdent}@humerapro.local`
      : '';
  const password = typeof body.password === 'string' ? body.password : '';
  const fullName = typeof body.fullName === 'string' ? body.fullName.trim() : 'HUMERA PRO Owner';
  const initialQuota = Number.isFinite(Number(body.initialQuota)) ? Math.max(0, Math.floor(Number(body.initialQuota))) : 100000;

  if (!email || !password || password.length < 6) {
    return jsonResponse(req, { ok: false, error: 'Valid username/email and password (min 6 chars) are required.' }, 400);
  }

  const admin = getAdminClient();

  const { data: existingOwner, error: checkErr } = await admin
    .from('profiles')
    .select('id')
    .eq('role', 'owner')
    .maybeSingle();

  if (checkErr) {
    return jsonResponse(req, { ok: false, error: checkErr.message }, 500);
  }
  if (existingOwner) {
    return jsonResponse(req, { ok: false, error: 'Owner account is already bootstrapped.' }, 409);
  }

  const { data: createdUser, error: authErr } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    app_metadata: { role: 'owner' },
    user_metadata: { full_name: fullName },
  });

  if (authErr || !createdUser.user) {
    return jsonResponse(req, { ok: false, error: authErr?.message || 'Failed to create Auth user.' }, 400);
  }

  const userId = createdUser.user.id;
  const { data: rpcData, error: rpcErr } = await admin.rpc('service_bootstrap_owner', {
    p_user_id: userId,
    p_email: email,
    p_full_name: fullName,
    p_initial_quota: initialQuota,
  });

  if (rpcErr) {
    await admin.auth.admin.deleteUser(userId).catch(() => {});
    return jsonResponse(req, { ok: false, error: rpcErr.message }, 400);
  }

  return jsonResponse(req, { ok: true, owner: rpcData }, 201);
});
