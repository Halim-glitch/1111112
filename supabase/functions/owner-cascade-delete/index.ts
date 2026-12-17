import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { handlePreflight, jsonResponse } from '../_shared/cors.ts';
import { getAdminClient } from '../_shared/supabaseAdmin.ts';

const CAPTURE_BUCKET = 'humera-license-evidence';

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
  if (callerProfile.role !== 'owner') {
    return jsonResponse(req, { ok: false, error: 'Only Owner can cascade-delete hierarchy accounts.' }, 403);
  }

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return jsonResponse(req, { ok: false, error: 'Invalid JSON body' }, 400);
  }

  const targetUserId = typeof body.targetUserId === 'string' ? body.targetUserId.trim() : '';
  const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
  if (!targetUserId) {
    return jsonResponse(req, { ok: false, error: 'targetUserId is required.' }, 400);
  }
  if (targetUserId === callerId) {
    return jsonResponse(req, { ok: false, error: 'Root Owner account cannot be deleted.' }, 400);
  }

  const { data: dbResult, error: rpcErr } = await admin.rpc('owner_cascade_delete_subtree', {
    p_actor_id: callerId,
    p_target_user_id: targetUserId,
    p_reason: reason,
  });

  if (rpcErr || !dbResult) {
    return jsonResponse(
      req,
      { ok: false, error: rpcErr?.message || 'Failed to delete user subtree.' },
      400,
    );
  }

  const deletedUserIds: string[] = Array.isArray(dbResult.deleted_user_ids)
    ? dbResult.deleted_user_ids.map(String)
    : [];
  const capturePaths: string[] = Array.isArray(dbResult.capture_paths)
    ? dbResult.capture_paths.map(String).filter(Boolean)
    : [];

  // Clean up orphaned capture binaries in batches of 100
  for (let i = 0; i < capturePaths.length; i += 100) {
    const batch = capturePaths.slice(i, i + 100);
    if (batch.length > 0) {
      await admin.storage.from(CAPTURE_BUCKET).remove(batch).catch(() => {});
    }
  }

  // Delete every removed user's Supabase Auth account so deleted accounts can never log in again
  const authFailures: string[] = [];
  for (const uid of deletedUserIds) {
    const { error: delAuthErr } = await admin.auth.admin.deleteUser(uid);
    if (delAuthErr) {
      authFailures.push(`${uid}: ${delAuthErr.message}`);
    }
  }

  return jsonResponse(
    req,
    {
      ok: true,
      result: dbResult,
      auth_deleted_count: deletedUserIds.length - authFailures.length,
      auth_failures: authFailures,
    },
    200,
  );
});
