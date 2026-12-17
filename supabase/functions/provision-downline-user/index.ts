import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { handlePreflight, jsonResponse } from '../_shared/cors.ts';
import { getAdminClient, getUserClient } from '../_shared/supabaseAdmin.ts';

const CHILD_ROLE_MAP: Record<string, string> = {
  owner: 'admin',
  admin: 'master',
  master: 'super_seller',
  super_seller: 'seller',
};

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

  const admin = getAdminClient();
  const userClient = getUserClient(authHeader);
  const jwt = authHeader.slice('Bearer '.length).trim();

  const { data: authData, error: userErr } = await admin.auth.getUser(jwt);
  if (userErr || !authData?.user) {
    return jsonResponse(req, { ok: false, error: 'Invalid or expired session token' }, 401);
  }

  const callerId = authData.user.id;
  const { data: callerProfile, error: profErr } = await admin
    .from('profiles')
    .select('id, role, is_active')
    .eq('id', callerId)
    .single();

  if (profErr || !callerProfile) {
    return jsonResponse(req, { ok: false, error: 'Caller profile not found' }, 403);
  }
  if (!callerProfile.is_active) {
    return jsonResponse(req, { ok: false, error: 'Caller account is disabled' }, 403);
  }
  const { data: activeOk } = await userClient.rpc('current_user_is_active');
  if (activeOk !== true) {
    return jsonResponse(req, { ok: false, error: 'Caller branch is blocked or inactive' }, 403);
  }

  const derivedChildRole = CHILD_ROLE_MAP[String(callerProfile.role)];
  if (!derivedChildRole) {
    return jsonResponse(req, { ok: false, error: `Role ${callerProfile.role} cannot create downline users.` }, 403);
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
  const fullName = typeof body.fullName === 'string' ? body.fullName.trim() : '';
  const initialQuota = Number.isFinite(Number(body.initialQuota))
    ? Math.floor(Number(body.initialQuota))
    : 0;
  const initialBalance = Number.isFinite(Number(body.initialBalance)) && Number(body.initialBalance) >= 0
    ? Number(body.initialBalance)
    : 0;
  const ratePerKey =
    body.ratePerKey !== undefined &&
    body.ratePerKey !== null &&
    body.ratePerKey !== '' &&
    Number.isFinite(Number(body.ratePerKey)) &&
    Number(body.ratePerKey) >= 0
      ? Number(body.ratePerKey)
      : null;

  if (!email || !password || password.length < 6) {
    return jsonResponse(
      req,
      { ok: false, error: 'Valid username (letters/numbers/._-, min 2 chars) and password (min 6 chars) are required.' },
      400,
    );
  }
  if (initialQuota < 0 || initialQuota > 10000000) {
    return jsonResponse(req, { ok: false, error: 'Initial quota must be between 0 and 10,000,000.' }, 400);
  }
  if (initialBalance > 100000000 || (ratePerKey !== null && ratePerKey > 10000000)) {
    return jsonResponse(req, { ok: false, error: 'Initial balance or rate exceeds maximum allowed limit.' }, 400);
  }

  const effectiveQuota =
    initialQuota > 0
      ? initialQuota
      : initialBalance > 0 && ratePerKey !== null && ratePerKey > 0
        ? Math.floor(initialBalance / ratePerKey)
        : 0;

  // Pre-check available quota using caller-scoped RPC before creating Auth user
  if (effectiveQuota > 0) {
    const { data: avail, error: availErr } = await userClient.rpc('get_available_quota', {
      p_user_id: callerId,
    });
    if (availErr) {
      return jsonResponse(req, { ok: false, error: availErr.message }, 400);
    }
    if (Number(avail ?? 0) < effectiveQuota) {
      return jsonResponse(
        req,
        { ok: false, error: `INSUFFICIENT_QUOTA: Requested ${effectiveQuota} keys exceeds available balance ${avail ?? 0}` },
        400,
      );
    }
  }

  const { data: createdAuth, error: createAuthErr } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    app_metadata: { role: derivedChildRole, parent_id: callerId },
    user_metadata: { full_name: fullName },
  });

  if (createAuthErr || !createdAuth.user) {
    return jsonResponse(req, { ok: false, error: createAuthErr?.message || 'Failed to create auth user.' }, 400);
  }

  const newUserId = createdAuth.user.id;
  const { data: createdProfile, error: rpcErr } = await admin.rpc('create_downline_user', {
    p_user_id: newUserId,
    p_email: email,
    p_full_name: fullName,
    p_initial_quota: effectiveQuota,
    p_actor_id: callerId,
    p_initial_balance: initialBalance,
    p_rate_per_key: ratePerKey,
  });

  if (rpcErr) {
    await admin.auth.admin.deleteUser(newUserId).catch(() => {});
    return jsonResponse(req, { ok: false, error: rpcErr.message }, 400);
  }

  return jsonResponse(req, { ok: true, user: createdProfile }, 201);
});
