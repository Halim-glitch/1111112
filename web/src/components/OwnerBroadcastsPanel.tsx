import React, { useCallback, useEffect, useState } from 'react';
import { Bell, IndianRupee, Megaphone, Send } from 'lucide-react';
import {
  fetchPortalNotifications,
  fetchRolePaymentRates,
  saveRolePaymentRates,
  sendPortalNotification,
  togglePortalNotification,
  updateSystemSetting,
} from '../lib/api';
import {
  formatUsername,
  type MemberBreakdown,
  type PortalNotification,
  ROLE_LABEL_MAP,
  type RolePaymentRate,
} from '../lib/types';

export function OwnerBroadcastsPanel({
  members,
  initialNews,
  onChanged,
}: {
  members: MemberBreakdown[];
  initialNews: { date?: string; items?: unknown[] };
  onChanged: () => Promise<void> | void;
}) {
  const [rates, setRates] = useState<RolePaymentRate[]>([]);
  const [broadcastRateNotice, setBroadcastRateNotice] = useState(true);
  const [savingRates, setSavingRates] = useState(false);

  const [notifications, setNotifications] = useState<PortalNotification[]>([]);
  const [nType, setNType] = useState<PortalNotification['notification_type']>('due_reminder');
  const [nTargetRole, setNTargetRole] = useState('');
  const [nTargetUserId, setNTargetUserId] = useState('');
  const [nTitle, setNTitle] = useState('');
  const [nMessage, setNMessage] = useState('');
  const [nDueAmount, setNDueAmount] = useState('');
  const [nDueDate, setNDueDate] = useState('');
  const [sendingAlert, setSendingAlert] = useState(false);

  const [newsDate, setNewsDate] = useState(initialNews.date || new Date().toISOString().slice(0, 10));
  const [newsLines, setNewsLines] = useState(
    Array.isArray(initialNews.items) ? initialNews.items.map((x) => String(x ?? '')).join('\n') : '',
  );
  const [savingNews, setSavingNews] = useState(false);

  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadPanel = useCallback(async () => {
    try {
      const [r, n] = await Promise.all([fetchRolePaymentRates(), fetchPortalNotifications(false)]);
      setRates(r);
      setNotifications(n);
    } catch (err) {
      setErrorMsg((err as Error).message || 'Could not load rates & notifications.');
    }
  }, []);

  useEffect(() => {
    void loadPanel();
  }, [loadPanel]);

  useEffect(() => {
    if (initialNews.date !== undefined) {
      setNewsDate(initialNews.date || new Date().toISOString().slice(0, 10));
    }
    if (Array.isArray(initialNews.items)) {
      setNewsLines(initialNews.items.map((x) => String(x ?? '')).join('\n'));
    }
  }, [initialNews.date, initialNews.items]);

  const updateRateField = (
    targetRole: RolePaymentRate['target_role'],
    patch: Partial<RolePaymentRate>,
  ) => {
    setRates((prev) => prev.map((r) => (r.target_role === targetRole ? { ...r, ...patch } : r)));
  };

  const handleSaveRates = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingRates(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      await saveRolePaymentRates(
        rates.map((r) => ({
          target_role: r.target_role,
          rate_per_key: Number(r.rate_per_key) || 0,
          currency: r.currency || 'INR',
          billing_cycle: r.billing_cycle || 'per_key',
          notes: r.notes || '',
        })),
        broadcastRateNotice,
      );
      setStatusMsg('Role payment rates saved and pushed.');
      await Promise.all([loadPanel(), onChanged()]);
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setSavingRates(false);
    }
  };

  const handleSendAlert = async (e: React.FormEvent) => {
    e.preventDefault();
    setSendingAlert(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      await sendPortalNotification({
        title: nTitle.trim(),
        message: nMessage.trim(),
        type: nType,
        targetRole: nTargetUserId ? null : nTargetRole || null,
        targetUserId: nTargetUserId || null,
        dueAmount: nDueAmount ? Number(nDueAmount) : null,
        dueDate: nDueDate || null,
      });
      setNTitle('');
      setNMessage('');
      setNDueAmount('');
      setNDueDate('');
      setStatusMsg('Notification / due reminder pushed to portal banners.');
      await loadPanel();
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setSendingAlert(false);
    }
  };

  const handlePublishNews = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingNews(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const items = newsLines
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean);
      await updateSystemSetting('desktop_news', {
        date: newsDate.trim(),
        items,
      });
      setStatusMsg(`Desktop news published (${items.length} announcement line${items.length === 1 ? '' : 's'}).`);
      await onChanged();
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setSavingNews(false);
    }
  };

  const nonOwnerMembers = members.filter((m) => m.role !== 'owner');

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      {errorMsg && <div className="pill pill-danger" style={{ padding: '9px 14px', borderRadius: 10 }}>{errorMsg}</div>}
      {statusMsg && <div className="pill pill-ok" style={{ padding: '9px 14px', borderRadius: 10 }}>{statusMsg}</div>}

      {/* 1. Payment Rates Matrix */}
      <section className="glass-card" style={{ padding: 18 }}>
        <h2 style={{ margin: '0 0 6px', fontSize: 16, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 8 }}>
          <IndianRupee size={17} color="var(--cyan)" />
          Role Payment Rates & Push Broadcast
        </h2>
        <p style={{ margin: '0 0 14px', fontSize: 12.5, color: 'var(--text-secondary)' }}>
          Set official rates for Admin, Master, Super Seller, and Seller accounts. Each user sees their own role rate automatically.
        </p>

        <form onSubmit={handleSaveRates} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Role</th>
                  <th>Rate</th>
                  <th>Currency</th>
                  <th>Billing</th>
                  <th>Notes</th>
                </tr>
              </thead>
              <tbody>
                {rates.map((r) => (
                  <tr key={r.target_role}>
                    <td><span className="pill pill-cyan">{ROLE_LABEL_MAP[r.target_role]}</span></td>
                    <td>
                      <input
                        className="input-field"
                        type="number"
                        min={0}
                        step="0.01"
                        style={{ maxWidth: 120 }}
                        value={r.rate_per_key}
                        onChange={(e) => updateRateField(r.target_role, { rate_per_key: Number(e.target.value) || 0 })}
                      />
                    </td>
                    <td>
                      <input
                        className="input-field"
                        style={{ maxWidth: 80 }}
                        value={r.currency}
                        onChange={(e) => updateRateField(r.target_role, { currency: e.target.value })}
                      />
                    </td>
                    <td>
                      <select
                        className="input-field"
                        value={r.billing_cycle}
                        onChange={(e) =>
                          updateRateField(r.target_role, {
                            billing_cycle: e.target.value as RolePaymentRate['billing_cycle'],
                          })
                        }
                      >
                        <option value="per_key">Per Key</option>
                        <option value="monthly">Monthly</option>
                        <option value="custom">Custom</option>
                      </select>
                    </td>
                    <td>
                      <input
                        className="input-field"
                        placeholder="Optional note"
                        value={r.notes}
                        onChange={(e) => updateRateField(r.target_role, { notes: e.target.value })}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
              <input
                type="checkbox"
                checked={broadcastRateNotice}
                onChange={(e) => setBroadcastRateNotice(e.target.checked)}
              />
              Push live rate update alert banner to downline portals
            </label>
            <button type="submit" className="btn btn-primary" disabled={savingRates}>
              <Send size={14} />
              {savingRates ? 'Saving…' : 'Save & Push Rates'}
            </button>
          </div>
        </form>
      </section>

      {/* 2. Payment Due Reminders & Alerts */}
      <section className="glass-card" style={{ padding: 18 }}>
        <h2 style={{ margin: '0 0 6px', fontSize: 16, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 8 }}>
          <Bell size={17} color="var(--cyan)" />
          Payment Due Reminders & Portal Alerts
        </h2>
        <p style={{ margin: '0 0 14px', fontSize: 12.5, color: 'var(--text-secondary)' }}>
          Send urgent alerts or payment due notices to all roles, a specific role tier, or an individual user.
        </p>

        <form
          onSubmit={handleSendAlert}
          style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 12, marginBottom: 16 }}
        >
          <div>
            <label style={{ display: 'block', fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 4 }}>Type</label>
            <select
              className="input-field"
              value={nType}
              onChange={(e) => setNType(e.target.value as PortalNotification['notification_type'])}
            >
              <option value="due_reminder">Payment Due Reminder</option>
              <option value="alert">Alert Notice</option>
              <option value="announcement">Announcement</option>
            </select>
          </div>

          <div>
            <label style={{ display: 'block', fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 4 }}>Target Role</label>
            <select
              className="input-field"
              value={nTargetRole}
              disabled={Boolean(nTargetUserId)}
              onChange={(e) => setNTargetRole(e.target.value)}
            >
              <option value="">All Roles</option>
              <option value="admin">Admins Only</option>
              <option value="master">Masters Only</option>
              <option value="super_seller">Super Sellers Only</option>
              <option value="seller">Sellers Only</option>
            </select>
          </div>

          <div>
            <label style={{ display: 'block', fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 4 }}>Or Specific User</label>
            <select className="input-field" value={nTargetUserId} onChange={(e) => setNTargetUserId(e.target.value)}>
              <option value="">Role / Broadcast</option>
              {nonOwnerMembers.map((m) => (
                <option key={m.id} value={m.id}>
                  @{formatUsername(m.email)} ({ROLE_LABEL_MAP[m.role]})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label style={{ display: 'block', fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 4 }}>Due Amount (Optional)</label>
            <input
              className="input-field"
              type="number"
              min={0}
              step="0.01"
              value={nDueAmount}
              onChange={(e) => setNDueAmount(e.target.value)}
              placeholder="e.g. 5000"
            />
          </div>

          <div>
            <label style={{ display: 'block', fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 4 }}>Due Date (Optional)</label>
            <input className="input-field" type="date" value={nDueDate} onChange={(e) => setNDueDate(e.target.value)} />
          </div>

          <div style={{ gridColumn: '1 / -1' }}>
            <label style={{ display: 'block', fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 4 }}>Title</label>
            <input
              className="input-field"
              required
              value={nTitle}
              onChange={(e) => setNTitle(e.target.value)}
              placeholder="e.g. Pending Settlement Reminder"
            />
          </div>

          <div style={{ gridColumn: '1 / -1' }}>
            <label style={{ display: 'block', fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 4 }}>Message</label>
            <input
              className="input-field"
              required
              value={nMessage}
              onChange={(e) => setNMessage(e.target.value)}
              placeholder="e.g. Please clear your pending key dues before Friday 6 PM."
            />
          </div>

          <div style={{ gridColumn: '1 / -1', display: 'flex', justifyContent: 'flex-end' }}>
            <button type="submit" className="btn btn-primary" disabled={sendingAlert}>
              <Send size={14} />
              {sendingAlert ? 'Sending…' : 'Send Alert Banner'}
            </button>
          </div>
        </form>

        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr><th>Title</th><th>Type</th><th>Target</th><th>Due</th><th>Status</th><th>Action</th></tr>
            </thead>
            <tbody>
              {notifications.length === 0 ? (
                <tr>
                  <td colSpan={6} style={{ textAlign: 'center', color: 'var(--text-secondary)', padding: 16 }}>
                    No alerts sent yet.
                  </td>
                </tr>
              ) : (
                notifications.map((n) => (
                  <tr key={n.id}>
                    <td>
                      <div style={{ fontWeight: 700 }}>{n.title}</div>
                      <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>{n.message}</div>
                    </td>
                    <td><span className="pill pill-cyan">{n.notification_type}</span></td>
                    <td>{n.target_user_id ? 'Specific User' : n.target_role ? ROLE_LABEL_MAP[n.target_role] : 'All Roles'}</td>
                    <td>{n.due_amount !== null ? `INR ${n.due_amount}` : '—'}{n.due_date ? ` (${n.due_date})` : ''}</td>
                    <td>
                      <span className={`pill ${n.is_active ? 'pill-ok' : 'pill-draft'}`}>
                        {n.is_active ? 'Active' : 'Hidden'}
                      </span>
                    </td>
                    <td>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => void togglePortalNotification(n.id, !n.is_active).then(loadPanel)}
                      >
                        {n.is_active ? 'Dismiss' : 'Re-enable'}
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* 3. Desktop Startup News Broadcast */}
      <section className="glass-card" style={{ padding: 18 }}>
        <h2 style={{ margin: '0 0 6px', fontSize: 16, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 8 }}>
          <Megaphone size={17} color="var(--cyan)" />
          Desktop App Startup News & Announcements
        </h2>
        <p style={{ margin: '0 0 14px', fontSize: 12.5, color: 'var(--text-secondary)' }}>
          Shown automatically on desktop license activation and startup before entering the workspace. Users cannot skip without acknowledging.
        </p>

        <form onSubmit={handlePublishNews} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ maxWidth: 220 }}>
            <label style={{ display: 'block', fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 4 }}>News Date</label>
            <input className="input-field" value={newsDate} onChange={(e) => setNewsDate(e.target.value)} placeholder="e.g. 16-Dec-2026" />
          </div>

          <div>
            <label style={{ display: 'block', fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 4 }}>
              Announcement Lines (one item per line; leave empty to disable desktop news window)
            </label>
            <textarea
              className="input-field"
              rows={5}
              value={newsLines}
              onChange={(e) => setNewsLines(e.target.value)}
              placeholder={'Welcome to HUMERA PRO\nWORKING PAYMENT GATEWAY\nHDFC_QR SBI_QR PHONEPE_QR PAYTM_QR'}
            />
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
            <button type="submit" className="btn btn-primary" disabled={savingNews}>
              <Megaphone size={14} />
              {savingNews ? 'Publishing…' : 'Publish Desktop News'}
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}
