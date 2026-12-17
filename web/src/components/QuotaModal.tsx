import React, { useState } from 'react';
import { ArrowDownLeft, ArrowUpRight, Sliders, X } from 'lucide-react';
import { transferQuotaBalance } from '../lib/api';
import { formatUsername, ROLE_LABEL_MAP, type MemberBreakdown } from '../lib/types';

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
  const [mode, setMode] = useState<'send' | 'reclaim'>('send');
  const [amount, setAmount] = useState<number>(Math.min(10, Math.max(1, parentAvailable)));
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const maxSend = Math.max(0, parentAvailable);
  const maxReclaim = Math.max(0, target.available_quota);
  const activeMax = mode === 'send' ? maxSend : maxReclaim;
  const safeAmt = Math.max(0, Math.floor(Number(amount) || 0));
  const signedDelta = mode === 'send' ? safeAmt : -safeAmt;

  const nextSenderBalance = parentAvailable - signedDelta;
  const nextRecipientBalance = target.available_quota + signedDelta;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (safeAmt <= 0) {
      setError('Enter an amount greater than 0.');
      return;
    }
    if (mode === 'send' && safeAmt > maxSend) {
      setError(`You only have ${maxSend} keys available to send.`);
      return;
    }
    if (mode === 'reclaim' && safeAmt > maxReclaim) {
      setError(`${formatUsername(target.email)} only has ${maxReclaim} unused keys available to reclaim.`);
      return;
    }
    setError(null);
    setSubmitting(true);
    try {
      await transferQuotaBalance(target.id, signedDelta, reason.trim());
      onUpdated();
      onClose();
    } catch (err) {
      setError((err as Error).message || 'Key balance transfer failed.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="quota-modal-title">
      <div className="glass-card modal-box" style={{ maxWidth: 460 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 }}>
          <h3 id="quota-modal-title" style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
            <Sliders size={18} color="var(--cyan)" />
            Transfer Key Balance
          </h3>
          <button type="button" className="btn btn-secondary btn-sm" onClick={onClose} aria-label="Close">
            <X size={15} />
          </button>
        </div>

        <div style={{ marginBottom: 12, fontSize: 12.5, color: 'var(--text-secondary)' }}>
          Account: <strong style={{ color: 'var(--text-primary)' }}>{target.full_name || formatUsername(target.email)}</strong>{' '}
          (@{formatUsername(target.email)} • {ROLE_LABEL_MAP[target.role]})
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginBottom: 14 }}>
          <button
            type="button"
            className={`btn btn-sm ${mode === 'send' ? 'btn-primary' : 'btn-secondary'}`}
            onClick={() => {
              setMode('send');
              setAmount(Math.min(10, Math.max(1, maxSend)));
              setError(null);
            }}
          >
            <ArrowUpRight size={14} /> Send Keys (+)
          </button>
          <button
            type="button"
            className={`btn btn-sm ${mode === 'reclaim' ? 'btn-danger' : 'btn-secondary'}`}
            onClick={() => {
              setMode('reclaim');
              setAmount(Math.min(10, Math.max(1, maxReclaim)));
              setError(null);
            }}
          >
            <ArrowDownLeft size={14} /> Reclaim Unused (-)
          </button>
        </div>

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: '1fr 1fr',
            gap: 10,
            padding: 12,
            borderRadius: 10,
            background: 'rgba(15, 23, 42, 0.72)',
            border: '1px solid var(--border-glass)',
            marginBottom: 14,
            fontSize: 12,
          }}
        >
          <div>
            <div style={{ color: 'var(--text-secondary)' }}>Your Available</div>
            <div style={{ fontSize: 14, fontWeight: 700, marginTop: 2 }}>
              {parentAvailable} → <span style={{ color: 'var(--cyan)' }}>{Math.max(0, nextSenderBalance)}</span>
            </div>
          </div>
          <div>
            <div style={{ color: 'var(--text-secondary)' }}>Recipient Available</div>
            <div style={{ fontSize: 14, fontWeight: 700, marginTop: 2 }}>
              {target.available_quota} → <span style={{ color: 'var(--ok)' }}>{Math.max(0, nextRecipientBalance)}</span>
            </div>
          </div>
        </div>

        <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div>
            <label style={{ display: 'block', fontSize: 12, color: 'var(--text-secondary)', marginBottom: 5 }}>
              {mode === 'send' ? `Keys to Send (Max ${activeMax})` : `Unused Keys to Reclaim (Max ${activeMax})`}
            </label>
            <input
              className="input-field"
              type="number"
              min={1}
              max={Math.max(1, activeMax)}
              required
              value={amount}
              onChange={(e) => setAmount(Math.max(0, Number(e.target.value) || 0))}
            />
          </div>
          <div>
            <label style={{ display: 'block', fontSize: 12, color: 'var(--text-secondary)', marginBottom: 5 }}>
              Transfer Note (Optional)
            </label>
            <input
              className="input-field"
              type="text"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder={mode === 'send' ? 'e.g. Top-up 10 keys' : 'e.g. Reclaim unused balance'}
            />
          </div>

          {error && <div className="pill pill-danger" style={{ padding: '8px 12px', borderRadius: 10 }}>{error}</div>}

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 6 }}>
            <button type="button" className="btn btn-secondary" onClick={onClose}>
              Cancel
            </button>
            <button
              type="submit"
              className={`btn ${mode === 'send' ? 'btn-primary' : 'btn-danger'}`}
              disabled={submitting || activeMax < 1 || safeAmt < 1 || safeAmt > activeMax}
            >
              {submitting
                ? 'Processing…'
                : mode === 'send'
                  ? `Send ${safeAmt} Keys`
                  : `Reclaim ${safeAmt} Keys`}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
