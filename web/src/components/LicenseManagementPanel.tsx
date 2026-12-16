import React, { useMemo, useState } from 'react';
import {
  Ban,
  Check,
  Copy,
  FileImage,
  History,
  KeyRound,
  RotateCcw,
  Search,
  Send,
  ShieldAlert,
} from 'lucide-react';
import {
  blockLicenseKey,
  checkKeyNameAvailable,
  generateLicenseKey,
  publishLicenseKey,
  requestDeviceReset,
  resetDeviceBinding,
  revokeLicenseKey,
  transferLicenseKey,
} from '../lib/api';
import { formatUsername, type AppRole, type LicenseKey, type LicenseStatus, type MemberBreakdown } from '../lib/types';
import { EvidenceModal } from './EvidenceModal';
import { KeyLogsModal } from './KeyLogsModal';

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
  const [durationDays, setDurationDays] = useState(30);
  const [keyName, setKeyName] = useState('');
  const [nameStatus, setNameStatus] = useState<{ checking: boolean; available: boolean; message: string } | null>(null);
  const [startsOnActivation, setStartsOnActivation] = useState(true);
  const [assignedTo, setAssignedTo] = useState('');
  const [generating, setGenerating] = useState(false);
  const [latestGenerated, setLatestGenerated] = useState<string | null>(null);
  const [sessionKeys, setSessionKeys] = useState<Record<string, SessionKeyRecord>>(loadSessionKeys);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | LicenseStatus>('all');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);

  const [evidenceLic, setEvidenceLic] = useState<LicenseKey | null>(null);
  const [logsLic, setLogsLic] = useState<LicenseKey | null>(null);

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
        l.key_prefix.toLowerCase().includes(q) ||
        (l.device_name ?? '').toLowerCase().includes(q) ||
        l.id.toLowerCase().includes(q) ||
        creatorEmail.includes(q) ||
        assigneeEmail.includes(q)
      );
    });
  }, [licenses, search, statusFilter, memberEmailMap]);

  const validateKeyName = async (rawName: string): Promise<boolean> => {
    const clean = rawName.trim();
    if (!clean) {
      setNameStatus(null);
      return true;
    }
    setNameStatus({ checking: true, available: true, message: 'Checking availability…' });
    try {
      const chk = await checkKeyNameAvailable(clean);
      setNameStatus({
        checking: false,
        available: chk.available,
        message: chk.available
          ? `Name "${chk.clean_name}" is available.`
          : chk.reason || `Key name "${chk.clean_name}" already exists. Choose another name.`,
      });
      return chk.available;
    } catch {
      setNameStatus(null);
      return true;
    }
  };

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    setGenerating(true);
    setActionError(null);
    setActionSuccess(null);
    try {
      const cleanName = keyName.trim();
      if (cleanName) {
        const ok = await validateKeyName(cleanName);
        if (!ok) {
          setActionError(`A key named "${cleanName}" already exists. Please choose another name.`);
          setGenerating(false);
          return;
        }
      }
      const res = await generateLicenseKey({
        durationDays,
        assignedTo: assignedTo || null,
        startsOnActivation,
        keyName: cleanName || null,
      });
      const rec: SessionKeyRecord = { id: res.id, key: res.license_key, key_prefix: res.key_prefix };
      saveSessionKey(rec);
      setSessionKeys((prev) => ({ ...prev, [res.id]: rec }));
      setLatestGenerated(res.license_key);
      setKeyName('');
      setNameStatus(null);
      setActionSuccess(
        `Generated draft key${res.key_name ? ` "${res.key_name}"` : ''} (${res.duration_days} days). Copy it now and publish when ready.`,
      );
      await onChanged();
    } catch (err) {
      setActionError((err as Error).message || 'Key generation failed.');
    } finally {
      setGenerating(false);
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

  const canDirectReset = role !== 'seller' || allowSellerDirectReset;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      {/* Key Generation Card */}
      <section className="glass-card" style={{ padding: 18 }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 10, marginBottom: 14 }}>
          <div>
            <h2 style={{ margin: 0, fontSize: 16, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 8 }}>
              <KeyRound size={17} color="var(--cyan)" />
              Generate New License Key
            </h2>
            <p style={{ margin: '3px 0 0', fontSize: 12.5, color: 'var(--text-secondary)' }}>
              128-bit CSPRNG key generation • Available quota: <strong style={{ color: 'var(--cyan)' }}>{availableQuota}</strong>
            </p>
          </div>
        </div>

        <form onSubmit={handleGenerate} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))', gap: 12, alignItems: 'end' }}>
          <div>
            <label style={{ display: 'block', fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 4 }}>
              Custom Key Name (Customer / Label)
            </label>
            <input
              className="input-field"
              type="text"
              maxLength={40}
              value={keyName}
              onChange={(e) => {
                setKeyName(e.target.value);
                setNameStatus(null);
              }}
              onBlur={() => {
                if (keyName.trim()) void validateKeyName(keyName);
              }}
              placeholder="e.g. Rahul Sharma"
            />
          </div>

          <div>
            <label style={{ display: 'block', fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 4 }}>
              Duration (Days)
            </label>
            <select
              className="input-field"
              value={durationDays}
              onChange={(e) => setDurationDays(Number(e.target.value))}
            >
              <option value={1}>1 Day (Trial)</option>
              <option value={7}>7 Days</option>
              <option value={15}>15 Days</option>
              <option value={30}>30 Days (1 Month)</option>
              <option value={90}>90 Days (Quarter)</option>
              <option value={180}>180 Days (6 Months)</option>
              <option value={365}>365 Days (1 Year)</option>
            </select>
          </div>

          <div>
            <label style={{ display: 'block', fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 4 }}>
              Validity Mode
            </label>
            <select
              className="input-field"
              value={startsOnActivation ? 'activation' : 'immediate'}
              onChange={(e) => setStartsOnActivation(e.target.value === 'activation')}
            >
              <option value="activation">Starts on First Activation</option>
              <option value="immediate">Starts Immediately</option>
            </select>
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

          <button type="submit" className="btn btn-primary" disabled={generating || availableQuota < 1 || nameStatus?.available === false}>
            <KeyRound size={15} />
            {generating ? 'Generating…' : 'Generate Key'}
          </button>
        </form>

        {nameStatus && (
          <div
            className={`pill ${nameStatus.available ? 'pill-ok' : 'pill-danger'}`}
            style={{ marginTop: 10, padding: '7px 12px', borderRadius: 10 }}
          >
            {nameStatus.message}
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
                Generated License Key (Save/Copy Now — Hashed on Server)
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

      {actionError && <div className="pill pill-danger" style={{ padding: '9px 14px', borderRadius: 10 }}>{actionError}</div>}
      {actionSuccess && <div className="pill pill-ok" style={{ padding: '9px 14px', borderRadius: 10 }}>{actionSuccess}</div>}

      {/* License Table + Filter */}
      <section className="glass-card" style={{ padding: 18 }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
          <h3 style={{ margin: 0, fontSize: 15, fontWeight: 700 }}>
            Licenses ({filtered.length})
          </h3>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            <div style={{ position: 'relative', minWidth: 230 }}>
              <Search size={14} style={{ position: 'absolute', left: 11, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
              <input
                className="input-field"
                style={{ paddingLeft: 32, paddingTop: 8, paddingBottom: 8 }}
                placeholder="Search key prefix, device, user…"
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
              <option value="revoked">Revoked</option>
              <option value="blocked">Blocked</option>
            </select>
          </div>
        </div>

        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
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
                  <td colSpan={7} style={{ textAlign: 'center', color: 'var(--text-secondary)', padding: 24 }}>
                    No licenses match your filters.
                  </td>
                </tr>
              ) : (
                filtered.map((lic) => {
                  const fullKeyInSession = sessionKeys[lic.id]?.key;
                  const resetRequested = Boolean(lic.metadata?.device_reset_requested);
                  return (
                    <tr key={lic.id}>
                      <td>
                        {lic.key_name && (
                          <div style={{ fontWeight: 700, color: 'var(--cyan)', marginBottom: 2 }}>
                            {lic.key_name}
                          </div>
                        )}
                        <div className="mono" style={{ fontSize: 12.5, fontWeight: 700 }}>
                          {lic.key_prefix}
                        </div>
                        {fullKeyInSession && (
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            style={{ marginTop: 4 }}
                            onClick={() => void copyText(lic.id, fullKeyInSession)}
                          >
                            {copiedId === lic.id ? <Check size={12} /> : <Copy size={12} />}
                            {copiedId === lic.id ? 'Copied' : 'Copy Full Key'}
                          </button>
                        )}
                      </td>
                      <td>
                        <span className={`pill pill-${lic.status}`}>{lic.status}</span>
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
                        <div>Act: {lic.activated_at ? new Date(lic.activated_at).toLocaleDateString() : '—'}</div>
                        <div>Exp: {lic.expires_at ? new Date(lic.expires_at).toLocaleDateString() : 'On activation'}</div>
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
                          {role !== 'seller' && lic.status !== 'revoked' && (
                            <button
                              type="button"
                              className="btn btn-danger btn-sm"
                              disabled={busyId === lic.id}
                              onClick={() => {
                                const reason = window.prompt('Revoke reason:', 'Revoked by administrator');
                                if (reason !== null) {
                                  void runAction(lic.id, () => revokeLicenseKey(lic.id, reason), 'License revoked.');
                                }
                              }}
                            >
                              <Ban size={12} /> Revoke
                            </button>
                          )}
                          {role !== 'seller' && lic.status !== 'blocked' && lic.status !== 'revoked' && (
                            <button
                              type="button"
                              className="btn btn-danger btn-sm"
                              disabled={busyId === lic.id}
                              onClick={() => {
                                const reason = window.prompt('Block reason:', 'Suspicious activity');
                                if (reason !== null) {
                                  void runAction(lic.id, () => blockLicenseKey(lic.id, reason), 'License blocked.');
                                }
                              }}
                            >
                              <ShieldAlert size={12} /> Block
                            </button>
                          )}
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            onClick={() => setLogsLic(lic)}
                          >
                            <History size={12} /> Logs
                          </button>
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
      {logsLic && <KeyLogsModal license={logsLic} onClose={() => setLogsLic(null)} />}
    </div>
  );
}
