import React, { useMemo, useState } from 'react';
import { AlertCircle, CheckCircle2, Eye, EyeOff, ShieldCheck, UserPlus, X } from 'lucide-react';
import { provisionDownlineUser } from '../lib/api';
import {
  type AppRole,
  formatUsername,
  type MemberBreakdown,
  ROLE_LABEL_MAP,
} from '../lib/types';

type CreatableRole = 'admin' | 'master' | 'super_seller' | 'seller';

const PARENT_ROLE_FOR: Record<CreatableRole, AppRole> = {
  admin: 'owner',
  master: 'admin',
  super_seller: 'master',
  seller: 'super_seller',
};

export function UnifiedAccountModal({
  members,
  ownerUsername,
  availableQuota,
  defaultRole = 'admin',
  onClose,
  onCreated,
  onInspectAdmin,
}: {
  members: MemberBreakdown[];
  ownerUsername: string;
  availableQuota: number;
  defaultRole?: CreatableRole;
  onClose: () => void;
  onCreated: () => void;
  onInspectAdmin?: (member: MemberBreakdown) => void;
}) {
  const [role, setRole] = useState<CreatableRole>(defaultRole);
  const [parentId, setParentId] = useState('');
  const [fullName, setFullName] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [initialQuota, setInitialQuota] = useState(0);
  const [initialBalance, setInitialBalance] = useState('');
  const [ratePerKey, setRatePerKey] = useState('');
  const [accountStatus] = useState<'active'>('active');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const requiredParentRole = PARENT_ROLE_FOR[role];
  const eligibleParents = useMemo(() => {
    if (role === 'admin') return [];
    return members.filter((m) => m.role === requiredParentRole);
  }, [members, role, requiredParentRole]);

  const selectedParent = useMemo(
    () => eligibleParents.find((m) => m.id === parentId) ?? null,
    [eligibleParents, parentId],
  );

  const canDirectProvision = role === 'admin';

  const handleRoleChange = (nextRole: CreatableRole) => {
    setRole(nextRole);
    setParentId('');
    setError(null);
    setSuccessMsg(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);

    const cleanName = fullName.trim();
    const cleanUser = username.trim().toLowerCase();

    if (!cleanName) {
      setError('Account Name is required.');
      return;
    }
    if (!cleanUser || !/^[a-z0-9][a-z0-9._-]{1,48}$/.test(cleanUser)) {
      setError('Enter a valid Username (2–49 characters: letters, numbers, dot, underscore, hyphen).');
      return;
    }
    if (!password || password.length < 6) {
      setError('Password must be at least 6 characters.');
      return;
    }
    if (password !== confirmPassword) {
      setError('Password and Confirm Password do not match.');
      return;
    }

    if (!canDirectProvision) {
      if (!selectedParent) {
        setError(`Please select an eligible ${ROLE_LABEL_MAP[requiredParentRole]} parent account.`);
        return;
      }
      setError(
        `Backend hierarchy rule: Owner directly provisions Admin accounts. ${ROLE_LABEL_MAP[role]} accounts are provisioned inside ${ROLE_LABEL_MAP[requiredParentRole]} @${formatUsername(selectedParent.email)}'s branch.`,
      );
      return;
    }

    setSubmitting(true);
    try {
      const parsedBalance = initialBalance.trim() !== '' ? Math.max(0, Number(initialBalance) || 0) : 0;
      const parsedRate =
        ratePerKey.trim() !== '' && Number.isFinite(Number(ratePerKey)) && Number(ratePerKey) >= 0
          ? Number(ratePerKey)
          : null;
      await provisionDownlineUser({
        username: cleanUser,
        password,
        fullName: cleanName,
        initialQuota: Number(initialQuota) || 0,
        initialBalance: parsedBalance,
        ratePerKey: parsedRate,
      });
      setSuccessMsg(`Admin account @${cleanUser} created successfully.`);
      onCreated();
      onClose();
    } catch (err) {
      setError((err as Error).message || 'Could not create account.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="unified-create-title">
      <div className="glass-card modal-box" style={{ maxWidth: 540 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 }}>
          <div>
            <h3 id="unified-create-title" style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 8, color: 'var(--text-primary)' }}>
              <UserPlus size={18} color="var(--cyan)" />
              Unified Account Creation
            </h3>
            <p style={{ margin: '3px 0 0', fontSize: 12, color: 'var(--text-secondary)' }}>
              Create and assign accounts under existing Tatkal Pro hierarchy rules.
            </p>
          </div>
          <button type="button" className="btn btn-secondary btn-sm" onClick={onClose} aria-label="Close">
            <X size={15} />
          </button>
        </div>

        <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <div>
              <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--text-secondary)', marginBottom: 5 }}>
                Account Type / Role
              </label>
              <select
                className="input-field"
                value={role}
                onChange={(e) => handleRoleChange(e.target.value as CreatableRole)}
              >
                <option value="admin">Admin (Direct under Owner)</option>
                <option value="master">Master (Under Admin)</option>
                <option value="super_seller">Super Seller (Under Master)</option>
                <option value="seller">Seller (Under Super Seller)</option>
              </select>
            </div>

            <div>
              <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--text-secondary)', marginBottom: 5 }}>
                Account Status
              </label>
              <div
                className="input-field status-chip-ok"
                style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 700 }}
              >
                <CheckCircle2 size={14} /> {accountStatus === 'active' ? 'Active' : 'Inactive'}
              </div>
            </div>
          </div>

          <div>
            <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--text-secondary)', marginBottom: 5 }}>
              Parent Account ({ROLE_LABEL_MAP[requiredParentRole]})
            </label>
            {role === 'admin' ? (
              <div
                className="input-field parent-chip-owner"
                style={{ fontWeight: 600, display: 'flex', alignItems: 'center', gap: 6 }}
              >
                <ShieldCheck size={14} /> Owner (@{ownerUsername || 'owner'})
              </div>
            ) : (
              <select
                className="input-field"
                value={parentId}
                onChange={(e) => setParentId(e.target.value)}
                required
              >
                <option value="">
                  {eligibleParents.length === 0
                    ? `No eligible ${ROLE_LABEL_MAP[requiredParentRole]} found`
                    : `Select ${ROLE_LABEL_MAP[requiredParentRole]} parent…`}
                </option>
                {eligibleParents.map((p) => (
                  <option key={p.id} value={p.id}>
                    @{formatUsername(p.email)} — {p.full_name} ({p.is_active ? 'Active' : 'Blocked'})
                  </option>
                ))}
              </select>
            )}
          </div>

          {!canDirectProvision && (
            <div
              style={{
                padding: '10px 12px',
                borderRadius: 10,
                background: '#fffbeb',
                border: '1px solid #fde68a',
                color: '#92400e',
                fontSize: 12,
                lineHeight: 1.45,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 700, marginBottom: 3 }}>
                <AlertCircle size={14} /> Hierarchy Enforcement Notice
              </div>
              The existing <code>provision-downline-user</code> endpoint derives the created role strictly from the signed-in caller (`Owner → Admin`, `Admin → Master`, `Master → Super Seller`, `Super Seller → Seller`).
              {selectedParent && selectedParent.role === 'admin' && onInspectAdmin && (
                <div style={{ marginTop: 6 }}>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => {
                      onInspectAdmin(selectedParent);
                      onClose();
                    }}
                  >
                    Inspect Admin @{formatUsername(selectedParent.email)}
                  </button>
                </div>
              )}
            </div>
          )}

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <div>
              <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--text-secondary)', marginBottom: 5 }}>
                Account Name
              </label>
              <input
                className="input-field"
                type="text"
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder={`e.g. ${ROLE_LABEL_MAP[role]} Name`}
              />
            </div>

            <div>
              <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--text-secondary)', marginBottom: 5 }}>
                Username (Login ID)
              </label>
              <input
                className="input-field"
                type="text"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                required
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="Enter unique username"
              />
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <div>
              <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--text-secondary)', marginBottom: 5 }}>
                Password (min 6 chars)
              </label>
              <div style={{ position: 'relative' }}>
                <input
                  className="input-field"
                  style={{ paddingRight: 36 }}
                  type={showPassword ? 'text' : 'password'}
                  required
                  minLength={6}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Min 6 characters"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  style={{
                    position: 'absolute',
                    right: 8,
                    top: '50%',
                    transform: 'translateY(-50%)',
                    background: 'none',
                    border: 'none',
                    color: '#475569',
                    cursor: 'pointer',
                    padding: 4,
                    display: 'flex',
                  }}
                >
                  {showPassword ? <EyeOff size={15} /> : <Eye size={15} />}
                </button>
              </div>
            </div>

            <div>
              <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--text-secondary)', marginBottom: 5 }}>
                Confirm Password
              </label>
              <input
                className="input-field"
                type={showPassword ? 'text' : 'password'}
                required
                minLength={6}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Re-enter password"
              />
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 10 }}>
            <div>
              <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--text-secondary)', marginBottom: 5 }}>
                Initial Balance (₹)
              </label>
              <input
                className="input-field"
                type="number"
                min={0}
                step="0.01"
                value={initialBalance}
                onChange={(e) => {
                  const val = e.target.value;
                  setInitialBalance(val);
                  const b = Number(val) || 0;
                  const r = Number(ratePerKey) || 0;
                  if (b > 0 && r > 0) setInitialQuota(Math.floor(b / r));
                }}
                placeholder="e.g. 10000"
              />
            </div>

            <div>
              <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--text-secondary)', marginBottom: 5 }}>
                Per-Key Rate (₹)
              </label>
              <input
                className="input-field"
                type="number"
                min={0}
                step="0.01"
                value={ratePerKey}
                onChange={(e) => {
                  const val = e.target.value;
                  setRatePerKey(val);
                  const b = Number(initialBalance) || 0;
                  const r = Number(val) || 0;
                  if (b > 0 && r > 0) setInitialQuota(Math.floor(b / r));
                }}
                placeholder="e.g. 300"
              />
            </div>

            <div>
              <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--text-secondary)', marginBottom: 5 }}>
                Quota (Avail: {availableQuota})
              </label>
              <input
                className="input-field"
                type="number"
                min={0}
                max={availableQuota}
                value={initialQuota}
                onChange={(e) => setInitialQuota(Number(e.target.value))}
              />
            </div>
          </div>

          {error && <div className="pill pill-danger" style={{ padding: '9px 12px', borderRadius: 10 }}>{error}</div>}
          {successMsg && <div className="pill pill-ok" style={{ padding: '9px 12px', borderRadius: 10 }}>{successMsg}</div>}

          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 4 }}>
            <button type="button" className="btn btn-secondary" onClick={onClose}>
              Cancel
            </button>
            <button
              type="submit"
              className="btn btn-primary"
              disabled={submitting || !canDirectProvision}
              title={!canDirectProvision ? 'Direct creation from Owner is restricted to Admin by backend authorization' : undefined}
            >
              {submitting ? 'Creating…' : `Create ${ROLE_LABEL_MAP[role]}`}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
