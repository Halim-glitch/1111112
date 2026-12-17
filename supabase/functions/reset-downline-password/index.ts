import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { handlePreflight, jsonResponse } from '../_shared/cors.ts';
import { getAdminClient, getUserClient } from '../_shared/supabaseAdmin.ts';

const ALLOWED_UPPER_ROLES = new Set(['owner', 'admin', 'master', 'super_seller']);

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
    return jsonResponse(
      req,
      { ok: false, error: `Invalid or expired session token (${userErr?.message || 'unauthorized'})` },
      401,
    );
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
  if (!ALLOWED_UPPER_ROLES.has(String(callerProfile.role))) {
    return jsonResponse(req, { ok: false, error: 'Your role cannot reset downline passwords.' }, 403);
  }
  if (callerProfile.role !== 'owner') {
    const { data: activeOk } = await userClient.rpc('current_user_is_active');
    if (activeOk !== true) {
      return jsonResponse(req, { ok: false, error: 'Caller branch is blocked or inactive' }, 403);
    }
  }

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return jsonResponse(req, { ok: false, error: 'Invalid JSON body' }, 400);
  }

  const targetUserId = typeof body.targetUserId === 'string' ? body.targetUserId.trim() : '';
  const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';

  if (!targetUserId) {
    return jsonResponse(req, { ok: false, error: 'targetUserId is required.' }, 400);
  }
  if (!newPassword || newPassword.length < 6) {
    return jsonResponse(req, { ok: false, error: 'New password must be at least 6 characters.' }, 400);
  }
  if (targetUserId === callerId) {
    return jsonResponse(req, { ok: false, error: 'Use Change Password in your sidebar to update your own password.' }, 400);
  }

  const { data: targetProfile, error: targetErr } = await admin
    .from('profiles')
    .select('id, email, role')
    .eq('id', targetUserId)
    .maybeSingle();

  if (targetErr || !targetProfile) {
    return jsonResponse(req, { ok: false, error: 'Target user not found.' }, 404);
  }
  if (targetProfile.role === 'owner') {
    return jsonResponse(req, { ok: false, error: 'Owner password cannot be reset via downline endpoint.' }, 403);
  }

  if (callerProfile.role !== 'owner') {
    const { data: inDownline, error: dlErr } = await userClient.rpc('is_in_downline', {
      p_ancestor_id: callerId,
      p_target_id: targetUserId,
    });
    if (dlErr || inDownline !== true) {
      return jsonResponse(req, { ok: false, error: 'Forbidden: target user is outside your branch downline.' }, 403);
    }
  }

  const { error: updateErr } = await admin.auth.admin.updateUserById(targetUserId, {
    password: newPassword,
  });

  if (updateErr) {
    return jsonResponse(req, { ok: false, error: updateErr.message || 'Failed to update password.' }, 400);
  }

  await admin.from('system_audit_logs').insert({
    actor_id: callerId,
    action: 'DOWNLINE_PASSWORD_RESET',
    target_type: 'profile',
    target_id: targetUserId,
    details: { target_email: targetProfile.email, target_role: targetProfile.role },
  });

  return jsonResponse(req, { ok: true, targetUserId }, 200);
});
