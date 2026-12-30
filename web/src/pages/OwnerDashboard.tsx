import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Bell,
  FileText,
  Gift,
  GitBranch,
  Image as ImageIcon,
  IndianRupee,
  KeyRound,
  LayoutDashboard,
  Link2,
  Megaphone,
  PackageCheck,
  Palette,
  Search,
  Settings,
  ShieldAlert,
  Sliders,
  Sparkles,
  Trash2,
  Unlock,
  UserPlus,
  Users,
  Wallet,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import {
  adjustOwnerQuota,
  deleteAppRelease,
  deleteLicenseKey,
  fetchAccessibleLicenses,
  fetchAllReleases,
  fetchAuditLogs,
  fetchKeyLogs,
  fetchOwnerAnalytics,
  fetchPaymentSettlements,
  fetchQuotaLogs,
  fetchSystemSettings,
  ownerBulkUpdateUsers,
  publishAppRelease,
  savePortalInstallerLinks,
  toggleUserActive,
  updateSystemSetting,
} from '../lib/api';
import {
  formatUsername,
  getSubtreeMemberIds,
  getUplineChainInfo,
  type AppRelease,
  type KeyLog,
  type LicenseKey,
  type MemberBreakdown,
  type OwnerAnalytics,
  type PaymentSettlement,
  ROLE_LABEL_MAP,
} from '../lib/types';
import { DashboardShell, type NavItem } from '../components/DashboardShell';
import {
  loadOwnerBranding,
  OWNER_BRANDING_STORAGE_KEY,
  type OwnerBrandingConfig,
} from '../components/BrandLogo';
import { HierarchyTree } from '../components/HierarchyTree';
import { UnifiedAccountModal } from '../components/UnifiedAccountModal';
import { FinancialManagementPanel } from '../components/FinancialManagementPanel';
import { QuotaModal } from '../components/QuotaModal';
import { ResetChildPasswordModal } from '../components/ResetChildPasswordModal';
import { LicenseManagementPanel } from '../components/LicenseManagementPanel';
import { BookingSuccessGallery } from '../components/BookingSuccessGallery';
import { DemoSuccessGenerator } from '../components/DemoSuccessGenerator';
import { SuccessCardDesigner } from '../components/SuccessCardDesigner';
import { TicketPanelDesigner } from '../components/TicketPanelDesigner';
import { OwnerBroadcastsPanel } from '../components/OwnerBroadcastsPanel';
import { BlockUserModal } from '../components/BlockUserModal';
import { BillingSettlementModal } from '../components/BillingSettlementModal';
import { ReasonModal } from '../components/ReasonModal';
import { AdminInspectorView } from '../components/AdminInspectorView';
import { CustomersEndUsersTable } from '../components/CustomersEndUsersTable';
import { CascadeDeleteModal } from '../components/CascadeDeleteModal';

type OwnerDirectoryTab = 'admin' | 'master' | 'super_seller' | 'seller' | 'customers';

export function OwnerDashboard() {
  const { profile } = useAuth();
  const [activeTab, setActiveTab] = useState('overview');
  const [analytics, setAnalytics] = useState<OwnerAnalytics | null>(null);
  const [licenses, setLicenses] = useState<LicenseKey[]>([]);
  const [releases, setReleases] = useState<AppRelease[]>([]);
  const [keyLogs, setKeyLogs] = useState<KeyLog[]>([]);
  const [auditLogs, setAuditLogs] = useState<Awaited<ReturnType<typeof fetchAuditLogs>>>([]);
  const [quotaLogs, setQuotaLogs] = useState<Awaited<ReturnType<typeof fetchQuotaLogs>>>([]);
  const [settlements, setSettlements] = useState<PaymentSettlement[]>([]);
  const [settings, setSettings] = useState<Array<{ key: string; value: unknown; description: string; updated_at: string }>>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [globalSearch, setGlobalSearch] = useState('');
  const [showCreateAdmin, setShowCreateAdmin] = useState(false);
  const [createDefaultRole, setCreateDefaultRole] = useState<'admin' | 'master' | 'super_seller' | 'seller'>('admin');
  const [finRoleFilter, setFinRoleFilter] = useState<'all' | 'admin' | 'master' | 'super_seller' | 'seller'>('all');
  const [finStatusFilter, setFinStatusFilter] = useState<'all' | 'due' | 'settled'>('all');
  const [finDateFilter, setFinDateFilter] = useState<'all' | 'today' | '7d' | '30d'>('all');
  const [finSearch, setFinSearch] = useState('');
  const [quotaTarget, setQuotaTarget] = useState<MemberBreakdown | null>(null);
  const [passwordTarget, setPasswordTarget] = useState<MemberBreakdown | null>(null);
  const [blockTarget, setBlockTarget] = useState<MemberBreakdown | null>(null);
  const [billingTarget, setBillingTarget] = useState<MemberBreakdown | null>(null);
  const [cascadeDeleteTarget, setCascadeDeleteTarget] = useState<MemberBreakdown | null>(null);
  const [deleteCustomerKeyTarget, setDeleteCustomerKeyTarget] = useState<LicenseKey | null>(null);
  const [selectedUserIds, setSelectedUserIds] = useState<Set<string>>(new Set());
  const [bulkUserBlockModal, setBulkUserBlockModal] = useState(false);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [ownerPoolInput, setOwnerPoolInput] = useState('');
  const [directoryTab, setDirectoryTab] = useState<OwnerDirectoryTab>('admin');
  const [directorySearch, setDirectorySearch] = useState('');
  const [inspectedAdminId, setInspectedAdminId] = useState<string | null>(null);

  // Release form (URL-only simplified releaser)
  const [relVersion, setRelVersion] = useState('');
  const [relChannel, setRelChannel] = useState<'stable' | 'beta' | 'canary'>('stable');
  const [relUrl, setRelUrl] = useState('');
  const [relNotes, setRelNotes] = useState('');
  const [relLatest, setRelLatest] = useState(true);
  const [relMandatory, setRelMandatory] = useState(false);
  const [relPublished, setRelPublished] = useState(true);
  const [deletingReleaseId, setDeletingReleaseId] = useState<string | null>(null);

  // Settings form
  const [licenseFormat, setLicenseFormat] = useState('HUMERA-XXXXXXXX-XXXXXXXX-XXXXXXXX-XXXXXXXX');
  const [offlineGraceHours, setOfflineGraceHours] = useState(0);
  const [allowSellerReset, setAllowSellerReset] = useState(false);
  const [desktopNewsObj, setDesktopNewsObj] = useState<{ date?: string; items?: unknown[] }>({ date: '', items: [] });
  const [downloadSetupUrl, setDownloadSetupUrl] = useState('');
  const [updateSetupUrl, setUpdateSetupUrl] = useState('');
  const [savingInstallerLinks, setSavingInstallerLinks] = useState(false);

  // UI-only License Key Display Format builder (localStorage only; never alters backend validation)
  const [uiKeyFormat, setUiKeyFormat] = useState<{
    preset: 'XXXX-XXXX-XXXX-XXXX' | 'TATKAL-XXXX-XXXX-XXXX' | 'PREFIX-****-XXXX' | 'XXXX:XXXX:XXXX:XXXX';
    prefix: string;
    separator: '-' | ' ' | ':';
    groupSize: number;
    uppercase: boolean;
    masked: boolean;
    revealPreview: boolean;
  }>(() => {
    try {
      const raw = localStorage.getItem('tatkal_ui_key_format_v1');
      if (raw) return { revealPreview: false, ...JSON.parse(raw) };
    } catch {
      // ignore storage errors
    }
    return {
      preset: 'TATKAL-XXXX-XXXX-XXXX',
      prefix: 'TATKAL',
      separator: '-',
      groupSize: 4,
      uppercase: true,
      masked: false,
      revealPreview: false,
    };
  });
  const [uiKeyFormatSavedMsg, setUiKeyFormatSavedMsg] = useState<string | null>(null);
  const [ownerBranding, setOwnerBranding] = useState<OwnerBrandingConfig>(loadOwnerBranding);
  const [brandingMsg, setBrandingMsg] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [ownerStats, licList, relList, kl, al, ql, cfg, settleList] = await Promise.all([
        fetchOwnerAnalytics(),
        fetchAccessibleLicenses(),
        fetchAllReleases(),
        fetchKeyLogs(),
        fetchAuditLogs(),
        fetchQuotaLogs(),
        fetchSystemSettings(),
        fetchPaymentSettlements().catch(() => [] as PaymentSettlement[]),
      ]);
      setAnalytics(ownerStats);
      setLicenses(licList);
      setReleases(relList);
      setKeyLogs(kl);
      setAuditLogs(al);
      setQuotaLogs(ql);
      setSettings(cfg);
      setSettlements(settleList);

      const ownerRow = ownerStats.breakdown_by_user.find((u) => u.role === 'owner');
      if (ownerRow) setOwnerPoolInput(String(ownerRow.quota_limit));

      const fmt = cfg.find((s) => s.key === 'license_format')?.value;
      if (typeof fmt === 'string') setLicenseFormat(fmt);
      const grace = cfg.find((s) => s.key === 'offline_grace_hours')?.value;
      if (grace !== undefined) setOfflineGraceHours(Number(grace) || 0);
      const sellerReset = cfg.find((s) => s.key === 'allow_seller_device_reset')?.value;
      setAllowSellerReset(Boolean(sellerReset));
      const news = cfg.find((s) => s.key === 'desktop_news')?.value;
      if (news && typeof news === 'object') {
        setDesktopNewsObj(news as { date?: string; items?: unknown[] });
      }
      const dlSetup = cfg.find((s) => s.key === 'download_setup_url')?.value;
      setDownloadSetupUrl(typeof dlSetup === 'string' ? dlSetup : '');
      const upSetup = cfg.find((s) => s.key === 'update_setup_url')?.value;
      setUpdateSetupUrl(typeof upSetup === 'string' ? upSetup : '');
    } catch (err) {
      setError((err as Error).message || 'Failed to load Owner console.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const members = analytics?.breakdown_by_user ?? [];
  const ownerMember = members.find((m) => m.id === profile?.id);
  const ownerAvailable = ownerMember?.available_quota ?? 0;

  const searchMatches = useMemo(() => {
    const q = globalSearch.trim().toLowerCase();
    if (!q) {
      return {
        users: [] as MemberBreakdown[],
        licenses: [] as LicenseKey[],
        invoices: [] as PaymentSettlement[],
      };
    }
    const memberById = new Map(members.map((m) => [m.id, m]));
    return {
      users: members.filter(
        (m) =>
          m.email.toLowerCase().includes(q) ||
          formatUsername(m.email).toLowerCase().includes(q) ||
          m.full_name.toLowerCase().includes(q) ||
          m.role.toLowerCase().includes(q) ||
          m.id.toLowerCase().includes(q),
      ),
      licenses: licenses.filter((l) => {
        const creator = l.created_by ? memberById.get(l.created_by) : undefined;
        const assignee = l.assigned_to ? memberById.get(l.assigned_to) : undefined;
        return (
          (l.key_name ?? '').toLowerCase().includes(q) ||
          (l.full_key ?? '').toLowerCase().includes(q) ||
          l.key_prefix.toLowerCase().includes(q) ||
          (l.device_name ?? '').toLowerCase().includes(q) ||
          (creator ? formatUsername(creator.email).toLowerCase().includes(q) : false) ||
          (assignee ? formatUsername(assignee.email).toLowerCase().includes(q) : false) ||
          l.status.toLowerCase().includes(q) ||
          l.id.toLowerCase().includes(q)
        );
      }),
      invoices: settlements.filter((s) => {
        const u = memberById.get(s.user_id);
        return (
          String(s.id).toLowerCase().includes(q) ||
          `inv-${s.id}`.includes(q) ||
          (s.notes ?? '').toLowerCase().includes(q) ||
          (u ? formatUsername(u.email).toLowerCase().includes(q) || u.full_name.toLowerCase().includes(q) : false)
        );
      }),
    };
  }, [globalSearch, members, licenses, settlements]);

  const handleAdjustOwnerPool = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    try {
      await adjustOwnerQuota(Number(ownerPoolInput), 'Owner quota pool adjustment');
      setNotice('Owner root quota pool updated.');
      await loadData();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const handleSaveRelease = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    try {
      const cleanUrl = relUrl.trim();
      let autoFileName = 'TATKAL-PRO-Setup.exe';
      try {
        const parsed = new URL(cleanUrl);
        const seg = decodeURIComponent(parsed.pathname.split('/').filter(Boolean).pop() || '');
        if (seg && seg.includes('.')) autoFileName = seg;
      } catch {
        // fallback to default name
      }

      let resolvedVersion = relVersion.trim();
      if (!resolvedVersion) {
        const urlVerMatch = cleanUrl.match(/v?(\d+\.\d+(?:\.\d+)?)/i);
        if (urlVerMatch) {
          const parts = urlVerMatch[1].split('.');
          resolvedVersion = parts.length === 2 ? `${parts[0]}.${parts[1]}.0` : urlVerMatch[1];
        } else {
          const latestVer = releases.find((r) => r.is_latest)?.version || releases[0]?.version || '1.1.1';
          const nums = latestVer.split('.').map((n) => parseInt(n, 10) || 0);
          resolvedVersion = `${nums[0] || 1}.${nums[1] || 1}.${(nums[2] || 0) + 1}`;
        }
      }

      await publishAppRelease({
        version: resolvedVersion,
        releaseChannel: relChannel,
        downloadUrl: cleanUrl,
        fileName: autoFileName,
        fileSize: null,
        sha256: '',
        releaseNotes: relNotes.trim() || `TATKAL PRO v${resolvedVersion} release`,
        isLatest: relLatest,
        isMandatory: relMandatory,
        isPublished: relPublished,
        minSupportedVersion: null,
      });
      setNotice(`Release v${resolvedVersion} (${relChannel}) published${relMandatory ? ' as Mandatory Update' : ''}.`);
      setRelUrl('');
      setRelVersion('');
      setRelNotes('');
      await loadData();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const handleDeleteRelease = async (rel: AppRelease) => {
    if (!window.confirm(`Delete release v${rel.version} (${rel.release_channel}) from the portal? This only removes the release entry and will NOT delete any local files.`)) {
      return;
    }
    setDeletingReleaseId(rel.id);
    setError(null);
    setNotice(null);
    try {
      await deleteAppRelease(rel.id);
      setNotice(`Deleted release v${rel.version} (${rel.release_channel}).`);
      await loadData();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setDeletingReleaseId(null);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    try {
      await Promise.all([
        updateSystemSetting('license_format', licenseFormat.trim()),
        updateSystemSetting('offline_grace_hours', Math.max(0, Number(offlineGraceHours) || 0)),
        updateSystemSetting('allow_seller_device_reset', allowSellerReset),
      ]);
      setNotice('System settings saved.');
      await loadData();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const handleSaveInstallerLinks = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setSavingInstallerLinks(true);
    try {
      await savePortalInstallerLinks(downloadSetupUrl, updateSetupUrl);
      setNotice('Login page Download Setup & Update Setup URLs saved.');
      await loadData();
    } catch (err) {
      setError((err as Error).message || 'Could not save Download/Update links.');
    } finally {
      setSavingInstallerLinks(false);
    }
  };

  const navItems: NavItem[] = [
    { id: 'overview', label: 'Executive Overview', icon: <LayoutDashboard size={16} />, group: 'Overview' },
    { id: 'search', label: 'Directory Search', icon: <Search size={16} />, group: 'Overview' },
    { id: 'licenses', label: 'Key Generator & Licenses', icon: <KeyRound size={16} />, group: 'Keys & Media' },
    { id: 'gallery', label: 'Success Images', icon: <ImageIcon size={16} />, group: 'Keys & Media' },
    { id: 'card-designer', label: 'Success Card Designer', icon: <Palette size={16} />, group: 'Keys & Media' },
    { id: 'panel-designer', label: 'Ticket Panel Designer', icon: <Palette size={16} />, group: 'Keys & Media' },
    { id: 'demo-images', label: 'Demo Images', icon: <Sparkles size={16} />, group: 'Keys & Media' },
    { id: 'branches', label: 'Users & Hierarchy', icon: <Users size={16} />, group: 'Users & Quota' },
    { id: 'tree', label: 'Hierarchy Tree', icon: <GitBranch size={16} />, group: 'Users & Quota' },
    { id: 'quotas', label: 'Quota Management', icon: <Sliders size={16} />, group: 'Users & Quota' },
    { id: 'rates', label: 'Rates', icon: <IndianRupee size={16} />, group: 'Rates, Dues & Offers' },
    { id: 'dues', label: 'Dues & Reminders', icon: <Bell size={16} />, group: 'Rates, Dues & Offers' },
    { id: 'invoices', label: 'Invoices & Due Ledger', icon: <Wallet size={16} />, group: 'Rates, Dues & Offers' },
    { id: 'news', label: 'News / Notices', icon: <Megaphone size={16} />, group: 'Rates, Dues & Offers' },
    { id: 'offers', label: 'Offers', icon: <Gift size={16} />, group: 'Rates, Dues & Offers' },
    { id: 'telegram', label: 'Telegram & Links', icon: <Link2 size={16} />, group: 'Rates, Dues & Offers' },
    { id: 'broadcasts', label: 'All Broadcasts & Rules', icon: <Sliders size={16} />, group: 'Rates, Dues & Offers' },
    { id: 'settings', label: 'Settings & Key Format', icon: <Settings size={16} />, group: 'System & Logs' },
    { id: 'releases', label: 'Releases & Downloads', icon: <PackageCheck size={16} />, group: 'System & Logs' },
    { id: 'audit', label: 'Audit Log', icon: <FileText size={16} />, group: 'System & Logs' },
  ];

  return (
    <DashboardShell
      title="TATKAL PRO — Owner Master Console"
      subtitle="Global hierarchy control, multi-tier license analytics, quota pools, releases, and audit governance"
      navItems={navItems}
      activeTab={activeTab}
      onTabChange={setActiveTab}
      onRefresh={() => void loadData()}
      refreshing={loading}
      bannerSummary={{
        totalKeys: analytics?.licenses.total ?? 0,
        activeKeys: analytics?.licenses.active ?? 0,
        availableQuota: ownerAvailable,
      }}
      searchableRecords={{
        licenses,
        members,
        onSelectMember: (m) => {
          setActiveTab('branches');
          if (m.role === 'admin') {
            setInspectedAdminId(m.id);
          } else {
            setInspectedAdminId(null);
            setDirectoryTab(m.role as OwnerDirectoryTab);
            setDirectorySearch(formatUsername(m.email));
          }
        },
      }}
    >
      {error && <div className="pill pill-danger" style={{ padding: '9px 14px', borderRadius: 10, marginBottom: 14 }}>{error}</div>}
      {notice && <div className="pill pill-ok" style={{ padding: '9px 14px', borderRadius: 10, marginBottom: 14 }}>{notice}</div>}

      {activeTab === 'overview' && analytics && (() => {
        const nowDay = new Date().toISOString().slice(0, 10);
        const todaysSettlements = settlements.filter((s) => String(s.created_at || '').slice(0, 10) === nowDay);
        const todaysKeys = licenses.filter((l) => String(l.created_at || '').slice(0, 10) === nowDay);
        const todaysSalesAmount = todaysSettlements.reduce((acc, s) => acc + Number(s.amount_paid || 0), 0);
        const pendingDueMembers = members.filter((m) => m.role !== 'owner' && Number(m.billing?.due_amount || 0) > 0);
        const totalPendingDueAmount = pendingDueMembers.reduce((acc, m) => acc + Number(m.billing?.due_amount || 0), 0);
        const totalIncomingPaid = settlements.reduce((acc, s) => acc + Number(s.amount_paid || 0), 0);
        const memberById = new Map(members.map((m) => [m.id, m]));
        const roleSummaryCards: Array<{
          role: 'admin' | 'master' | 'super_seller' | 'seller';
          label: string;
          count: number;
          activeCount: number;
          blockedCount: number;
          cardClass: string;
          accent: string;
        }> = [
          {
            role: 'admin',
            label: 'Total Admins',
            count: analytics.users.admin,
            activeCount: members.filter((m) => m.role === 'admin' && m.is_active).length,
            blockedCount: members.filter((m) => m.role === 'admin' && !m.is_active).length,
            cardClass: 'owner-card-indigo',
            accent: '#4f46e5',
          },
          {
            role: 'master',
            label: 'Total Masters',
            count: analytics.users.master,
            activeCount: members.filter((m) => m.role === 'master' && m.is_active).length,
            blockedCount: members.filter((m) => m.role === 'master' && !m.is_active).length,
            cardClass: 'owner-card-emerald',
            accent: '#059669',
          },
          {
            role: 'super_seller',
            label: 'Total Super Sellers',
            count: analytics.users.super_seller,
            activeCount: members.filter((m) => m.role === 'super_seller' && m.is_active).length,
            blockedCount: members.filter((m) => m.role === 'super_seller' && !m.is_active).length,
            cardClass: 'owner-card-amber',
            accent: '#d97706',
          },
          {
            role: 'seller',
            label: 'Total Sellers',
            count: analytics.users.seller,
            activeCount: members.filter((m) => m.role === 'seller' && m.is_active).length,
            blockedCount: members.filter((m) => m.role === 'seller' && !m.is_active).length,
            cardClass: 'owner-card-slate',
            accent: '#475569',
          },
        ];

        return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
          <section className="glass-card" style={{ padding: 18 }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 10, marginBottom: 14 }}>
              <div>
                <h2 style={{ margin: 0, fontSize: 16, fontWeight: 800, color: 'var(--text-primary)' }}>Account Overview &amp; Role Summary</h2>
                <p style={{ margin: '3px 0 0', fontSize: 12.5, color: 'var(--text-secondary)' }}>
                  Click any tier card to jump straight to that directory, or create a new account.
                </p>
              </div>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => {
                  setCreateDefaultRole('admin');
                  setShowCreateAdmin(true);
                }}
              >
                <UserPlus size={14} /> Create Account
              </button>
            </div>

            <div className="owner-role-grid">
              {roleSummaryCards.map((c) => (
                <button
                  key={c.role}
                  type="button"
                  className={`owner-role-card ${c.cardClass}`}
                  onClick={() => {
                    setInspectedAdminId(null);
                    setDirectoryTab(c.role);
                    setDirectorySearch('');
                    setActiveTab('branches');
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                    <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-secondary)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                      {c.label}
                    </span>
                    <span className={`pill pill-role-${c.role}`} style={{ fontSize: 10.5, padding: '2px 8px' }}>
                      {ROLE_LABEL_MAP[c.role]}
                    </span>
                  </div>
                  <div style={{ fontSize: 28, fontWeight: 800, color: c.accent, lineHeight: 1.1 }}>{c.count}</div>
                  <div style={{ marginTop: 8, fontSize: 12, color: 'var(--text-secondary)', display: 'flex', gap: 10 }}>
                    <span style={{ color: 'var(--ok)', fontWeight: 700 }}>Active: {c.activeCount}</span>
                    <span style={{ color: c.blockedCount > 0 ? 'var(--danger)' : 'var(--text-muted)', fontWeight: 600 }}>Blocked: {c.blockedCount}</span>
                  </div>
                </button>
              ))}
            </div>
          </section>

          <div className="stat-grid">
            <div className="stat-tile owner-card-indigo">
              <div className="stat-label">Total Users</div>
              <div className="stat-value" style={{ color: 'var(--cyan)' }}>{analytics.users.total}</div>
              <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginTop: 4 }}>
                Admins {analytics.users.admin} • Masters {analytics.users.master} • Super Sellers {analytics.users.super_seller} • Sellers {analytics.users.seller}
              </div>
            </div>
            <div className="stat-tile owner-card-purple">
              <div className="stat-label">Total Generated Keys</div>
              <div className="stat-value" style={{ color: 'var(--purple)' }}>{analytics.licenses.total}</div>
              <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginTop: 4 }}>
                Draft {analytics.licenses.draft} • Published {analytics.licenses.published} • Active {analytics.licenses.active}
              </div>
            </div>
            <div className="stat-tile owner-card-rose">
              <div className="stat-label">Expired / Revoked / Blocked</div>
              <div className="stat-value" style={{ color: 'var(--warn)' }}>
                {analytics.licenses.expired + analytics.licenses.revoked + analytics.licenses.blocked}
              </div>
              <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginTop: 4 }}>
                Exp {analytics.licenses.expired} • Rev {analytics.licenses.revoked} • Blk {analytics.licenses.blocked}
              </div>
            </div>
            <div className="stat-tile owner-card-emerald">
              <div className="stat-label">Activations & Verifications</div>
              <div className="stat-value" style={{ color: 'var(--ok)' }}>{analytics.licenses.total_activations}</div>
              <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginTop: 4 }}>
                OK {analytics.verification_successes} • Failures {analytics.verification_failures}
              </div>
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 14 }}>
            <section className="glass-card owner-card-emerald" style={{ padding: 16 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                <h3 style={{ margin: 0, fontSize: 14.5, fontWeight: 700, color: 'var(--ok)' }}>Today&apos;s Sales</h3>
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => setActiveTab('invoices')}>
                  View Ledger
                </button>
              </div>
              <div style={{ fontSize: 24, fontWeight: 800, color: 'var(--ok)' }}>₹{todaysSalesAmount.toLocaleString('en-IN')}</div>
              <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 6 }}>
                {todaysSettlements.length} payment receipt(s) today • {todaysKeys.length} key(s) generated today
              </div>
            </section>

            <section className="glass-card owner-card-indigo" style={{ padding: 16 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                <h3 style={{ margin: 0, fontSize: 14.5, fontWeight: 700, color: 'var(--cyan)' }}>Incoming Payments</h3>
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => setActiveTab('invoices')}>
                  Receipts ({settlements.length})
                </button>
              </div>
              <div style={{ fontSize: 24, fontWeight: 800, color: 'var(--cyan)' }}>₹{totalIncomingPaid.toLocaleString('en-IN')}</div>
              <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 6 }}>
                {settlements.length === 0
                  ? 'No incoming payments recorded yet.'
                  : `Latest: ₹${Number(settlements[0].amount_paid || 0).toLocaleString('en-IN')} (${memberById.get(settlements[0].user_id)?.full_name || 'Account'})`}
              </div>
            </section>

            <section className="glass-card owner-card-amber" style={{ padding: 16 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                <h3 style={{ margin: 0, fontSize: 14.5, fontWeight: 700, color: 'var(--warn)' }}>Pending Payments &amp; Dues</h3>
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => setActiveTab('invoices')}>
                  Manage Dues
                </button>
              </div>
              <div style={{ fontSize: 24, fontWeight: 800, color: totalPendingDueAmount > 0 ? 'var(--warn)' : 'var(--ok)' }}>
                ₹{totalPendingDueAmount.toLocaleString('en-IN')}
              </div>
              <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 6 }}>
                {pendingDueMembers.length} account(s) with outstanding dues
              </div>
            </section>
          </div>

          <section className="glass-card" style={{ padding: 18 }}>
            <h2 style={{ margin: '0 0 12px', fontSize: 15, fontWeight: 700 }}>Key Generation Breakdown by Role</h2>
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Role</th>
                    <th>Keys Generated</th>
                    <th>Active Keys</th>
                    <th>Published Keys</th>
                    <th>Draft Keys</th>
                  </tr>
                </thead>
                <tbody>
                  {analytics.breakdown_by_role.map((r) => (
                    <tr key={r.role}>
                      <td><span className="pill pill-purple">{ROLE_LABEL_MAP[r.role]}</span></td>
                      <td>{r.keys_generated}</td>
                      <td style={{ color: 'var(--ok)' }}>{r.active_keys}</td>
                      <td style={{ color: 'var(--cyan)' }}>{r.published_keys}</td>
                      <td>{r.draft_keys}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className="glass-card" style={{ padding: 18 }}>
            <h2 style={{ margin: '0 0 12px', fontSize: 15, fontWeight: 700 }}>
              User-wise Key Generation & Assignment Breakdown
            </h2>
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>User</th>
                    <th>Role</th>
                    <th>Quota (Avail / Limit)</th>
                    <th>Generated (Original Creator)</th>
                    <th>Assigned Currently</th>
                    <th>Active Keys</th>
                  </tr>
                </thead>
                <tbody>
                  {analytics.breakdown_by_user.map((u) => (
                    <tr key={u.id}>
                      <td>
                        <div style={{ fontWeight: 700 }}>{u.full_name || formatUsername(u.email)}</div>
                        <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>{formatUsername(u.email)}</div>
                      </td>
                      <td><span className="pill pill-cyan">{ROLE_LABEL_MAP[u.role]}</span></td>
                      <td>{u.available_quota} / {u.quota_limit}</td>
                      <td>{u.keys_generated}</td>
                      <td>{u.keys_assigned}</td>
                      <td style={{ color: 'var(--ok)', fontWeight: 700 }}>{u.active_keys}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className="glass-card" style={{ padding: 18 }}>
            <h2 style={{ margin: '0 0 12px', fontSize: 15, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 8 }}>
              <Activity size={16} color="var(--cyan)" /> Recent Global Activity
            </h2>
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Event</th>
                    <th>Key</th>
                    <th>Actor</th>
                    <th>Device</th>
                    <th>Time</th>
                  </tr>
                </thead>
                <tbody>
                  {analytics.recent_activity.map((a) => (
                    <tr key={a.id}>
                      <td><span className="pill pill-cyan">{a.event_type}</span></td>
                      <td className="mono" style={{ fontSize: 12 }}>{a.key_prefix || '—'}</td>
                      <td>{formatUsername(a.actor_email) || 'System / Desktop'}</td>
                      <td>{a.device_name || '—'}</td>
                      <td style={{ fontSize: 12 }}>{new Date(a.created_at).toLocaleString()}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
        );
      })()}

      {activeTab === 'tree' && profile && (
        <section className="glass-card" style={{ padding: 18 }}>
          <h2 style={{ margin: '0 0 12px', fontSize: 16, fontWeight: 700 }}>Global Organization Hierarchy</h2>
          <HierarchyTree members={members} rootId={profile.id} />
        </section>
      )}

      {activeTab === 'search' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <section className="glass-card" style={{ padding: 18 }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 10, marginBottom: 10 }}>
              <div>
                <h2 style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>Direct Search (Users, Licenses, Hierarchy &amp; Invoices)</h2>
                <p style={{ margin: '3px 0 0', fontSize: 12.5, color: 'var(--text-secondary)' }}>
                  Search across {members.length} hierarchy user(s), {licenses.length} license key(s), and {settlements.length} invoice(s).
                </p>
              </div>
              {globalSearch.trim() && (
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => setGlobalSearch('')}>
                  Clear Search
                </button>
              )}
            </div>
            <input
              className="input-field"
              placeholder="Search by username, full name, role, full key, prefix, device, invoice ID, or UUID…"
              value={globalSearch}
              onChange={(e) => setGlobalSearch(e.target.value)}
            />
          </section>

          {loading ? (
            <section className="glass-card" style={{ padding: 24, color: 'var(--text-secondary)' }}>
              Loading searchable directory &amp; ledger records…
            </section>
          ) : !globalSearch.trim() ? (
            <section className="glass-card" style={{ padding: 24, textAlign: 'center', color: 'var(--text-secondary)' }}>
              Enter a username, role, license key/prefix, device name, or invoice reference ID above to inspect matching records.
            </section>
          ) : searchMatches.users.length === 0 && searchMatches.licenses.length === 0 && searchMatches.invoices.length === 0 ? (
            <section className="glass-card" style={{ padding: 24, textAlign: 'center', color: 'var(--text-secondary)' }}>
              No matching users, license keys, or invoices found for &ldquo;{globalSearch.trim()}&rdquo;.
            </section>
          ) : (
            <>
              <section className="glass-card" style={{ padding: 18 }}>
                <h3 style={{ margin: '0 0 10px', fontSize: 14.5 }}>Matching Users ({searchMatches.users.length})</h3>
                <div className="table-wrap">
                  <table className="data-table">
                    <thead>
                      <tr><th>Username</th><th>Name</th><th>Role</th><th>Quota</th><th>Status</th><th>Action</th></tr>
                    </thead>
                    <tbody>
                      {searchMatches.users.length === 0 ? (
                        <tr><td colSpan={6} style={{ textAlign: 'center', color: 'var(--text-muted)', padding: 14 }}>No matching users.</td></tr>
                      ) : (
                        searchMatches.users.map((u) => (
                          <tr key={u.id}>
                            <td>@{formatUsername(u.email)}</td>
                            <td>{u.full_name}</td>
                            <td><span className={`pill pill-role-${u.role}`}>{ROLE_LABEL_MAP[u.role]}</span></td>
                            <td>{u.available_quota} / {u.quota_limit}</td>
                            <td>
                              <span className={`pill ${u.is_active ? 'pill-ok' : 'pill-danger'}`}>{u.is_active ? 'Active' : 'Blocked'}</span>
                              {!u.is_active && u.blocked_reason && (
                                <div style={{ fontSize: 11, color: '#dc2626', marginTop: 4 }}>{u.blocked_reason}</div>
                              )}
                            </td>
                            <td>
                              <button
                                type="button"
                                className="btn btn-secondary btn-sm"
                                onClick={() => {
                                  setActiveTab('branches');
                                  if (u.role === 'admin') {
                                    setInspectedAdminId(u.id);
                                  } else {
                                    setInspectedAdminId(null);
                                    if (u.role !== 'owner') setDirectoryTab(u.role);
                                    setDirectorySearch(formatUsername(u.email));
                                  }
                                }}
                              >
                                Inspect
                              </button>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </section>

              <section className="glass-card" style={{ padding: 18 }}>
                <h3 style={{ margin: '0 0 10px', fontSize: 14.5 }}>Matching Licenses ({searchMatches.licenses.length})</h3>
                <div className="table-wrap">
                  <table className="data-table">
                    <thead>
                      <tr><th>Key / Prefix</th><th>Name</th><th>Status</th><th>Device</th><th>Duration</th><th>Action</th></tr>
                    </thead>
                    <tbody>
                      {searchMatches.licenses.length === 0 ? (
                        <tr><td colSpan={6} style={{ textAlign: 'center', color: 'var(--text-muted)', padding: 14 }}>No matching licenses.</td></tr>
                      ) : (
                        searchMatches.licenses.map((l) => (
                          <tr key={l.id}>
                            <td className="mono">{l.full_key || l.key_prefix}</td>
                            <td>{l.key_name || '—'}</td>
                            <td><span className={`pill pill-${l.status}`}>{l.status}</span></td>
                            <td>{l.device_name || '—'}</td>
                            <td>{l.duration_days}d</td>
                            <td>
                              <button type="button" className="btn btn-secondary btn-sm" onClick={() => setActiveTab('licenses')}>
                                Open Licenses
                              </button>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </section>

              <section className="glass-card" style={{ padding: 18 }}>
                <h3 style={{ margin: '0 0 10px', fontSize: 14.5 }}>Matching Invoices ({searchMatches.invoices.length})</h3>
                <div className="table-wrap">
                  <table className="data-table">
                    <thead>
                      <tr><th>Invoice Ref</th><th>Amount Paid</th><th>Keys Credited</th><th>Notes</th><th>Date</th></tr>
                    </thead>
                    <tbody>
                      {searchMatches.invoices.length === 0 ? (
                        <tr><td colSpan={5} style={{ textAlign: 'center', color: 'var(--text-muted)', padding: 14 }}>No matching invoices.</td></tr>
                      ) : (
                        searchMatches.invoices.map((inv) => (
                          <tr key={inv.id}>
                            <td className="mono">INV-{String(inv.id).padStart(4, '0')}</td>
                            <td style={{ fontWeight: 700, color: '#059669' }}>₹{Number(inv.amount_paid || 0).toLocaleString()}</td>
                            <td>+{inv.keys_credited}</td>
                            <td>{inv.notes || '—'}</td>
                            <td style={{ fontSize: 12 }}>{new Date(inv.created_at).toLocaleString()}</td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </section>
            </>
          )}
        </div>
      )}

      {activeTab === 'branches' && (() => {
        const memberMap = new Map(members.map((m) => [m.id, m]));
        const adminsList = members.filter((m) => m.role === 'admin');
        const mastersList = members.filter((m) => m.role === 'master');
        const superSellersList = members.filter((m) => m.role === 'super_seller');
        const sellersList = members.filter((m) => m.role === 'seller');
        const inspectedAdmin = inspectedAdminId ? adminsList.find((a) => a.id === inspectedAdminId) ?? null : null;

        const handleBlockOrUnblock = (m: MemberBreakdown) => {
          if (m.is_active) {
            setBlockTarget(m);
          } else {
            void toggleUserActive(m.id, true, 'Unblocked by Owner').then(() => {
              setNotice(`Unblocked @${formatUsername(m.email)} & branch.`);
              return loadData();
            });
          }
        };

        if (inspectedAdmin) {
          return (
            <AdminInspectorView
              admin={inspectedAdmin}
              members={members}
              licenses={licenses}
              onBack={() => setInspectedAdminId(null)}
              onBilling={setBillingTarget}
              onQuota={setQuotaTarget}
              onResetPassword={(m) => {
                setNotice(null);
                setPasswordTarget(m);
              }}
              onBlockToggle={handleBlockOrUnblock}
              onCascadeDelete={(m) => {
                setNotice(null);
                setCascadeDeleteTarget(m);
              }}
              onDeleteLicense={(lic) => {
                setNotice(null);
                setDeleteCustomerKeyTarget(lic);
              }}
            />
          );
        }

        const currentRoleRows =
          directoryTab === 'admin'
            ? adminsList
            : directoryTab === 'master'
              ? mastersList
              : directoryTab === 'super_seller'
                ? superSellersList
                : directoryTab === 'seller'
                  ? sellersList
                  : [];

        const q = directorySearch.trim().toLowerCase();
        const filteredRows = !q
          ? currentRoleRows
          : currentRoleRows.filter((m) => {
              const chain = getUplineChainInfo(m, memberMap);
              return (
                formatUsername(m.email).toLowerCase().includes(q) ||
                m.full_name.toLowerCase().includes(q) ||
                chain.parentLabel.toLowerCase().includes(q) ||
                chain.adminLabel.toLowerCase().includes(q)
              );
            });

        const allSelected = filteredRows.length > 0 && filteredRows.every((u) => selectedUserIds.has(u.id));
        const toggleSelectUser = (id: string) => {
          setSelectedUserIds((prev) => {
            const next = new Set(prev);
            if (next.has(id)) next.delete(id);
            else next.add(id);
            return next;
          });
        };
        const toggleAllUsers = () => {
          if (allSelected) setSelectedUserIds(new Set());
          else setSelectedUserIds(new Set(filteredRows.map((u) => u.id)));
        };
        const runBulkUsers = async (action: 'block' | 'unblock', reason: string) => {
          setBulkBusy(true);
          setError(null);
          try {
            const res = await ownerBulkUpdateUsers(Array.from(selectedUserIds), action, reason);
            setNotice(`Bulk user ${action}: ${res.processed} account(s) updated${res.skipped ? `, ${res.skipped} skipped` : ''}.`);
            setSelectedUserIds(new Set());
            await loadData();
          } catch (err) {
            setError((err as Error).message || 'Bulk user action failed.');
          } finally {
            setBulkBusy(false);
          }
        };

        return (
          <section className="glass-card" style={{ padding: 18, display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
              <div>
                <h2 style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>Global Branch &amp; Tier Directory (1:1 Accurate)</h2>
                <p style={{ margin: '3px 0 0', fontSize: 12.5, color: 'var(--text-secondary)' }}>
                  Your Owner Balance: <strong style={{ color: 'var(--cyan)' }}>{ownerAvailable}</strong> • Click any <strong>Admin</strong> to inspect their 1:1 branch, downlines, dues &amp; keys.
                </p>
              </div>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => {
                  setCreateDefaultRole(directoryTab === 'customers' ? 'admin' : directoryTab);
                  setShowCreateAdmin(true);
                }}
              >
                <UserPlus size={14} /> Create Account
              </button>
            </div>

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, borderBottom: '1px solid var(--border-glass)', paddingBottom: 10 }}>
              <button
                type="button"
                className={`btn btn-sm ${directoryTab === 'admin' ? 'btn-primary' : 'btn-secondary'}`}
                onClick={() => {
                  setDirectoryTab('admin');
                  setDirectorySearch('');
                  setSelectedUserIds(new Set());
                }}
              >
                <span className="pill pill-role-admin" style={{ padding: '2px 7px', fontSize: 10.5 }}>ADMIN</span>
                Admins ({adminsList.length})
              </button>
              <button
                type="button"
                className={`btn btn-sm ${directoryTab === 'master' ? 'btn-primary' : 'btn-secondary'}`}
                onClick={() => {
                  setDirectoryTab('master');
                  setDirectorySearch('');
                  setSelectedUserIds(new Set());
                }}
              >
                <span className="pill pill-role-master" style={{ padding: '2px 7px', fontSize: 10.5 }}>MASTER</span>
                Masters ({mastersList.length})
              </button>
              <button
                type="button"
                className={`btn btn-sm ${directoryTab === 'super_seller' ? 'btn-primary' : 'btn-secondary'}`}
                onClick={() => {
                  setDirectoryTab('super_seller');
                  setDirectorySearch('');
                  setSelectedUserIds(new Set());
                }}
              >
                <span className="pill pill-role-super_seller" style={{ padding: '2px 7px', fontSize: 10.5 }}>SUPER</span>
                Super Sellers ({superSellersList.length})
              </button>
              <button
                type="button"
                className={`btn btn-sm ${directoryTab === 'seller' ? 'btn-primary' : 'btn-secondary'}`}
                onClick={() => {
                  setDirectoryTab('seller');
                  setDirectorySearch('');
                  setSelectedUserIds(new Set());
                }}
              >
                <span className="pill pill-role-seller" style={{ padding: '2px 7px', fontSize: 10.5 }}>SELLER</span>
                Sellers ({sellersList.length})
              </button>
              <button
                type="button"
                className={`btn btn-sm ${directoryTab === 'customers' ? 'btn-primary' : 'btn-secondary'}`}
                onClick={() => {
                  setDirectoryTab('customers');
                  setDirectorySearch('');
                  setSelectedUserIds(new Set());
                }}
              >
                Customers / End-Users ({licenses.length})
              </button>
            </div>

            {directoryTab === 'customers' ? (
              <CustomersEndUsersTable
                title="All Customers / End-Users & Devices"
                licenses={licenses}
                members={members}
                onDeleteLicense={(lic) => {
                  setNotice(null);
                  setDeleteCustomerKeyTarget(lic);
                }}
              />
            ) : (
              <>
                <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
                  <div style={{ fontSize: 13.5, fontWeight: 700 }}>
                    {ROLE_LABEL_MAP[directoryTab]} Directory ({filteredRows.length} / {currentRoleRows.length})
                  </div>
                  <div style={{ position: 'relative', minWidth: 260 }}>
                    <Search size={14} style={{ position: 'absolute', left: 11, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
                    <input
                      className="input-field"
                      style={{ paddingLeft: 32, paddingTop: 7, paddingBottom: 7 }}
                      placeholder={`Search ${ROLE_LABEL_MAP[directoryTab].toLowerCase()}s by name, username, upline…`}
                      value={directorySearch}
                      onChange={(e) => setDirectorySearch(e.target.value)}
                    />
                  </div>
                </div>

                {selectedUserIds.size > 0 && (
                  <div
                    style={{
                      display: 'flex',
                      flexWrap: 'wrap',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 10,
                      padding: '10px 14px',
                      borderRadius: 10,
                      background: 'rgba(0, 229, 255, 0.08)',
                      border: '1px solid var(--border-cyan)',
                    }}
                  >
                    <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--cyan)' }}>
                      {selectedUserIds.size} user{selectedUserIds.size === 1 ? '' : 's'} selected
                    </div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                      <button
                        type="button"
                        className="btn btn-danger btn-sm"
                        disabled={bulkBusy}
                        onClick={() => setBulkUserBlockModal(true)}
                      >
                        <ShieldAlert size={12} /> Block Selected
                      </button>
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        disabled={bulkBusy}
                        onClick={() => void runBulkUsers('unblock', 'Bulk unblocked by Owner')}
                      >
                        <Unlock size={12} /> Unblock Selected
                      </button>
                      <button type="button" className="btn btn-secondary btn-sm" onClick={() => setSelectedUserIds(new Set())}>
                        Clear
                      </button>
                    </div>
                  </div>
                )}

                <div className="table-wrap">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th style={{ width: 34 }}>
                          <input type="checkbox" aria-label="Select all users" checked={allSelected} onChange={toggleAllUsers} />
                        </th>
                        <th>Account</th>
                        <th>{directoryTab === 'admin' ? 'Downline Count' : 'Immediate Parent / Admin'}</th>
                        <th>Balance (Avail / Sent / Used)</th>
                        <th>Keys Gen</th>
                        <th>Rate &amp; Dues (₹)</th>
                        <th>Status</th>
                        <th>Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredRows.length === 0 ? (
                        <tr>
                          <td colSpan={8} style={{ textAlign: 'center', color: 'var(--text-secondary)', padding: 20 }}>
                            No {ROLE_LABEL_MAP[directoryTab].toLowerCase()}s match your search.
                          </td>
                        </tr>
                      ) : (
                        filteredRows.map((m) => {
                          const chain = getUplineChainInfo(m, memberMap);
                          const subtreeCount = m.role === 'admin' ? getSubtreeMemberIds(m.id, members).size - 1 : 0;
                          return (
                            <tr key={m.id}>
                              <td>
                                <input
                                  type="checkbox"
                                  aria-label={`Select ${formatUsername(m.email)}`}
                                  checked={selectedUserIds.has(m.id)}
                                  onChange={() => toggleSelectUser(m.id)}
                                />
                              </td>
                              <td>
                                {m.role === 'admin' ? (
                                  <button
                                    type="button"
                                    onClick={() => setInspectedAdminId(m.id)}
                                    style={{
                                      background: 'none',
                                      border: 'none',
                                      padding: 0,
                                      textAlign: 'left',
                                      cursor: 'pointer',
                                      color: 'var(--cyan)',
                                      fontWeight: 700,
                                      fontSize: 13.5,
                                    }}
                                    title="Click to inspect this Admin's 1:1 branch, downlines, wallet, dues & keys"
                                  >
                                    {m.full_name || formatUsername(m.email)} →
                                  </button>
                                ) : (
                                  <div style={{ fontWeight: 700 }}>{m.full_name || formatUsername(m.email)}</div>
                                )}
                                <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>@{formatUsername(m.email)}</div>
                              </td>
                              <td style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                                {directoryTab === 'admin' ? (
                                  <span>{subtreeCount} member(s)</span>
                                ) : (
                                  <>
                                    <div>Parent: @{chain.parentLabel}</div>
                                    <div style={{ color: 'var(--cyan)' }}>Admin: @{chain.adminLabel}</div>
                                  </>
                                )}
                              </td>
                              <td>
                                <strong style={{ color: 'var(--cyan)' }}>{m.available_quota}</strong>
                                <span style={{ color: 'var(--text-secondary)', fontSize: 11.5 }}>
                                  {' '}/ Sent {m.allocated_out ?? 0} / Used {m.consumed}
                                </span>
                              </td>
                              <td>{m.keys_generated}</td>
                              <td>
                                <div style={{ fontSize: 12, fontWeight: 600 }}>
                                  {m.billing?.rate_per_key ? `₹${m.billing.rate_per_key}/key` : 'Rate unset'}
                                </div>
                                {m.billing && m.billing.due_amount > 0 ? (
                                  <div style={{ fontSize: 11.5, color: '#fca5a5', fontWeight: 700, marginTop: 2 }}>
                                    Due: ₹{m.billing.due_amount.toLocaleString('en-IN')} ({m.billing.due_keys}k)
                                  </div>
                                ) : (
                                  <div style={{ fontSize: 11.5, color: '#6ee7b7', marginTop: 2 }}>
                                    {m.billing?.wallet_credit_remaining ? `Credit: ₹${m.billing.wallet_credit_remaining.toLocaleString('en-IN')}` : 'No dues'}
                                  </div>
                                )}
                                <div style={{ fontSize: 10.5, color: 'var(--text-secondary)', marginTop: 2 }}>
                                  Paid ₹{((m.billing?.initial_balance ?? 0) + (m.billing?.total_paid ?? 0)).toLocaleString('en-IN')} • {m.billing?.billable_keys_used ?? 0}k used
                                </div>
                              </td>
                              <td>
                                <span className={`pill ${m.is_active ? 'pill-ok' : 'pill-danger'}`}>{m.is_active ? 'Active' : 'Blocked'}</span>
                                {!m.is_active && m.blocked_reason && (
                                  <div style={{ fontSize: 11, color: '#fca5a5', marginTop: 4, maxWidth: 210 }}>{m.blocked_reason}</div>
                                )}
                              </td>
                              <td>
                                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                                  {m.role === 'admin' && (
                                    <button type="button" className="btn btn-primary btn-sm" onClick={() => setInspectedAdminId(m.id)}>
                                      Inspect Branch
                                    </button>
                                  )}
                                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => setBillingTarget(m)}>
                                    <Wallet size={12} /> Rate / Mark Paid
                                  </button>
                                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => setQuotaTarget(m)}>
                                    <Sliders size={12} /> Send Keys
                                  </button>
                                  <button
                                    type="button"
                                    className="btn btn-secondary btn-sm"
                                    onClick={() => {
                                      setNotice(null);
                                      setPasswordTarget(m);
                                    }}
                                  >
                                    <KeyRound size={12} /> Reset Password
                                  </button>
                                  <button
                                    type="button"
                                    className={`btn btn-sm ${m.is_active ? 'btn-danger' : 'btn-primary'}`}
                                    onClick={() => handleBlockOrUnblock(m)}
                                  >
                                    {m.is_active ? 'Block' : 'Unblock'}
                                  </button>
                                  <button
                                    type="button"
                                    className="btn btn-danger btn-sm"
                                    title={`Cascade Delete ${ROLE_LABEL_MAP[m.role]} & Entire Downline`}
                                    onClick={() => {
                                      setNotice(null);
                                      setCascadeDeleteTarget(m);
                                    }}
                                  >
                                    <Trash2 size={12} /> Delete
                                  </button>
                                </div>
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </section>
        );
      })()}

      {activeTab === 'quotas' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
          <section className="glass-card" style={{ padding: 18 }}>
            <h2 style={{ margin: '0 0 10px', fontSize: 16, fontWeight: 700 }}>Owner Root Quota Pool</h2>
            <p style={{ margin: '0 0 12px', fontSize: 12.5, color: 'var(--text-secondary)' }}>
              Current available root pool: <strong style={{ color: 'var(--cyan)' }}>{ownerAvailable}</strong>
            </p>
            <form onSubmit={handleAdjustOwnerPool} style={{ display: 'flex', gap: 10, alignItems: 'center', maxWidth: 420 }}>
              <input
                className="input-field"
                type="number"
                min={0}
                value={ownerPoolInput}
                onChange={(e) => setOwnerPoolInput(e.target.value)}
              />
              <button type="submit" className="btn btn-primary">Update Pool</button>
            </form>
          </section>

          <section className="glass-card" style={{ padding: 18 }}>
            <h3 style={{ margin: '0 0 12px', fontSize: 15 }}>Recent Quota Allocations</h3>
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr><th>Target User ID</th><th>Previous</th><th>New</th><th>Delta</th><th>Reason</th><th>Time</th></tr>
                </thead>
                <tbody>
                  {quotaLogs.map((q) => (
                    <tr key={q.id}>
                      <td className="mono" style={{ fontSize: 12 }}>{q.target_user_id.slice(0, 12)}…</td>
                      <td>{q.previous_limit}</td>
                      <td>{q.new_limit}</td>
                      <td style={{ color: q.delta >= 0 ? 'var(--ok)' : 'var(--warn)' }}>{q.delta >= 0 ? `+${q.delta}` : q.delta}</td>
                      <td>{q.reason || '—'}</td>
                      <td style={{ fontSize: 12 }}>{new Date(q.created_at).toLocaleString()}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {activeTab === 'licenses' && (
        <LicenseManagementPanel
          role="owner"
          availableQuota={ownerAvailable}
          licenses={licenses}
          members={members}
          onChanged={loadData}
          allowSellerDirectReset
        />
      )}

      {activeTab === 'gallery' && (
        <BookingSuccessGallery licenses={licenses} members={members} />
      )}

      {activeTab === 'card-designer' && <SuccessCardDesigner />}
      {activeTab === 'panel-designer' && <TicketPanelDesigner />}

      {activeTab === 'demo-images' && (
        <DemoSuccessGenerator role="owner" />
      )}

      {activeTab === 'rates' && (
        <OwnerBroadcastsPanel members={members} initialNews={desktopNewsObj} onChanged={loadData} initialPartition="rates" lockedPartition />
      )}
      {activeTab === 'dues' && (
        <OwnerBroadcastsPanel members={members} initialNews={desktopNewsObj} onChanged={loadData} initialPartition="dues" lockedPartition />
      )}
      {activeTab === 'invoices' && (() => {
        const memberMap = new Map(members.map((m) => [m.id, m]));
        const dueMembers = members.filter((m) => m.role !== 'owner');
        const totalPaid = settlements.reduce((acc, s) => acc + Number(s.amount_paid || 0), 0);
        const totalPendingDue = dueMembers.reduce((acc, m) => acc + Math.max(0, Number(m.billing?.due_amount || 0)), 0);

        const nowMs = Date.now();
        const todayStr = new Date().toISOString().slice(0, 10);
        const matchesDate = (iso?: string | null) => {
          if (finDateFilter === 'all') return true;
          if (!iso) return false;
          if (finDateFilter === 'today') return iso.slice(0, 10) === todayStr;
          const diffDays = (nowMs - new Date(iso).getTime()) / (1000 * 60 * 60 * 24);
          return finDateFilter === '7d' ? diffDays <= 7 : diffDays <= 30;
        };

        const qFin = finSearch.trim().toLowerCase();
        const filteredDueMembers = dueMembers.filter((m) => {
          if (finRoleFilter !== 'all' && m.role !== finRoleFilter) return false;
          const due = Number(m.billing?.due_amount || 0);
          if (finStatusFilter === 'due' && due <= 0) return false;
          if (finStatusFilter === 'settled' && due > 0) return false;
          if (qFin) {
            const hay = `${formatUsername(m.email)} ${m.full_name} ${m.role}`.toLowerCase();
            if (!hay.includes(qFin)) return false;
          }
          return true;
        });

        const pendingOnlyMembers = filteredDueMembers.filter((m) => Number(m.billing?.due_amount || 0) > 0);
        const filteredSettlements = settlements.filter((s) => {
          const target = memberMap.get(s.user_id);
          if (finRoleFilter !== 'all' && target?.role !== finRoleFilter) return false;
          if (!matchesDate(s.created_at)) return false;
          if (qFin) {
            const ref = `INV-${String(s.id).padStart(4, '0')}`.toLowerCase();
            const hay = `${ref} ${target ? formatUsername(target.email) : ''} ${target?.full_name || ''} ${s.notes || ''}`.toLowerCase();
            if (!hay.includes(qFin)) return false;
          }
          return true;
        });

        const todaysSettlements = settlements.filter((s) => String(s.created_at || '').slice(0, 10) === todayStr);
        const todaysSalesTotal = todaysSettlements.reduce((acc, s) => acc + Number(s.amount_paid || 0), 0);

        return (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
            <FinancialManagementPanel
              role="owner"
              currentProfile={profile}
              members={members}
              settlements={settlements}
              onChanged={loadData}
              onOpenMarkPaid={setBillingTarget}
            />

            <div className="stat-grid">
              <div className="stat-tile owner-card-emerald">
                <div className="stat-label">Today&apos;s Sales</div>
                <div className="stat-value" style={{ color: '#059669' }}>₹{todaysSalesTotal.toLocaleString('en-IN')}</div>
                <div style={{ fontSize: 11.5, color: '#475569', marginTop: 4 }}>{todaysSettlements.length} transaction(s) today</div>
              </div>
              <div className="stat-tile owner-card-indigo">
                <div className="stat-label">Total Paid (Incoming)</div>
                <div className="stat-value" style={{ color: '#2563eb' }}>₹{totalPaid.toLocaleString('en-IN')}</div>
                <div style={{ fontSize: 11.5, color: '#475569', marginTop: 4 }}>{settlements.length} recorded invoice(s)</div>
              </div>
              <div className="stat-tile owner-card-amber">
                <div className="stat-label">Pending Dues Across Hierarchy</div>
                <div className="stat-value" style={{ color: totalPendingDue > 0 ? '#d97706' : '#059669' }}>
                  ₹{totalPendingDue.toLocaleString('en-IN')}
                </div>
                <div style={{ fontSize: 11.5, color: '#475569', marginTop: 4 }}>
                  {dueMembers.filter((m) => Number(m.billing?.due_amount || 0) > 0).length} account(s) pending
                </div>
              </div>
            </div>

            <section className="glass-card" style={{ padding: 14 }}>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 10 }}>
                <input
                  className="input-field"
                  placeholder="Search account or INV ref…"
                  value={finSearch}
                  onChange={(e) => setFinSearch(e.target.value)}
                />
                <select className="input-field" value={finRoleFilter} onChange={(e) => setFinRoleFilter(e.target.value as typeof finRoleFilter)}>
                  <option value="all">All Account Roles</option>
                  <option value="admin">Admins</option>
                  <option value="master">Masters</option>
                  <option value="super_seller">Super Sellers</option>
                  <option value="seller">Sellers</option>
                </select>
                <select className="input-field" value={finStatusFilter} onChange={(e) => setFinStatusFilter(e.target.value as typeof finStatusFilter)}>
                  <option value="all">All Payment Statuses</option>
                  <option value="due">Pending / Due Only</option>
                  <option value="settled">Settled / Paid Only</option>
                </select>
                <select className="input-field" value={finDateFilter} onChange={(e) => setFinDateFilter(e.target.value as typeof finDateFilter)}>
                  <option value="all">All Dates</option>
                  <option value="today">Today</option>
                  <option value="7d">Last 7 Days</option>
                  <option value="30d">Last 30 Days</option>
                </select>
              </div>
            </section>

            <section className="glass-card owner-card-amber" style={{ padding: 18 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, marginBottom: 12 }}>
                <h2 style={{ margin: 0, fontSize: 16, fontWeight: 700, color: 'var(--warn)' }}>
                  Pending Payments ({pendingOnlyMembers.length})
                </h2>
                <span className="pill pill-warn">ATTENTION REQUIRED</span>
              </div>
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr><th>Account</th><th>Role</th><th>Pending Amount</th><th>Key Rate</th><th>Status</th><th>Action</th></tr>
                  </thead>
                  <tbody>
                    {pendingOnlyMembers.length === 0 ? (
                      <tr><td colSpan={6} style={{ textAlign: 'center', color: 'var(--text-muted)', padding: 16 }}>No pending dues match the current filters.</td></tr>
                    ) : (
                      pendingOnlyMembers.map((m) => (
                        <tr key={m.id}>
                          <td><strong>@{formatUsername(m.email)}</strong> <span style={{ color: 'var(--text-secondary)', fontSize: 12 }}>({m.full_name})</span></td>
                          <td><span className={`pill pill-role-${m.role}`}>{ROLE_LABEL_MAP[m.role]}</span></td>
                          <td style={{ fontWeight: 800, color: '#d97706' }}>₹{Number(m.billing?.due_amount || 0).toLocaleString('en-IN')}</td>
                          <td>{m.billing?.rate_per_key != null ? `₹${Number(m.billing.rate_per_key)}` : '—'}</td>
                          <td><span className="pill pill-warn">DUE</span></td>
                          <td>
                            <button type="button" className="btn btn-primary btn-sm" onClick={() => setBillingTarget(m)}>
                              <Wallet size={12} /> Settle / Mark Paid
                            </button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </section>

            <section className="glass-card partition-card partition-card--dues" style={{ padding: 18 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, marginBottom: 12 }}>
                <h2 style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>User-Wise Dues Ledger ({filteredDueMembers.length})</h2>
                <span className="pill pill-role-owner">DUE BALANCES</span>
              </div>
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr><th>Account</th><th>Role</th><th>Wallet Balance</th><th>Key Rate</th><th>Pending Due</th><th>Status</th><th>Action</th></tr>
                  </thead>
                  <tbody>
                    {filteredDueMembers.length === 0 ? (
                      <tr><td colSpan={7} style={{ textAlign: 'center', color: 'var(--text-muted)', padding: 16 }}>No accounts match the current filters.</td></tr>
                    ) : (
                      filteredDueMembers.map((m) => {
                        const dueVal = Number(m.billing?.due_amount || 0);
                        return (
                        <tr key={m.id}>
                          <td><strong>@{formatUsername(m.email)}</strong> <span style={{ color: 'var(--text-secondary)', fontSize: 12 }}>({m.full_name})</span></td>
                          <td><span className={`pill pill-role-${m.role}`}>{ROLE_LABEL_MAP[m.role]}</span></td>
                          <td>₹{Number(m.billing?.wallet_credit_remaining ?? m.initial_balance ?? 0).toLocaleString()}</td>
                          <td>{m.billing?.rate_per_key != null ? `₹${Number(m.billing.rate_per_key)}` : '—'}</td>
                          <td style={{ fontWeight: 800, color: dueVal > 0 ? '#d97706' : '#059669' }}>
                            ₹{dueVal.toLocaleString()}
                          </td>
                          <td>
                            <span className={`pill ${dueVal > 0 ? 'pill-warn' : 'pill-ok'}`}>
                              {dueVal > 0 ? 'PENDING' : 'PAID'}
                            </span>
                          </td>
                          <td>
                            <button type="button" className="btn btn-primary btn-sm" onClick={() => setBillingTarget(m)}>
                              <Wallet size={12} /> Settle / Mark Paid
                            </button>
                          </td>
                        </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </section>

            <section className="glass-card partition-card partition-card--rates" style={{ padding: 18 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, marginBottom: 12 }}>
                <h2 style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>Incoming Payments &amp; Invoices History ({filteredSettlements.length})</h2>
                <span className="pill pill-ok">PAID RECEIPTS</span>
              </div>
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr><th>Invoice Ref</th><th>Account</th><th>Role</th><th>Amount Paid</th><th>Keys Credited</th><th>Notes</th><th>Date</th><th>Status</th></tr>
                  </thead>
                  <tbody>
                    {filteredSettlements.length === 0 ? (
                      <tr><td colSpan={8} style={{ textAlign: 'center', color: 'var(--text-muted)', padding: 16 }}>No payment invoices match the current filters.</td></tr>
                    ) : (
                      filteredSettlements.map((s) => {
                        const target = memberMap.get(s.user_id);
                        return (
                          <tr key={s.id}>
                            <td className="mono" style={{ fontWeight: 700 }}>INV-{String(s.id).padStart(4, '0')}</td>
                            <td>{target ? `@${formatUsername(target.email)}` : s.user_id.slice(0, 10)}</td>
                            <td>{target ? <span className={`pill pill-role-${target.role}`}>{ROLE_LABEL_MAP[target.role]}</span> : '—'}</td>
                            <td style={{ fontWeight: 800, color: '#059669' }}>₹{Number(s.amount_paid || 0).toLocaleString()}</td>
                            <td>+{s.keys_credited}</td>
                            <td>{s.notes || '—'}</td>
                            <td style={{ fontSize: 12 }}>{new Date(s.created_at).toLocaleString()}</td>
                            <td><span className="pill pill-ok">PAID</span></td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </section>
          </div>
        );
      })()}
      {activeTab === 'news' && (
        <OwnerBroadcastsPanel members={members} initialNews={desktopNewsObj} onChanged={loadData} initialPartition="news" lockedPartition />
      )}
      {activeTab === 'offers' && (
        <OwnerBroadcastsPanel members={members} initialNews={desktopNewsObj} onChanged={loadData} initialPartition="offers" lockedPartition />
      )}
      {activeTab === 'telegram' && (
        <OwnerBroadcastsPanel members={members} initialNews={desktopNewsObj} onChanged={loadData} initialPartition="telegram" lockedPartition />
      )}
      {activeTab === 'broadcasts' && (
        <OwnerBroadcastsPanel members={members} initialNews={desktopNewsObj} onChanged={loadData} initialPartition="all" />
      )}

      {activeTab === 'releases' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
          <section className="glass-card" style={{ padding: 18 }}>
            <h2 style={{ margin: '0 0 6px', fontSize: 16, fontWeight: 700 }}>Publish Desktop Release (URL-Only)</h2>
            <p style={{ margin: '0 0 14px', fontSize: 12.5, color: 'var(--text-secondary)' }}>
              Paste the installer/update download URL. Version and file metadata are handled automatically (no SHA-256 required).
            </p>
            <form onSubmit={handleSaveRelease} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 12 }}>
              <div style={{ gridColumn: '1 / -1' }}>
                <label style={{ display: 'block', fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 4 }}>Download / Update URL (Direct HTTPS .exe link)</label>
                <input
                  className="input-field"
                  type="url"
                  required
                  value={relUrl}
                  onChange={(e) => setRelUrl(e.target.value)}
                  placeholder="https://github.com/Halim-glitch/1111112/releases/download/v2.2.0/TATKAL-PRO-Updater-2.2.0.exe"
                />
                <div style={{ fontSize: 11, color: 'var(--text-secondary)', marginTop: 4 }}>
                  Use a direct binary <code>.exe</code> link (such as GitHub Releases or R2). Web preview links (e.g. Gofile page URLs) return HTML instead of an executable.
                </div>
              </div>
              <div>
                <label style={{ display: 'block', fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 4 }}>Version (optional — auto if blank)</label>
                <input className="input-field" value={relVersion} onChange={(e) => setRelVersion(e.target.value)} placeholder="Auto (e.g. 2.2.0)" />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 4 }}>Channel</label>
                <select className="input-field" value={relChannel} onChange={(e) => setRelChannel(e.target.value as 'stable' | 'beta' | 'canary')}>
                  <option value="stable">stable</option>
                  <option value="beta">beta</option>
                  <option value="canary">canary</option>
                </select>
              </div>
              <div style={{ gridColumn: '1 / -1' }}>
                <label style={{ display: 'block', fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 4 }}>Release Notes (optional)</label>
                <textarea className="input-field" rows={2} value={relNotes} onChange={(e) => setRelNotes(e.target.value)} placeholder="Bug fixes & performance improvements" />
              </div>
              <div style={{ gridColumn: '1 / -1', display: 'flex', flexWrap: 'wrap', gap: 18, alignItems: 'center' }}>
                <label style={{ display: 'inline-flex', gap: 7, fontSize: 13 }}>
                  <input type="checkbox" checked={relPublished} onChange={(e) => setRelPublished(e.target.checked)} /> Published
                </label>
                <label style={{ display: 'inline-flex', gap: 7, fontSize: 13 }}>
                  <input type="checkbox" checked={relLatest} onChange={(e) => setRelLatest(e.target.checked)} /> Mark as Latest
                </label>
                <label style={{ display: 'inline-flex', gap: 7, fontSize: 13 }}>
                  <input type="checkbox" checked={relMandatory} onChange={(e) => setRelMandatory(e.target.checked)} /> Mandatory Update (auto-run on app open)
                </label>
                <button type="submit" className="btn btn-primary" style={{ marginLeft: 'auto' }}>Publish Release</button>
              </div>
            </form>
          </section>

          <section className="glass-card" style={{ padding: 18 }}>
            <h3 style={{ margin: '0 0 12px', fontSize: 15 }}>All Releases ({releases.length})</h3>
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr><th>Version</th><th>Channel</th><th>Flags</th><th>SHA-256</th><th>URL / File</th><th>Actions</th></tr>
                </thead>
                <tbody>
                  {releases.map((r) => (
                    <tr key={r.id}>
                      <td><strong>v{r.version}</strong></td>
                      <td>{r.release_channel}</td>
                      <td>
                        <div style={{ display: 'flex', gap: 5 }}>
                          {r.is_published ? <span className="pill pill-ok">Published</span> : <span className="pill pill-draft">Unpublished</span>}
                          {r.is_latest && <span className="pill pill-cyan">Latest</span>}
                          {r.is_mandatory && <span className="pill pill-warn">Mandatory</span>}
                        </div>
                      </td>
                      <td className="mono" style={{ fontSize: 11 }}>{r.sha256 ? `${r.sha256.slice(0, 16)}…` : 'Auto (URL)'}</td>
                      <td style={{ fontSize: 11.5, maxWidth: 260, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={r.download_url}>
                        {r.file_name}
                      </td>
                      <td>
                        <button
                          type="button"
                          className="btn btn-danger btn-sm"
                          disabled={deletingReleaseId === r.id}
                          onClick={() => void handleDeleteRelease(r)}
                        >
                          <Trash2 size={13} />
                          {deletingReleaseId === r.id ? 'Deleting…' : 'Delete'}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {activeTab === 'audit' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
          <section className="glass-card" style={{ padding: 18 }}>
            <h2 style={{ margin: '0 0 12px', fontSize: 15 }}>System Audit Log</h2>
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr><th>Action</th><th>Target</th><th>Details</th><th>Timestamp</th></tr>
                </thead>
                <tbody>
                  {auditLogs.map((a) => (
                    <tr key={a.id}>
                      <td><span className="pill pill-purple">{a.action}</span></td>
                      <td className="mono" style={{ fontSize: 12 }}>{a.target_type}:{a.target_id?.slice(0, 12)}</td>
                      <td className="mono" style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>{JSON.stringify(a.details)}</td>
                      <td style={{ fontSize: 12 }}>{new Date(a.created_at).toLocaleString()}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className="glass-card" style={{ padding: 18 }}>
            <h2 style={{ margin: '0 0 12px', fontSize: 15 }}>Key Event Log</h2>
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr><th>Event</th><th>Device</th><th>IP</th><th>Details</th><th>Timestamp</th></tr>
                </thead>
                <tbody>
                  {keyLogs.map((k) => (
                    <tr key={k.id}>
                      <td><span className="pill pill-cyan">{k.event_type}</span></td>
                      <td>{k.device_name || '—'}</td>
                      <td className="mono" style={{ fontSize: 12 }}>{k.ip_address || '—'}</td>
                      <td className="mono" style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>{JSON.stringify(k.details)}</td>
                      <td style={{ fontSize: 12 }}>{new Date(k.created_at).toLocaleString()}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {activeTab === 'settings' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 18, maxWidth: 680 }}>
          <section className="glass-card" style={{ padding: 18 }}>
            <h2 style={{ margin: '0 0 6px', fontSize: 16, fontWeight: 700 }}>
              Login Page Download &amp; Update Links
            </h2>
            <p style={{ margin: '0 0 14px', fontSize: 12.5, color: 'var(--text-secondary)' }}>
              Configure the public <strong>Download Setup</strong> and <strong>Update Setup</strong> URLs shown on the Login page.
            </p>
            <form onSubmit={handleSaveInstallerLinks} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div>
                <label style={{ display: 'block', fontSize: 12, color: 'var(--text-secondary)', marginBottom: 5 }}>
                  Download Setup URL (Full Installer .exe)
                </label>
                <input
                  className="input-field"
                  type="url"
                  value={downloadSetupUrl}
                  onChange={(e) => setDownloadSetupUrl(e.target.value)}
                  placeholder="https://github.com/.../TATKAL-PRO-Setup-1.1.1.exe"
                />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: 12, color: 'var(--text-secondary)', marginBottom: 5 }}>
                  Update Setup URL (Latest Updater Package .exe)
                </label>
                <input
                  className="input-field"
                  type="url"
                  value={updateSetupUrl}
                  onChange={(e) => setUpdateSetupUrl(e.target.value)}
                  placeholder="https://github.com/.../TATKAL-PRO-Updater-2.2.0.exe"
                />
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                <button type="submit" className="btn btn-primary" disabled={savingInstallerLinks}>
                  {savingInstallerLinks ? 'Saving…' : 'Save Download & Update Links'}
                </button>
              </div>
            </form>
          </section>

          <section className="glass-card" style={{ padding: 18 }}>
            <h2 style={{ margin: '0 0 14px', fontSize: 16, fontWeight: 700 }}>System Settings ({settings.length})</h2>
            <form onSubmit={handleSaveSettings} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div>
                <label style={{ display: 'block', fontSize: 12, color: 'var(--text-secondary)', marginBottom: 5 }}>
                  License Key Display Format (min 32 X placeholders for 128-bit entropy)
                </label>
                <input className="input-field mono" required value={licenseFormat} onChange={(e) => setLicenseFormat(e.target.value)} />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: 12, color: 'var(--text-secondary)', marginBottom: 5 }}>
                  Desktop Offline Grace Period (hours; 0 = strict online verification)
                </label>
                <input className="input-field" type="number" min={0} max={720} value={offlineGraceHours} onChange={(e) => setOfflineGraceHours(Number(e.target.value) || 0)} />
              </div>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 13.5 }}>
                <input type="checkbox" checked={allowSellerReset} onChange={(e) => setAllowSellerReset(e.target.checked)} />
                Allow Sellers to reset device bindings directly without upline approval
              </label>
              <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                <button type="submit" className="btn btn-primary">Save Settings</button>
              </div>
            </form>
          </section>

          <section className="glass-card" style={{ padding: 18 }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 10, marginBottom: 12 }}>
              <div>
                <h2 style={{ margin: 0, fontSize: 16, fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                  <Palette size={17} style={{ color: 'var(--purple)' }} />
                  License Key Display Format (UI Preview Only)
                </h2>
                <p style={{ margin: '4px 0 0', fontSize: 12.5, color: 'var(--text-secondary)' }}>
                  Customize how license keys are formatted and previewed in the UI. Saved locally in your browser without altering backend validation or hashing.
                </p>
              </div>
              <span className="pill pill-role-owner">UI DISPLAY PREFERENCE</span>
            </div>

            {(() => {
              const sampleRaw = '8f4a92c1b7e04d3a9c21f08b';
              const g = Math.max(3, Math.min(8, Number(uiKeyFormat.groupSize) || 4));
              const chunks = sampleRaw.match(new RegExp(`.{1,${g}}`, 'g')) ?? [sampleRaw];
              const shaped = chunks.slice(0, 4).map((chunk, idx) => {
                const c = uiKeyFormat.uppercase ? chunk.toUpperCase() : chunk.toLowerCase();
                if (uiKeyFormat.masked && !uiKeyFormat.revealPreview && idx > 0 && idx < 3) {
                  return '*'.repeat(c.length);
                }
                return c;
              });
              const sep = uiKeyFormat.separator;
              const prefixText = (uiKeyFormat.prefix || '').trim();
              const formattedPreview =
                uiKeyFormat.preset === 'PREFIX-****-XXXX'
                  ? `${uiKeyFormat.uppercase ? (prefixText || 'TATKAL').toUpperCase() : (prefixText || 'tatkal').toLowerCase()}${sep}${uiKeyFormat.masked && !uiKeyFormat.revealPreview ? '****' : shaped[0]}${sep}${shaped[1]}${sep}${shaped[2]}`
                  : uiKeyFormat.preset === 'TATKAL-XXXX-XXXX-XXXX'
                    ? `${uiKeyFormat.uppercase ? (prefixText || 'TATKAL').toUpperCase() : (prefixText || 'tatkal').toLowerCase()}${sep}${shaped.slice(0, 3).join(sep)}`
                    : shaped.join(sep);

              return (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12 }}>
                    <div>
                      <label style={{ display: 'block', fontSize: 12, color: 'var(--text-secondary)', marginBottom: 5 }}>
                        Preset Pattern
                      </label>
                      <select
                        className="input-field"
                        value={uiKeyFormat.preset}
                        onChange={(e) => {
                          const preset = e.target.value as typeof uiKeyFormat.preset;
                          setUiKeyFormat((prev) => ({
                            ...prev,
                            preset,
                            separator: preset === 'XXXX:XXXX:XXXX:XXXX' ? ':' : prev.separator === ':' ? '-' : prev.separator,
                          }));
                          setUiKeyFormatSavedMsg(null);
                        }}
                      >
                        <option value="XXXX-XXXX-XXXX-XXXX">XXXX-XXXX-XXXX-XXXX</option>
                        <option value="TATKAL-XXXX-XXXX-XXXX">TATKAL-XXXX-XXXX-XXXX</option>
                        <option value="PREFIX-****-XXXX">PREFIX-****-XXXX</option>
                        <option value="XXXX:XXXX:XXXX:XXXX">XXXX:XXXX:XXXX:XXXX</option>
                      </select>
                    </div>
                    <div>
                      <label style={{ display: 'block', fontSize: 12, color: 'var(--text-secondary)', marginBottom: 5 }}>
                        Custom Prefix
                      </label>
                      <input
                        className="input-field mono"
                        maxLength={12}
                        value={uiKeyFormat.prefix}
                        onChange={(e) => {
                          setUiKeyFormat((prev) => ({ ...prev, prefix: e.target.value }));
                          setUiKeyFormatSavedMsg(null);
                        }}
                        placeholder="TATKAL"
                      />
                    </div>
                    <div>
                      <label style={{ display: 'block', fontSize: 12, color: 'var(--text-secondary)', marginBottom: 5 }}>
                        Separator
                      </label>
                      <select
                        className="input-field"
                        value={uiKeyFormat.separator}
                        onChange={(e) => {
                          setUiKeyFormat((prev) => ({ ...prev, separator: e.target.value as '-' | ' ' | ':' }));
                          setUiKeyFormatSavedMsg(null);
                        }}
                      >
                        <option value="-">Hyphen (-)</option>
                        <option value=" ">Space ( )</option>
                        <option value=":">Colon (:)</option>
                      </select>
                    </div>
                    <div>
                      <label style={{ display: 'block', fontSize: 12, color: 'var(--text-secondary)', marginBottom: 5 }}>
                        Block Size
                      </label>
                      <select
                        className="input-field"
                        value={uiKeyFormat.groupSize}
                        onChange={(e) => {
                          setUiKeyFormat((prev) => ({ ...prev, groupSize: Number(e.target.value) || 4 }));
                          setUiKeyFormatSavedMsg(null);
                        }}
                      >
                        <option value={4}>4 chars</option>
                        <option value={6}>6 chars</option>
                        <option value={8}>8 chars</option>
                      </select>
                    </div>
                  </div>

                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, alignItems: 'center' }}>
                    <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
                      <input
                        type="checkbox"
                        checked={uiKeyFormat.uppercase}
                        onChange={(e) => {
                          setUiKeyFormat((prev) => ({ ...prev, uppercase: e.target.checked }));
                          setUiKeyFormatSavedMsg(null);
                        }}
                      />
                      Uppercase characters
                    </label>
                    <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
                      <input
                        type="checkbox"
                        checked={uiKeyFormat.masked}
                        onChange={(e) => {
                          setUiKeyFormat((prev) => ({ ...prev, masked: e.target.checked }));
                          setUiKeyFormatSavedMsg(null);
                        }}
                      />
                      Mask middle blocks in preview
                    </label>
                    {uiKeyFormat.masked && (
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => setUiKeyFormat((prev) => ({ ...prev, revealPreview: !prev.revealPreview }))}
                      >
                        {uiKeyFormat.revealPreview ? 'Hide Preview' : 'Reveal Preview'}
                      </button>
                    )}
                  </div>

                  <div
                    className="glass-card-3d"
                    style={{
                      padding: '14px 16px',
                      borderRadius: 14,
                      display: 'flex',
                      flexWrap: 'wrap',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 12,
                    }}
                  >
                    <div>
                      <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: '0.08em', textTransform: 'uppercase', color: 'var(--text-muted)' }}>
                        Live Formatted Preview
                      </div>
                      <div className="mono" style={{ fontSize: 16, fontWeight: 800, color: 'var(--text-primary)', marginTop: 4, letterSpacing: '0.04em' }}>
                        {formattedPreview}
                      </div>
                    </div>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={() => {
                        try {
                          localStorage.setItem('tatkal_ui_key_format_v1', JSON.stringify(uiKeyFormat));
                          setUiKeyFormatSavedMsg('UI key display format saved locally.');
                        } catch {
                          setUiKeyFormatSavedMsg('Could not persist to localStorage.');
                        }
                      }}
                    >
                      Save Display Format
                    </button>
                  </div>

                  {uiKeyFormatSavedMsg && (
                    <div className="pill pill-ok" style={{ alignSelf: 'flex-start', padding: '6px 12px', borderRadius: 10 }}>
                      {uiKeyFormatSavedMsg}
                    </div>
                  )}
                </div>
              );
            })()}
          </section>

          <section className="glass-card" style={{ padding: 18 }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 10, marginBottom: 12 }}>
              <div>
                <h2 style={{ margin: 0, fontSize: 16, fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                  <Sparkles size={17} style={{ color: 'var(--cyan)' }} />
                  Owner Software Branding Controls
                </h2>
                <p style={{ margin: '4px 0 0', fontSize: 12.5, color: 'var(--text-secondary)' }}>
                  Customize the Software Name, Logo asset (URL or image upload), and Accent Preset across the portal without altering licensing or desktop core logic.
                </p>
              </div>
              <span className="pill pill-role-owner">OWNER BRANDING</span>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 12 }}>
              <div>
                <label style={{ display: 'block', fontSize: 12, color: 'var(--text-secondary)', marginBottom: 5 }}>
                  Software Name
                </label>
                <input
                  className="input-field"
                  value={ownerBranding.softwareName}
                  onChange={(e) => {
                    setOwnerBranding((prev) => ({ ...prev, softwareName: e.target.value }));
                    setBrandingMsg(null);
                  }}
                  placeholder="TATKAL PRO"
                />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: 12, color: 'var(--text-secondary)', marginBottom: 5 }}>
                  Logo Image URL (optional)
                </label>
                <input
                  className="input-field"
                  value={ownerBranding.logoUrl}
                  onChange={(e) => {
                    setOwnerBranding((prev) => ({ ...prev, logoUrl: e.target.value }));
                    setBrandingMsg(null);
                  }}
                  placeholder="Leave blank for default TATKAL PRO SVG"
                />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: 12, color: 'var(--text-secondary)', marginBottom: 5 }}>
                  Upload Custom Logo Asset
                </label>
                <input
                  className="input-field"
                  type="file"
                  accept="image/png,image/jpeg,image/svg+xml,image/webp"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    const reader = new FileReader();
                    reader.onload = () => {
                      if (typeof reader.result === 'string') {
                        setOwnerBranding((prev) => ({ ...prev, logoUrl: reader.result as string }));
                        setBrandingMsg('Logo image loaded — click Save Branding to apply.');
                      }
                    };
                    reader.readAsDataURL(file);
                  }}
                />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: 12, color: 'var(--text-secondary)', marginBottom: 5 }}>
                  Accent Preset
                </label>
                <select
                  className="input-field"
                  value={ownerBranding.accentPreset}
                  onChange={(e) => {
                    setOwnerBranding((prev) => ({
                      ...prev,
                      accentPreset: e.target.value as OwnerBrandingConfig['accentPreset'],
                    }));
                    setBrandingMsg(null);
                  }}
                >
                  <option value="indigo">Indigo Royal (Default)</option>
                  <option value="cyan">Electric Cyan</option>
                  <option value="emerald">Emerald Mint</option>
                  <option value="amber">Amber Gold</option>
                  <option value="violet">Violet Pulse</option>
                </select>
              </div>
            </div>

            <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'flex-end', gap: 10, marginTop: 14 }}>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => {
                  const resetVal: OwnerBrandingConfig = { softwareName: 'TATKAL PRO', logoUrl: '', accentPreset: 'indigo' };
                  setOwnerBranding(resetVal);
                  localStorage.setItem(OWNER_BRANDING_STORAGE_KEY, JSON.stringify(resetVal));
                  window.dispatchEvent(new Event('tatkal-branding-updated'));
                  setBrandingMsg('Branding reset to TATKAL PRO default.');
                }}
              >
                Reset Default
              </button>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => {
                  localStorage.setItem(OWNER_BRANDING_STORAGE_KEY, JSON.stringify(ownerBranding));
                  window.dispatchEvent(new Event('tatkal-branding-updated'));
                  setBrandingMsg('Owner branding saved and applied across portal.');
                }}
              >
                Save Branding
              </button>
            </div>
            {brandingMsg && (
              <div className="pill pill-ok" style={{ marginTop: 10, padding: '6px 12px', borderRadius: 10 }}>
                {brandingMsg}
              </div>
            )}
          </section>
        </div>
      )}

      {showCreateAdmin && (
        <UnifiedAccountModal
          members={members}
          ownerUsername={formatUsername(profile?.email)}
          availableQuota={ownerAvailable}
          defaultRole={createDefaultRole}
          onClose={() => setShowCreateAdmin(false)}
          onCreated={() => void loadData()}
          onInspectAdmin={(m) => {
            setActiveTab('branches');
            setInspectedAdminId(m.id);
          }}
        />
      )}

      {quotaTarget && (
        <QuotaModal
          target={quotaTarget}
          parentAvailable={ownerAvailable}
          onClose={() => setQuotaTarget(null)}
          onUpdated={() => void loadData()}
        />
      )}

      {passwordTarget && (
        <ResetChildPasswordModal
          target={passwordTarget}
          onClose={() => setPasswordTarget(null)}
          onReset={(uname) => setNotice(`Password updated for user "${uname}".`)}
        />
      )}

      {blockTarget && (
        <BlockUserModal
          target={blockTarget}
          onClose={() => setBlockTarget(null)}
          onConfirm={async (reason) => {
            await toggleUserActive(blockTarget.id, false, reason);
            setNotice(`Blocked @${formatUsername(blockTarget.email)} & downline branch: ${reason}`);
            await loadData();
          }}
        />
      )}

      {bulkUserBlockModal && (
        <ReasonModal
          title={`Block ${selectedUserIds.size} Selected User(s)`}
          description="Selected users (and all downlines/keys under their branches) will be locked immediately with this reason."
          confirmLabel="Block Selected Users"
          defaultReason="Bulk blocked by Owner"
          placeholder="Enter block reason (shown on login & key activation)…"
          onClose={() => setBulkUserBlockModal(false)}
          onConfirm={async (reason) => {
            const res = await ownerBulkUpdateUsers(Array.from(selectedUserIds), 'block', reason);
            setNotice(`Bulk user block: ${res.processed} account(s) locked (${reason}).`);
            setSelectedUserIds(new Set());
            await loadData();
          }}
        />
      )}

      <BillingSettlementModal
        member={billingTarget}
        onClose={() => setBillingTarget(null)}
        onSuccess={(msg) => {
          setNotice(msg);
          void loadData();
        }}
      />

      {cascadeDeleteTarget && (
        <CascadeDeleteModal
          target={cascadeDeleteTarget}
          onClose={() => setCascadeDeleteTarget(null)}
          onDeleted={(summary) => {
            setNotice(summary);
            if (inspectedAdminId === cascadeDeleteTarget.id) {
              setInspectedAdminId(null);
            }
            void loadData();
          }}
        />
      )}

      {deleteCustomerKeyTarget && (
        <ReasonModal
          title={`Delete Customer / License Key (${deleteCustomerKeyTarget.key_name || deleteCustomerKeyTarget.key_prefix})`}
          description={`Permanently delete license key "${deleteCustomerKeyTarget.full_key || deleteCustomerKeyTarget.key_prefix}". Any active desktop using this key will immediately fail verification.`}
          confirmLabel="Delete Key"
          defaultReason="Deleted by Owner"
          placeholder="Optional deletion reason…"
          onClose={() => setDeleteCustomerKeyTarget(null)}
          onConfirm={async (reason) => {
            await deleteLicenseKey(deleteCustomerKeyTarget.id, reason);
            setNotice(`Deleted customer / license key "${deleteCustomerKeyTarget.key_name || deleteCustomerKeyTarget.key_prefix}".`);
            await loadData();
          }}
        />
      )}
    </DashboardShell>
  );
}
