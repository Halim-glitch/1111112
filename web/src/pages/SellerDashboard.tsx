import { useCallback, useEffect, useState } from 'react';
import { Activity, Image as ImageIcon, KeyRound, LayoutDashboard } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { formatUsername } from '../lib/types';
import {
  fetchAccessibleLicenses,
  fetchBranchAnalytics,
  fetchKeyLogs,
  fetchSystemSettings,
} from '../lib/api';
import type { BranchAnalytics, KeyLog, LicenseKey } from '../lib/types';
import { DashboardShell, type NavItem } from '../components/DashboardShell';
import { LicenseManagementPanel } from '../components/LicenseManagementPanel';
import { BookingSuccessGallery } from '../components/BookingSuccessGallery';

export function SellerDashboard() {
  const { profile } = useAuth();
  const [activeTab, setActiveTab] = useState('keys');
  const [analytics, setAnalytics] = useState<BranchAnalytics | null>(null);
  const [licenses, setLicenses] = useState<LicenseKey[]>([]);
  const [logs, setLogs] = useState<KeyLog[]>([]);
  const [allowDirectReset, setAllowDirectReset] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [branchData, licList, logList, settings] = await Promise.all([
        fetchBranchAnalytics(),
        fetchAccessibleLicenses(),
        fetchKeyLogs(),
        fetchSystemSettings(),
      ]);
      setAnalytics(branchData);
      setLicenses(licList);
      setLogs(logList);
      const resetSetting = settings.find((s) => s.key === 'allow_seller_device_reset');
      setAllowDirectReset(Boolean(resetSetting?.value));
    } catch (err) {
      setError((err as Error).message || 'Failed to load seller console.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const availableQuota = analytics?.quota?.available ?? 0;

  const navItems: NavItem[] = [
    { id: 'keys', label: 'Generate & Keys', icon: <KeyRound size={16} /> },
    { id: 'gallery', label: 'Success Images', icon: <ImageIcon size={16} /> },
    { id: 'overview', label: 'Statistics', icon: <LayoutDashboard size={16} /> },
    { id: 'logs', label: 'Verification Logs', icon: <Activity size={16} /> },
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
    >
      {error && (
        <div className="pill pill-danger" style={{ padding: '9px 14px', borderRadius: 10, marginBottom: 14 }}>
          {error}
        </div>
      )}

      {activeTab === 'keys' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
          <div className="stat-grid">
            <div className="stat-tile">
              <div className="stat-label">Available Quota</div>
              <div className="stat-value" style={{ color: 'var(--cyan)' }}>{availableQuota}</div>
            </div>
            <div className="stat-tile">
              <div className="stat-label">Generated / Consumed</div>
              <div className="stat-value">{analytics?.quota?.consumed ?? 0}</div>
            </div>
            <div className="stat-tile">
              <div className="stat-label">Active Keys</div>
              <div className="stat-value" style={{ color: 'var(--ok)' }}>{analytics?.licenses.active ?? 0}</div>
            </div>
            <div className="stat-tile">
              <div className="stat-label">Published (Unused)</div>
              <div className="stat-value" style={{ color: 'var(--purple)' }}>{analytics?.licenses.published ?? 0}</div>
            </div>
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

      {activeTab === 'gallery' && (
        <BookingSuccessGallery licenses={licenses} members={analytics?.member_breakdown ?? []} />
      )}

      {activeTab === 'overview' && analytics && (
        <div className="stat-grid">
          <div className="stat-tile">
            <div className="stat-label">Total Keys</div>
            <div className="stat-value">{analytics.licenses.total}</div>
          </div>
          <div className="stat-tile">
            <div className="stat-label">Draft Keys</div>
            <div className="stat-value">{analytics.licenses.draft}</div>
          </div>
          <div className="stat-tile">
            <div className="stat-label">Published Keys</div>
            <div className="stat-value">{analytics.licenses.published}</div>
          </div>
          <div className="stat-tile">
            <div className="stat-label">Active Keys</div>
            <div className="stat-value" style={{ color: 'var(--ok)' }}>{analytics.licenses.active}</div>
          </div>
          <div className="stat-tile">
            <div className="stat-label">Expired Keys</div>
            <div className="stat-value" style={{ color: 'var(--warn)' }}>{analytics.licenses.expired}</div>
          </div>
          <div className="stat-tile">
            <div className="stat-label">Revoked / Blocked</div>
            <div className="stat-value" style={{ color: 'var(--danger)' }}>
              {analytics.licenses.revoked + analytics.licenses.blocked}
            </div>
          </div>
          <div className="stat-tile">
            <div className="stat-label">Total Activations</div>
            <div className="stat-value" style={{ color: 'var(--cyan)' }}>{analytics.licenses.total_activations}</div>
          </div>
          <div className="stat-tile">
            <div className="stat-label">Verification Failures</div>
            <div className="stat-value" style={{ color: 'var(--warn)' }}>{analytics.verification_failures}</div>
          </div>
        </div>
      )}

      {activeTab === 'logs' && (
        <section className="glass-card" style={{ padding: 18 }}>
          <h2 style={{ margin: '0 0 14px', fontSize: 16, fontWeight: 700 }}>Verification & Key History</h2>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Event</th>
                  <th>Device</th>
                  <th>IP Address</th>
                  <th>Details</th>
                  <th>Timestamp</th>
                </tr>
              </thead>
              <tbody>
                {logs.length === 0 ? (
                  <tr>
                    <td colSpan={5} style={{ textAlign: 'center', color: 'var(--text-secondary)', padding: 20 }}>
                      No verification history yet.
                    </td>
                  </tr>
                ) : (
                  logs.map((l) => (
                    <tr key={l.id}>
                      <td><span className="pill pill-cyan">{l.event_type}</span></td>
                      <td>{l.device_name || '—'}</td>
                      <td className="mono" style={{ fontSize: 12 }}>{l.ip_address || '—'}</td>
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
    </DashboardShell>
  );
}
