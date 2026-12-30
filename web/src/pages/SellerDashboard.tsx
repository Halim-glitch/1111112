import { useCallback, useEffect, useState } from 'react';
import { Image as ImageIcon, KeyRound, LayoutDashboard, Sparkles, Wallet } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { formatUsername } from '../lib/types';
import {
  fetchAccessibleLicenses,
  fetchBranchAnalytics,
  fetchDemoGeneratorConfig,
  fetchPaymentSettlements,
  fetchSystemSettings,
} from '../lib/api';
import type { BranchAnalytics, LicenseKey, PaymentSettlement } from '../lib/types';
import { DashboardShell, type NavItem } from '../components/DashboardShell';
import { LicenseManagementPanel } from '../components/LicenseManagementPanel';
import { BookingSuccessGallery } from '../components/BookingSuccessGallery';
import { DemoSuccessGenerator } from '../components/DemoSuccessGenerator';
import { FinancialManagementPanel } from '../components/FinancialManagementPanel';

export function SellerDashboard() {
  const { profile } = useAuth();
  const [activeTab, setActiveTab] = useState('keys');
  const [analytics, setAnalytics] = useState<BranchAnalytics | null>(null);
  const [licenses, setLicenses] = useState<LicenseKey[]>([]);
  const [settlements, setSettlements] = useState<PaymentSettlement[]>([]);
  const [allowDirectReset, setAllowDirectReset] = useState(false);
  const [demoGenEnabled, setDemoGenEnabled] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [branchData, licList, settings, settleList, demoCfg] = await Promise.all([
        fetchBranchAnalytics(),
        fetchAccessibleLicenses(),
        fetchSystemSettings(),
        profile?.id ? fetchPaymentSettlements(profile.id) : Promise.resolve([]),
        fetchDemoGeneratorConfig().catch(() => ({ enabled: false, roles: { admin: false, super_seller: false, seller: false } })),
      ]);
      setAnalytics(branchData);
      setLicenses(licList);
      setSettlements(settleList);
      setDemoGenEnabled(Boolean(demoCfg.enabled));
      const resetSetting = settings.find((s) => s.key === 'allow_seller_device_reset');
      setAllowDirectReset(Boolean(resetSetting?.value));
    } catch (err) {
      setError((err as Error).message || 'Failed to load seller console.');
    } finally {
      setLoading(false);
    }
  }, [profile?.id]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const availableQuota = analytics?.quota?.available ?? 0;
  const myBilling = analytics?.billing;

  const navItems: NavItem[] = [
    { id: 'overview', label: 'Statistics', icon: <LayoutDashboard size={16} />, group: 'Overview' },
    { id: 'keys', label: 'Customers & Keys', icon: <KeyRound size={16} />, group: 'Keys & Media' },
    { id: 'gallery', label: 'Success Images', icon: <ImageIcon size={16} />, group: 'Keys & Media' },
    ...(demoGenEnabled ? [{ id: 'demo-images', label: 'Demo Images', icon: <Sparkles size={16} />, group: 'Keys & Media' }] : []),
    { id: 'wallet', label: 'Wallet & Dues', icon: <Wallet size={16} />, group: 'Rates & Dues' },
  ];

  return (
    <DashboardShell
      title="Seller Licensing Console"
      subtitle={`Signed in as ${formatUsername(profile?.email)} • Generate, publish, copy keys, view evidence & request device resets`}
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
      searchableRecords={{ licenses }}
    >
      {error && (
        <div className="pill pill-danger" style={{ padding: '9px 14px', borderRadius: 10, marginBottom: 14 }}>
          {error}
        </div>
      )}

      {activeTab === 'keys' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
          <div className="stat-grid">
            <div className="stat-tile owner-card-cyan">
              <div className="stat-label">Available Quota</div>
              <div className="stat-value" style={{ color: 'var(--cyan)' }}>{availableQuota}</div>
            </div>
            <div className="stat-tile owner-card-indigo">
              <div className="stat-label">Generated / Consumed</div>
              <div className="stat-value" style={{ color: '#4f46e5' }}>{analytics?.quota?.consumed ?? 0}</div>
            </div>
            <div className="stat-tile owner-card-emerald">
              <div className="stat-label">Active Keys</div>
              <div className="stat-value" style={{ color: 'var(--ok)' }}>{analytics?.licenses.active ?? 0}</div>
            </div>
            <div className="stat-tile owner-card-purple">
              <div className="stat-label">Published (Unused)</div>
              <div className="stat-value" style={{ color: 'var(--purple)' }}>{analytics?.licenses.published ?? 0}</div>
            </div>
            {myBilling && (
              <>
                <div className="stat-tile owner-card-cyan">
                  <div className="stat-label">Your Key Rate</div>
                  <div className="stat-value" style={{ color: 'var(--cyan)' }}>
                    {myBilling.rate_per_key ? `₹${myBilling.rate_per_key}` : 'Unset'}
                  </div>
                </div>
                <div className={`stat-tile ${myBilling.due_amount > 0 ? 'owner-card-amber' : 'owner-card-emerald'}`}>
                  <div className="stat-label">{myBilling.due_amount > 0 ? 'Pending Due (₹)' : 'Wallet Credit (₹)'}</div>
                  <div
                    className="stat-value"
                    style={{ color: myBilling.due_amount > 0 ? 'var(--danger)' : 'var(--ok)' }}
                  >
                    {myBilling.due_amount > 0
                      ? `₹${myBilling.due_amount.toLocaleString('en-IN')}`
                      : `₹${myBilling.wallet_credit_remaining.toLocaleString('en-IN')}`}
                  </div>
                  <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginTop: 4 }}>
                    Paid ₹{(myBilling.initial_balance + myBilling.total_paid).toLocaleString('en-IN')} • {myBilling.billable_keys_used}k billed
                  </div>
                </div>
              </>
            )}
          </div>

          <LicenseManagementPanel
            role="seller"
            availableQuota={availableQuota}
            licenses={licenses}
            members={analytics?.member_breakdown ?? []}
            onChanged={loadData}
            allowSellerDirectReset={allowDirectReset}
          />
        </div>
      )}

      {activeTab === 'wallet' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
          <div className="stat-grid">
            <div className="stat-tile owner-card-cyan">
              <div className="stat-label">Available Key Balance</div>
              <div className="stat-value" style={{ color: 'var(--cyan)' }}>{availableQuota}</div>
              <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginTop: 4 }}>
                Total Allocated: {analytics?.quota?.quota_limit ?? 0} • Consumed: {analytics?.quota?.consumed ?? 0}
              </div>
            </div>
            <div className="stat-tile owner-card-indigo">
              <div className="stat-label">Applicable Key Rate</div>
              <div className="stat-value" style={{ color: 'var(--cyan)' }}>
                {myBilling?.rate_per_key ? `₹${myBilling.rate_per_key}/key` : 'Not set'}
              </div>
              <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginTop: 4 }}>
                Configured by your upline
              </div>
            </div>
            <div className="stat-tile owner-card-emerald">
              <div className="stat-label">Wallet Funded (Init + Paid)</div>
              <div className="stat-value" style={{ color: 'var(--ok)' }}>
                ₹{((myBilling?.initial_balance ?? 0) + (myBilling?.total_paid ?? 0)).toLocaleString('en-IN')}
              </div>
              <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginTop: 4 }}>
                Usage Gross: ₹{(myBilling?.gross_usage_amount ?? 0).toLocaleString('en-IN')} ({myBilling?.billable_keys_used ?? 0}k)
              </div>
            </div>
            <div className={`stat-tile ${(myBilling?.due_amount ?? 0) > 0 ? 'owner-card-amber' : 'owner-card-emerald'}`}>
              <div className="stat-label">{(myBilling?.due_amount ?? 0) > 0 ? 'Pending Due Amount' : 'Wallet Credit Remaining'}</div>
              <div
                className="stat-value"
                style={{ color: (myBilling?.due_amount ?? 0) > 0 ? 'var(--danger)' : 'var(--ok)' }}
              >
                {(myBilling?.due_amount ?? 0) > 0
                  ? `₹${myBilling!.due_amount.toLocaleString('en-IN')}`
                  : `₹${(myBilling?.wallet_credit_remaining ?? 0).toLocaleString('en-IN')}`}
              </div>
              <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginTop: 4 }}>
                {(myBilling?.due_amount ?? 0) > 0
                  ? `${myBilling!.due_keys} billable key(s) due to upline`
                  : 'All settled'}
              </div>
            </div>
          </div>

          <section className="glass-card" style={{ padding: 18 }}>
            <h2 style={{ margin: '0 0 12px', fontSize: 16, fontWeight: 700 }}>
              Payment Settlement Receipts ({settlements.length})
            </h2>
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Amount Paid</th>
                    <th>Rate Applied</th>
                    <th>Keys Credited</th>
                    <th>Notes</th>
                    <th>Date</th>
                  </tr>
                </thead>
                <tbody>
                  {settlements.length === 0 ? (
                    <tr>
                      <td colSpan={5} style={{ textAlign: 'center', color: 'var(--text-secondary)', padding: 20 }}>
                        No payment settlements recorded yet.
                      </td>
                    </tr>
                  ) : (
                    settlements.map((s) => (
                      <tr key={s.id}>
                        <td style={{ fontWeight: 700, color: 'var(--ok)' }}>₹{Number(s.amount_paid).toLocaleString('en-IN')}</td>
                        <td>₹{s.rate_applied || 0}</td>
                        <td>+{s.keys_credited} keys</td>
                        <td style={{ color: 'var(--text-secondary)' }}>{s.notes || '—'}</td>
                        <td style={{ fontSize: 12 }}>{new Date(s.created_at).toLocaleString()}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>

          <FinancialManagementPanel
            role="seller"
            currentProfile={profile}
            members={analytics?.member_breakdown ?? []}
            settlements={settlements}
            ownBilling={myBilling ?? null}
            onChanged={loadData}
          />
        </div>
      )}

      {activeTab === 'gallery' && (
        <BookingSuccessGallery licenses={licenses} members={analytics?.member_breakdown ?? []} />
      )}

      {activeTab === 'demo-images' && demoGenEnabled && (
        <DemoSuccessGenerator role="seller" />
      )}

      {activeTab === 'overview' && analytics && (() => {
        const todayStr = new Date().toISOString().slice(0, 10);
        const todaysKeys = licenses.filter((l) => String(l.created_at || '').slice(0, 10) === todayStr).length;
        const todaysPaid = settlements
          .filter((s) => String(s.created_at || '').slice(0, 10) === todayStr)
          .reduce((sum, s) => sum + Number(s.amount_paid || 0), 0);

        return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
          <div className="stat-grid">
            <div className="stat-tile owner-card-emerald">
              <div className="stat-label">Today&apos;s Sales &amp; Keys</div>
              <div className="stat-value" style={{ color: 'var(--ok)' }}>+{todaysKeys}</div>
              <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginTop: 4 }}>
                Paid today: ₹{todaysPaid.toLocaleString('en-IN')}
              </div>
            </div>
            <div className="stat-tile owner-card-indigo">
              <div className="stat-label">Total Keys</div>
              <div className="stat-value" style={{ color: '#4f46e5' }}>{analytics.licenses.total}</div>
            </div>
            <div className="stat-tile owner-card-slate">
              <div className="stat-label">Draft Keys</div>
              <div className="stat-value">{analytics.licenses.draft}</div>
            </div>
            <div className="stat-tile owner-card-purple">
              <div className="stat-label">Published Keys</div>
              <div className="stat-value" style={{ color: 'var(--purple)' }}>{analytics.licenses.published}</div>
            </div>
            <div className="stat-tile owner-card-emerald">
              <div className="stat-label">Active Keys</div>
              <div className="stat-value" style={{ color: 'var(--ok)' }}>{analytics.licenses.active}</div>
            </div>
            <div className="stat-tile owner-card-amber">
              <div className="stat-label">Expired Keys</div>
              <div className="stat-value" style={{ color: 'var(--warn)' }}>{analytics.licenses.expired}</div>
            </div>
            <div className="stat-tile owner-card-rose">
              <div className="stat-label">Revoked / Blocked</div>
              <div className="stat-value" style={{ color: 'var(--danger)' }}>
                {analytics.licenses.revoked + analytics.licenses.blocked}
              </div>
            </div>
            <div className="stat-tile owner-card-cyan">
              <div className="stat-label">Total Activations</div>
              <div className="stat-value" style={{ color: 'var(--cyan)' }}>{analytics.licenses.total_activations}</div>
            </div>
          </div>
        </div>
        );
      })()}
    </DashboardShell>
  );
}
