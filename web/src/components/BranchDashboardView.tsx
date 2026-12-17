import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  BarChart3,
  GitBranch,
  Image as ImageIcon,
  KeyRound,
  LayoutDashboard,
  Sliders,
  UserPlus,
  Users,
  Wallet,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { fetchAccessibleLicenses, fetchBranchAnalytics, fetchKeyLogs, toggleUserActive } from '../lib/api';
import {
  formatUsername,
  type AppRole,
  type BranchAnalytics,
  CHILD_ROLE_MAP,
  type KeyLog,
  type LicenseKey,
  type MemberBreakdown,
  ROLE_LABEL_MAP,
} from '../lib/types';
import { DashboardShell, type NavItem } from '../components/DashboardShell';
import { HierarchyTree } from '../components/HierarchyTree';
import { CreateChildModal } from '../components/CreateChildModal';
import { QuotaModal } from '../components/QuotaModal';
import { ResetChildPasswordModal } from '../components/ResetChildPasswordModal';
import { BlockUserModal } from '../components/BlockUserModal';
import { BillingSettlementModal } from '../components/BillingSettlementModal';
import { LicenseManagementPanel } from '../components/LicenseManagementPanel';
import { BookingSuccessGallery } from '../components/BookingSuccessGallery';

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
  const [activeTab, setActiveTab] = useState('overview');
  const [analytics, setAnalytics] = useState<BranchAnalytics | null>(null);
  const [licenses, setLicenses] = useState<LicenseKey[]>([]);
  const [logs, setLogs] = useState<KeyLog[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [showCreateModal, setShowCreateModal] = useState(false);
  const [quotaTarget, setQuotaTarget] = useState<MemberBreakdown | null>(null);
  const [passwordTarget, setPasswordTarget] = useState<MemberBreakdown | null>(null);
  const [blockTarget, setBlockTarget] = useState<MemberBreakdown | null>(null);
  const [billingTarget, setBillingTarget] = useState<MemberBreakdown | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [branchData, licList, logList] = await Promise.all([
        fetchBranchAnalytics(),
        fetchAccessibleLicenses(),
        fetchKeyLogs(),
      ]);
      setAnalytics(branchData);
      setLicenses(licList);
      setLogs(logList);
    } catch (err) {
      setError((err as Error).message || 'Failed to load branch dashboard.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const members = analytics?.member_breakdown ?? [];
  const directChildren = members.filter((m) => m.parent_id === profile?.id);
  const availableQuota = analytics?.quota?.available ?? 0;

  const navItems: NavItem[] = [
    { id: 'overview', label: 'Overview', icon: <LayoutDashboard size={16} /> },
    { id: 'users', label: childPluralLabel, icon: <Users size={16} /> },
    { id: 'tree', label: 'Downline Tree', icon: <GitBranch size={16} /> },
    { id: 'licenses', label: 'Licenses & Keys', icon: <KeyRound size={16} /> },
    { id: 'gallery', label: 'Success Images', icon: <ImageIcon size={16} /> },
    { id: 'performance', label: 'Branch Performance', icon: <BarChart3 size={16} /> },
    { id: 'activity', label: 'Recent Activity', icon: <Activity size={16} /> },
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
    >
      {error && (
        <div className="pill pill-danger" style={{ padding: '9px 14px', borderRadius: 10, marginBottom: 14 }}>
          {error}
        </div>
      )}

      {activeTab === 'overview' && analytics && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
          <div className="stat-grid">
            <div className="stat-tile">
              <div className="stat-label">Available Key Balance</div>
              <div className="stat-value" style={{ color: 'var(--cyan)' }}>{availableQuota}</div>
              <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginTop: 4 }}>
                Wallet {analytics.quota?.quota_limit ?? 0} • Sent {analytics.quota?.child_allocated ?? 0} • Used {analytics.quota?.consumed ?? 0}
              </div>
            </div>
            <div className="stat-tile">
              <div className="stat-label">{childPluralLabel}</div>
              <div className="stat-value">{directChildren.length}</div>
              <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginTop: 4 }}>
                Total branch members: {analytics.users.total}
              </div>
            </div>
            <div className="stat-tile">
              <div className="stat-label">Branch Keys</div>
              <div className="stat-value" style={{ color: 'var(--purple)' }}>{analytics.licenses.total}</div>
              <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginTop: 4 }}>
                Active {analytics.licenses.active} • Published {analytics.licenses.published} • Draft {analytics.licenses.draft}
              </div>
            </div>
            <div className="stat-tile">
              <div className="stat-label">Verification Failures</div>
              <div className="stat-value" style={{ color: analytics.verification_failures > 0 ? 'var(--warn)' : 'var(--ok)' }}>
                {analytics.verification_failures}
              </div>
              <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginTop: 4 }}>
                HWID mismatches, expired, revoked
              </div>
            </div>
            {analytics.billing && (
              <div className="stat-tile">
                <div className="stat-label">
                  {analytics.billing.due_amount > 0 ? 'My Pending Due (₹)' : 'My Wallet Credit (₹)'}
                </div>
                <div
                  className="stat-value"
                  style={{ color: analytics.billing.due_amount > 0 ? '#fca5a5' : '#6ee7b7' }}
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
            <div className="stat-tile">
              <div className="stat-label">Downline Dues Collectible</div>
              <div
                className="stat-value"
                style={{
                  color: directChildren.some((c) => (c.billing?.due_amount ?? 0) > 0) ? '#fcd34d' : '#6ee7b7',
                }}
              >
                ₹{directChildren
                  .reduce((sum, c) => sum + Number(c.billing?.due_amount ?? 0), 0)
                  .toLocaleString('en-IN')}
              </div>
              <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginTop: 4 }}>
                From {directChildren.filter((c) => (c.billing?.due_amount ?? 0) > 0).length} direct {childPluralLabel.toLowerCase()}
              </div>
            </div>
          </div>

          <section className="glass-card" style={{ padding: 18 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
              <h2 style={{ margin: 0, fontSize: 15, fontWeight: 700 }}>Direct {childPluralLabel} Summary</h2>
              {childRole && (
                <button type="button" className="btn btn-primary btn-sm" onClick={() => setShowCreateModal(true)}>
                  <UserPlus size={14} /> Create {ROLE_LABEL_MAP[childRole]}
                </button>
              )}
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
                  {directChildren.length === 0 ? (
                    <tr>
                      <td colSpan={7} style={{ textAlign: 'center', color: 'var(--text-secondary)', padding: 20 }}>
                        No {childPluralLabel.toLowerCase()} created yet.
                      </td>
                    </tr>
                  ) : (
                    directChildren.map((m) => (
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
      )}

      {activeTab === 'users' && (
        <section className="glass-card" style={{ padding: 18 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
            <div>
              <h2 style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>{childPluralLabel} Management & Quota Allocation</h2>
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

          {notice && (
            <div className="pill pill-ok" style={{ padding: '8px 12px', borderRadius: 10, marginBottom: 12 }}>
              {notice}
            </div>
          )}

          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>User</th>
                  <th>Role</th>
                  <th>Quota Limit</th>
                  <th>Used</th>
                  <th>Available</th>
                  <th>Rate &amp; Dues (₹)</th>
                  <th>Status</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {members
                  .filter((m) => m.id !== profile?.id)
                  .map((m) => {
                    const isOwnerBlocked = !m.is_active && m.blocked_by_role === 'owner';
                    return (
                      <tr key={m.id}>
                        <td>
                          <div style={{ fontWeight: 700 }}>{m.full_name || formatUsername(m.email)}</div>
                          <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>{formatUsername(m.email)}</div>
                        </td>
                        <td><span className="pill pill-cyan">{ROLE_LABEL_MAP[m.role]}</span></td>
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
                  })}
              </tbody>
            </table>
          </div>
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

      {activeTab === 'activity' && (
        <section className="glass-card" style={{ padding: 18 }}>
          <h2 style={{ margin: '0 0 14px', fontSize: 16, fontWeight: 700 }}>Recent Branch Key Activity</h2>
          {notice && (
            <div className="pill pill-ok" style={{ padding: '8px 12px', borderRadius: 10, marginBottom: 12 }}>
              {notice}
            </div>
          )}

          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Event</th>
                  <th>Actor</th>
                  <th>Key</th>
                  <th>Device</th>
                  <th>Details</th>
                  <th>Time</th>
                </tr>
              </thead>
              <tbody>
                {(analytics?.recent_activity?.length ? analytics.recent_activity : null) ? (
                  analytics!.recent_activity!.map((a) => (
                    <tr key={a.id}>
                      <td><span className="pill pill-cyan">{a.event_type}</span></td>
                      <td>
                        <div>{formatUsername(a.actor_email) || 'System'}</div>
                        {a.actor_role && (
                          <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{ROLE_LABEL_MAP[a.actor_role]}</div>
                        )}
                      </td>
                      <td>
                        {a.key_name && <div style={{ fontWeight: 700, color: 'var(--cyan)' }}>{a.key_name}</div>}
                        <div className="mono" style={{ fontSize: 11.5 }}>{a.key_prefix || '—'}</div>
                      </td>
                      <td>{a.device_name || '—'}</td>
                      <td className="mono" style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                        {JSON.stringify(a.details)}
                      </td>
                      <td style={{ fontSize: 12 }}>{new Date(a.created_at).toLocaleString()}</td>
                    </tr>
                  ))
                ) : logs.length === 0 ? (
                  <tr>
                    <td colSpan={6} style={{ textAlign: 'center', color: 'var(--text-secondary)', padding: 20 }}>
                      No recent key logs in your branch.
                    </td>
                  </tr>
                ) : (
                  logs.map((l) => (
                    <tr key={l.id}>
                      <td><span className="pill pill-cyan">{l.event_type}</span></td>
                      <td>—</td>
                      <td>—</td>
                      <td>{l.device_name || '—'}</td>
                      <td className="mono" style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                        {JSON.stringify(l.details)}
                      </td>
                      <td style={{ fontSize: 12 }}>{new Date(l.created_at).toLocaleString()}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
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
