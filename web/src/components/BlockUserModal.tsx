import React, { useState } from 'react';
import { ShieldAlert, X } from 'lucide-react';
import { formatUsername, ROLE_LABEL_MAP, type MemberBreakdown } from '../lib/types';

export function BlockUserModal({
  target,
  onClose,
  onConfirm,
}: {
  target: MemberBreakdown;
  onClose: () => void;
  onConfirm: (reason: string) => Promise<void>;
}) {
  const [reason, setReason] = useState('Payment held / account paused by administrator');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = reason.trim();
    if (!clean) {
      setError('Please enter a block reason (displayed on user login & desktop license entry).');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await onConfirm(clean);
      onClose();
    } catch (err) {
      setError((err as Error).message || 'Could not block user.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 60,
        background: 'rgba(3, 6, 15, 0.78)',
        backdropFilter: 'blur(6px)',
        display: 'grid',
        placeItems: 'center',
        padding: 16,
      }}
    >
      <div className="glass-card glass-card-3d" style={{ width: '100%', maxWidth: 440, padding: 22 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
          <h3 style={{ margin: 0, fontSize: 16, display: 'flex', alignItems: 'center', gap: 8 }}>
            <ShieldAlert size={17} color="#f87171" />
            Block Account & Branch Access
          </h3>
          <button type="button" className="btn btn-secondary btn-sm" onClick={onClose} aria-label="Close">
            <X size={14} />
          </button>
        </div>

        <p style={{ margin: '0 0 12px', fontSize: 12.5, color: 'var(--text-secondary)', lineHeight: 1.5 }}>
          Blocking <strong>{target.full_name || formatUsername(target.email)}</strong> (@{formatUsername(target.email)},{' '}
          {ROLE_LABEL_MAP[target.role]}) will cascade lock all downline users below them and temporarily block their active/published keys.
        </p>

        <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div>
            <label style={{ display: 'block', fontSize: 12, color: 'var(--text-secondary)', marginBottom: 5 }}>
              Block Reason (shown on login &amp; key activation)
            </label>
            <textarea
              className="input-field"
              rows={3}
              required
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g. Payment unpaid / Account under review"
            />
          </div>

          {error && <div className="pill pill-danger" style={{ padding: '8px 12px', borderRadius: 10 }}>{error}</div>}

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button type="button" className="btn btn-secondary" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="btn btn-danger" disabled={saving}>
              {saving ? 'Blocking…' : 'Confirm Block'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
