export type AppRole = 'owner' | 'admin' | 'master' | 'super_seller' | 'seller';
export type LicenseStatus = 'draft' | 'published' | 'active' | 'expired' | 'revoked' | 'blocked';

export interface Profile {
  id: string;
  email: string;
  full_name: string;
  role: AppRole;
  parent_id: string | null;
  is_active: boolean;
  blocked_reason?: string | null;
  cascade_blocked_by?: string | null;
  created_at: string;
  updated_at: string;
}

export interface QuotaAccount {
  user_id: string;
  quota_limit: number;
  consumed: number;
  updated_at: string;
}

export interface LicenseKey {
  id: string;
  key_prefix: string;
  full_key?: string | null;
  key_name?: string | null;
  created_by: string;
  assigned_to: string;
  status: LicenseStatus;
  duration_days: number;
  starts_on_activation: boolean;
  published_at: string | null;
  activated_at: string | null;
  expires_at: string | null;
  hwid_hash: string | null;
  device_name: string | null;
  max_devices: number;
  activation_count: number;
  revoked_at: string | null;
  revoked_reason: string | null;
  blocked_by_user_id?: string | null;
  blocked_by_role?: AppRole | null;
  blocked_at?: string | null;
  is_demo?: boolean;
  demo_batch_id?: string | null;
  metadata: Record<string, unknown>;
  created_at: string;
  updated_at: string;
}

export interface KeyLog {
  id: number;
  license_id: string | null;
  actor_id: string | null;
  event_type: string;
  details: Record<string, unknown>;
  ip_address: string | null;
  device_name: string | null;
  created_at: string;
}

export interface ImageCapture {
  id: string;
  license_id: string;
  uploaded_by: string | null;
  storage_path: string;
  file_name: string;
  content_type: string;
  file_size: number;
  capture_type:
    | 'booking_success'
    | 'verification_screenshot'
    | 'activation_evidence'
    | 'failure_evidence'
    | 'device_record'
    | 'note_attachment';
  notes: string | null;
  created_at: string;
}

export interface AppRelease {
  id: string;
  version: string;
  release_channel: 'stable' | 'beta' | 'canary';
  download_url: string;
  file_name: string;
  file_size: number | null;
  sha256: string;
  release_notes: string;
  is_latest: boolean;
  is_mandatory: boolean;
  is_published: boolean;
  min_supported_version: string | null;
  published_at: string | null;
  created_at?: string;
}

export interface BillingSummary {
  rate_per_key: number | null;
  initial_balance: number;
  total_paid: number;
  billable_keys_used: number;
  demo_keys_used: number;
  gross_usage_amount: number;
  due_amount: number;
  due_keys: number;
  wallet_credit_remaining: number;
}

export interface PaymentSettlement {
  id: number;
  user_id: string;
  recorded_by: string | null;
  amount_paid: number;
  rate_applied: number;
  keys_credited: number;
  previous_due_amount: number;
  notes: string;
  created_at: string;
}

export interface MemberBreakdown {
  id: string;
  email: string;
  full_name: string;
  role: AppRole;
  parent_id: string | null;
  is_active: boolean;
  blocked_reason?: string | null;
  cascade_blocked_by?: string | null;
  blocked_by_role?: AppRole | null;
  created_at: string;
  quota_limit: number;
  consumed: number;
  allocated_out?: number;
  available_quota: number;
  initial_balance?: number;
  total_paid?: number;
  keys_generated: number;
  keys_assigned: number;
  active_keys: number;
  billing?: BillingSummary;
}

export interface BranchAnalytics {
  root_id: string;
  billing?: BillingSummary;
  users: {
    total: number;
    active: number;
    admin: number;
    master: number;
    super_seller: number;
    seller: number;
  };
  quota: {
    quota_limit: number;
    consumed: number;
    child_allocated: number;
    available: number;
  } | null;
  licenses: {
    total: number;
    draft: number;
    published: number;
    active: number;
    expired: number;
    revoked: number;
    blocked: number;
    total_activations: number;
  };
  verification_failures: number;
  member_breakdown: MemberBreakdown[];
  recent_activity?: Array<{
    id: number;
    license_id: string | null;
    key_prefix: string | null;
    key_name?: string | null;
    actor_id: string | null;
    actor_email: string | null;
    actor_role?: AppRole | null;
    event_type: string;
    device_name: string | null;
    details: Record<string, unknown>;
    created_at: string;
  }>;
}

export interface RolePaymentRate {
  target_role: Exclude<AppRole, 'owner'>;
  rate_per_key: number | null;
  currency: string;
  billing_cycle: 'per_key' | 'monthly' | 'custom';
  notes: string;
  updated_at: string;
}

export interface UserPaymentRate {
  user_id: string;
  rate_per_key: number | null;
  currency: string;
  billing_cycle: 'per_key' | 'monthly' | 'custom';
  notes: string;
  updated_at: string;
}

export interface PortalRulesConfig {
  allowExtendedDuration: boolean;
  maxDownlineDurationDays: number;
  demoKeysEnabled: boolean;
  demoKeyDurationDays: number;
  allowSellerDeviceReset: boolean;
  promoOfferEnabled: boolean;
  promoOfferBuyCount: number;
  promoOfferFreeCount: number;
  loginDemoCreateEnabled: boolean;
}

export interface LoginPublicConfig {
  login_demo_create_enabled: boolean;
  demo_key_duration_days: number;
}

export interface SellerBonusStatus {
  eligible: boolean;
  offer_enabled: boolean;
  buy_count: number;
  free_count: number;
  sold_count: number;
  earned_free_total: number;
  claimed_free_total: number;
  claimable_free_keys: number;
  keys_to_next_bonus: number;
}

export interface SupportLinks {
  telegram: string;
  whatsapp: string;
}

export interface InstallerLinks {
  download_setup_url: string;
  update_setup_url: string;
  raw_download_setup_url?: string;
}

export interface PortalNotification {
  id: string;
  title: string;
  message: string;
  notification_type: 'due_reminder' | 'rate_update' | 'alert' | 'announcement';
  target_role: Exclude<AppRole, 'owner'> | null;
  target_user_id: string | null;
  due_amount: number | null;
  due_date: string | null;
  is_active: boolean;
  created_at: string;
}

export interface OwnerAnalytics {
  users: {
    total: number;
    active: number;
    owner: number;
    admin: number;
    master: number;
    super_seller: number;
    seller: number;
  };
  licenses: {
    total: number;
    draft: number;
    published: number;
    active: number;
    expired: number;
    revoked: number;
    blocked: number;
    total_activations: number;
  };
  verification_failures: number;
  verification_successes: number;
  breakdown_by_role: Array<{
    role: AppRole;
    keys_generated: number;
    active_keys: number;
    published_keys: number;
    draft_keys: number;
  }>;
  breakdown_by_user: MemberBreakdown[];
  recent_activity: Array<{
    id: number;
    license_id: string | null;
    key_prefix: string | null;
    actor_id: string | null;
    actor_email: string | null;
    event_type: string;
    device_name: string | null;
    details: Record<string, unknown>;
    created_at: string;
  }>;
}

export const ROLE_ROUTE_MAP: Record<AppRole, string> = {
  owner: '/owner',
  admin: '/admin',
  master: '/master',
  super_seller: '/super-seller',
  seller: '/seller',
};

export const ROLE_LABEL_MAP: Record<AppRole, string> = {
  owner: 'Owner',
  admin: 'Admin',
  master: 'Master',
  super_seller: 'Super Seller',
  seller: 'Seller',
};

export const CHILD_ROLE_MAP: Record<AppRole, AppRole | null> = {
  owner: 'admin',
  admin: 'master',
  master: 'super_seller',
  super_seller: 'seller',
  seller: null,
};

export const INTERNAL_AUTH_DOMAIN = 'humerapro.local';

export function usernameToAuthEmail(raw: string): string {
  const cleaned = raw.trim().toLowerCase();
  if (!cleaned) return '';
  if (cleaned.includes('@')) return cleaned;
  return `${cleaned}@${INTERNAL_AUTH_DOMAIN}`;
}

export function formatUsername(emailOrUsername: string | null | undefined): string {
  const val = String(emailOrUsername ?? '').trim();
  if (!val) return '';
  return val.replace(/@humerapro\.local$/i, '');
}

/**
 * Returns the strict 1:1 Set of member IDs in rootId's subtree (inclusive).
 */
export function getSubtreeMemberIds(rootId: string, members: MemberBreakdown[]): Set<string> {
  const byParent = new Map<string, string[]>();
  for (const m of members) {
    if (!m.parent_id) continue;
    const arr = byParent.get(m.parent_id) ?? [];
    arr.push(m.id);
    byParent.set(m.parent_id, arr);
  }
  const visited = new Set<string>([rootId]);
  const queue: string[] = [rootId];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    for (const childId of byParent.get(cur) ?? []) {
      if (!visited.has(childId)) {
        visited.add(childId);
        queue.push(childId);
      }
    }
  }
  return visited;
}

/**
 * Resolves immediate parent and root Admin labels cleanly for any member.
 */
export function getUplineChainInfo(
  member: MemberBreakdown,
  memberMap: Map<string, MemberBreakdown>,
): { parentLabel: string; adminLabel: string; adminId: string | null } {
  const parent = member.parent_id ? memberMap.get(member.parent_id) : undefined;
  const parentLabel = parent ? formatUsername(parent.email) : '—';
  let adminLabel = '—';
  let adminId: string | null = null;
  let cur: MemberBreakdown | undefined = member;
  for (let i = 0; i < 8 && cur; i++) {
    if (cur.role === 'admin') {
      adminLabel = formatUsername(cur.email);
      adminId = cur.id;
      break;
    }
    cur = cur.parent_id ? memberMap.get(cur.parent_id) : undefined;
  }
  return { parentLabel, adminLabel, adminId };
}

export interface DemoGeneratorRoles {
  admin: boolean;
  super_seller: boolean;
  seller: boolean;
}

export interface DemoGeneratorConfig {
  enabled: boolean;
  roles: DemoGeneratorRoles;
}

export interface DemoSuccessImage {
  id: string;
  created_by: string;
  from_code: string;
  to_code: string;
  train_no: string;
  travel_class: string;
  quota: string;
  irctc_user_id: string;
  booked_time: string;
  pnr_masked: string;
  image_data_url: string;
  created_at: string;
}

export type SuccessCardThemeId =
  | 'electric-blue'
  | 'midnight-gold'
  | 'rose-pink'
  | 'fresh-green'
  | 'neon-violet'
  | 'sunset-orange'
  | 'ocean-teal'
  | 'soft-lavender'
  | 'sky-blue'
  | 'mint-aqua';

export type SuccessCardThemeMode = 'fixed' | 'sequential' | 'random';

export interface SuccessCardSettings {
  themeMode: SuccessCardThemeMode;
  fixedThemeId: SuccessCardThemeId;
  selectedThemeIds?: SuccessCardThemeId[];
  cardWidth: number;
  padding: number;
  fontSize: number;
  borderRadius: number;
  shadowStrength: number;
  headerBg: string;
  successStripBg: string;
  footerBg: string;
  autoHideUserId: boolean;
  hiddenUserIdLabel: string;
  showHiddenUserIdRow: boolean;
  maskPnr: boolean;
  showRouteRow: boolean;
  showPaymentRow: boolean;
  showTagsRow: boolean;
  showFooterRow: boolean;
  animationEnabled: boolean;
  notificationDurationSec: number;
}

export type FinancialPaymentMethod = 'Cash' | 'UPI' | 'Other';
export type FinancialTxStatus = 'pending' | 'completed' | 'rejected' | 'cancelled' | 'reversed';
export type FinancialTxType = 'payment' | 'reversal' | 'adjustment';

export interface FinancialTransaction {
  id: string;
  txn_code: string;
  paid_by: string;
  received_by: string;
  sender_role: string;
  receiver_role: string;
  amount: number;
  payment_method: FinancialPaymentMethod;
  reference_utr: string;
  notes: string;
  status: FinancialTxStatus;
  txn_type: FinancialTxType;
  reversed_tx_id: string | null;
  idempotency_key: string | null;
  legacy_settlement_id: string | null;
  payment_date: string;
  payment_time: string;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface FinancialAuditLog {
  id: number;
  transaction_id: string;
  action: string;
  changed_by: string | null;
  reason: string;
  old_value: Record<string, unknown> | null;
  new_value: Record<string, unknown> | null;
  created_at: string;
}

export interface CollectionFollowup {
  id: string;
  account_id: string;
  created_by: string | null;
  follow_up_note: string;
  next_follow_up_date: string | null;
  created_at: string;
}
