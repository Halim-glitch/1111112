import React, { useCallback, useEffect, useState } from 'react';
import { Bell, Gift, IndianRupee, Link2, Megaphone, Send, Sliders } from 'lucide-react';
import {
  fetchPortalNotifications,
  fetchRolePaymentRates,
  fetchSystemSettings,
  fetchUserPaymentRates,
  saveRolePaymentRates,
  sendPortalNotification,
  setUserPaymentRate,
  togglePortalNotification,
  updateSystemSetting,
} from '../lib/api';
import {
  formatUsername,
  type MemberBreakdown,
  type PortalNotification,
  ROLE_LABEL_MAP,
  type RolePaymentRate,
  type UserPaymentRate,
} from '../lib/types';

export type BroadcastPartition = 'all' | 'rates' | 'dues' | 'news' | 'offers' | 'telegram' | 'rules';

export function OwnerBroadcastsPanel({
  members,
  initialNews,
  onChanged,
  initialPartition = 'all',
  lockedPartition = false,
}: {
  members: MemberBreakdown[];
  initialNews: { date?: string; items?: unknown[] };
  onChanged: () => Promise<void> | void;
  initialPartition?: BroadcastPartition;
  lockedPartition?: boolean;
}) {
  const [rates, setRates] = useState<RolePaymentRate[]>([]);
  const [userRates, setUserRates] = useState<UserPaymentRate[]>([]);
  const [selectedRateUserId, setSelectedRateUserId] = useState('');
  const [userRateValue, setUserRateValue] = useState('');
  const [userRateCurrency, setUserRateCurrency] = useState('INR');
  const [userRateCycle, setUserRateCycle] = useState<'per_key' | 'monthly' | 'custom'>('per_key');
  const [userRateNotes, setUserRateNotes] = useState('');
  const [savingUserRate, setSavingUserRate] = useState(false);

  const [broadcastRateNotice, setBroadcastRateNotice] = useState(true);
  const [savingRates, setSavingRates] = useState(false);

  // Demo keys toggle + duration + Monthly (30d) extension control + Login Demo + Buy-N-Get-M Offer + support links
  const [demoEnabled, setDemoEnabled] = useState(true);
  const [loginDemoEnabled, setLoginDemoEnabled] = useState(true);
  const [demoDays, setDemoDays] = useState(2);
  const [allowExtendedDuration, setAllowExtendedDuration] = useState(false);
  const [maxDownlineDays, setMaxDownlineDays] = useState(30);
  const [savingRules, setSavingRules] = useState(false);
  const [offerEnabled, setOfferEnabled] = useState(false);
  const [offerBuyCount, setOfferBuyCount] = useState(10);
  const [offerFreeCount, setOfferFreeCount] = useState(2);
  const [savingOffer, setSavingOffer] = useState(false);
  const [telegramUrl, setTelegramUrl] = useState('');
  const [whatsappUrl, setWhatsappUrl] = useState('');
  const [savingLinks, setSavingLinks] = useState(false);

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
  const [partitionTab, setPartitionTab] = useState<BroadcastPartition>(initialPartition);

  useEffect(() => {
    setPartitionTab(initialPartition);
  }, [initialPartition]);

  const loadPanel = useCallback(async () => {
    try {
      const [r, ur, n, cfg] = await Promise.all([
        fetchRolePaymentRates(),
        fetchUserPaymentRates(),
        fetchPortalNotifications(false),
        fetchSystemSettings(),
      ]);
      setRates(r);
      setUserRates(ur);
      setNotifications(n);
      const getVal = (k: string) => cfg.find((s) => s.key === k)?.value;
      const extEnabled = Boolean(getVal('allow_extended_duration'));
      setDemoEnabled(Boolean(getVal('demo_keys_enabled')));
      setLoginDemoEnabled(getVal('login_demo_create_enabled') === undefined ? true : Boolean(getVal('login_demo_create_enabled')));
      setDemoDays(Math.min(30, Math.max(1, Number(getVal('demo_key_duration_days') ?? 2) || 2)));
      setAllowExtendedDuration(extEnabled);
      setMaxDownlineDays(
        extEnabled
          ? Math.min(3650, Math.max(1, Number(getVal('max_downline_duration_days') ?? 30) || 30))
          : 30,
      );
      setOfferEnabled(Boolean(getVal('promo_offer_enabled')));
      setOfferBuyCount(Math.max(1, Number(getVal('promo_offer_buy_count') ?? 10) || 10));
      setOfferFreeCount(Math.max(1, Number(getVal('promo_offer_free_count') ?? 2) || 2));
      setTelegramUrl(String(getVal('support_telegram_url') ?? ''));
      setWhatsappUrl(String(getVal('support_whatsapp_url') ?? ''));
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
          rate_per_key: r.rate_per_key === null || r.rate_per_key === undefined || Number.isNaN(Number(r.rate_per_key))
            ? null
            : Number(r.rate_per_key),
          currency: r.currency || 'INR',
          billing_cycle: r.billing_cycle || 'per_key',
          notes: r.notes || '',
        })),
        broadcastRateNotice,
      );
      setStatusMsg('Role-isolated payment rates saved cleanly.');
      await Promise.all([loadPanel(), onChanged()]);
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setSavingRates(false);
    }
  };

  const handleSaveUserRate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedRateUserId) return;
    setSavingUserRate(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const parsed = userRateValue.trim() === '' ? null : Number(userRateValue);
      await setUserPaymentRate({
        userId: selectedRateUserId,
        ratePerKey: parsed,
        currency: userRateCurrency,
        billingCycle: userRateCycle,
        notes: userRateNotes,
        broadcastNotice: parsed !== null,
      });
      setStatusMsg('Individual user rate updated (isolated to selected user only).');
      await Promise.all([loadPanel(), onChanged()]);
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setSavingUserRate(false);
    }
  };

  const handleSaveDemoAndCap = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingRules(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const cappedMax = allowExtendedDuration
        ? Math.min(3650, Math.max(1, Number(maxDownlineDays) || 30))
        : 30;
      const cappedDemo = Math.min(30, Math.max(1, Number(demoDays) || 2));
      await Promise.all([
        updateSystemSetting('demo_keys_enabled', demoEnabled),
        updateSystemSetting('login_demo_create_enabled', loginDemoEnabled),
        updateSystemSetting('demo_key_duration_days', cappedDemo),
        updateSystemSetting('allow_extended_duration', allowExtendedDuration),
        updateSystemSetting('max_downline_duration_days', cappedMax),
      ]);
      setDemoDays(cappedDemo);
      setMaxDownlineDays(cappedMax);
      setStatusMsg(
        `Demo keys ${demoEnabled ? 'ENABLED' : 'DISABLED'} • Login Demo Button ${loginDemoEnabled ? 'ON' : 'OFF'} (${cappedDemo}d) • Downline max: ${
          allowExtendedDuration ? `${cappedMax} days` : '30 days (Monthly default)'
        }.`,
      );
      await Promise.all([loadPanel(), onChanged()]);
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setSavingRules(false);
    }
  };

  const handleSaveOffer = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingOffer(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const buy = Math.min(10000, Math.max(1, Number(offerBuyCount) || 10));
      const free = Math.min(10000, Math.max(1, Number(offerFreeCount) || 1));
      await Promise.all([
        updateSystemSetting('promo_offer_enabled', offerEnabled),
        updateSystemSetting('promo_offer_buy_count', buy),
        updateSystemSetting('promo_offer_free_count', free),
      ]);
      setOfferBuyCount(buy);
      setOfferFreeCount(free);
      setStatusMsg(
        offerEnabled
          ? `Promotional offer turned ON: Buy ${buy} Keys, Get ${free} Free!`
          : 'Promotional Buy-N-Get-M offer turned OFF.',
      );
      await Promise.all([loadPanel(), onChanged()]);
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setSavingOffer(false);
    }
  };

  const handleSaveSupportLinks = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingLinks(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      await Promise.all([
        updateSystemSetting('support_telegram_url', telegramUrl.trim()),
        updateSystemSetting('support_whatsapp_url', whatsappUrl.trim()),
      ]);
      setStatusMsg('Telegram & WhatsApp channel links updated across portal and desktop.');
      await Promise.all([loadPanel(), onChanged()]);
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setSavingLinks(false);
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

      {!lockedPartition && (
        <div className="partition-tabs" role="tablist" aria-label="Rates, Dues, News, Offers & Telegram Partitions">
          <button
            type="button"
            role="tab"
            aria-selected={partitionTab === 'all'}
            className={`btn btn-sm ${partitionTab === 'all' ? 'btn-primary' : 'btn-secondary'}`}
            onClick={() => setPartitionTab('all')}
          >
            All Partitions
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={partitionTab === 'rates'}
            className={`btn btn-sm ${partitionTab === 'rates' ? 'btn-primary' : 'btn-secondary'}`}
            onClick={() => setPartitionTab('rates')}
          >
            <IndianRupee size={14} /> Rates
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={partitionTab === 'dues'}
            className={`btn btn-sm ${partitionTab === 'dues' ? 'btn-primary' : 'btn-secondary'}`}
            onClick={() => setPartitionTab('dues')}
          >
            <Bell size={14} /> Dues ({notifications.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={partitionTab === 'news'}
            className={`btn btn-sm ${partitionTab === 'news' ? 'btn-primary' : 'btn-secondary'}`}
            onClick={() => setPartitionTab('news')}
          >
            <Megaphone size={14} /> News / Notices
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={partitionTab === 'offers'}
            className={`btn btn-sm ${partitionTab === 'offers' ? 'btn-primary' : 'btn-secondary'}`}
            onClick={() => setPartitionTab('offers')}
          >
            <Gift size={14} /> Offers
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={partitionTab === 'telegram'}
            className={`btn btn-sm ${partitionTab === 'telegram' ? 'btn-primary' : 'btn-secondary'}`}
            onClick={() => setPartitionTab('telegram')}
          >
            <Link2 size={14} /> Telegram &amp; Links
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={partitionTab === 'rules'}
            className={`btn btn-sm ${partitionTab === 'rules' ? 'btn-primary' : 'btn-secondary'}`}
            onClick={() => setPartitionTab('rules')}
          >
            <Sliders size={14} /> Key Rules
          </button>
        </div>
      )}

      {/* 1. Payment Rates Matrix */}
      {(partitionTab === 'all' || partitionTab === 'rates') && (
      <section className="glass-card partition-card partition-card--rates" style={{ padding: 18 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, marginBottom: 6 }}>
          <h2 style={{ margin: 0, fontSize: 16, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 8 }}>
            <IndianRupee size={17} color="#4f46e5" />
            Role Payment Rates & Push Broadcast
          </h2>
          <span className="pill pill-role-admin">PARTITION 1 • RATES</span>
        </div>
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
                        placeholder="Not set"
                        value={r.rate_per_key === null || r.rate_per_key === undefined ? '' : r.rate_per_key}
                        onChange={(e) =>
                          updateRateField(r.target_role, {
                            rate_per_key: e.target.value === '' ? null : Number(e.target.value),
                          })
                        }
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
              Push isolated rate notice ONLY to each updated role (no cross-role leakage)
            </label>
            <button type="submit" className="btn btn-primary" disabled={savingRates}>
              <Send size={14} />
              {savingRates ? 'Saving…' : 'Save & Push Rates'}
            </button>
          </div>
        </form>

        <hr style={{ borderColor: 'var(--border-glass)', margin: '18px 0' }} />

        <h3 style={{ margin: '0 0 6px', fontSize: 14.5, fontWeight: 700 }}>
          Individual Account Rate Override (Strict User Isolation)
        </h3>
        <p style={{ margin: '0 0 12px', fontSize: 12, color: 'var(--text-secondary)' }}>
          Set a rate for one specific Admin, Master, Super Seller, or Seller without showing it to any other user or role. Leave Rate blank to fall back to role rate.
        </p>

        <form
          onSubmit={handleSaveUserRate}
          style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 10, alignItems: 'end' }}
        >
          <div>
            <label style={{ display: 'block', fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 4 }}>User</label>
            <select
              className="input-field"
              value={selectedRateUserId}
              onChange={(e) => {
                const uid = e.target.value;
                setSelectedRateUserId(uid);
                const existing = userRates.find((x) => x.user_id === uid);
                setUserRateValue(existing?.rate_per_key != null ? String(existing.rate_per_key) : '');
                setUserRateCurrency(existing?.currency || 'INR');
                setUserRateCycle(existing?.billing_cycle || 'per_key');
                setUserRateNotes(existing?.notes || '');
              }}
            >
              <option value="">Select user…</option>
              {nonOwnerMembers.map((m) => (
                <option key={m.id} value={m.id}>
                  @{formatUsername(m.email)} ({ROLE_LABEL_MAP[m.role]})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label style={{ display: 'block', fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 4 }}>Rate</label>
            <input
              className="input-field"
              type="number"
              min={0}
              step="0.01"
              placeholder="Blank = clear"
              value={userRateValue}
              onChange={(e) => setUserRateValue(e.target.value)}
            />
          </div>
          <div>
            <label style={{ display: 'block', fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 4 }}>Currency</label>
            <input className="input-field" value={userRateCurrency} onChange={(e) => setUserRateCurrency(e.target.value)} />
          </div>
          <div>
            <label style={{ display: 'block', fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 4 }}>Billing</label>
            <select className="input-field" value={userRateCycle} onChange={(e) => setUserRateCycle(e.target.value as 'per_key' | 'monthly' | 'custom')}>
              <option value="per_key">Per Key</option>
              <option value="monthly">Monthly</option>
              <option value="custom">Custom</option>
            </select>
          </div>
          <div>
            <label style={{ display: 'block', fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 4 }}>Notes</label>
            <input className="input-field" placeholder="Optional note" value={userRateNotes} onChange={(e) => setUserRateNotes(e.target.value)} />
          </div>
          <button type="submit" className="btn btn-secondary" disabled={!selectedRateUserId || savingUserRate}>
            {savingUserRate ? 'Saving…' : 'Set User Rate'}
          </button>
        </form>
      </section>
      )}

      {/* Demo Keys Master Switch + 30-Day Cap */}
      {(partitionTab === 'all' || partitionTab === 'rules') && (
        <section className="glass-card partition-card partition-card--rules" style={{ padding: 18 }}>
          <h2 style={{ margin: '0 0 6px', fontSize: 16, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 8 }}>
            <Sliders size={17} color="var(--cyan)" />
            Demo Keys &amp; Downline Duration Cap
          </h2>
          <p style={{ margin: '0 0 14px', fontSize: 12.5, color: 'var(--text-secondary)' }}>
            Control the 10-serial Demo Keys batch option and maximum days allowed for downline roles (max 30 days).
          </p>
          <form onSubmit={handleSaveDemoAndCap} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 13.5, fontWeight: 600 }}>
              <input type="checkbox" checked={demoEnabled} onChange={(e) => setDemoEnabled(e.target.checked)} />
              Enable Demo Keys Generator (10 Serial Batch) across roles
            </label>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 13.5, fontWeight: 600 }}>
              <input type="checkbox" checked={loginDemoEnabled} onChange={(e) => setLoginDemoEnabled(e.target.checked)} />
              Enable &quot;Demo Key Create&quot; button on Public Login Page
            </label>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 13.5, fontWeight: 600 }}>
              <input
                type="checkbox"
                checked={allowExtendedDuration}
                onChange={(e) => {
                  const next = e.target.checked;
                  setAllowExtendedDuration(next);
                  if (!next) setMaxDownlineDays(30);
                }}
              />
              Allow Downline Extension Beyond 1 Month (Default: 30d Monthly Only)
            </label>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
              <div>
                <label style={{ display: 'block', fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 4 }}>
                  Demo Duration (Days)
                </label>
                <input
                  className="input-field"
                  type="number"
                  min={1}
                  max={30}
                  value={demoDays}
                  onChange={(e) => setDemoDays(Number(e.target.value) || 2)}
                />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 4 }}>
                  Downline Max Cap ({allowExtendedDuration ? '1–3650 Days' : 'Locked to 30d Monthly'})
                </label>
                <input
                  className="input-field"
                  type="number"
                  min={1}
                  max={allowExtendedDuration ? 3650 : 30}
                  disabled={!allowExtendedDuration}
                  value={allowExtendedDuration ? maxDownlineDays : 30}
                  onChange={(e) => setMaxDownlineDays(Math.min(3650, Math.max(1, Number(e.target.value) || 30)))}
                />
              </div>
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <button type="submit" className="btn btn-primary" disabled={savingRules}>
                {savingRules ? 'Saving…' : 'Save Key Rules'}
              </button>
            </div>
          </form>
        </section>
      )}

      {(partitionTab === 'all' || partitionTab === 'telegram') && (
        <section className="glass-card partition-card partition-card--telegram" style={{ padding: 18 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, marginBottom: 6 }}>
            <h2 style={{ margin: 0, fontSize: 16, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 8 }}>
              <Link2 size={17} color="#0ea5e9" />
              Telegram &amp; WhatsApp Channel Links
            </h2>
            <span className="pill pill-cyan">PARTITION • TELEGRAM</span>
          </div>
          <p style={{ margin: '0 0 14px', fontSize: 12.5, color: 'var(--text-secondary)' }}>
            Official links displayed on the login portal, dashboards, and desktop software.
          </p>
          <form onSubmit={handleSaveSupportLinks} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div>
              <label style={{ display: 'block', fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 4 }}>
                Telegram Channel / Group URL
              </label>
              <input
                className="input-field"
                type="url"
                value={telegramUrl}
                onChange={(e) => setTelegramUrl(e.target.value)}
                placeholder="https://t.me/your_channel"
              />
            </div>
            <div>
              <label style={{ display: 'block', fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 4 }}>
                WhatsApp Channel / Group URL
              </label>
              <input
                className="input-field"
                type="url"
                value={whatsappUrl}
                onChange={(e) => setWhatsappUrl(e.target.value)}
                placeholder="https://whatsapp.com/channel/..."
              />
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <button type="submit" className="btn btn-primary" disabled={savingLinks}>
                {savingLinks ? 'Saving…' : 'Save Channel Links'}
              </button>
            </div>
          </form>
        </section>
      )}

      {(partitionTab === 'all' || partitionTab === 'offers') && (
        <section className="glass-card partition-card partition-card--offers" style={{ padding: 18, borderColor: offerEnabled ? 'rgba(251, 191, 36, 0.45)' : undefined }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, marginBottom: 6 }}>
            <h2 style={{ margin: 0, fontSize: 16, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 8 }}>
              <Gift size={17} color="#f59e0b" />
              Seller-Only Offer (Buy N Keys, Get M Free)
            </h2>
            <span className="pill pill-role-owner">PARTITION • OFFERS</span>
          </div>
          <p style={{ margin: '0 0 14px', fontSize: 12.5, color: 'var(--text-secondary)' }}>
            Toggle ON to enable this bonus scheme strictly for <strong>Sellers only</strong> (hidden from Admin, Master &amp; Super Seller).
          </p>
          <form onSubmit={handleSaveOffer} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 13.5, fontWeight: 700 }}>
              <input type="checkbox" checked={offerEnabled} onChange={(e) => setOfferEnabled(e.target.checked)} />
              Enable Seller-Only Buy N, Get M Free ({offerEnabled ? 'ON' : 'OFF'})
            </label>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
              <div>
                <label style={{ display: 'block', fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 4 }}>
                  Buy Keys Count (N)
                </label>
                <input
                  className="input-field"
                  type="number"
                  min={1}
                  max={10000}
                  value={offerBuyCount}
                  onChange={(e) => setOfferBuyCount(Math.max(1, Number(e.target.value) || 1))}
                />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 4 }}>
                  Free Bonus Keys (M)
                </label>
                <input
                  className="input-field"
                  type="number"
                  min={1}
                  max={10000}
                  value={offerFreeCount}
                  onChange={(e) => setOfferFreeCount(Math.max(1, Number(e.target.value) || 1))}
                />
              </div>
            </div>
            {offerEnabled && (
              <div
                style={{
                  padding: '10px 14px',
                  borderRadius: 10,
                  background: 'linear-gradient(125deg, #fffbeb, #fef3c7)',
                  border: '1.5px solid #f59e0b',
                  color: '#78350f',
                  fontSize: 15,
                  fontWeight: 900,
                  textAlign: 'center',
                }}
              >
                PREVIEW: BUY {offerBuyCount} KEYS, GET {offerFreeCount} FREE!
              </div>
            )}
            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <button type="submit" className="btn btn-primary" disabled={savingOffer}>
                {savingOffer ? 'Saving…' : 'Save Offer Settings'}
              </button>
            </div>
          </form>
        </section>
      )}

      {/* 2. Payment Due Reminders & Alerts */}
      {(partitionTab === 'all' || partitionTab === 'dues') && (
      <section className="glass-card partition-card partition-card--dues" style={{ padding: 18 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, marginBottom: 6 }}>
          <h2 style={{ margin: 0, fontSize: 16, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 8 }}>
            <Bell size={17} color="#d97706" />
            Payment Due Reminders & Portal Alerts
          </h2>
          <span className="pill pill-role-owner">PARTITION 2 • DUES</span>
        </div>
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
      )}

      {/* 3. Desktop Startup News Broadcast */}
      {(partitionTab === 'all' || partitionTab === 'news') && (
      <section className="glass-card partition-card partition-card--news" style={{ padding: 18 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, marginBottom: 6 }}>
          <h2 style={{ margin: 0, fontSize: 16, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 8 }}>
            <Megaphone size={17} color="#059669" />
            Desktop App Startup News & Announcements
          </h2>
          <span className="pill pill-role-seller">PARTITION 3 • NEWS</span>
        </div>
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
              placeholder={'Welcome to TATKAL PRO\nWORKING PAYMENT GATEWAY\nHDFC_QR SBI_QR PHONEPE_QR PAYTM_QR'}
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
      )}
    </div>
  );
}
