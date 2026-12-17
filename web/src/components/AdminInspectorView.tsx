import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, GitBranch, KeyRound, Receipt, Search, Sliders, Trash2, Users, Wallet } from 'lucide-react';
import { fetchPaymentSettlements } from '../lib/api';
import {
  formatUsername,
  getSubtreeMemberIds,
  getUplineChainInfo,
  ROLE_LABEL_MAP,
  type AppRole,
  type LicenseKey,
  type MemberBreakdown,
  type PaymentSettlement,
} from '../lib/types';
import { HierarchyTree } from './HierarchyTree';
import { CustomersEndUsersTable } from './CustomersEndUsersTable';

type InspectorTab = 'master' | 'super_seller' | 'seller' | 'customers' | 'tree' | 'settlements';

export function AdminInspectorView({
  admin,
  members,
  licenses,
  onBack,
  onBilling,
  onQuota,
  onResetPassword,
  onBlockToggle,
  onCascadeDelete,
  onDeleteLicense,
}: {
  admin: MemberBreakdown;
  members: MemberBreakdown[];
  licenses: LicenseKey[];
  onBack: () => void;
  onBilling: (m: MemberBreakdown) => void;
  onQuota: (m: MemberBreakdown) => void;
  onResetPassword: (m: MemberBreakdown) => void;
  onBlockToggle: (m: MemberBreakdown) => void;
  onCascadeDelete?: (m: MemberBreakdown) => void;
  onDeleteLicense?: (lic: LicenseKey) => void;
}) {
  const [tab, setTab] = useState<InspectorTab>('master');
  const [userSearch, setUserSearch] = useState('');
  const [settlements, setSettlements] = useState<PaymentSettlement[]>([]);
  const [loadingSettlements, setLoadingSettlements] = useState(false);

  useEffect(() => {
    let alive = true;
    setLoadingSettlements(true);
    void fetchPaymentSettlements(admin.id)
      .then((rows) => {
        if (alive) setSettlements(rows);
      })
      .catch(() => {
        if (alive) setSettlements([]);
      })
      .finally(() => {
        if (alive) setLoadingSettlements(false);
      });
    return () => {
      alive = false;
    };
  }, [admin.id]);

  const subtreeIds = useMemo(() => getSubtreeMemberIds(admin.id, members), [admin.id, members]);
  const branchMembers = useMemo(() => members.filter((m) => subtreeIds.has(m.id)), [members, subtreeIds]);
  const memberMap = useMemo(() => new Map(members.map((m) => [m.id, m])), [members]);

  const masters = useMemo(() => branchMembers.filter((m) => m.role === 'master'), [branchMembers]);
  const superSellers = useMemo(() => branchMembers.filter((m) => m.role === 'super_seller'), [branchMembers]);
  const sellers = useMemo(() => branchMembers.filter((m) => m.role === 'seller'), [branchMembers]);

  const branchLicenses = useMemo(
    () => licenses.filter((l) => subtreeIds.has(l.created_by) || subtreeIds.has(l.assigned_to)),
    [licenses, subtreeIds],
  );

  const activeTierList = useMemo(() => {
    const roleFilter: AppRole | null =
      tab === 'master' || tab === 'super_seller' || tab === 'seller' ? tab : null;
    if (!roleFilter) return [];
    const base =
      roleFilter === 'master' ? masters : roleFilter === 'super_seller' ? superSellers : sellers;
    const q = userSearch.trim().toLowerCase();
    if (!q) return base;
    return base.filter((m) => {
      const chain = getUplineChainInfo(m, memberMap);
      return (
        formatUsername(m.email).toLowerCase().includes(q) ||
        m.full_name.toLowerCase().includes(q) ||
        chain.parentLabel.toLowerCase().includes(q)
      );
    });
  }, [tab, masters, superSellers, sellers, userSearch, memberMap]);

  const activeLicCount = branchLicenses.filter((l) => l.status === 'active').length;
  const publishedLicCount = branchLicenses.filter((l) => l.status === 'published').length;
  const draftLicCount = branchLicenses.filter((l) => l.status === 'draft').length;

  return (
    <section className="glass-card" style={{ padding: 18, display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <button type="button" className="btn btn-secondary btn-sm" onClick={onBack}>
            <ArrowLeft size={14} /> Back to Admins
          </button>
          <div>
            <h2 style={{ margin: 0, fontSize: 17, fontWeight: 800 }}>
              Admin Branch: {admin.full_name || formatUsername(admin.email)} (@{formatUsername(admin.email)})
            </h2>
            <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 2 }}>
              1:1 branch details, wallet &amp; dues, separated downlines, and keys under this Admin only
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => onBilling(admin)}>
            <Wallet size={12} /> Rate / Mark Paid
          </button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => onQuota(admin)}>
            <Sliders size={12} /> Send Keys
          </button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => onResetPassword(admin)}>
            <KeyRound size={12} /> Reset Password
          </button>
          <button
            type="button"
            className={`btn btn-sm ${admin.is_active ? 'btn-danger' : 'btn-primary'}`}
            onClick={() => onBlockToggle(admin)}
          >
            {admin.is_active ? 'Block Admin' : 'Unblock Admin'}
          </button>
          {onCascadeDelete && (
            <button
              type="button"
              className="btn btn-danger btn-sm"
              onClick={() => onCascadeDelete(admin)}
              title="Cascade Delete Admin & Entire Downline"
            >
              <Trash2 size={12} /> Delete Admin
            </button>
          )}
        </div>
      </div>

      {!admin.is_active && admin.blocked_reason && (
        <div className="pill pill-danger" style={{ padding: '8px 12px', borderRadius: 10 }}>
          Blocked Reason: {admin.blocked_reason}
        </div>
      )}

      <div className="stat-grid">
        <div className="stat-tile">
          <div className="stat-label">Admin Key Wallet</div>
          <div className="stat-value" style={{ color: 'var(--cyan)' }}>{admin.available_quota}</div>
          <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginTop: 4 }}>
            Limit {admin.quota_limit} • Sent {admin.allocated_out ?? 0} • Used {admin.consumed}
          </div>
        </div>
        <div className="stat-tile">
          <div className="stat-label">
            {(admin.billing?.due_amount ?? 0) > 0 ? 'Pending Due (₹)' : 'Wallet Credit (₹)'}
          </div>
          <div
            className="stat-value"
            style={{ color: (admin.billing?.due_amount ?? 0) > 0 ? '#fca5a5' : '#6ee7b7' }}
          >
            {(admin.billing?.due_amount ?? 0) > 0
              ? `₹${admin.billing!.due_amount.toLocaleString('en-IN')}`
              : `₹${(admin.billing?.wallet_credit_remaining ?? 0).toLocaleString('en-IN')}`}
          </div>
          <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginTop: 4 }}>
            Rate {admin.billing?.rate_per_key ? `₹${admin.billing.rate_per_key}/key` : 'Unset'} • Paid ₹
            {((admin.billing?.initial_balance ?? 0) + (admin.billing?.total_paid ?? 0)).toLocaleString('en-IN')}
          </div>
        </div>
        <div className="stat-tile">
          <div className="stat-label">Exact Branch Downline</div>
          <div className="stat-value">{masters.length + superSellers.length + sellers.length}</div>
          <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginTop: 4 }}>
            Masters {masters.length} • Super Sellers {superSellers.length} • Sellers {sellers.length}
          </div>
        </div>
        <div className="stat-tile">
          <div className="stat-label">Branch Keys</div>
          <div className="stat-value" style={{ color: 'var(--purple)' }}>{branchLicenses.length}</div>
          <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginTop: 4 }}>
            Active {activeLicCount} • Published {publishedLicCount} • Draft {draftLicCount}
          </div>
        </div>
      </div>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, borderBottom: '1px solid var(--border-glass)', paddingBottom: 10 }}>
        <button type="button" className={`btn btn-sm ${tab === 'master' ? 'btn-primary' : 'btn-secondary'}`} onClick={() => setTab('master')}>
          <Users size={13} /> Masters ({masters.length})
        </button>
        <button type="button" className={`btn btn-sm ${tab === 'super_seller' ? 'btn-primary' : 'btn-secondary'}`} onClick={() => setTab('super_seller')}>
          <Users size={13} /> Super Sellers ({superSellers.length})
        </button>
        <button type="button" className={`btn btn-sm ${tab === 'seller' ? 'btn-primary' : 'btn-secondary'}`} onClick={() => setTab('seller')}>
          <Users size={13} /> Sellers ({sellers.length})
        </button>
        <button type="button" className={`btn btn-sm ${tab === 'customers' ? 'btn-primary' : 'btn-secondary'}`} onClick={() => setTab('customers')}>
          <KeyRound size={13} /> Branch Keys / Customers ({branchLicenses.length})
        </button>
        <button type="button" className={`btn btn-sm ${tab === 'tree' ? 'btn-primary' : 'btn-secondary'}`} onClick={() => setTab('tree')}>
          <GitBranch size={13} /> Hierarchy Tree
        </button>
        <button type="button" className={`btn btn-sm ${tab === 'settlements' ? 'btn-primary' : 'btn-secondary'}`} onClick={() => setTab('settlements')}>
          <Receipt size={13} /> Settlements ({settlements.length})
        </button>
      </div>

      {(tab === 'master' || tab === 'super_seller' || tab === 'seller') && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
            <div style={{ fontSize: 13.5, fontWeight: 700 }}>
              {ROLE_LABEL_MAP[tab]}s under @{formatUsername(admin.email)} ({activeTierList.length})
            </div>
            <div style={{ position: 'relative', minWidth: 240 }}>
              <Search size={14} style={{ position: 'absolute', left: 11, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
              <input
                className="input-field"
                style={{ paddingLeft: 32, paddingTop: 7, paddingBottom: 7 }}
                placeholder={`Search ${ROLE_LABEL_MAP[tab].toLowerCase()}s by name or parent…`}
                value={userSearch}
                onChange={(e) => setUserSearch(e.target.value)}
              />
            </div>
          </div>

          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Account</th>
                  <th>Immediate Parent</th>
                  <th>Balance (Avail / Used)</th>
                  <th>Rate &amp; Dues (₹)</th>
                  <th>Keys Gen</th>
                  <th>Status</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {activeTierList.length === 0 ? (
                  <tr>
                    <td colSpan={7} style={{ textAlign: 'center', color: 'var(--text-secondary)', padding: 20 }}>
                      No {ROLE_LABEL_MAP[tab].toLowerCase()} accounts in this Admin branch.
                    </td>
                  </tr>
                ) : (
                  activeTierList.map((m) => {
                    const chain = getUplineChainInfo(m, memberMap);
                    return (
                      <tr key={m.id}>
                        <td>
                          <div style={{ fontWeight: 700 }}>{m.full_name || formatUsername(m.email)}</div>
                          <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>@{formatUsername(m.email)}</div>
                        </td>
                        <td style={{ fontSize: 12, color: 'var(--text-secondary)' }}>@{chain.parentLabel}</td>
                        <td>
                          <strong style={{ color: 'var(--cyan)' }}>{m.available_quota}</strong> / {m.consumed} used
                        </td>
                        <td>
                          <div style={{ fontSize: 12, fontWeight: 600 }}>
                            {m.billing?.rate_per_key ? `₹${m.billing.rate_per_key}/key` : 'Rate unset'}
                          </div>
                          {m.billing && m.billing.due_amount > 0 ? (
                            <div style={{ fontSize: 11.5, color: '#fca5a5', fontWeight: 700 }}>
                              Due ₹{m.billing.due_amount.toLocaleString('en-IN')}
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
                        <td>
                          <span className={`pill ${m.is_active ? 'pill-ok' : 'pill-danger'}`}>
                            {m.is_active ? 'Active' : 'Blocked'}
                          </span>
                        </td>
                        <td>
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
                            <button type="button" className="btn btn-secondary btn-sm" onClick={() => onBilling(m)}>
                              <Wallet size={12} /> Rate / Mark Paid
                            </button>
                            <button type="button" className="btn btn-secondary btn-sm" onClick={() => onQuota(m)}>
                              <Sliders size={12} /> Send Keys
                            </button>
                            <button type="button" className="btn btn-secondary btn-sm" onClick={() => onResetPassword(m)}>
                              <KeyRound size={12} /> Reset Pwd
                            </button>
                            <button
                              type="button"
                              className={`btn btn-sm ${m.is_active ? 'btn-danger' : 'btn-primary'}`}
                              onClick={() => onBlockToggle(m)}
                            >
                              {m.is_active ? 'Block' : 'Unblock'}
                            </button>
                            {onCascadeDelete && (
                              <button
                                type="button"
                                className="btn btn-danger btn-sm"
                                onClick={() => onCascadeDelete(m)}
                                title={`Cascade Delete ${ROLE_LABEL_MAP[m.role]} & Downline`}
                              >
                                <Trash2 size={12} /> Delete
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
        </div>
      )}

      {tab === 'customers' && (
        <CustomersEndUsersTable
          title={`Branch Keys & Customers under @${formatUsername(admin.email)}`}
          licenses={branchLicenses}
          members={branchMembers}
          onDeleteLicense={onDeleteLicense}
        />
      )}

      {tab === 'tree' && (
        <HierarchyTree members={branchMembers} rootId={admin.id} />
      )}

      {tab === 'settlements' && (
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Amount Paid</th>
                <th>Rate Applied</th>
                <th>Keys Credited</th>
                <th>Previous Due</th>
                <th>Notes</th>
                <th>Date</th>
              </tr>
            </thead>
            <tbody>
              {loadingSettlements ? (
                <tr>
                  <td colSpan={6} style={{ textAlign: 'center', color: 'var(--text-secondary)', padding: 18 }}>
                    Loading settlements…
                  </td>
                </tr>
              ) : settlements.length === 0 ? (
                <tr>
                  <td colSpan={6} style={{ textAlign: 'center', color: 'var(--text-secondary)', padding: 18 }}>
                    No payment settlements recorded for this Admin yet.
                  </td>
                </tr>
              ) : (
                settlements.map((s) => (
                  <tr key={s.id}>
                    <td style={{ fontWeight: 700, color: '#6ee7b7' }}>₹{Number(s.amount_paid).toLocaleString('en-IN')}</td>
                    <td>₹{s.rate_applied}</td>
                    <td>+{s.keys_credited} keys</td>
                    <td>₹{Number(s.previous_due_amount).toLocaleString('en-IN')}</td>
                    <td style={{ color: 'var(--text-secondary)' }}>{s.notes || '—'}</td>
                    <td style={{ fontSize: 12 }}>{new Date(s.created_at).toLocaleString()}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
