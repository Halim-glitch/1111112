import React, { useEffect, useMemo, useState } from 'react';
import {
  CalendarClock,
  Check,
  Copy,
  FileImage,
  Gift,
  History,
  KeyRound,
  Layers,
  RotateCcw,
  Search,
  Send,
  ShieldAlert,
  Sparkles,
  Trash2,
  Unlock,
  X,
} from 'lucide-react';
import {
  blockLicenseKey,
  checkCustomLicenseKeyAvailable,
  claimSellerBonusKeys,
  cleanupLicenseKeys,
  deleteLicenseKey,
  fetchPortalRulesConfig,
  fetchSellerBonusStatus,
  generateDemoKeysBatch,
  generateLicenseKey,
  ownerAdjustLicenseDuration,
  ownerBulkUpdateKeys,
  publishLicenseKey,
  requestDeviceReset,
  resetDeviceBinding,
  transferLicenseKey,
  unblockLicenseKey,
} from '../lib/api';
import {
  formatUsername,
  type AppRole,
  type LicenseKey,
  type LicenseStatus,
  type MemberBreakdown,
  type PortalRulesConfig,
  type SellerBonusStatus,
} from '../lib/types';
import { EvidenceModal } from './EvidenceModal';
import { KeyLogsModal } from './KeyLogsModal';
import { ReasonModal } from './ReasonModal';

interface SessionKeyRecord {
  id: string;
  key: string;
  key_prefix: string;
}

const SESSION_KEYS_STORAGE = 'humera_pro_recent_generated_keys';

function loadSessionKeys(): Record<string, SessionKeyRecord> {
  try {
    const raw = window.sessionStorage.getItem(SESSION_KEYS_STORAGE);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function saveSessionKey(rec: SessionKeyRecord) {
  try {
    const all = loadSessionKeys();
    all[rec.id] = rec;
    window.sessionStorage.setItem(SESSION_KEYS_STORAGE, JSON.stringify(all));
  } catch {
    // ignore
  }
}

export function LicenseManagementPanel({
  role,
  availableQuota,
  licenses,
  members,
  onChanged,
  allowSellerDirectReset = false,
}: {
  role: AppRole;
  availableQuota: number;
  licenses: LicenseKey[];
  members: MemberBreakdown[];
  onChanged: () => Promise<void> | void;
  allowSellerDirectReset?: boolean;
}) {
  const [rules, setRules] = useState<PortalRulesConfig>({
    allowExtendedDuration: false,
    maxDownlineDurationDays: 30,
    demoKeysEnabled: false,
    demoKeyDurationDays: 2,
    allowSellerDeviceReset: false,
    promoOfferEnabled: false,
    promoOfferBuyCount: 10,
    promoOfferFreeCount: 2,
    loginDemoCreateEnabled: false,
  });

  const [durationDays, setDurationDays] = useState(30);
  const [customKey, setCustomKey] = useState('');
  const [keyName, setKeyName] = useState('');
  const [keyAvailStatus, setKeyAvailStatus] = useState<{ checking: boolean; available: boolean; message: string } | null>(null);
  const [startsOnActivation, setStartsOnActivation] = useState(false);
  const [assignedTo, setAssignedTo] = useState('');
  const [generating, setGenerating] = useState(false);
  const [latestGenerated, setLatestGenerated] = useState<string | null>(null);
  const [sessionKeys, setSessionKeys] = useState<Record<string, SessionKeyRecord>>(loadSessionKeys);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Demo keys 10-serial batch generator
  const [demoBatchLabel, setDemoBatchLabel] = useState('DEMO');
  const [demoAssignedTo, setDemoAssignedTo] = useState('');
  const [generatingDemo, setGeneratingDemo] = useState(false);
  const [latestDemoKeys, setLatestDemoKeys] = useState<Array<{ id: string; serial: number; license_key: string; duration_days: number }>>([]);

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | LicenseStatus>('all');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);

  const [evidenceLic, setEvidenceLic] = useState<LicenseKey | null>(null);
  const [logsLic, setLogsLic] = useState<LicenseKey | null>(null);
  const [selectedKeyIds, setSelectedKeyIds] = useState<Set<string>>(new Set());
  const [blockedAgeDays, setBlockedAgeDays] = useState<number>(0);
  const [blockModal, setBlockModal] = useState<{ mode: 'single'; lic: LicenseKey } | { mode: 'bulk'; ids: string[] } | null>(null);
  const [sellerBonus, setSellerBonus] = useState<SellerBonusStatus | null>(null);
  const [claimingBonus, setClaimingBonus] = useState(false);
  const [claimedBonusKeys, setClaimedBonusKeys] = useState<Array<{ id: string; full_key: string; expires_at: string }>>([]);
  const [celebrationData, setCelebrationData] = useState<{
    key: string;
    keyName?: string | null;
    durationDays: number;
    mode: 'single' | 'demo' | 'bonus';
    extraCount?: number;
  } | null>(null);
  const [celebrationCopied, setCelebrationCopied] = useState(false);

  useEffect(() => {
    let alive = true;
    void fetchPortalRulesConfig()
      .then((cfg) => {
        if (!alive) return;
        setRules(cfg);
        if (role !== 'owner') {
          setStartsOnActivation(false);
          if (!cfg.allowExtendedDuration) {
            setDurationDays(30);
          } else {
            setDurationDays((prev) => Math.min(cfg.maxDownlineDurationDays, Math.max(30, prev)));
          }
        }
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [role]);

  const minAllowedDays = role === 'owner' ? 1 : 30;
  const maxAllowedDays = role === 'owner' ? 3650 : rules.allowExtendedDuration ? rules.maxDownlineDurationDays : 30;

  const memberEmailMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const m of members) map.set(m.id, formatUsername(m.email));
    return map;
  }, [members]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return licenses.filter((l) => {
      if (statusFilter !== 'all' && l.status !== statusFilter) return false;
      if (!q) return true;
      const creatorEmail = (memberEmailMap.get(l.created_by) ?? '').toLowerCase();
      const assigneeEmail = (memberEmailMap.get(l.assigned_to) ?? '').toLowerCase();
      return (
        (l.key_name ?? '').toLowerCase().includes(q) ||
        (l.full_key ?? '').toLowerCase().includes(q) ||
        l.key_prefix.toLowerCase().includes(q) ||
        (l.device_name ?? '').toLowerCase().includes(q) ||
        l.status.toLowerCase().includes(q) ||
        l.id.toLowerCase().includes(q) ||
        creatorEmail.includes(q) ||
        assigneeEmail.includes(q)
      );
    });
  }, [licenses, search, statusFilter, memberEmailMap]);

  const selectedFilteredCount = useMemo(
    () => filtered.filter((l) => selectedKeyIds.has(l.id)).length,
    [filtered, selectedKeyIds],
  );

  const toggleSelectKey = (id: string) => {
    setSelectedKeyIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSelectAllFiltered = () => {
    if (selectedFilteredCount === filtered.length && filtered.length > 0) {
      setSelectedKeyIds(new Set());
    } else {
      setSelectedKeyIds(new Set(filtered.map((l) => l.id)));
    }
  };

  const runBulkKeys = async (action: 'block' | 'unblock' | 'publish' | 'delete', reason = '') => {
    const ids = Array.from(selectedKeyIds);
    if (!ids.length) return;
    setBusyId('__bulk__');
    setActionError(null);
    setActionSuccess(null);
    try {
      const res = await ownerBulkUpdateKeys(ids, action, reason);
      setActionSuccess(
        `Bulk ${action} complete: ${res.processed} key(s) updated${res.skipped ? `, ${res.skipped} skipped` : ''}.`,
      );
      setSelectedKeyIds(new Set());
      await onChanged();
    } catch (err) {
      setActionError((err as Error).message || 'Bulk key action failed.');
    } finally {
      setBusyId(null);
    }
  };

  const runCleanup = async (mode: 'expired_demo' | 'expired_all' | 'old_blocked', olderThanDays = 0) => {
    const labelMap: Record<typeof mode, string> = {
      expired_demo: 'all expired demo keys',
      expired_all: 'all expired keys (standard & demo)',
      old_blocked: olderThanDays > 0 ? `blocked keys older than ${olderThanDays} days` : 'all blocked keys',
    };
    if (!window.confirm(`Permanently delete ${labelMap[mode]} inside your scope to reduce database load?`)) {
      return;
    }
    setBusyId('__cleanup__');
    setActionError(null);
    setActionSuccess(null);
    try {
      const res = await cleanupLicenseKeys(mode, olderThanDays);
      setActionSuccess(`Database cleanup complete: deleted ${res.deleted_count} key(s) (${mode}).`);
      setSelectedKeyIds(new Set());
      await onChanged();
    } catch (err) {
      setActionError((err as Error).message || 'Key cleanup failed.');
    } finally {
      setBusyId(null);
    }
  };

  const validateCustomKeyAndName = async (
    rawCustomKey: string,
    rawName: string,
  ): Promise<{ available: boolean; message?: string }> => {
    const cleanKey = rawCustomKey.trim().toUpperCase();
    const cleanName = rawName.trim();
    if (!cleanKey && !cleanName) {
      setKeyAvailStatus(null);
      return { available: true };
    }
    setKeyAvailStatus({ checking: true, available: true, message: 'Checking key uniqueness…' });
    try {
      const chk = await checkCustomLicenseKeyAvailable({
        customKey: cleanKey || null,
        keyName: cleanName || null,
      });
      const msg = chk.available
        ? `${cleanKey ? `Custom key "${cleanKey}"` : `Name "${cleanName}"`} is available.`
        : chk.reason || 'That custom key or name already exists. Please choose another.';
      setKeyAvailStatus({
        checking: false,
        available: chk.available,
        message: msg,
      });
      return { available: chk.available, message: msg };
    } catch {
      setKeyAvailStatus(null);
      return { available: true };
    }
  };

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    setGenerating(true);
    setActionError(null);
    setActionSuccess(null);
    try {
      if (role !== 'owner' && (durationDays < minAllowedDays || durationDays > maxAllowedDays)) {
        setActionError(
          minAllowedDays === maxAllowedDays
            ? 'Standard key duration is strictly locked to 30 days (1 Month).'
            : `Allowed key duration for your role is ${minAllowedDays}–${maxAllowedDays} days.`,
        );
        setGenerating(false);
        return;
      }
      const cleanCustomKey = customKey.trim().toUpperCase();
      const cleanName = keyName.trim();
      if (cleanCustomKey || cleanName) {
        const chk = await validateCustomKeyAndName(cleanCustomKey, cleanName);
        if (!chk.available) {
          setActionError(chk.message || 'License key or name already exists. Please choose another.');
          setGenerating(false);
          return;
        }
      }
      const res = await generateLicenseKey({
        durationDays,
        assignedTo: assignedTo || null,
        startsOnActivation,
        keyName: cleanName || null,
        customKey: cleanCustomKey || null,
      });
      const rec: SessionKeyRecord = { id: res.id, key: res.license_key, key_prefix: res.key_prefix };
      saveSessionKey(rec);
      setSessionKeys((prev) => ({ ...prev, [res.id]: rec }));
      setLatestGenerated(res.license_key);
      setCelebrationCopied(false);
      setCelebrationData({
        key: res.license_key,
        keyName: res.key_name,
        durationDays: res.duration_days,
        mode: 'single',
      });
      setCustomKey('');
      setKeyName('');
      setKeyAvailStatus(null);
      setActionSuccess(
        `Generated draft key${res.key_name ? ` "${res.key_name}"` : ''} (${res.duration_days} days). Copy or publish directly from the table below.`,
      );
      await onChanged();
    } catch (err) {
      setActionError((err as Error).message || 'Key generation failed.');
    } finally {
      setGenerating(false);
    }
  };

  const handleGenerateDemoBatch = async (e: React.FormEvent) => {
    e.preventDefault();
    setGeneratingDemo(true);
    setActionError(null);
    setActionSuccess(null);
    try {
      const res = await generateDemoKeysBatch(demoBatchLabel, demoAssignedTo || null);
      setLatestDemoKeys(res.keys || []);
      if (res.keys?.length) {
        setCelebrationCopied(false);
        setCelebrationData({
          key: res.keys[0].license_key,
          keyName: `${res.keys.length} Serial Demo Keys`,
          durationDays: res.duration_days,
          mode: 'demo',
          extraCount: res.keys.length - 1,
        });
      }
      setActionSuccess(
        `Generated 10 serial Demo Keys (${res.duration_days} days each). Published and ready for activation!`,
      );
      await onChanged();
    } catch (err) {
      setActionError((err as Error).message || 'Demo batch generation failed.');
    } finally {
      setGeneratingDemo(false);
    }
  };

  const copyText = async (id: string, value: string) => {
    await navigator.clipboard.writeText(value);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1600);
  };

  const runAction = async (id: string, fn: () => Promise<unknown>, successMsg: string) => {
    setBusyId(id);
    setActionError(null);
    setActionSuccess(null);
    try {
      await fn();
      setActionSuccess(successMsg);
      await onChanged();
    } catch (err) {
      setActionError((err as Error).message || 'Operation failed.');
    } finally {
      setBusyId(null);
    }
  };

  useEffect(() => {
    if (role !== 'seller') {
      setSellerBonus(null);
      return;
    }
    let alive = true;
    void fetchSellerBonusStatus()
      .then((res) => {
        if (alive) setSellerBonus(res);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [role, licenses.length]);

  const handleClaimSellerBonus = async () => {
    setClaimingBonus(true);
    setActionError(null);
    setActionSuccess(null);
    try {
      const res = await claimSellerBonusKeys();
      setClaimedBonusKeys(res.keys);
      if (res.keys?.length) {
        setCelebrationCopied(false);
        setCelebrationData({
          key: res.keys[0].full_key,
          keyName: `${res.claimed_count} Free Bonus Key(s)`,
          durationDays: 30,
          mode: 'bonus',
          extraCount: res.keys.length - 1,
        });
      }
      setActionSuccess(`Claimed ${res.claimed_count} free bonus key(s)!`);
      const fresh = await fetchSellerBonusStatus();
      setSellerBonus(fresh);
      await onChanged();
    } catch (err) {
      setActionError((err as Error).message || 'Failed to claim free bonus keys.');
    } finally {
      setClaimingBonus(false);
    }
  };

  const canDirectReset = role !== 'seller' || allowSellerDirectReset || rules.allowSellerDeviceReset;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      {role === 'seller' && rules.promoOfferEnabled && (
        <div
          role="status"
          style={{
            padding: '16px 20px',
            borderRadius: 'var(--radius-lg)',
            background: 'linear-gradient(125deg, #fffbeb 0%, #fef3c7 100%)',
            border: '2px solid #f59e0b',
            boxShadow: '0 8px 24px rgba(245, 158, 11, 0.16)',
            display: 'flex',
            flexDirection: 'column',
            gap: 12,
          }}
        >
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
            <div>
              <div style={{ fontSize: 20, fontWeight: 900, letterSpacing: '0.02em', color: '#78350f', lineHeight: 1.25 }}>
                SPECIAL OFFER: BUY {rules.promoOfferBuyCount} KEYS, GET {rules.promoOfferFreeCount} FREE!
              </div>
              <div style={{ fontSize: 13, color: '#92400e', marginTop: 4, fontWeight: 700 }}>
                Seller Progress: {sellerBonus?.sold_count ?? 0} sold key(s) • Earned Free: {sellerBonus?.earned_free_total ?? 0} • Claimed:{' '}
                {sellerBonus?.claimed_free_total ?? 0}
              </div>
            </div>

            {sellerBonus && sellerBonus.claimable_free_keys > 0 ? (
              <button
                type="button"
                className="btn"
                disabled={claimingBonus}
                onClick={() => void handleClaimSellerBonus()}
                style={{
                  background: '#fbbf24',
                  color: '#0f172a',
                  fontWeight: 900,
                  border: 'none',
                  padding: '10px 16px',
                  boxShadow: '0 4px 16px rgba(251, 191, 36, 0.45)',
                }}
              >
                <Gift size={16} />
                {claimingBonus ? 'Generating…' : `Claim / Generate ${sellerBonus.claimable_free_keys} Free Keys`}
              </button>
            ) : (
              <span
                style={{
                  padding: '6px 12px',
                  borderRadius: 999,
                  background: '#fbbf24',
                  color: '#0f172a',
                  fontSize: 12.5,
                  fontWeight: 900,
                  letterSpacing: '0.04em',
                  textTransform: 'uppercase',
                }}
              >
                Sell {sellerBonus?.keys_to_next_bonus ?? rules.promoOfferBuyCount} more to unlock {rules.promoOfferFreeCount} free
              </span>
            )}
          </div>

          {claimedBonusKeys.length > 0 && (
            <div
              style={{
                padding: '10px 12px',
                borderRadius: 'var(--radius-md)',
                background: '#ffffff',
                border: '1px solid #fcd34d',
                display: 'flex',
                flexWrap: 'wrap',
                gap: 8,
                alignItems: 'center',
              }}
            >
              <span style={{ fontSize: 12, fontWeight: 700, color: '#92400e' }}>Claimed Free Keys:</span>
              {claimedBonusKeys.map((k) => (
                <button
                  key={k.id}
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => {
                    void navigator.clipboard.writeText(k.full_key);
                    setCopiedId(k.id);
                    setTimeout(() => setCopiedId(null), 1500);
                  }}
                  style={{ fontFamily: 'monospace', color: '#78350f', borderColor: '#f59e0b', background: '#fffbeb' }}
                >
                  {k.full_key}
                  {copiedId === k.id ? <Check size={12} /> : <Copy size={12} />}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Key Generation Card */}
      <section className="glass-card" style={{ padding: 18 }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 10, marginBottom: 14 }}>
          <div>
            <h2 style={{ margin: 0, fontSize: 16, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 8 }}>
              <KeyRound size={17} color="var(--cyan)" />
              Generate New License Key
            </h2>
            <p style={{ margin: '3px 0 0', fontSize: 12.5, color: 'var(--text-secondary)' }}>
              Validity: <strong>Strict 1 Month (30 Days) • Starts Immediately at Generation</strong>
              {role !== 'owner' && !rules.allowExtendedDuration
                ? ' (Locked by Owner)'
                : role === 'owner'
                  ? ' (Owner override enabled: 1–3650d)'
                  : ` (Owner extended max: ${maxAllowedDays}d)`}{' '}
              • Available quota: <strong style={{ color: 'var(--cyan)' }}>{availableQuota}</strong>
            </p>
          </div>
        </div>

        <form onSubmit={handleGenerate} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(215px, 1fr))', gap: 12, alignItems: 'end' }}>
          <div>
            <label style={{ display: 'block', fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 4 }}>
              Custom License Key (Optional)
            </label>
            <input
              className="input-field mono"
              type="text"
              maxLength={64}
              value={customKey}
              onChange={(e) => {
                setCustomKey(e.target.value.toUpperCase());
                setKeyAvailStatus(null);
              }}
              onBlur={() => {
                if (customKey.trim() || keyName.trim()) {
                  void validateCustomKeyAndName(customKey, keyName);
                }
              }}
              placeholder="e.g. RAHUL-PRO-01"
            />
          </div>

          <div>
            <label style={{ display: 'block', fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 4 }}>
              Customer / Label Name (Optional)
            </label>
            <input
              className="input-field"
              type="text"
              maxLength={40}
              value={keyName}
              onChange={(e) => {
                setKeyName(e.target.value);
                setKeyAvailStatus(null);
              }}
              onBlur={() => {
                if (customKey.trim() || keyName.trim()) {
                  void validateCustomKeyAndName(customKey, keyName);
                }
              }}
              placeholder="e.g. Rahul Sharma"
            />
          </div>

          <div>
            <label style={{ display: 'block', fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 4 }}>
              {role === 'owner'
                ? 'Duration (1–3650 Days; Default 30d)'
                : rules.allowExtendedDuration && maxAllowedDays > 30
                  ? `Duration (${minAllowedDays}–${maxAllowedDays} Days)`
                  : 'Duration (Locked to 1 Month / 30 Days)'}
            </label>
            {role !== 'owner' && (!rules.allowExtendedDuration || maxAllowedDays <= 30) ? (
              <input
                className="input-field"
                type="text"
                readOnly
                value="1 Month (30 Days — Locked)"
                aria-label="Duration locked to 30 days"
                style={{ opacity: 0.9, fontWeight: 700, color: 'var(--cyan)' }}
              />
            ) : role !== 'owner' ? (
              <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                <select
                  className="input-field"
                  style={{ flex: 1, minWidth: 0 }}
                  aria-label="Duration preset"
                  value={[30, 60, 90, 180, 365].includes(durationDays) ? String(durationDays) : 'custom'}
                  onChange={(e) => {
                    if (e.target.value !== 'custom') {
                      setDurationDays(Math.min(maxAllowedDays, Math.max(30, Number(e.target.value))));
                    }
                  }}
                >
                  <option value="30">1 Month (30d)</option>
                  {maxAllowedDays >= 60 && <option value="60">2 Months (60d)</option>}
                  {maxAllowedDays >= 90 && <option value="90">3 Months (90d)</option>}
                  {maxAllowedDays >= 180 && <option value="180">6 Months (180d)</option>}
                  {maxAllowedDays >= 365 && <option value="365">1 Year (365d)</option>}
                  {![30, 60, 90, 180, 365].includes(durationDays) && (
                    <option value="custom">Custom ({durationDays}d)</option>
                  )}
                </select>
                <input
                  className="input-field"
                  style={{ width: 68, flexShrink: 0 }}
                  type="number"
                  aria-label="Duration in days"
                  min={30}
                  max={maxAllowedDays}
                  required
                  value={durationDays}
                  onChange={(e) => setDurationDays(Math.min(maxAllowedDays, Math.max(30, Number(e.target.value) || 30)))}
                />
              </div>
            ) : (
              <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                <select
                  className="input-field"
                  style={{ flex: 1, minWidth: 0 }}
                  aria-label="Duration preset"
                  value={[1, 7, 15, 30, 60, 90, 180, 365].includes(durationDays) ? String(durationDays) : 'custom'}
                  onChange={(e) => {
                    if (e.target.value !== 'custom') {
                      setDurationDays(Math.min(maxAllowedDays, Number(e.target.value)));
                    }
                  }}
                >
                  <option value="30">1 Month (30d)</option>
                  <option value="1">1 Day (Owner)</option>
                  <option value="7">7 Days (Owner)</option>
                  <option value="15">15 Days (Owner)</option>
                  <option value="60">2 Months (60d)</option>
                  <option value="90">3 Months (90d)</option>
                  <option value="180">6 Months (180d)</option>
                  <option value="365">1 Year (365d)</option>
                  {![1, 7, 15, 30, 60, 90, 180, 365].includes(durationDays) && (
                    <option value="custom">Custom ({durationDays}d)</option>
                  )}
                </select>
                <input
                  className="input-field"
                  style={{ width: 68, flexShrink: 0 }}
                  type="number"
                  aria-label="Duration in days"
                  min={1}
                  max={maxAllowedDays}
                  required
                  value={durationDays}
                  onChange={(e) => setDurationDays(Math.min(maxAllowedDays, Math.max(1, Number(e.target.value) || 1)))}
                />
              </div>
            )}
          </div>

          <div>
            <label style={{ display: 'block', fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 4 }}>
              Validity Timer Start
            </label>
            {role === 'owner' ? (
              <select
                className="input-field"
                value={startsOnActivation ? 'activation' : 'immediate'}
                onChange={(e) => setStartsOnActivation(e.target.value === 'activation')}
              >
                <option value="immediate">Immediate (At Generation)</option>
                <option value="activation">On First Activation (Owner)</option>
              </select>
            ) : (
              <input
                className="input-field"
                type="text"
                readOnly
                value="Starts Immediately Now"
                aria-label="Validity starts immediately on key generation"
                style={{ opacity: 0.9, fontWeight: 600 }}
              />
            )}
          </div>

          {members.length > 1 && (
            <div>
              <label style={{ display: 'block', fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 4 }}>
                Assign To (Optional)
              </label>
              <select className="input-field" value={assignedTo} onChange={(e) => setAssignedTo(e.target.value)}>
                <option value="">Myself</option>
                {members
                  .filter((m) => m.is_active)
                  .map((m) => (
                    <option key={m.id} value={m.id}>
                      {formatUsername(m.email)} ({m.role})
                    </option>
                  ))}
              </select>
            </div>
          )}

          <button type="submit" className="btn btn-primary" disabled={generating || availableQuota < 1 || keyAvailStatus?.available === false}>
            <KeyRound size={15} />
            {generating ? 'Generating…' : 'Generate Key'}
          </button>
        </form>

        {keyAvailStatus && (
          <div
            className={`pill ${keyAvailStatus.available ? 'pill-ok' : 'pill-danger'}`}
            style={{ marginTop: 10, padding: '7px 12px', borderRadius: 10 }}
          >
            {keyAvailStatus.message}
          </div>
        )}

        {latestGenerated && (
          <div
            style={{
              marginTop: 14,
              padding: '12px 14px',
              borderRadius: 'var(--radius-md)',
              background: 'rgba(0, 229, 255, 0.08)',
              border: '1px solid var(--border-cyan)',
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
            }}
          >
            <div>
              <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--cyan)', textTransform: 'uppercase' }}>
                Generated License Key (Visible &amp; Saved in Key Table)
              </div>
              <div className="mono" style={{ fontSize: 15, fontWeight: 700, marginTop: 3 }}>
                {latestGenerated}
              </div>
            </div>
            <button type="button" className="btn btn-primary btn-sm" onClick={() => void copyText('latest', latestGenerated)}>
              {copiedId === 'latest' ? <Check size={14} /> : <Copy size={14} />}
              {copiedId === 'latest' ? 'Copied!' : 'Copy Key'}
            </button>
          </div>
        )}
      </section>

      {/* Demo Keys 10-Serial Batch Generator (shown only when Owner enabled Demo Keys) */}
      {rules.demoKeysEnabled && (
        <section className="glass-card" style={{ padding: 18, borderColor: 'rgba(139, 92, 246, 0.35)' }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 10, marginBottom: 12 }}>
            <div>
              <h2 style={{ margin: 0, fontSize: 15.5, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 8 }}>
                <Layers size={16} color="var(--purple)" />
                Generate Demo Keys (10 Serial Batch • {rules.demoKeyDurationDays} Days Each)
              </h2>
              <p style={{ margin: '3px 0 0', fontSize: 12, color: 'var(--text-secondary)' }}>
                Creates 10 sequential published trial keys immediately using 10 available quota.
              </p>
            </div>
          </div>

          <form onSubmit={handleGenerateDemoBatch} style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'end' }}>
            <div style={{ minWidth: 180 }}>
              <label style={{ display: 'block', fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 4 }}>
                Batch Label
              </label>
              <input
                className="input-field mono"
                maxLength={12}
                value={demoBatchLabel}
                onChange={(e) => setDemoBatchLabel(e.target.value.toUpperCase())}
                placeholder="DEMO"
              />
            </div>

            {members.length > 1 && (
              <div style={{ minWidth: 190 }}>
                <label style={{ display: 'block', fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 4 }}>
                  Assign To
                </label>
                <select className="input-field" value={demoAssignedTo} onChange={(e) => setDemoAssignedTo(e.target.value)}>
                  <option value="">Myself</option>
                  {members
                    .filter((m) => m.is_active)
                    .map((m) => (
                      <option key={m.id} value={m.id}>
                        {formatUsername(m.email)} ({m.role})
                      </option>
                    ))}
                </select>
              </div>
            )}

            <button type="submit" className="btn btn-secondary" disabled={generatingDemo || availableQuota < 10}>
              <Layers size={14} />
              {generatingDemo ? 'Generating 10…' : `Generate 10 Demo Keys (${rules.demoKeyDurationDays}d)`}
            </button>
          </form>

          {latestDemoKeys.length > 0 && (
            <div style={{ marginTop: 14, padding: 12, borderRadius: 10, background: 'rgba(139, 92, 246, 0.1)', border: '1px solid rgba(139, 92, 246, 0.35)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                <span style={{ fontSize: 12, fontWeight: 700, color: '#c4b5fd' }}>
                  10 Serial Demo Keys Generated ({rules.demoKeyDurationDays}d trial):
                </span>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => void copyText('demo-all', latestDemoKeys.map((k) => `${String(k.serial).padStart(2, '0')}. ${k.license_key}`).join('\n'))}
                >
                  {copiedId === 'demo-all' ? <Check size={12} /> : <Copy size={12} />}
                  {copiedId === 'demo-all' ? 'Copied All 10!' : 'Copy All 10 Keys'}
                </button>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 6 }}>
                {latestDemoKeys.map((dk) => (
                  <div key={dk.id} className="mono" style={{ fontSize: 11.5, padding: '5px 8px', background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 6, display: 'flex', justifyContent: 'space-between', gap: 6 }}>
                    <span>{String(dk.serial).padStart(2, '0')}. {dk.license_key}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>
      )}

      {actionError && <div className="pill pill-danger" style={{ padding: '9px 14px', borderRadius: 10 }}>{actionError}</div>}
      {actionSuccess && <div className="pill pill-ok" style={{ padding: '9px 14px', borderRadius: 10 }}>{actionSuccess}</div>}

      {/* License Table + Filter */}
      <section className="glass-card" style={{ padding: 18 }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
          <h3 style={{ margin: 0, fontSize: 15, fontWeight: 700 }}>
            Licenses ({filtered.length})
          </h3>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            <div style={{ position: 'relative', minWidth: 250 }}>
              <Search size={14} style={{ position: 'absolute', left: 11, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
              <input
                className="input-field"
                style={{ paddingLeft: 32, paddingTop: 8, paddingBottom: 8 }}
                placeholder="Search key, name, status, device, user…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
            <select
              className="input-field"
              style={{ width: 'auto', paddingTop: 8, paddingBottom: 8 }}
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as 'all' | LicenseStatus)}
            >
              <option value="all">All Statuses</option>
              <option value="draft">Draft</option>
              <option value="published">Published</option>
              <option value="active">Active</option>
              <option value="expired">Expired</option>
              <option value="blocked">Blocked</option>
            </select>
          </div>
        </div>

        {(role === 'owner' || role === 'admin') && (
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              gap: 8,
              alignItems: 'center',
              justifyContent: 'space-between',
              padding: '9px 12px',
              marginBottom: 14,
              borderRadius: 10,
              background: '#f8fafc',
              border: '1px solid rgba(148, 163, 184, 0.16)',
            }}
          >
            <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
              <strong>Key Cleanup (DB Load Control):</strong> Remove expired demo keys or old blocked keys cleanly.
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={busyId === '__cleanup__'}
                onClick={() => void runCleanup('expired_demo', 0)}
              >
                <Trash2 size={12} /> Delete Expired Demo ({licenses.filter((l) => l.status === 'expired' && l.is_demo).length})
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={busyId === '__cleanup__'}
                onClick={() => void runCleanup('expired_all', 0)}
              >
                <Trash2 size={12} /> Delete All Expired ({licenses.filter((l) => l.status === 'expired').length})
              </button>
              <select
                className="input-field"
                style={{ width: 'auto', paddingTop: 5, paddingBottom: 5, fontSize: 12 }}
                value={blockedAgeDays}
                onChange={(e) => setBlockedAgeDays(Number(e.target.value) || 0)}
              >
                <option value={0}>All Blocked</option>
                <option value={7}>Blocked &gt; 7d</option>
                <option value={30}>Blocked &gt; 30d</option>
              </select>
              <button
                type="button"
                className="btn btn-danger btn-sm"
                disabled={busyId === '__cleanup__'}
                onClick={() => void runCleanup('old_blocked', blockedAgeDays)}
              >
                <Trash2 size={12} /> Clean Old Blocked ({licenses.filter((l) => l.status === 'blocked').length})
              </button>
            </div>
          </div>
        )}

        {role === 'owner' && selectedKeyIds.size > 0 && (
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
              padding: '10px 14px',
              marginBottom: 14,
              borderRadius: 10,
              background: 'rgba(0, 229, 255, 0.08)',
              border: '1px solid var(--border-cyan)',
            }}
          >
            <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--cyan)' }}>
              {selectedKeyIds.size} key{selectedKeyIds.size === 1 ? '' : 's'} selected
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={busyId === '__bulk__'}
                onClick={() => void runBulkKeys('publish', 'Bulk published by Owner')}
              >
                <Send size={12} /> Publish Selected
              </button>
              <button
                type="button"
                className="btn btn-danger btn-sm"
                disabled={busyId === '__bulk__'}
                onClick={() => setBlockModal({ mode: 'bulk', ids: Array.from(selectedKeyIds) })}
              >
                <ShieldAlert size={12} /> Block Selected
              </button>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={busyId === '__bulk__'}
                onClick={() => void runBulkKeys('unblock', 'Bulk unblocked by Owner')}
              >
                <Unlock size={12} /> Unblock Selected
              </button>
              <button
                type="button"
                className="btn btn-danger btn-sm"
                disabled={busyId === '__bulk__'}
                onClick={() => {
                  if (!window.confirm(`Permanently delete ${selectedKeyIds.size} selected license key(s)?`)) return;
                  void runBulkKeys('delete', 'Bulk deleted by Owner');
                }}
              >
                <Trash2 size={12} /> Delete Selected
              </button>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => setSelectedKeyIds(new Set())}>
                Clear
              </button>
            </div>
          </div>
        )}

        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                {role === 'owner' && (
                  <th style={{ width: 34 }}>
                    <input
                      type="checkbox"
                      aria-label="Select all keys"
                      checked={filtered.length > 0 && selectedFilteredCount === filtered.length}
                      onChange={toggleSelectAllFiltered}
                    />
                  </th>
                )}
                <th>Key</th>
                <th>Status</th>
                <th>Duration</th>
                <th>Device / HWID</th>
                <th>Creator / Assignee</th>
                <th>Activation & Expiry</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={role === 'owner' ? 8 : 7} style={{ textAlign: 'center', color: 'var(--text-secondary)', padding: 24 }}>
                    No licenses match your filters.
                  </td>
                </tr>
              ) : (
                filtered.map((lic) => {
                  const displayKey = lic.full_key || sessionKeys[lic.id]?.key || lic.key_prefix;
                  const resetRequested = Boolean(lic.metadata?.device_reset_requested);
                  const isOwnerLocked = lic.status === 'blocked' && lic.blocked_by_role === 'owner';
                  const canBlock = role !== 'seller' && lic.status !== 'blocked' && !(isOwnerLocked && role !== 'owner');
                  const canUnblock =
                    lic.status === 'blocked' &&
                    (role === 'owner' || (role === 'admin' && !isOwnerLocked));
                  const canDelete = role === 'owner' || (role === 'admin' && !isOwnerLocked);
                  return (
                    <tr key={lic.id}>
                      {role === 'owner' && (
                        <td>
                          <input
                            type="checkbox"
                            aria-label={`Select ${displayKey}`}
                            checked={selectedKeyIds.has(lic.id)}
                            onChange={() => toggleSelectKey(lic.id)}
                          />
                        </td>
                      )}
                      <td>
                        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6, marginBottom: 2 }}>
                          {lic.key_name && (
                            <span style={{ fontWeight: 700, color: 'var(--cyan)' }}>{lic.key_name}</span>
                          )}
                          {lic.is_demo && <span className="pill pill-purple">DEMO</span>}
                        </div>
                        <div className="mono" style={{ fontSize: 12, fontWeight: 700, wordBreak: 'break-all' }}>
                          {displayKey}
                        </div>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          style={{ marginTop: 4 }}
                          onClick={() => void copyText(lic.id, displayKey)}
                        >
                          {copiedId === lic.id ? <Check size={12} /> : <Copy size={12} />}
                          {copiedId === lic.id ? 'Copied' : 'Copy Key'}
                        </button>
                      </td>
                      <td>
                        <span className={`pill pill-${lic.status}`}>{lic.status}</span>
                        {lic.revoked_reason && (lic.status === 'blocked' || lic.status === 'revoked') && (
                          <div style={{ marginTop: 4, fontSize: 11, color: '#fca5a5', maxWidth: 180 }}>
                            {lic.revoked_reason}
                          </div>
                        )}
                        {resetRequested && (
                          <div style={{ marginTop: 4 }}>
                            <span className="pill pill-warn">Reset Requested</span>
                          </div>
                        )}
                      </td>
                      <td>{lic.duration_days}d</td>
                      <td style={{ fontSize: 12 }}>
                        <div>{lic.device_name || 'Unbound'}</div>
                        {lic.hwid_hash && (
                          <div className="mono" style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
                            HMAC:{lic.hwid_hash.slice(0, 12)}…
                          </div>
                        )}
                      </td>
                      <td style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                        <div>By: {memberEmailMap.get(lic.created_by) ?? lic.created_by.slice(0, 8)}</div>
                        <div>To: {memberEmailMap.get(lic.assigned_to) ?? lic.assigned_to.slice(0, 8)}</div>
                      </td>
                      <td style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                        <div>Gen: {new Date(lic.created_at).toLocaleString()}</div>
                        <div>Act: {lic.activated_at ? new Date(lic.activated_at).toLocaleString() : '—'}</div>
                        <div>Exp: {lic.expires_at ? new Date(lic.expires_at).toLocaleString() : 'On activation'}</div>
                      </td>
                      <td>
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
                          {lic.status === 'draft' && (
                            <button
                              type="button"
                              className="btn btn-primary btn-sm"
                              disabled={busyId === lic.id}
                              onClick={() => void runAction(lic.id, () => publishLicenseKey(lic.id), 'License published.')}
                            >
                              <Send size={12} /> Publish
                            </button>
                          )}
                          {canDirectReset && lic.hwid_hash && (
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              disabled={busyId === lic.id}
                              onClick={() => {
                                const reason = window.prompt('Reason for device binding reset:', 'Customer hardware change');
                                if (reason !== null) {
                                  void runAction(lic.id, () => resetDeviceBinding(lic.id, reason), 'Device binding reset.');
                                }
                              }}
                            >
                              <RotateCcw size={12} /> Reset HWID
                            </button>
                          )}
                          {!canDirectReset && lic.hwid_hash && !resetRequested && (
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              disabled={busyId === lic.id}
                              onClick={() => {
                                const reason = window.prompt('Reason for requesting device reset:', 'User reinstalled Windows');
                                if (reason !== null) {
                                  void runAction(lic.id, () => requestDeviceReset(lic.id, reason), 'Device reset request submitted.');
                                }
                              }}
                            >
                              <RotateCcw size={12} /> Request Reset
                            </button>
                          )}
                          {role !== 'seller' && members.length > 1 && (
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              disabled={busyId === lic.id}
                              onClick={() => {
                                const targetInput = window.prompt('Transfer to username (in your branch):');
                                if (!targetInput) return;
                                const needle = targetInput.trim().toLowerCase();
                                const found = members.find(
                                  (m) =>
                                    formatUsername(m.email).toLowerCase() === needle ||
                                    m.email.toLowerCase() === needle,
                                );
                                if (!found) {
                                  setActionError('Username not found in your branch.');
                                  return;
                                }
                                void runAction(
                                  lic.id,
                                  () => transferLicenseKey(lic.id, found.id),
                                  `Transferred to ${formatUsername(found.email)}.`,
                                );
                              }}
                            >
                              Transfer
                            </button>
                          )}
                          {role === 'owner' && (
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              disabled={busyId === lic.id}
                              onClick={() => {
                                const input = window.prompt(
                                  `Adjust duration in days (current: ${lic.duration_days}d, range 1–3650):`,
                                  String(lic.duration_days),
                                );
                                if (!input) return;
                                const nextDays = Number(input);
                                if (!Number.isInteger(nextDays) || nextDays < 1 || nextDays > 3650) {
                                  setActionError('Duration must be a whole number between 1 and 3650 days.');
                                  return;
                                }
                                void runAction(
                                  lic.id,
                                  () => ownerAdjustLicenseDuration(lic.id, nextDays, 'Adjusted by Owner'),
                                  `Duration updated to ${nextDays} days.`,
                                );
                              }}
                            >
                              <CalendarClock size={12} /> Days
                            </button>
                          )}
                          {canUnblock && (
                            <button
                              type="button"
                              className="btn btn-primary btn-sm"
                              disabled={busyId === lic.id}
                              onClick={() =>
                                void runAction(lic.id, () => unblockLicenseKey(lic.id, `Unblocked by ${role}`), 'License unblocked.')
                              }
                            >
                              <Unlock size={12} /> Unblock
                            </button>
                          )}
                          {isOwnerLocked && role !== 'owner' && (
                            <span className="pill pill-danger" title="Only Owner can unblock an Owner-blocked key">
                              Owner Blocked
                            </span>
                          )}
                          {canBlock && (
                            <button
                              type="button"
                              className="btn btn-danger btn-sm"
                              disabled={busyId === lic.id}
                              onClick={() => setBlockModal({ mode: 'single', lic })}
                            >
                              <ShieldAlert size={12} /> Block
                            </button>
                          )}
                          {canDelete && (
                            <button
                              type="button"
                              className="btn btn-danger btn-sm"
                              disabled={busyId === lic.id}
                              onClick={() => {
                                if (!window.confirm(`Permanently delete license "${displayKey}"?`)) return;
                                void runAction(lic.id, () => deleteLicenseKey(lic.id, `Deleted by ${role}`), 'License deleted.');
                              }}
                            >
                              <Trash2 size={12} /> Delete
                            </button>
                          )}
                          {role === 'owner' && (
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              onClick={() => setLogsLic(lic)}
                            >
                              <History size={12} /> Logs
                            </button>
                          )}
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            onClick={() => setEvidenceLic(lic)}
                          >
                            <FileImage size={12} /> Evidence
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
      </section>

      {evidenceLic && <EvidenceModal license={evidenceLic} onClose={() => setEvidenceLic(null)} />}
      {role === 'owner' && logsLic && <KeyLogsModal license={logsLic} onClose={() => setLogsLic(null)} />}
      {blockModal && (
        <ReasonModal
          title={blockModal.mode === 'bulk' ? `Block ${blockModal.ids.length} Selected Key(s)` : 'Block License Key'}
          description={
            blockModal.mode === 'bulk'
              ? 'Blocked keys are immediately locked out of the desktop app. Only the Owner can unblock Owner-blocked keys.'
              : `Blocking "${blockModal.lic.full_key || blockModal.lic.key_prefix}" stops desktop activation and verification immediately.`
          }
          confirmLabel={blockModal.mode === 'bulk' ? 'Block Selected Keys' : 'Block Key'}
          defaultReason="Blocked by administrator"
          placeholder="Enter block reason (shown during key activation)…"
          onClose={() => setBlockModal(null)}
          onConfirm={async (reason) => {
            if (blockModal.mode === 'bulk') {
              await runBulkKeys('block', reason);
            } else {
              await runAction(blockModal.lic.id, () => blockLicenseKey(blockModal.lic.id, reason), 'License blocked.');
            }
          }}
        />
      )}

      {celebrationData && (
        <div
          className="celebration-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="key-celebration-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) setCelebrationData(null);
          }}
        >
          <div className="celebration-modal">
            <div className="confetti-layer" aria-hidden="true">
              {[
                { left: '8%', bg: '#4f46e5', tx: '-26px', rot: '280deg', delay: '0s' },
                { left: '14%', bg: '#06b6d4', tx: '18px', rot: '-240deg', delay: '0.06s' },
                { left: '22%', bg: '#10b981', tx: '-14px', rot: '310deg', delay: '0.12s' },
                { left: '30%', bg: '#f59e0b', tx: '28px', rot: '220deg', delay: '0.04s' },
                { left: '38%', bg: '#ec4899', tx: '-20px', rot: '-300deg', delay: '0.1s' },
                { left: '46%', bg: '#8b5cf6', tx: '16px', rot: '360deg', delay: '0.02s' },
                { left: '54%', bg: '#2563eb', tx: '-22px', rot: '-260deg', delay: '0.08s' },
                { left: '62%', bg: '#10b981', tx: '24px', rot: '290deg', delay: '0.14s' },
                { left: '70%', bg: '#f59e0b', tx: '-18px', rot: '-320deg', delay: '0.05s' },
                { left: '78%', bg: '#06b6d4', tx: '22px', rot: '250deg', delay: '0.11s' },
                { left: '86%', bg: '#4f46e5', tx: '-24px', rot: '-290deg', delay: '0.03s' },
                { left: '92%', bg: '#ec4899', tx: '14px', rot: '340deg', delay: '0.09s' },
              ].map((p, idx) => (
                <span
                  key={idx}
                  className="confetti-piece"
                  style={
                    {
                      left: p.left,
                      background: p.bg,
                      animationDelay: p.delay,
                      '--tx': p.tx,
                      '--rot': p.rot,
                    } as React.CSSProperties
                  }
                />
              ))}
            </div>

            <div style={{ position: 'relative', zIndex: 1, display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                <span className="pill pill-ok" style={{ fontSize: 11.5, padding: '4px 10px' }}>
                  <Sparkles size={13} />
                  {celebrationData.mode === 'demo'
                    ? 'DEMO BATCH GENERATED'
                    : celebrationData.mode === 'bonus'
                      ? 'FREE BONUS CLAIMED'
                      : 'KEY GENERATED'}
                </span>
                <button
                  type="button"
                  aria-label="Close celebration modal"
                  onClick={() => setCelebrationData(null)}
                  style={{
                    background: '#f1f5f9',
                    border: '1px solid #cbd5e1',
                    borderRadius: 8,
                    padding: 5,
                    color: '#475569',
                    cursor: 'pointer',
                    display: 'inline-flex',
                  }}
                >
                  <X size={15} />
                </button>
              </div>

              <div>
                <h3 id="key-celebration-title" style={{ margin: 0, fontSize: 20, fontWeight: 800, color: '#0f172a' }}>
                  License Key Ready!
                </h3>
                <p style={{ margin: '4px 0 0', fontSize: 13, color: '#475569' }}>
                  {celebrationData.keyName ? `${celebrationData.keyName} • ` : ''}
                  Valid for <strong>{celebrationData.durationDays} days</strong>
                  {celebrationData.extraCount ? ` (+${celebrationData.extraCount} more in list)` : ''}.
                </p>
              </div>

              <div
                style={{
                  padding: '12px 14px',
                  borderRadius: 12,
                  background: '#ffffff',
                  border: '1.5px solid #93c5fd',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 10,
                }}
              >
                <span className="mono" style={{ fontSize: 15, fontWeight: 800, color: '#1d4ed8', wordBreak: 'break-all' }}>
                  {celebrationData.key}
                </span>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  style={{ flexShrink: 0 }}
                  onClick={() => {
                    void navigator.clipboard.writeText(celebrationData.key);
                    setCelebrationCopied(true);
                  }}
                >
                  {celebrationCopied ? <Check size={14} /> : <Copy size={14} />}
                  {celebrationCopied ? 'Copied!' : 'Copy Key'}
                </button>
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => setCelebrationData(null)}>
                  Done
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
