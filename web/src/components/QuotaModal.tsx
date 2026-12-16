import React, { useState } from 'react';
import { Sliders, X } from 'lucide-react';
import { setChildQuota } from '../lib/api';
import { formatUsername, type MemberBreakdown } from '../lib/types';

export function QuotaModal({
  target,
  parentAvailable,
  onClose,
  onUpdated,
}: {
  target: MemberBreakdown;
  parentAvailable: number;
  onClose: () => void;
  onUpdated: () => void;
}) {
  const [newLimit, setNewLimit] = useState(target.quota_limit);
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const maxAllowed = target.quota_limit + parentAvailable;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await setChildQuota(target.id, newLimit, reason.trim());
      onUpdated();
      onClose();
    } catch (err) {
      setError((err as Error).message || 'Quota update failed.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="quota-modal-title">
      <div className="glass-card modal-box" style={{ maxWidth: 440 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 }}>
          <h3 id="quota-modal-title" style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
            <Sliders size={18} color="var(--cyan)" />
            Set Quota — {target.full_name || formatUsername(target.email)}
          </h3>
          <button type="button" className="btn btn-secondary btn-sm" onClick={onClose} aria-label="Close">
            <X size={15} />
          </button>
        </div>

        <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', marginBottom: 14 }}>
          Current Limit: <strong style={{ color: 'var(--text-primary)' }}>{target.quota_limit}</strong> • Consumed:{' '}
          <strong style={{ color: 'var(--text-primary)' }}>{target.consumed}</strong> • Max Allowed:{' '}
          <strong style={{ color: 'var(--cyan)' }}>{maxAllowed}</strong>
        </div>

        <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div>
            <label style={{ display: 'block', fontSize: 12, color: 'var(--text-secondary)', marginBottom: 5 }}>
              New Quota Limit
            </label>
            <input
              className="input-field"
              type="number"
              min={target.consumed}
              max={maxAllowed}
              required
              value={newLimit}
              onChange={(e) => setNewLimit(Math.max(0, Number(e.target.value) || 0))}
            />
          </div>
          <div>
            <label style={{ display: 'block', fontSize: 12, color: 'var(--text-secondary)', marginBottom: 5 }}>
              Reason / Audit Note
            </label>
            <input
              className="input-field"
              type="text"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g. Monthly top-up"
            />
          </div>

          {error && <div className="pill pill-danger" style={{ padding: '8px 12px', borderRadius: 10 }}>{error}</div>}

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 6 }}>
            <button type="button" className="btn btn-secondary" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={submitting}>
              {submitting ? 'Updating…' : 'Update Quota'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
