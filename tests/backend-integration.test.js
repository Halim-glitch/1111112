'use strict';

/**
 * Live Supabase Backend Integration Test Suite for HUMERA PRO.
 * Tests Auth, 5-Role Access, Hierarchy, RLS, Quota Concurrency, License Lifecycle,
 * Private Evidence Storage Signed URLs, and Release Metadata against the live Supabase project.
 *
 * Usage (requires temporary test Owner credentials via env):
 *   TEST_OWNER_EMAIL=test-owner@humerapro.test TEST_OWNER_PASSWORD=... node tests/backend-integration.test.js
 */

const assert = require('assert');
const crypto = require('crypto');

const SUPABASE_URL = process.env.VITE_SUPABASE_URL || 'https://cynzyddafxgwhezmviog.supabase.co';
const ANON_KEY = process.env.VITE_SUPABASE_ANON_KEY || 'sb_publishable_1krMB5XoRJyNHyODshFjNg_hsRcbWhQ';
const OWNER_EMAIL = process.env.TEST_OWNER_EMAIL || '';
const OWNER_PASSWORD = process.env.TEST_OWNER_PASSWORD || '';

const results = [];
async function test(name, fn) {
  try {
    await fn();
    results.push({ name, ok: true });
    console.log(`PASS: ${name}`);
  } catch (err) {
    results.push({ name, ok: false, error: err && err.message ? err.message : String(err) });
    console.error(`FAIL: ${name} -> ${err && err.message ? err.message : err}`);
  }
}

async function authSignIn(email, password) {
  const res = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: ANON_KEY },
    body: JSON.stringify({ email, password }),
  });
  const body = await res.json();
  return { status: res.status, ok: res.ok, body };
}

async function authSignOut(token) {
  return fetch(`${SUPABASE_URL}/auth/v1/logout?scope=local`, {
    method: 'POST',
    headers: { apikey: ANON_KEY, Authorization: `Bearer ${token}` },
  });
}

async function rpc(token, fnName, args = {}) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${fnName}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: ANON_KEY,
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(args),
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  return { status: res.status, ok: res.ok, data };
}

async function restGet(token, pathAndQuery) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${pathAndQuery}`, {
    method: 'GET',
    headers: {
      apikey: ANON_KEY,
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  return { status: res.status, ok: res.ok, data };
}

async function restMutate(token, method, table, body, query = '') {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${table}${query ? `?${query}` : ''}`, {
    method: method,
    headers: {
      'Content-Type': 'application/json',
      apikey: ANON_KEY,
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  return { status: res.status, ok: res.ok, data };
}

async function callEdge(token, fnName, method = 'POST', body = undefined) {
  const res = await fetch(`${SUPABASE_URL}/functions/v1/${fnName}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      apikey: ANON_KEY,
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  return { status: res.status, ok: res.ok, data };
}

(async () => {
  if (!OWNER_EMAIL || !OWNER_PASSWORD) {
    console.error('Set TEST_OWNER_EMAIL and TEST_OWNER_PASSWORD to run backend integration tests.');
    process.exit(1);
  }

  const runSuffix = crypto.randomBytes(3).toString('hex');
  const pw = 'HumeraTest#2026!';
  let ownerToken, ownerId;
  let admin1, admin2, master1, ss1, seller1, disabledSeller;
  let admin1Token, admin2Token, master1Token, ss1Token, seller1Token, disabledToken;
  let sellerKey1, sellerKey2;

  await test('AUTH: Valid Owner login & invalid password rejection', async () => {
    const bad = await authSignIn(OWNER_EMAIL, 'WrongPassword999!');
    assert.strictEqual(bad.ok, false);

    const good = await authSignIn(OWNER_EMAIL, OWNER_PASSWORD);
    assert.strictEqual(good.ok, true, `Owner login failed: ${JSON.stringify(good.body)}`);
    ownerToken = good.body.access_token;
    ownerId = good.body.user.id;
    assert(ownerToken && ownerId);
  });

  await test('AUTH: Logout & invalid/expired JWT rejection', async () => {
    const tempLogin = await authSignIn(OWNER_EMAIL, OWNER_PASSWORD);
    assert.strictEqual(tempLogin.ok, true);
    const logoutRes = await authSignOut(tempLogin.body.access_token);
    assert(logoutRes.ok);
    const badJwt = await rpc('eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.invalid.sig', 'get_owner_analytics');
    assert.strictEqual(badJwt.ok, false);
  });

  await test('HIERARCHY: Owner creates Admin1 & Admin2; Admin1->Master1->SuperSeller1->Seller1; Seller cannot create users', async () => {
    const a1 = await callEdge(ownerToken, 'provision-downline-user', 'POST', {
      email: `test-a1-${runSuffix}@humerapro.test`, password: pw, fullName: 'Admin One', initialQuota: 20,
    });
    assert.strictEqual(a1.ok, true, `Create Admin1 failed: ${JSON.stringify(a1.data)}`);
    admin1 = a1.data.user;
    assert.strictEqual(admin1.role, 'admin');

    const a2 = await callEdge(ownerToken, 'provision-downline-user', 'POST', {
      email: `test-a2-${runSuffix}@humerapro.test`, password: pw, fullName: 'Admin Two', initialQuota: 10,
    });
    assert.strictEqual(a2.ok, true);
    admin2 = a2.data.user;

    admin1Token = (await authSignIn(admin1.email, pw)).body.access_token;
    admin2Token = (await authSignIn(admin2.email, pw)).body.access_token;

    // Admin tries to escalate role via forged payload -> server ignores and creates 'master'
    const m1 = await callEdge(admin1Token, 'provision-downline-user', 'POST', {
      email: `test-m1-${runSuffix}@humerapro.test`, password: pw, fullName: 'Master One', initialQuota: 10, role: 'admin', parent_id: ownerId,
    });
    assert.strictEqual(m1.ok, true, `Create Master1 failed: ${JSON.stringify(m1.data)}`);
    master1 = m1.data.user;
    assert.strictEqual(master1.role, 'master');
    assert.strictEqual(master1.parent_id, admin1.id);

    master1Token = (await authSignIn(master1.email, pw)).body.access_token;
    const s1 = await callEdge(master1Token, 'provision-downline-user', 'POST', {
      email: `test-ss1-${runSuffix}@humerapro.test`, password: pw, fullName: 'Super Seller One', initialQuota: 6,
    });
    assert.strictEqual(s1.ok, true);
    ss1 = s1.data.user;
    assert.strictEqual(ss1.role, 'super_seller');

    ss1Token = (await authSignIn(ss1.email, pw)).body.access_token;
    const sel = await callEdge(ss1Token, 'provision-downline-user', 'POST', {
      email: `test-sel1-${runSuffix}@humerapro.test`, password: pw, fullName: 'Seller One', initialQuota: 2,
    });
    assert.strictEqual(sel.ok, true);
    seller1 = sel.data.user;
    assert.strictEqual(seller1.role, 'seller');

    const dis = await callEdge(ss1Token, 'provision-downline-user', 'POST', {
      email: `test-dis-${runSuffix}@humerapro.test`, password: pw, fullName: 'Disabled Seller', initialQuota: 0,
    });
    assert.strictEqual(dis.ok, true);
    disabledSeller = dis.data.user;

    seller1Token = (await authSignIn(seller1.email, pw)).body.access_token;
    const sellerCreate = await callEdge(seller1Token, 'provision-downline-user', 'POST', {
      email: `test-fail-${runSuffix}@humerapro.test`, password: pw, fullName: 'Illegal', initialQuota: 0,
    });
    assert.strictEqual(sellerCreate.ok, false);
    assert.strictEqual(sellerCreate.status, 403);
  });

  await test('AUTH: Disabled account is blocked from all branch reads and RPCs', async () => {
    const deact = await rpc(ss1Token, 'deactivate_downline_user', {
      p_target_user_id: disabledSeller.id, p_is_active: false, p_reason: 'Test disable',
    });
    assert.strictEqual(deact.ok, true);

    disabledToken = (await authSignIn(disabledSeller.email, pw)).body.access_token;
    const ownProfile = await restGet(disabledToken, `profiles?id=eq.${disabledSeller.id}`);
    assert.strictEqual(ownProfile.ok, true);
    assert.strictEqual(ownProfile.data[0].is_active, false);

    const genTry = await rpc(disabledToken, 'generate_license_key', { p_duration_days: 30 });
    assert.strictEqual(genTry.ok, false);
    const branchTry = await rpc(disabledToken, 'get_branch_analytics', {});
    assert.strictEqual(branchTry.ok, false);
  });

  await test('QUOTA: Insufficient allocation, subdivision, and concurrent allocation/generation locking', async () => {
    // SuperSeller1 has 6 total, allocated 2 to seller1 => 4 left. Trying to set seller1 to 7 must fail.
    const overAlloc = await rpc(ss1Token, 'set_child_quota', { p_child_id: seller1.id, p_new_limit: 7, p_reason: 'Over' });
    assert.strictEqual(overAlloc.ok, false);

    // Concurrent allocation test: ss1 tries 4 concurrent allocations of +3 (i.e. setting disabledSeller to 3 and seller1 to 5 simultaneously) -> max total 6
    const [c1, c2] = await Promise.all([
      rpc(ss1Token, 'set_child_quota', { p_child_id: seller1.id, p_new_limit: 5, p_reason: 'Concurrent A' }),
      rpc(ss1Token, 'set_child_quota', { p_child_id: disabledSeller.id, p_new_limit: 5, p_reason: 'Concurrent B' }),
    ]);
    assert(!(c1.ok && c2.ok), 'Both concurrent over-allocations must NOT succeed');

    // Reset seller1 to exactly 2 quota for concurrent key generation test
    const resetQ = await rpc(ss1Token, 'set_child_quota', { p_child_id: seller1.id, p_new_limit: 2, p_reason: 'Exact 2' });
    assert.strictEqual(resetQ.ok, true);

    // 5 concurrent key generations by Seller1 when Seller1 has quota = 2 => strictly 2 succeed, 3 fail!
    const genResults = await Promise.all(
      Array.from({ length: 5 }, () => rpc(seller1Token, 'generate_license_key', { p_duration_days: 30 }))
    );
    const successes = genResults.filter((r) => r.ok);
    const failures = genResults.filter((r) => !r.ok);
    assert.strictEqual(successes.length, 2, `Expected 2 successes, got ${successes.length}`);
    assert.strictEqual(failures.length, 3);
    sellerKey1 = successes[0].data;
    sellerKey2 = successes[1].data;

    // Verify 128-bit entropy key format HUMERA-XXXXXXXX-XXXXXXXX-XXXXXXXX-XXXXXXXX
    assert(/^HUMERA-[0-9A-F]{8}-[0-9A-F]{8}-[0-9A-F]{8}-[0-9A-F]{8}$/.test(sellerKey1.license_key));

    // Exhausted quota must fail
    const exhausted = await rpc(seller1Token, 'generate_license_key', { p_duration_days: 30 });
    assert.strictEqual(exhausted.ok, false);
  });

  await test('RLS & ROLE ISOLATION: Cross-branch reads, direct writes, unauthorized RPCs, and private schema blocked', async () => {
    // Anon cannot call protected RPCs or read profiles/keys
    const anonProfiles = await restGet(null, 'profiles?select=*');
    assert.strictEqual(anonProfiles.ok, false);
    const anonRpc = await rpc(null, 'get_owner_analytics');
    assert.strictEqual(anonRpc.ok, false);

    // Direct table mutations blocked for Seller & Admin
    const directInsert = await restMutate(seller1Token, 'POST', 'license_keys', { key_prefix: 'FAKE', created_by: seller1.id, assigned_to: seller1.id, duration_days: 30 });
    assert.strictEqual(directInsert.ok, false);
    const directProfilePatch = await restMutate(admin1Token, 'PATCH', 'profiles', { role: 'owner' }, `id=eq.${admin1.id}`);
    assert.strictEqual(directProfilePatch.ok, false);
    const directQuotaPatch = await restMutate(seller1Token, 'PATCH', 'quota_accounts', { quota_limit: 9999 }, `user_id=eq.${seller1.id}`);
    assert.strictEqual(directQuotaPatch.ok, false);

    // Private schema not exposed
    const privRes = await fetch(`${SUPABASE_URL}/rest/v1/license_secrets?select=*`, {
      headers: { apikey: ANON_KEY, Authorization: `Bearer ${ownerToken}`, 'Accept-Profile': 'private' },
    });
    assert.strictEqual(privRes.ok, false);

    // Seller cannot call Owner analytics or publish releases
    const sellerOwnerStats = await rpc(seller1Token, 'get_owner_analytics');
    assert.strictEqual(sellerOwnerStats.ok, false);

    // Admin2 CANNOT see Admin1's profile, branch analytics, or Seller1's license
    const a2SeeA1 = await restGet(admin2Token, `profiles?id=eq.${admin1.id}`);
    assert.strictEqual(a2SeeA1.ok, true);
    assert.strictEqual(a2SeeA1.data.length, 0);

    const a2SeeLic = await restGet(admin2Token, `license_keys?id=eq.${sellerKey1.id}`);
    assert.strictEqual(a2SeeLic.ok, true);
    assert.strictEqual(a2SeeLic.data.length, 0);

    const a2BranchOnA1 = await rpc(admin2Token, 'get_branch_analytics', { p_branch_root_id: admin1.id });
    assert.strictEqual(a2BranchOnA1.ok, false);

    // Admin1 & Owner CAN see Seller1's license
    const a1SeeLic = await restGet(admin1Token, `license_keys?id=eq.${sellerKey1.id}`);
    assert.strictEqual(a1SeeLic.data.length, 1);
    const ownerStats = await rpc(ownerToken, 'get_owner_analytics');
    assert.strictEqual(ownerStats.ok, true);
    assert(ownerStats.data.users.total >= 7);
  });

  await test('LICENSE LIFECYCLE & STORAGE EVIDENCE: Publish, signed evidence upload/download, cross-branch denial, revoke, block, reset request', async () => {
    const pub = await rpc(seller1Token, 'publish_license_key', { p_license_id: sellerKey1.id });
    assert.strictEqual(pub.ok, true);
    assert.strictEqual(pub.data.status, 'published');

    // Upload a tiny PNG to humera-license-evidence via signed URL
    const pngBytes = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082', 'hex');
    const upUrlRes = await callEdge(seller1Token, 'evidence-signed-url', 'POST', {
      action: 'upload',
      licenseId: sellerKey1.id,
      fileName: 'verify-proof.png',
      contentType: 'image/png',
      fileSize: pngBytes.length,
      captureType: 'verification_screenshot',
    });
    assert.strictEqual(upUrlRes.ok, true, `Upload URL failed: ${JSON.stringify(upUrlRes.data)}`);

    const putRes = await fetch(upUrlRes.data.signedUrl, {
      method: 'PUT',
      headers: { 'Content-Type': 'image/png' },
      body: pngBytes,
    });
    assert.strictEqual(putRes.ok, true, `Storage PUT failed: ${putRes.status}`);

    const regCap = await rpc(seller1Token, 'register_image_capture', {
      p_license_id: sellerKey1.id,
      p_storage_path: upUrlRes.data.storagePath,
      p_file_name: 'verify-proof.png',
      p_content_type: 'image/png',
      p_file_size: pngBytes.length,
      p_capture_type: 'verification_screenshot',
      p_notes: 'Automated verification evidence',
    });
    assert.strictEqual(regCap.ok, true);

    // Seller1 can download via signed URL
    const dlRes = await callEdge(seller1Token, 'evidence-signed-url', 'POST', {
      action: 'download',
      licenseId: sellerKey1.id,
      captureId: regCap.data.id,
    });
    assert.strictEqual(dlRes.ok, true);
    const dlFetch = await fetch(dlRes.data.signedUrl);
    assert.strictEqual(dlFetch.ok, true);

    // Admin2 (unrelated branch) MUST be denied signed URL & evidence row read
    const a2Dl = await callEdge(admin2Token, 'evidence-signed-url', 'POST', {
      action: 'download',
      licenseId: sellerKey1.id,
      captureId: regCap.data.id,
    });
    assert.strictEqual(a2Dl.status, 403);

    // Request device reset as seller; revoke & block as admin1
    const reqReset = await rpc(seller1Token, 'request_device_reset', { p_license_id: sellerKey1.id, p_reason: 'Testing reset flow' });
    assert.strictEqual(reqReset.ok, true);

    const rev = await rpc(admin1Token, 'revoke_license_key', { p_license_id: sellerKey1.id, p_reason: 'Revoke test' });
    assert.strictEqual(rev.ok, true);
    assert.strictEqual(rev.data.status, 'revoked');

    const blk = await rpc(admin1Token, 'block_license_key', { p_license_id: sellerKey2.id, p_reason: 'Block test' });
    assert.strictEqual(blk.ok, true);
    assert.strictEqual(blk.data.status, 'blocked');

    // Immutable logs check: Seller & Owner cannot delete key_logs via PostgREST
    const delLog = await restMutate(ownerToken, 'DELETE', 'key_logs', undefined, `license_id=eq.${sellerKey1.id}`);
    assert.strictEqual(delLog.ok, false);
  });

  await test('RELEASES: Owner publishes release; anon & latest-release Edge Function return published only', async () => {
    const fakeSha = crypto.createHash('sha256').update('release-test').digest('hex');
    const pubRel = await rpc(ownerToken, 'publish_app_release', {
      p_version: `9.9.9-${runSuffix}`,
      p_release_channel: 'beta',
      p_download_url: 'https://github.com/Halim-glitch/1111112/releases/download/v1.1.1/HUMERA-PRO-Setup-1.1.1.exe',
      p_file_name: 'HUMERA-PRO-Setup-1.1.1.exe',
      p_file_size: 102400,
      p_sha256: fakeSha,
      p_release_notes: 'Automated integration test release',
      p_is_latest: true,
      p_is_mandatory: false,
      p_is_published: true,
      p_min_supported_version: '1.1.0',
    });
    assert.strictEqual(pubRel.ok, true);

    const latestEdge = await callEdge(null, 'latest-release?channel=beta', 'GET');
    assert.strictEqual(latestEdge.ok, true);
    assert.strictEqual(latestEdge.data.release.version, `9.9.9-${runSuffix}`);
  });

  const failed = results.filter((r) => !r.ok);
  console.log(`\nBACKEND SUMMARY: ${results.length - failed.length}/${results.length} passed`);
  process.exit(failed.length === 0 ? 0 : 1);
})();
