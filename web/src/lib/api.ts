import { supabase } from './supabase';
import type {
  AppRelease,
  BillingSummary,
  BranchAnalytics,
  DemoGeneratorConfig,
  DemoGeneratorRoles,
  DemoSuccessImage,
  FinancialAuditLog,
  FinancialPaymentMethod,
  FinancialTransaction,
  FinancialTxStatus,
  CollectionFollowup,
  ImageCapture,
  InstallerLinks,
  KeyLog,
  LicenseKey,
  LoginPublicConfig,
  OwnerAnalytics,
  PaymentSettlement,
  PortalNotification,
  PortalRulesConfig,
  Profile,
  RolePaymentRate,
  SellerBonusStatus,
  SuccessCardSettings,
  SupportLinks,
  UserPaymentRate,
} from './types';

export interface MyAccountStatus {
  found: boolean;
  id?: string;
  email?: string;
  role?: Profile['role'];
  is_active?: boolean;
  blocked?: boolean;
  blocked_reason?: string | null;
}

export async function fetchMyAccountStatus(): Promise<MyAccountStatus> {
  const { data, error } = await supabase.rpc('get_my_account_status');
  if (error) throw error;
  return (data ?? { found: false }) as MyAccountStatus;
}

export async function fetchPortalSupportLinks(): Promise<SupportLinks> {
  const { data, error } = await supabase.rpc('get_portal_support_links');
  if (error) throw error;
  const obj = (data ?? {}) as Partial<SupportLinks>;
  return {
    telegram: typeof obj.telegram === 'string' ? obj.telegram : '',
    whatsapp: typeof obj.whatsapp === 'string' ? obj.whatsapp : '',
  };
}

export async function fetchLatestRelease(channel = 'stable'): Promise<AppRelease | null> {
  const { data, error } = await supabase.rpc('get_latest_release', { p_channel: channel });
  if (error) throw error;
  return (data as AppRelease | null) ?? null;
}

export async function fetchMyProfile(userId: string): Promise<Profile | null> {
  const { data, error } = await supabase
    .from('profiles')
    .select('*')
    .eq('id', userId)
    .maybeSingle();
  if (error) throw error;
  return data as Profile | null;
}

export async function fetchBranchAnalytics(branchRootId?: string): Promise<BranchAnalytics> {
  const { data, error } = await supabase.rpc('get_branch_analytics', {
    p_branch_root_id: branchRootId ?? null,
  });
  if (error) throw error;
  return data as BranchAnalytics;
}

export async function fetchOwnerAnalytics(): Promise<OwnerAnalytics> {
  const { data, error } = await supabase.rpc('get_owner_analytics');
  if (error) throw error;
  return data as OwnerAnalytics;
}

export interface CascadeDeletePreview {
  target_id: string;
  target_email: string;
  target_full_name: string;
  target_role: Profile['role'];
  admins_count: number;
  masters_count: number;
  super_sellers_count: number;
  sellers_count: number;
  total_users: number;
  total_downline_users: number;
  keys_and_customers_count: number;
  captures_count: number;
}

async function getFreshAccessToken(forceRefresh = false): Promise<string> {
  const { data: sessData } = await supabase.auth.getSession();
  const current = sessData.session;
  const expiresAtMs = (current?.expires_at ?? 0) * 1000;
  const needsRefresh =
    forceRefresh || !current?.access_token || !expiresAtMs || expiresAtMs < Date.now() + 90_000;

  if (!needsRefresh && current?.access_token) {
    return current.access_token;
  }

  const { data: refreshed, error: refErr } = await supabase.auth.refreshSession();
  if (!refErr && refreshed.session?.access_token) {
    return refreshed.session.access_token;
  }
  if (!forceRefresh && current?.access_token) {
    return current.access_token;
  }
  throw new Error('Your login session expired. Please sign in again.');
}

async function invokeEdgeFunction<T = Record<string, unknown>>(
  slug: string,
  payload: unknown,
  fallbackError: string,
): Promise<T> {
  const url = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/${slug}`;
  const runRequest = async (token: string) =>
    fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        apikey: import.meta.env.VITE_SUPABASE_ANON_KEY as string,
      },
      body: JSON.stringify(payload),
    });

  let token = await getFreshAccessToken(false);
  let res = await runRequest(token);

  if (res.status === 401) {
    token = await getFreshAccessToken(true);
    res = await runRequest(token);
  }

  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok || body.ok === false) {
    const rawMsg =
      (typeof body.error === 'string' && body.error) ||
      (typeof body.message === 'string' && body.message) ||
      fallbackError;
    throw new Error(rawMsg);
  }
  return body as T;
}

export async function provisionDownlineUser(input: {
  username?: string;
  email?: string;
  password: string;
  fullName: string;
  initialQuota: number;
  initialBalance?: number;
  ratePerKey?: number | null;
}) {
  const body = await invokeEdgeFunction<{ ok: boolean; user: unknown }>(
    'provision-downline-user',
    input,
    'Failed to provision user',
  );
  return body.user;
}

export async function resetDownlinePassword(targetUserId: string, newPassword: string) {
  return invokeEdgeFunction<{ ok: boolean; targetUserId: string }>(
    'reset-downline-password',
    { targetUserId, newPassword },
    'Failed to reset user password',
  );
}

export async function fetchCascadeDeletePreview(targetUserId: string): Promise<CascadeDeletePreview> {
  const { data, error } = await supabase.rpc('get_cascade_delete_preview', {
    p_target_user_id: targetUserId,
  });
  if (error) throw error;
  return data as CascadeDeletePreview;
}

export async function ownerCascadeDeleteUser(targetUserId: string, reason = '') {
  return invokeEdgeFunction<{
    ok: boolean;
    result: {
      target_id: string;
      target_email: string;
      target_role: string;
      total_users_deleted: number;
      keys_deleted: number;
    };
    auth_deleted_count: number;
    auth_failures: string[];
  }>('owner-cascade-delete', { targetUserId, reason }, 'Failed to cascade delete user');
}

export async function toggleUserActive(targetUserId: string, isActive: boolean, reason = '') {
  const { data, error } = await supabase.rpc('deactivate_downline_user', {
    p_target_user_id: targetUserId,
    p_is_active: isActive,
    p_reason: reason,
  });
  if (error) throw error;
  return data;
}

export async function setChildQuota(childId: string, newLimit: number, reason = '') {
  const { data, error } = await supabase.rpc('set_child_quota', {
    p_child_id: childId,
    p_new_limit: newLimit,
    p_reason: reason,
  });
  if (error) throw error;
  return data;
}

export async function transferQuotaBalance(targetUserId: string, amount: number, reason = '') {
  const { data, error } = await supabase.rpc('transfer_quota_balance', {
    p_target_user_id: targetUserId,
    p_amount: amount,
    p_reason: reason,
  });
  if (error) throw error;
  return data as {
    ok: boolean;
    target_user_id: string;
    amount: number;
    sender_available: number;
    recipient_limit: number;
    recipient_available: number;
  };
}

export async function ownerBulkUpdateUsers(userIds: string[], action: 'block' | 'unblock', reason = '') {
  const { data, error } = await supabase.rpc('owner_bulk_update_users', {
    p_user_ids: userIds,
    p_action: action,
    p_reason: reason,
  });
  if (error) throw error;
  return data as { ok: boolean; action: string; processed: number; skipped: number };
}

export async function ownerBulkUpdateKeys(
  licenseIds: string[],
  action: 'block' | 'unblock' | 'delete' | 'publish',
  reason = '',
) {
  const { data, error } = await supabase.rpc('owner_bulk_update_keys', {
    p_license_ids: licenseIds,
    p_action: action,
    p_reason: reason,
  });
  if (error) throw error;
  return data as { ok: boolean; action: string; processed: number; skipped: number };
}

export async function adjustOwnerQuota(newLimit: number, reason = '') {
  const { data, error } = await supabase.rpc('adjust_owner_quota', {
    p_new_limit: newLimit,
    p_reason: reason,
  });
  if (error) throw error;
  return data;
}

export async function fetchAccessibleLicenses(): Promise<LicenseKey[]> {
  const { data, error } = await supabase
    .from('license_keys')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(300);
  if (error) throw error;
  return (data ?? []) as LicenseKey[];
}

export async function checkCustomLicenseKeyAvailable(input: {
  customKey?: string | null;
  keyName?: string | null;
}): Promise<{ available: boolean; reason?: string }> {
  const { data, error } = await supabase.rpc('check_license_key_available', {
    p_custom_key: input.customKey?.trim() || null,
    p_key_name: input.keyName?.trim() || null,
  });
  if (error) throw error;
  return data as { available: boolean; reason?: string };
}

export async function generateLicenseKey(input: {
  durationDays: number;
  assignedTo?: string | null;
  startsOnActivation?: boolean;
  maxDevices?: number;
  keyName?: string | null;
  customKey?: string | null;
}) {
  const { data, error } = await supabase.rpc('generate_license_key', {
    p_duration_days: input.durationDays,
    p_assigned_to: input.assignedTo ?? null,
    p_starts_on_activation: input.startsOnActivation ?? false,
    p_max_devices: input.maxDevices ?? 1,
    p_metadata: {},
    p_key_name: input.keyName?.trim() || null,
    p_custom_key: input.customKey?.trim() || null,
  });
  if (error) throw error;
  return data as {
    id: string;
    license_key: string;
    full_key?: string;
    key_prefix: string;
    key_name?: string | null;
    status: string;
    duration_days: number;
    starts_on_activation: boolean;
    assigned_to: string;
    remaining_quota: number;
  };
}

export async function generateDemoKeysBatch(batchLabel: string, assignedTo?: string | null) {
  const { data, error } = await supabase.rpc('generate_demo_keys_batch', {
    p_batch_label: batchLabel.trim() || 'DEMO',
    p_assigned_to: assignedTo || null,
  });
  if (error) throw error;
  return data as {
    ok: boolean;
    batch_id: string;
    duration_days: number;
    remaining_quota: number;
    keys: Array<{ id: string; serial: number; license_key: string; duration_days: number }>;
  };
}

export async function unblockLicenseKey(licenseId: string, reason = '') {
  const { data, error } = await supabase.rpc('unblock_license_key', {
    p_license_id: licenseId,
    p_reason: reason,
  });
  if (error) throw error;
  return data;
}

export async function ownerUnblockLicenseKey(licenseId: string, reason = '') {
  return unblockLicenseKey(licenseId, reason);
}

export async function ownerAdjustLicenseDuration(licenseId: string, newDurationDays: number, reason = '') {
  const { data, error } = await supabase.rpc('owner_adjust_license_duration', {
    p_license_id: licenseId,
    p_new_duration_days: newDurationDays,
    p_reason: reason,
  });
  if (error) throw error;
  return data;
}

export async function deleteLicenseKey(licenseId: string, reason = '') {
  const { data, error } = await supabase.rpc('delete_license_key', {
    p_license_id: licenseId,
    p_reason: reason,
  });
  if (error) throw error;
  return data;
}

export async function ownerDeleteLicenseKey(licenseId: string, reason = '') {
  return deleteLicenseKey(licenseId, reason);
}

export async function publishLicenseKey(licenseId: string) {
  const { data, error } = await supabase.rpc('publish_license_key', { p_license_id: licenseId });
  if (error) throw error;
  return data;
}

export async function transferLicenseKey(licenseId: string, newAssigneeId: string) {
  const { data, error } = await supabase.rpc('transfer_license_key', {
    p_license_id: licenseId,
    p_new_assignee_id: newAssigneeId,
  });
  if (error) throw error;
  return data;
}

export async function revokeLicenseKey(licenseId: string, reason: string) {
  const { data, error } = await supabase.rpc('revoke_license_key', {
    p_license_id: licenseId,
    p_reason: reason,
  });
  if (error) throw error;
  return data;
}

export async function blockLicenseKey(licenseId: string, reason: string) {
  const { data, error } = await supabase.rpc('block_license_key', {
    p_license_id: licenseId,
    p_reason: reason,
  });
  if (error) throw error;
  return data;
}

export async function resetDeviceBinding(licenseId: string, reason: string) {
  const { data, error } = await supabase.rpc('reset_device_binding', {
    p_license_id: licenseId,
    p_reason: reason,
  });
  if (error) throw error;
  return data;
}

export async function requestDeviceReset(licenseId: string, reason: string) {
  const { data, error } = await supabase.rpc('request_device_reset', {
    p_license_id: licenseId,
    p_reason: reason,
  });
  if (error) throw error;
  return data;
}

export async function fetchKeyLogs(licenseId?: string): Promise<KeyLog[]> {
  let query = supabase
    .from('key_logs')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(150);
  if (licenseId) {
    query = query.eq('license_id', licenseId);
  }
  const { data, error } = await query;
  if (error) throw error;
  return (data ?? []) as KeyLog[];
}

export async function fetchEvidenceForLicense(licenseId: string): Promise<ImageCapture[]> {
  const { data, error } = await supabase.rpc('get_license_evidence', {
    p_license_id: licenseId,
  });
  if (error) throw error;
  return (data ?? []) as ImageCapture[];
}

export async function uploadLicenseEvidence(input: {
  licenseId: string;
  file: File;
  captureType: ImageCapture['capture_type'];
  notes?: string;
}) {
  const signBody = await invokeEdgeFunction<{ ok: boolean; signedUrl?: string; storagePath?: string }>(
    'evidence-signed-url',
    {
      action: 'upload',
      licenseId: input.licenseId,
      fileName: input.file.name,
      contentType: input.file.type || 'application/octet-stream',
      fileSize: input.file.size,
      captureType: input.captureType,
    },
    'Failed to get signed upload URL',
  );
  if (!signBody.signedUrl || !signBody.storagePath) {
    throw new Error('Failed to get signed upload URL');
  }

  const putRes = await fetch(signBody.signedUrl, {
    method: 'PUT',
    headers: {
      'Content-Type': input.file.type || 'application/octet-stream',
    },
    body: input.file,
  });
  if (!putRes.ok) {
    throw new Error(`Storage upload failed (${putRes.status})`);
  }

  const { data: regData, error: regErr } = await supabase.rpc('register_image_capture', {
    p_license_id: input.licenseId,
    p_storage_path: signBody.storagePath,
    p_file_name: input.file.name,
    p_content_type: input.file.type || 'application/octet-stream',
    p_file_size: input.file.size,
    p_capture_type: input.captureType,
    p_notes: input.notes ?? '',
  });
  if (regErr) throw regErr;
  return regData;
}

export async function getEvidenceSignedDownloadUrl(licenseId: string, captureId: string): Promise<string> {
  const body = await invokeEdgeFunction<{ ok: boolean; signedUrl?: string }>(
    'evidence-signed-url',
    {
      action: 'download',
      licenseId,
      captureId,
    },
    'Failed to generate signed URL',
  );
  if (!body.signedUrl) {
    throw new Error('Failed to generate signed URL');
  }
  return body.signedUrl;
}

export async function fetchAllReleases(): Promise<AppRelease[]> {
  const { data, error } = await supabase
    .from('app_releases')
    .select('*')
    .order('created_at', { ascending: false });
  if (error) throw error;
  return (data ?? []) as AppRelease[];
}

export async function publishAppRelease(input: {
  version: string;
  releaseChannel: string;
  downloadUrl: string;
  fileName: string;
  fileSize?: number | null;
  sha256?: string;
  releaseNotes?: string;
  isLatest: boolean;
  isMandatory: boolean;
  isPublished: boolean;
  minSupportedVersion?: string | null;
}) {
  const { data, error } = await supabase.rpc('publish_app_release', {
    p_version: input.version,
    p_release_channel: input.releaseChannel,
    p_download_url: input.downloadUrl,
    p_file_name: input.fileName,
    p_file_size: input.fileSize ?? null,
    p_sha256: input.sha256 ?? '',
    p_release_notes: input.releaseNotes ?? '',
    p_is_latest: input.isLatest,
    p_is_mandatory: input.isMandatory,
    p_is_published: input.isPublished,
    p_min_supported_version: input.minSupportedVersion ?? null,
  });
  if (error) throw error;
  return data;
}

export async function fetchSystemSettings() {
  const { data, error } = await supabase.from('system_settings').select('*').order('key');
  if (error) throw error;
  return data as Array<{ key: string; value: unknown; description: string; updated_at: string }>;
}

export async function updateSystemSetting(key: string, value: unknown) {
  const { data, error } = await supabase.rpc('update_system_setting', { p_key: key, p_value: value });
  if (error) throw error;
  return data;
}

export async function deleteAppRelease(releaseId: string) {
  const { data, error } = await supabase.rpc('delete_app_release', {
    p_release_id: releaseId,
  });
  if (error) throw error;
  return data as { ok: boolean; deleted_id: string; version: string };
}

export async function fetchAuditLogs() {
  const { data, error } = await supabase
    .from('system_audit_logs')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(150);
  if (error) throw error;
  return data as Array<{
    id: number;
    actor_id: string | null;
    action: string;
    target_type: string;
    target_id: string | null;
    details: Record<string, unknown>;
    created_at: string;
  }>;
}

export async function fetchQuotaLogs() {
  const { data, error } = await supabase
    .from('quota_logs')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(100);
  if (error) throw error;
  return data as Array<{
    id: number;
    target_user_id: string;
    actor_id: string | null;
    previous_limit: number;
    new_limit: number;
    delta: number;
    reason: string;
    created_at: string;
  }>;
}

export async function fetchPortalRulesConfig(): Promise<PortalRulesConfig> {
  const rows = await fetchSystemSettings();
  const findVal = (k: string) => rows.find((r) => r.key === k)?.value;
  const allowExtendedDuration = Boolean(findVal('allow_extended_duration'));
  const rawMax = Math.max(1, Number(findVal('max_downline_duration_days') ?? 30) || 30);
  return {
    allowExtendedDuration,
    maxDownlineDurationDays: allowExtendedDuration ? Math.min(3650, rawMax) : Math.min(30, rawMax),
    demoKeysEnabled: Boolean(findVal('demo_keys_enabled')),
    demoKeyDurationDays: Math.min(30, Math.max(1, Number(findVal('demo_key_duration_days') ?? 2) || 2)),
    allowSellerDeviceReset: Boolean(findVal('allow_seller_device_reset')),
    promoOfferEnabled: Boolean(findVal('promo_offer_enabled')),
    promoOfferBuyCount: Math.max(1, Number(findVal('promo_offer_buy_count') ?? 10) || 10),
    promoOfferFreeCount: Math.max(1, Number(findVal('promo_offer_free_count') ?? 2) || 2),
    loginDemoCreateEnabled: findVal('login_demo_create_enabled') === undefined ? true : Boolean(findVal('login_demo_create_enabled')),
  };
}

export async function fetchLoginPublicConfig(): Promise<LoginPublicConfig> {
  const { data, error } = await supabase.rpc('get_login_public_config');
  if (error) {
    return { login_demo_create_enabled: false, demo_key_duration_days: 2 };
  }
  const obj = (data ?? {}) as Partial<LoginPublicConfig>;
  return {
    login_demo_create_enabled: Boolean(obj.login_demo_create_enabled),
    demo_key_duration_days: Math.min(30, Math.max(1, Number(obj.demo_key_duration_days ?? 2) || 2)),
  };
}

export async function createLoginDemoKey(): Promise<{
  ok: boolean;
  id: string;
  key: string;
  duration_days: number;
  expires_at: string;
}> {
  const url = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/create-login-demo-key`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: import.meta.env.VITE_SUPABASE_ANON_KEY as string,
    },
    body: JSON.stringify({}),
  });
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok || !body.ok) {
    throw new Error(typeof body.error === 'string' ? body.error : 'Could not create demo key.');
  }
  return body as {
    ok: boolean;
    id: string;
    key: string;
    duration_days: number;
    expires_at: string;
  };
}

export async function fetchSellerBonusStatus(): Promise<SellerBonusStatus> {
  const { data, error } = await supabase.rpc('get_seller_bonus_status');
  if (error) throw error;
  return data as SellerBonusStatus;
}

export async function claimSellerBonusKeys(): Promise<{
  ok: boolean;
  claimed_count: number;
  remaining_claimable: number;
  keys: Array<{ id: string; full_key: string; expires_at: string }>;
}> {
  const { data, error } = await supabase.rpc('claim_seller_bonus_keys');
  if (error) throw error;
  return data as {
    ok: boolean;
    claimed_count: number;
    remaining_claimable: number;
    keys: Array<{ id: string; full_key: string; expires_at: string }>;
  };
}

export async function fetchRolePaymentRates(): Promise<RolePaymentRate[]> {
  const { data, error } = await supabase
    .from('role_payment_rates')
    .select('*')
    .order('target_role');
  if (error) throw error;
  return (data ?? []) as RolePaymentRate[];
}

export async function fetchUserPaymentRates(userId?: string): Promise<UserPaymentRate[]> {
  let query = supabase.from('user_payment_rates').select('*');
  if (userId) query = query.eq('user_id', userId);
  const { data, error } = await query;
  if (error) throw error;
  return (data ?? []) as UserPaymentRate[];
}

export async function setUserPaymentRate(input: {
  userId: string;
  ratePerKey: number | null;
  currency?: string;
  billingCycle?: string;
  notes?: string;
  broadcastNotice?: boolean;
}) {
  const { data, error } = await supabase.rpc('set_user_payment_rate', {
    p_user_id: input.userId,
    p_rate_per_key: input.ratePerKey,
    p_currency: input.currency || 'INR',
    p_billing_cycle: input.billingCycle || 'per_key',
    p_notes: input.notes || '',
    p_broadcast_notice: input.broadcastNotice ?? true,
  });
  if (error) throw error;
  return data;
}

export async function saveRolePaymentRates(
  rates: Array<{
    target_role: string;
    rate_per_key: number | null;
    currency?: string;
    billing_cycle?: string;
    notes?: string;
  }>,
  broadcastNotice = true,
) {
  const { data, error } = await supabase.rpc('set_role_payment_rates', {
    p_rates: rates,
    p_broadcast_notice: broadcastNotice,
  });
  if (error) throw error;
  return data;
}

export async function fetchPortalNotifications(onlyActive = true): Promise<PortalNotification[]> {
  let query = supabase
    .from('portal_notifications')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(50);
  if (onlyActive) {
    query = query.eq('is_active', true);
  }
  const { data, error } = await query;
  if (error) throw error;
  return (data ?? []) as PortalNotification[];
}

export async function sendPortalNotification(input: {
  title: string;
  message: string;
  type: PortalNotification['notification_type'];
  targetRole?: string | null;
  targetUserId?: string | null;
  dueAmount?: number | null;
  dueDate?: string | null;
}) {
  const { data, error } = await supabase.rpc('send_portal_notification', {
    p_title: input.title,
    p_message: input.message,
    p_type: input.type,
    p_target_role: input.targetRole || null,
    p_target_user_id: input.targetUserId || null,
    p_due_amount: input.dueAmount ?? null,
    p_due_date: input.dueDate || null,
  });
  if (error) throw error;
  return data;
}

export async function togglePortalNotification(id: string, isActive: boolean) {
  const { data, error } = await supabase.rpc('toggle_portal_notification', {
    p_id: id,
    p_is_active: isActive,
  });
  if (error) throw error;
  return data;
}

export async function fetchBookingSuccessCaptures(): Promise<ImageCapture[]> {
  const { data, error } = await supabase.rpc('get_booking_success_captures');
  if (error) throw error;
  return (data ?? []) as ImageCapture[];
}

export async function getSignedCaptureUrlsBatch(captureIds: string[]): Promise<Record<string, string>> {
  if (!captureIds.length) return {};
  const body = await invokeEdgeFunction<{ ok: boolean; urls?: Record<string, string> }>(
    'evidence-signed-url',
    { action: 'download_batch', captureIds },
    'Could not load signed gallery URLs',
  );
  return body.urls ?? {};
}

export async function deleteBookingCaptures(captureIds: string[]): Promise<{ deletedCount: number }> {
  if (!captureIds.length) return { deletedCount: 0 };
  const body = await invokeEdgeFunction<{ ok: boolean; deletedCount?: number }>(
    'evidence-signed-url',
    { action: 'delete_captures', captureIds },
    'Failed to delete selected booking images',
  );
  return { deletedCount: Number(body.deletedCount ?? 0) };
}

export async function cleanupBookingCaptures(input: {
  olderThanHours?: number;
  deleteAll?: boolean;
}): Promise<{ deletedCount: number }> {
  const body = await invokeEdgeFunction<{ ok: boolean; deletedCount?: number }>(
    'evidence-signed-url',
    {
      action: 'cleanup_captures',
      olderThanHours: input.olderThanHours,
      deleteAll: Boolean(input.deleteAll),
    },
    'Failed to clean booking images',
  );
  return { deletedCount: Number(body.deletedCount ?? 0) };
}

export async function setBranchUserRate(input: {
  userId: string;
  ratePerKey: number | null;
  currency?: string;
  notes?: string;
}): Promise<{ ok: boolean; rate_per_key: number | null; currency: string }> {
  const { data, error } = await supabase.rpc('set_branch_user_rate', {
    p_user_id: input.userId,
    p_rate_per_key: input.ratePerKey,
    p_currency: input.currency || 'INR',
    p_notes: input.notes || '',
  });
  if (error) throw error;
  return data as { ok: boolean; rate_per_key: number | null; currency: string };
}

export async function fetchUserBillingSummary(userId: string): Promise<BillingSummary> {
  const { data, error } = await supabase.rpc('get_user_billing_summary', {
    p_user_id: userId,
  });
  if (error) throw error;
  return data as BillingSummary;
}

export async function recordUserPayment(input: {
  userId: string;
  amountPaid: number;
  creditKeys?: number | null;
  notes?: string;
}): Promise<{
  ok: boolean;
  amount_paid: number;
  rate_applied: number;
  keys_credited: number;
  new_due_amount: number;
  new_wallet_credit: number;
  new_available_quota: number;
}> {
  const { data, error } = await supabase.rpc('record_user_payment', {
    p_user_id: input.userId,
    p_amount_paid: input.amountPaid,
    p_credit_keys: input.creditKeys ?? null,
    p_notes: input.notes || '',
  });
  if (error) throw error;
  return data as {
    ok: boolean;
    amount_paid: number;
    rate_applied: number;
    keys_credited: number;
    new_due_amount: number;
    new_wallet_credit: number;
    new_available_quota: number;
  };
}

export async function fetchPaymentSettlements(userId?: string): Promise<PaymentSettlement[]> {
  let query = supabase
    .from('payment_settlements')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(50);
  if (userId) query = query.eq('user_id', userId);
  const { data, error } = await query;
  if (error) throw error;
  return (data ?? []) as PaymentSettlement[];
}

export async function cleanupLicenseKeys(
  mode: 'expired_demo' | 'expired_all' | 'old_blocked',
  olderThanDays = 0,
): Promise<{ ok: boolean; deleted_count: number; mode: string; older_than_days: number }> {
  const { data, error } = await supabase.rpc('cleanup_license_keys', {
    p_mode: mode,
    p_older_than_days: olderThanDays,
  });
  if (error) throw error;
  return data as { ok: boolean; deleted_count: number; mode: string; older_than_days: number };
}

export async function fetchPortalInstallerLinks(): Promise<InstallerLinks> {
  const { data, error } = await supabase.rpc('get_portal_installer_links');
  if (error) throw error;
  const obj = (data ?? {}) as Partial<InstallerLinks>;
  return {
    download_setup_url: typeof obj.download_setup_url === 'string' ? obj.download_setup_url : '',
    update_setup_url: typeof obj.update_setup_url === 'string' ? obj.update_setup_url : '',
    raw_download_setup_url: typeof obj.raw_download_setup_url === 'string' ? obj.raw_download_setup_url : '',
  };
}

export async function savePortalInstallerLinks(
  downloadSetupUrl: string,
  updateSetupUrl: string,
): Promise<{ ok: boolean; download_setup_url: string; update_setup_url: string }> {
  const { data, error } = await supabase.rpc('set_portal_installer_links', {
    p_download_setup_url: downloadSetupUrl.trim(),
    p_update_setup_url: updateSetupUrl.trim(),
  });
  if (error) throw error;
  return data as { ok: boolean; download_setup_url: string; update_setup_url: string };
}

export async function fetchDemoGeneratorConfig(): Promise<DemoGeneratorConfig> {
  const { data, error } = await supabase.rpc('get_demo_generator_config');
  if (error) throw error;
  const obj = (data ?? {}) as Partial<DemoGeneratorConfig>;
  return {
    enabled: Boolean(obj.enabled),
    roles: {
      admin: Boolean(obj.roles?.admin),
      super_seller: Boolean(obj.roles?.super_seller),
      seller: Boolean(obj.roles?.seller),
    },
  };
}

export async function setDemoGeneratorRoles(
  admin: boolean,
  superSeller: boolean,
  seller: boolean,
): Promise<{ ok: boolean; roles: DemoGeneratorRoles }> {
  const { data, error } = await supabase.rpc('set_demo_generator_roles', {
    p_admin: admin,
    p_super_seller: superSeller,
    p_seller: seller,
  });
  if (error) throw error;
  return data as { ok: boolean; roles: DemoGeneratorRoles };
}

export async function saveDemoSuccessImage(input: {
  fromCode: string;
  toCode: string;
  trainNo: string;
  travelClass: string;
  quota: string;
  irctcUserId: string;
  bookedTime: string;
  pnrMasked: string;
  imageDataUrl: string;
}): Promise<DemoSuccessImage> {
  const { data, error } = await supabase.rpc('save_demo_success_image', {
    p_from_code: input.fromCode,
    p_to_code: input.toCode,
    p_train_no: input.trainNo,
    p_travel_class: input.travelClass,
    p_quota: input.quota,
    p_irctc_user_id: input.irctcUserId,
    p_booked_time: input.bookedTime,
    p_pnr_masked: input.pnrMasked,
    p_image_data_url: input.imageDataUrl,
  });
  if (error) throw error;
  return data as DemoSuccessImage;
}

export async function listDemoSuccessImages(): Promise<DemoSuccessImage[]> {
  const { data, error } = await supabase.rpc('list_demo_success_images');
  if (error) throw error;
  return (data ?? []) as DemoSuccessImage[];
}

export async function deleteDemoSuccessImages(ids: string[]): Promise<{ ok: boolean; deleted_count: number }> {
  const { data, error } = await supabase.rpc('delete_demo_success_images', {
    p_ids: ids,
  });
  if (error) throw error;
  return data as { ok: boolean; deleted_count: number };
}

export async function fetchSuccessCardSettings(): Promise<Partial<SuccessCardSettings> | null> {
  const { data, error } = await supabase
    .from('system_settings')
    .select('value')
    .eq('key', 'success_card_settings')
    .maybeSingle();
  if (error) throw error;
  if (!data || !data.value || typeof data.value !== 'object') return null;
  return data.value as Partial<SuccessCardSettings>;
}

export async function saveSuccessCardSettings(settings: SuccessCardSettings): Promise<void> {
  await updateSystemSetting('success_card_settings', settings);
}

function isMissingRelationOrRpc(err: unknown): boolean {
  const msg = String((err as { message?: string; code?: string })?.message || '').toLowerCase();
  const code = String((err as { code?: string })?.code || '');
  return (
    code === '42P01' ||
    code === '42883' ||
    code === 'PGRST205' ||
    code === 'PGRST202' ||
    msg.includes('does not exist') ||
    msg.includes('could not find the table') ||
    msg.includes('could not find the function')
  );
}

export async function fetchFinancialTransactions(
  fallbackSettlements: PaymentSettlement[] = [],
  membersMap?: Map<string, { role: string; parent_id: string | null }>,
): Promise<{ rows: FinancialTransaction[]; ledgerMigrated: boolean }> {
  const { data, error } = await supabase
    .from('financial_transactions')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(500);

  if (!error) {
    return { rows: (data ?? []) as FinancialTransaction[], ledgerMigrated: true };
  }
  if (!isMissingRelationOrRpc(error)) {
    throw error;
  }

  // Fallback mapping from existing payment_settlements until 202612300001 migration is applied
  const mapped: FinancialTransaction[] = fallbackSettlements.map((s, idx) => {
    const senderInfo = membersMap?.get(s.user_id);
    const recvId = s.recorded_by || senderInfo?.parent_id || s.user_id;
    const recvInfo = membersMap?.get(recvId);
    const dt = new Date(s.created_at);
    const pad = (n: number) => String(n).padStart(2, '0');
    return {
      id: String(s.id),
      txn_code: `INV-${String(idx + 1).padStart(4, '0')}`,
      paid_by: s.user_id,
      received_by: recvId,
      sender_role: senderInfo?.role || 'seller',
      receiver_role: recvInfo?.role || 'owner',
      amount: Number(s.amount_paid || 0),
      payment_method: 'Other',
      reference_utr: '',
      notes: s.notes || '',
      status: 'completed',
      txn_type: 'payment',
      reversed_tx_id: null,
      idempotency_key: null,
      legacy_settlement_id: String(s.id),
      payment_date: `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}`,
      payment_time: `${pad(dt.getHours())}:${pad(dt.getMinutes())}:${pad(dt.getSeconds())}`,
      created_by: s.recorded_by,
      created_at: s.created_at,
      updated_at: s.created_at,
    };
  });
  return { rows: mapped, ledgerMigrated: false };
}

export async function recordFinancialTransaction(input: {
  paidBy: string;
  receivedBy: string;
  amount: number;
  paymentMethod: FinancialPaymentMethod;
  referenceUtr?: string;
  notes?: string;
  status?: 'pending' | 'completed';
  paymentDate?: string;
  paymentTime?: string;
  idempotencyKey?: string;
}): Promise<{ ok: boolean; duplicate_prevented?: boolean; transaction?: FinancialTransaction; fallbackUsed?: boolean }> {
  const { data, error } = await supabase.rpc('record_financial_transaction', {
    p_paid_by: input.paidBy,
    p_received_by: input.receivedBy,
    p_amount: input.amount,
    p_payment_method: input.paymentMethod,
    p_reference_utr: input.referenceUtr ?? '',
    p_notes: input.notes ?? '',
    p_status: input.status ?? 'completed',
    p_payment_date: input.paymentDate || null,
    p_payment_time: input.paymentTime || null,
    p_idempotency_key: input.idempotencyKey || null,
  });

  if (!error) {
    return data as { ok: boolean; duplicate_prevented?: boolean; transaction?: FinancialTransaction };
  }
  if (!isMissingRelationOrRpc(error)) {
    throw error;
  }

  // Fallback to existing record_user_payment RPC if migration hasn't been applied yet (only for completed receiver-recorded payments)
  if (input.status === 'pending') {
    throw new Error('Pending payment requests require applying migration 202612300001_tatkal_pro_financial_ledger.sql in Supabase.');
  }
  const refTag = input.referenceUtr?.trim() ? ` [Ref: ${input.referenceUtr.trim()}]` : '';
  const combinedNotes = `${input.paymentMethod}${refTag}${input.notes?.trim() ? ` — ${input.notes.trim()}` : ''}`;
  await recordUserPayment({
    userId: input.paidBy,
    amountPaid: input.amount,
    creditKeys: 0,
    notes: combinedNotes,
  });
  return { ok: true, fallbackUsed: true };
}

export async function updateFinancialTransactionStatus(
  txId: string,
  newStatus: Extract<FinancialTxStatus, 'completed' | 'rejected' | 'cancelled'>,
  reason = '',
): Promise<{ ok: boolean; id: string; status: string }> {
  const { data, error } = await supabase.rpc('update_financial_transaction_status', {
    p_tx_id: txId,
    p_new_status: newStatus,
    p_reason: reason,
  });
  if (error) throw error;
  return data as { ok: boolean; id: string; status: string };
}

export async function reverseFinancialTransaction(
  txId: string,
  reason: string,
): Promise<{ ok: boolean; reversed_id: string }> {
  const { data, error } = await supabase.rpc('reverse_financial_transaction', {
    p_tx_id: txId,
    p_reason: reason,
  });
  if (error) throw error;
  return data as { ok: boolean; reversed_id: string };
}

export async function fetchFinancialAuditLogs(txId?: string): Promise<FinancialAuditLog[]> {
  let query = supabase
    .from('financial_audit_logs')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(100);
  if (txId) query = query.eq('transaction_id', txId);
  const { data, error } = await query;
  if (error) {
    if (isMissingRelationOrRpc(error)) return [];
    throw error;
  }
  return (data ?? []) as FinancialAuditLog[];
}

export async function fetchCollectionFollowups(accountId?: string): Promise<CollectionFollowup[]> {
  let query = supabase
    .from('collection_followups')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(200);
  if (accountId) query = query.eq('account_id', accountId);
  const { data, error } = await query;
  if (error) {
    if (isMissingRelationOrRpc(error)) return [];
    throw error;
  }
  return (data ?? []) as CollectionFollowup[];
}

export async function saveCollectionFollowup(
  accountId: string,
  note: string,
  nextDate?: string,
): Promise<{ ok: boolean; followup: CollectionFollowup }> {
  const { data, error } = await supabase.rpc('save_collection_followup', {
    p_account_id: accountId,
    p_note: note,
    p_next_date: nextDate || null,
  });
  if (error) throw error;
  return data as { ok: boolean; followup: CollectionFollowup };
}
