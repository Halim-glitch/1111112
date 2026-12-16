import { supabase } from './supabase';
import type {
  AppRelease,
  BranchAnalytics,
  ImageCapture,
  KeyLog,
  LicenseKey,
  OwnerAnalytics,
  PortalNotification,
  Profile,
  RolePaymentRate,
} from './types';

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

export async function provisionDownlineUser(input: {
  username?: string;
  email?: string;
  password: string;
  fullName: string;
  initialQuota: number;
}) {
  const { data: sess } = await supabase.auth.getSession();
  const token = sess.session?.access_token;
  if (!token) throw new Error('Not authenticated');

  const url = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/provision-downline-user`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      apikey: import.meta.env.VITE_SUPABASE_ANON_KEY as string,
    },
    body: JSON.stringify(input),
  });
  const body = await res.json();
  if (!res.ok || !body.ok) {
    throw new Error(body.error || 'Failed to provision user');
  }
  return body.user;
}

export async function resetDownlinePassword(targetUserId: string, newPassword: string) {
  const { data: sess } = await supabase.auth.getSession();
  const token = sess.session?.access_token;
  if (!token) throw new Error('Not authenticated');

  const url = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/reset-downline-password`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      apikey: import.meta.env.VITE_SUPABASE_ANON_KEY as string,
    },
    body: JSON.stringify({ targetUserId, newPassword }),
  });
  const body = await res.json();
  if (!res.ok || !body.ok) {
    throw new Error(body.error || 'Failed to reset user password');
  }
  return body;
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

export async function checkKeyNameAvailable(keyName: string): Promise<{
  available: boolean;
  clean_name: string;
  reason?: string;
}> {
  const { data, error } = await supabase.rpc('check_license_key_name_available', {
    p_key_name: keyName,
  });
  if (error) throw error;
  return data as { available: boolean; clean_name: string; reason?: string };
}

export async function generateLicenseKey(input: {
  durationDays: number;
  assignedTo?: string | null;
  startsOnActivation?: boolean;
  maxDevices?: number;
  keyName?: string | null;
}) {
  const { data, error } = await supabase.rpc('generate_license_key', {
    p_duration_days: input.durationDays,
    p_assigned_to: input.assignedTo ?? null,
    p_starts_on_activation: input.startsOnActivation ?? true,
    p_max_devices: input.maxDevices ?? 1,
    p_metadata: {},
    p_key_name: input.keyName?.trim() || null,
  });
  if (error) throw error;
  return data as {
    id: string;
    license_key: string;
    key_prefix: string;
    key_name?: string | null;
    status: string;
    duration_days: number;
    starts_on_activation: boolean;
    assigned_to: string;
    remaining_quota: number;
  };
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
  const { data, error } = await supabase
    .from('image_captures')
    .select('*')
    .eq('license_id', licenseId)
    .order('created_at', { ascending: false });
  if (error) throw error;
  return (data ?? []) as ImageCapture[];
}

export async function uploadLicenseEvidence(input: {
  licenseId: string;
  file: File;
  captureType: ImageCapture['capture_type'];
  notes?: string;
}) {
  const { data: sess } = await supabase.auth.getSession();
  const token = sess.session?.access_token;
  if (!token) throw new Error('Not authenticated');

  const url = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/evidence-signed-url`;
  const signRes = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      apikey: import.meta.env.VITE_SUPABASE_ANON_KEY as string,
    },
    body: JSON.stringify({
      action: 'upload',
      licenseId: input.licenseId,
      fileName: input.file.name,
      contentType: input.file.type || 'application/octet-stream',
      fileSize: input.file.size,
      captureType: input.captureType,
    }),
  });
  const signBody = await signRes.json();
  if (!signRes.ok || !signBody.ok) {
    throw new Error(signBody.error || 'Failed to get signed upload URL');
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
  const { data: sess } = await supabase.auth.getSession();
  const token = sess.session?.access_token;
  if (!token) throw new Error('Not authenticated');

  const url = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/evidence-signed-url`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      apikey: import.meta.env.VITE_SUPABASE_ANON_KEY as string,
    },
    body: JSON.stringify({
      action: 'download',
      licenseId,
      captureId,
    }),
  });
  const body = await res.json();
  if (!res.ok || !body.ok || !body.signedUrl) {
    throw new Error(body.error || 'Failed to generate signed URL');
  }
  return body.signedUrl as string;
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
  fileSize: number | null;
  sha256: string;
  releaseNotes: string;
  isLatest: boolean;
  isMandatory: boolean;
  isPublished: boolean;
  minSupportedVersion: string | null;
}) {
  const { data, error } = await supabase.rpc('publish_app_release', {
    p_version: input.version,
    p_release_channel: input.releaseChannel,
    p_download_url: input.downloadUrl,
    p_file_name: input.fileName,
    p_file_size: input.fileSize,
    p_sha256: input.sha256,
    p_release_notes: input.releaseNotes,
    p_is_latest: input.isLatest,
    p_is_mandatory: input.isMandatory,
    p_is_published: input.isPublished,
    p_min_supported_version: input.minSupportedVersion,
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

export async function fetchRolePaymentRates(): Promise<RolePaymentRate[]> {
  const { data, error } = await supabase
    .from('role_payment_rates')
    .select('*')
    .order('target_role');
  if (error) throw error;
  return (data ?? []) as RolePaymentRate[];
}

export async function saveRolePaymentRates(
  rates: Array<{
    target_role: string;
    rate_per_key: number;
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
  const { data, error } = await supabase
    .from('image_captures')
    .select('*')
    .eq('capture_type', 'booking_success')
    .order('created_at', { ascending: false })
    .limit(60);
  if (error) throw error;
  return (data ?? []) as ImageCapture[];
}

export async function getSignedCaptureUrlsBatch(captureIds: string[]): Promise<Record<string, string>> {
  if (!captureIds.length) return {};
  const { data: sess } = await supabase.auth.getSession();
  const token = sess.session?.access_token;
  if (!token) throw new Error('Not authenticated');

  const url = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/evidence-signed-url`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      apikey: import.meta.env.VITE_SUPABASE_ANON_KEY as string,
    },
    body: JSON.stringify({
      action: 'download_batch',
      captureIds,
    }),
  });
  const body = await res.json();
  if (!res.ok || !body.ok) {
    throw new Error(body.error || 'Could not load signed gallery URLs');
  }
  return (body.urls ?? {}) as Record<string, string>;
}
