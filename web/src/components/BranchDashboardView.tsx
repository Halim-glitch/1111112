import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BarChart3,
  GitBranch,
  Image as ImageIcon,
  KeyRound,
  LayoutDashboard,
  Search,
  Sliders,
  Sparkles,
  UserPlus,
  Users,
  Wallet,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { fetchAccessibleLicenses, fetchBranchAnalytics, fetchDemoGeneratorConfig, fetchPaymentSettlements, toggleUserActive } from '../lib/api';
import {
  formatUsername,
  getUplineChainInfo,
  type AppRole,
  type BranchAnalytics,
  CHILD_ROLE_MAP,
  type LicenseKey,
  type MemberBreakdown,
  type PaymentSettlement,
  ROLE_LABEL_MAP,
} from '../lib/types';
import { DashboardShell, type NavItem } from '../components/DashboardShell';
import { HierarchyTree } from '../components/HierarchyTree';
import { CreateChildModal } from '../components/CreateChildModal';
import { QuotaModal } from '../components/QuotaModal';
import { ResetChildPasswordModal } from '../components/ResetChildPasswordModal';
import { DemoSuccessGenerator } from '../components/DemoSuccessGenerator';
import { BlockUserModal } from '../components/BlockUserModal';
import { BillingSettlementModal } from '../components/BillingSettlementModal';
import { LicenseManagementPanel } from '../components/LicenseManagementPanel';
import { BookingSuccessGallery } from '../components/BookingSuccessGallery';
import { CustomersEndUsersTable } from '../components/CustomersEndUsersTable';
import { FinancialManagementPanel } from '../components/FinancialManagementPanel';

type BranchTierTab = 'master' | 'super_seller' | 'seller' | 'customers';

export function BranchDashboardView({
  role,
  title,
  subtitle,
  childPluralLabel,
}: {
  role: AppRole;
  title: string;
  subtitle: string;
  childPluralLabel: string;
}) {
  const { profile } = useAuth();
  const childRole = CHILD_ROLE_MAP[role];
  const defaultTierTab: BranchTierTab =
    role === 'admin' ? 'master' : role === 'master' ? 'super_seller' : 'seller';
  const [activeTab, setActiveTab] = useState('overview');
  const [tierTab, setTierTab] = useState<BranchTierTab>(defaultTierTab);
  const [overviewSearch, setOverviewSearch] = useState('');
  const [tierSearch, setTierSearch] = useState('');
  const [analytics, setAnalytics] = useState<BranchAnalytics | null>(null);
  const [licenses, setLicenses] = useState<LicenseKey[]>([]);
  const [settlements, setSettlements] = useState<PaymentSettlement[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [showCreateModal, setShowCreateModal] = useState(false);
  const [quotaTarget, setQuotaTarget] = useState<MemberBreakdown | null>(null);
  const [passwordTarget, setPasswordTarget] = useState<MemberBreakdown | null>(null);
  const [blockTarget, setBlockTarget] = useState<MemberBreakdown | null>(null);
  const [billingTarget, setBillingTarget] = useState<MemberBreakdown | null>(null);
  const [demoGenEnabled, setDemoGenEnabled] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [branchData, licList, demoCfg, settleList] = await Promise.all([
        fetchBranchAnalytics(),
        fetchAccessibleLicenses(),
        fetchDemoGeneratorConfig().catch(() => ({ enabled: false, roles: { admin: false, super_seller: false, seller: false } })),
        fetchPaymentSettlements().catch(() => []),
      ]);
      setAnalytics(branchData);
      setLicenses(licList);
      setSettlements(settleList);
      setDemoGenEnabled(Boolean(demoCfg.enabled) && (role === 'admin' || role === 'super_seller'));
    } catch (err) {
      setError((err as Error).message || 'Failed to load branch dashboard.');
    } finally {
      setLoading(false);
    }
  }, [role]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const members = analytics?.member_breakdown ?? [];
  const memberMap = useMemo(() => new Map(members.map((m) => [m.id, m])), [members]);
  const directChildren = members.filter((m) => m.parent_id === profile?.id);
  const masters = members.filter((m) => m.role === 'master');
  const superSellers = members.filter((m) => m.role === 'super_seller');
  const sellers = members.filter((m) => m.role === 'seller');
  const availableQuota = analytics?.quota?.available ?? 0;

  const filteredDirectChildren = useMemo(() => {
    const q = overviewSearch.trim().toLowerCase();
    if (!q) return directChildren;
    return directChildren.filter(
      (m) =>
        formatUsername(m.email).toLowerCase().includes(q) ||
        m.full_name.toLowerCase().includes(q),
    );
  }, [directChildren, overviewSearch]);

  const tierList = useMemo(() => {
    const base =
      tierTab === 'master'
        ? masters
        : tierTab === 'super_seller'
          ? superSellers
          : tierTab === 'seller'
            ? sellers
            : [];
    const q = tierSearch.trim().toLowerCase();
    if (!q) return base;
    return base.filter((m) => {
      const chain = getUplineChainInfo(m, memberMap);
      return (
        formatUsername(m.email).toLowerCase().includes(q) ||
        m.full_name.toLowerCase().includes(q) ||
        chain.parentLabel.toLowerCase().includes(q)
      );
    });
  }, [tierTab, tierSearch, masters, superSellers, sellers, memberMap]);

  const navItems: NavItem[] = [
    { id: 'overview', label: 'Overview', icon: <LayoutDashboard size={16} />, group: 'Overview' },
    { id: 'performance', label: 'Branch Performance', icon: <BarChart3 size={16} />, group: 'Overview' },
    { id: 'financial', label: 'Financial & Ledger', icon: <Wallet size={16} />, group: 'Financial Management' },
    { id: 'licenses', label: 'Key Generator & Licenses', icon: <KeyRound size={16} />, group: 'Keys & Media' },
    { id: 'gallery', label: 'Success Images', icon: <ImageIcon size={16} />, group: 'Keys & Media' },
    ...(demoGenEnabled && (role === 'admin' || role === 'super_seller')
      ? [{ id: 'demo-images', label: 'Demo Images', icon: <Sparkles size={16} />, group: 'Keys & Media' }]
      : []),
    { id: 'users', label: `${childPluralLabel} & Tiers`, icon: <Users size={16} />, group: 'Users & Hierarchy' },
    { id: 'tree', label: 'Downline Tree', icon: <GitBranch size={16} />, group: 'Users & Hierarchy' },
  ];

  const handleToggleUser = async (member: MemberBreakdown) => {
    if (member.is_active) {
      setBlockTarget(member);
      return;
    }
    try {
      await toggleUserActive(member.id, true, `Unblocked by ${ROLE_LABEL_MAP[role]}`);
      setNotice(`Account @${formatUsername(member.email)} and its downline access restored.`);
      await loadData();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  return (
    <DashboardShell
      title={title}
      subtitle={subtitle}
      navItems={navItems}
      activeTab={activeTab}
      onTabChange={setActiveTab}
      onRefresh={() => void loadData()}
      refreshing={loading}
      bannerSummary={{
        totalKeys: analytics?.licenses.total ?? 0,
        activeKeys: analytics?.licenses.active ?? 0,
        availableQuota,
      }}
      searchableRecords={{
        licenses,
        members,
        onSelectMember: (m) => {
          setActiveTab('users');
          setTierSearch(formatUsername(m.email));
        },
      }}
    >
      {error && (
        <div className="pill pill-danger" style={{ padding: '9px 14px', borderRadius: 10, marginBottom: 14 }}>
          {error}
        </div>
      )}

      {activeTab === 'overview' && analytics && (() => {
        const todayStr = new Date().toISOString().slice(0, 10);
        const todaysBranchKeys = licenses.filter((l) => String(l.created_at || '').slice(0, 10) === todayStr).length;
        const downlineGross = directChildren.reduce((sum, c) => sum + Number(c.billing?.gross_usage_amount ?? 0), 0);
        const downlinePaid = directChildren.reduce((sum, c) => sum + Number(c.billing?.total_paid ?? 0) + Number(c.billing?.initial_balance ?? 0), 0);
        const downlineDue = directChildren.reduce((sum, c) => sum + Number(c.billing?.due_amount ?? 0), 0);

        return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
          <div className="stat-grid">
            <div className="stat-tile owner-card-cyan">
              <div className="stat-label">Available Key Balance</div>
              <div className="stat-value" style={{ color: 'var(--cyan)' }}>{availableQuota}</div>
              <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginTop: 4 }}>
                Wallet {analytics.quota?.quota_limit ?? 0} • Sent {analytics.quota?.child_allocated ?? 0} • Used {analytics.quota?.consumed ?? 0}
              </div>
            </div>
            <div className="stat-tile owner-card-indigo">
              <div className="stat-label">{childPluralLabel}</div>
              <div className="stat-value" style={{ color: '#4f46e5' }}>{directChildren.length}</div>
              <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginTop: 4 }}>
                Total branch members: {analytics.users.total} • Active: {directChildren.filter((c) => c.is_active).length}
              </div>
            </div>
            <div className="stat-tile owner-card-purple">
              <div className="stat-label">Branch Keys</div>
              <div className="stat-value" style={{ color: 'var(--purple)' }}>{analytics.licenses.total}</div>
              <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginTop: 4 }}>
                Active {analytics.licenses.active} • Published {analytics.licenses.published} • Today +{todaysBranchKeys}
              </div>
            </div>
            <div className="stat-tile owner-card-rose">
              <div className="stat-label">Verification Failures</div>
              <div className="stat-value" style={{ color: analytics.verification_failures > 0 ? 'var(--danger)' : 'var(--ok)' }}>
                {analytics.verification_failures}
              </div>
              <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginTop: 4 }}>
                HWID mismatches, expired, revoked
              </div>
            </div>
            {analytics.billing && (
              <div className={`stat-tile ${analytics.billing.due_amount > 0 ? 'owner-card-amber' : 'owner-card-emerald'}`}>
                <div className="stat-label">
                  {analytics.billing.due_amount > 0 ? 'My Pending Due (₹)' : 'My Wallet Credit (₹)'}
                </div>
                <div
                  className="stat-value"
                  style={{ color: analytics.billing.due_amount > 0 ? 'var(--danger)' : 'var(--ok)' }}
                >
                  {analytics.billing.due_amount > 0
                    ? `₹${analytics.billing.due_amount.toLocaleString('en-IN')}`
                    : `₹${analytics.billing.wallet_credit_remaining.toLocaleString('en-IN')}`}
                </div>
                <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginTop: 4 }}>
                  Rate {analytics.billing.rate_per_key ? `₹${analytics.billing.rate_per_key}/key` : 'Unset'} • Paid ₹
                  {(analytics.billing.initial_balance + analytics.billing.total_paid).toLocaleString('en-IN')}
                </div>
              </div>
            )}
            <div className="stat-tile owner-card-amber">
              <div className="stat-label">Downline Dues Collectible</div>
              <div
                className="stat-value"
                style={{
                  color: downlineDue > 0 ? 'var(--warn)' : 'var(--ok)',
                }}
              >
                ₹{downlineDue.toLocaleString('en-IN')}
              </div>
              <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginTop: 4 }}>
                Gross Sales ₹{downlineGross.toLocaleString('en-IN')} • Funded ₹{downlinePaid.toLocaleString('en-IN')}
              </div>
            </div>
          </div>

          <section className="glass-card" style={{ padding: 18 }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 10, marginBottom: 12 }}>
              <h2 style={{ margin: 0, fontSize: 15, fontWeight: 700 }}>
                Direct {childPluralLabel} Summary ({filteredDirectChildren.length} / {directChildren.length})
              </h2>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
                <div style={{ position: 'relative', minWidth: 220 }}>
                  <Search size={14} style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
                  <input
                    className="input-field"
                    style={{ paddingLeft: 30, paddingTop: 6, paddingBottom: 6 }}
                    placeholder={`Search ${childPluralLabel.toLowerCase()}…`}
                    value={overviewSearch}
                    onChange={(e) => setOverviewSearch(e.target.value)}
                  />
                </div>
                {childRole && (
                  <button type="button" className="btn btn-primary btn-sm" onClick={() => setShowCreateModal(true)}>
                    <UserPlus size={14} /> Create {ROLE_LABEL_MAP[childRole]}
                  </button>
                )}
              </div>
            </div>
            {notice && (
            <div className="pill pill-ok" style={{ padding: '8px 12px', borderRadius: 10, marginBottom: 12 }}>
              {notice}
            </div>
          )}

          <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Account</th>
                    <th>Quota (Avail / Limit)</th>
                    <th>Rate &amp; Dues (₹)</th>
                    <th>Keys Generated</th>
                    <th>Active Keys</th>
                    <th>Status</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredDirectChildren.length === 0 ? (
                    <tr>
                      <td colSpan={7} style={{ textAlign: 'center', color: 'var(--text-secondary)', padding: 20 }}>
                        No {childPluralLabel.toLowerCase()} match your search.
                      </td>
                    </tr>
                  ) : (
                    filteredDirectChildren.map((m) => (
                      <tr key={m.id}>
                        <td>
                          <div style={{ fontWeight: 700 }}>{m.full_name || formatUsername(m.email)}</div>
                          <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>{formatUsername(m.email)}</div>
                        </td>
                        <td>
                          <strong style={{ color: 'var(--cyan)' }}>{m.available_quota}</strong> / {m.quota_limit}
                        </td>
                        <td>
                          <div style={{ fontSize: 12, fontWeight: 600 }}>
                            {m.billing?.rate_per_key ? `₹${m.billing.rate_per_key}/key` : 'Rate unset'}
                          </div>
                          {m.billing && m.billing.due_amount > 0 ? (
                            <div style={{ fontSize: 11.5, color: '#fca5a5', fontWeight: 700 }}>
                              Due ₹{m.billing.due_amount.toLocaleString('en-IN')} ({m.billing.due_keys}k)
                            </div>
                          ) : (
                            <div style={{ fontSize: 11.5, color: '#6ee7b7' }}>
                              {m.billing?.wallet_credit_remaining
                                ? `Credit ₹${m.billing.wallet_credit_remaining.toLocaleString('en-IN')}`
                                : 'No dues'}
                            </div>
                          )}
                        </td>
                        <td>{m.keys_generated}</td>
                        <td>{m.active_keys}</td>
                        <td>
                          <span className={`pill ${m.is_active ? 'pill-ok' : 'pill-danger'}`}>
                            {m.is_active ? 'Active' : 'Blocked'}
                          </span>
                          {!m.is_active && m.blocked_reason && (
                            <div style={{ fontSize: 11, color: '#fca5a5', marginTop: 4, maxWidth: 200 }}>
                              {m.blocked_reason}
                            </div>
                          )}
                        </td>
                        <td>
                          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setBillingTarget(m)}>
                            <Wallet size={12} /> Rate / Mark Paid
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </div>
        );
      })()}

      {activeTab === 'users' && (
        <section className="glass-card" style={{ padding: 18, display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
            <div>
              <h2 style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>{childPluralLabel}, Downlines &amp; Customers (1:1 Separated)</h2>
              <p style={{ margin: '3px 0 0', fontSize: 12.5, color: 'var(--text-secondary)' }}>
                Your available quota pool to allocate: <strong style={{ color: 'var(--cyan)' }}>{availableQuota}</strong>
              </p>
            </div>
            {childRole && (
              <button type="button" className="btn btn-primary btn-sm" onClick={() => setShowCreateModal(true)}>
                <UserPlus size={14} /> Create {ROLE_LABEL_MAP[childRole]}
              </button>
            )}
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, borderBottom: '1px solid var(--border-glass)', paddingBottom: 10 }}>
            {role === 'admin' && (
              <button
                type="button"
                className={`btn btn-sm ${tierTab === 'master' ? 'btn-primary' : 'btn-secondary'}`}
                onClick={() => {
                  setTierTab('master');
                  setTierSearch('');
                }}
              >
                Masters ({masters.length})
              </button>
            )}
            {(role === 'admin' || role === 'master') && (
              <button
                type="button"
                className={`btn btn-sm ${tierTab === 'super_seller' ? 'btn-primary' : 'btn-secondary'}`}
                onClick={() => {
                  setTierTab('super_seller');
                  setTierSearch('');
                }}
              >
                Super Sellers ({superSellers.length})
              </button>
            )}
            <button
              type="button"
              className={`btn btn-sm ${tierTab === 'seller' ? 'btn-primary' : 'btn-secondary'}`}
              onClick={() => {
                setTierTab('seller');
                setTierSearch('');
              }}
            >
              Sellers ({sellers.length})
            </button>
            <button
              type="button"
              className={`btn btn-sm ${tierTab === 'customers' ? 'btn-primary' : 'btn-secondary'}`}
              onClick={() => setTierTab('customers')}
            >
              Customers / End-Users ({licenses.length})
            </button>
          </div>

          {notice && (
            <div className="pill pill-ok" style={{ padding: '8px 12px', borderRadius: 10 }}>
              {notice}
            </div>
          )}

          {tierTab === 'customers' ? (
            <CustomersEndUsersTable title="Customers / End-Users in Your Branch" licenses={licenses} members={members} />
          ) : (
            <>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
                <div style={{ fontSize: 13.5, fontWeight: 700 }}>
                  {ROLE_LABEL_MAP[tierTab]}s ({tierList.length})
                </div>
                <div style={{ position: 'relative', minWidth: 250 }}>
                  <Search size={14} style={{ position: 'absolute', left: 11, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
                  <input
                    className="input-field"
                    style={{ paddingLeft: 32, paddingTop: 7, paddingBottom: 7 }}
                    placeholder={`Search ${ROLE_LABEL_MAP[tierTab].toLowerCase()}s by name, username, parent…`}
                    value={tierSearch}
                    onChange={(e) => setTierSearch(e.target.value)}
                  />
                </div>
              </div>

              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>User</th>
                      <th>Parent</th>
                      <th>Quota Limit</th>
                      <th>Used</th>
                      <th>Available</th>
                      <th>Rate &amp; Dues (₹)</th>
                      <th>Status</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {tierList.length === 0 ? (
                      <tr>
                        <td colSpan={8} style={{ textAlign: 'center', color: 'var(--text-secondary)', padding: 20 }}>
                          No {ROLE_LABEL_MAP[tierTab].toLowerCase()} accounts match your search.
                        </td>
                      </tr>
                    ) : (
                      tierList.map((m) => {
                        const isOwnerBlocked = !m.is_active && m.blocked_by_role === 'owner';
                        const chain = getUplineChainInfo(m, memberMap);
                        return (
                          <tr key={m.id}>
                            <td>
                              <div style={{ fontWeight: 700 }}>{m.full_name || formatUsername(m.email)}</div>
                              <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>@{formatUsername(m.email)}</div>
                            </td>
                            <td style={{ fontSize: 12, color: 'var(--text-secondary)' }}>@{chain.parentLabel}</td>
                            <td>{m.quota_limit}</td>
                            <td>{m.consumed}{typeof m.allocated_out === 'number' && m.allocated_out > 0 ? ` (Sent ${m.allocated_out})` : ''}</td>
                            <td style={{ color: 'var(--cyan)', fontWeight: 700 }}>{m.available_quota}</td>
                            <td>
                              <div style={{ fontSize: 12, fontWeight: 600 }}>
                                {m.billing?.rate_per_key ? `₹${m.billing.rate_per_key}/key` : 'Unset'}
                              </div>
                              {m.billing && m.billing.due_amount > 0 ? (
                                <div style={{ fontSize: 11.5, color: '#fca5a5', fontWeight: 700 }}>
                                  Due ₹{m.billing.due_amount.toLocaleString('en-IN')} ({m.billing.due_keys}k)
                                </div>
                              ) : (
                                <div style={{ fontSize: 11.5, color: '#6ee7b7' }}>
                                  {m.billing?.wallet_credit_remaining
                                    ? `Credit ₹${m.billing.wallet_credit_remaining.toLocaleString('en-IN')}`
                                    : 'Settled'}
                                </div>
                              )}
                              <div style={{ fontSize: 10.5, color: 'var(--text-secondary)' }}>
                                Paid ₹{((m.billing?.initial_balance ?? 0) + (m.billing?.total_paid ?? 0)).toLocaleString('en-IN')}
                              </div>
                            </td>
                            <td>
                              <span className={`pill ${m.is_active ? 'pill-ok' : 'pill-danger'}`}>
                                {m.is_active ? 'Active' : 'Blocked'}
                              </span>
                              {!m.is_active && m.blocked_reason && (
                                <div style={{ fontSize: 11, color: '#fca5a5', marginTop: 4, maxWidth: 200 }}>
                                  {m.blocked_reason}
                                </div>
                              )}
                            </td>
                            <td>
                              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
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
                                {isOwnerBlocked && role !== 'owner' ? (
                                  <span className="pill pill-danger">Blocked by Owner</span>
                                ) : (
                                  <button
                                    type="button"
                                    className={`btn btn-sm ${m.is_active ? 'btn-danger' : 'btn-primary'}`}
                                    onClick={() => void handleToggleUser(m)}
                                  >
                                    {m.is_active ? 'Block' : 'Unblock'}
                                  </button>
                                )}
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
      )}

      {activeTab === 'tree' && profile && (
        <section className="glass-card" style={{ padding: 18 }}>
          <h2 style={{ margin: '0 0 12px', fontSize: 16, fontWeight: 700 }}>Branch Hierarchy Tree</h2>
          <HierarchyTree members={members} rootId={profile.id} />
        </section>
      )}

      {activeTab === 'licenses' && (
        <LicenseManagementPanel
          role={role}
          availableQuota={availableQuota}
          licenses={licenses}
          members={members}
          onChanged={loadData}
        />
      )}

      {activeTab === 'gallery' && (
        <BookingSuccessGallery licenses={licenses} members={members} />
      )}

      {activeTab === 'financial' && (
        <FinancialManagementPanel
          role={role}
          currentProfile={profile}
          members={members}
          settlements={settlements}
          ownBilling={analytics?.billing ?? null}
          onChanged={loadData}
          onOpenMarkPaid={setBillingTarget}
        />
      )}

      {activeTab === 'performance' && analytics && (
        <section className="glass-card" style={{ padding: 18 }}>
          <h2 style={{ margin: '0 0 14px', fontSize: 16, fontWeight: 700 }}>Member-wise Key & Quota Performance</h2>
          {notice && (
            <div className="pill pill-ok" style={{ padding: '8px 12px', borderRadius: 10, marginBottom: 12 }}>
              {notice}
            </div>
          )}

          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Member</th>
                  <th>Role</th>
                  <th>Quota Limit</th>
                  <th>Consumed</th>
                  <th>Keys Generated</th>
                  <th>Keys Assigned</th>
                  <th>Active Keys</th>
                </tr>
              </thead>
              <tbody>
                {members.map((m) => (
                  <tr key={m.id}>
                    <td>
                      <div style={{ fontWeight: 700 }}>{m.full_name || formatUsername(m.email)}</div>
                      <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>{formatUsername(m.email)}</div>
                    </td>
                    <td><span className="pill pill-purple">{ROLE_LABEL_MAP[m.role]}</span></td>
                    <td>{m.quota_limit}</td>
                    <td>{m.consumed}</td>
                    <td>{m.keys_generated}</td>
                    <td>{m.keys_assigned}</td>
                    <td style={{ color: 'var(--ok)', fontWeight: 700 }}>{m.active_keys}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {activeTab === 'demo-images' && demoGenEnabled && (role === 'admin' || role === 'super_seller') && (
        <DemoSuccessGenerator role={role} />
      )}

      {showCreateModal && (
        <CreateChildModal
          parentRole={role}
          availableQuota={availableQuota}
          onClose={() => setShowCreateModal(false)}
          onCreated={() => void loadData()}
        />
      )}

      {quotaTarget && (
        <QuotaModal
          target={quotaTarget}
          parentAvailable={availableQuota}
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

      <BillingSettlementModal
        member={billingTarget}
        onClose={() => setBillingTarget(null)}
        onSuccess={(msg) => {
          setNotice(msg);
          void loadData();
        }}
      />
    </DashboardShell>
  );
}
