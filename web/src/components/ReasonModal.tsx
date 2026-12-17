import React, { useState } from 'react';
import { ShieldAlert, X } from 'lucide-react';

export function ReasonModal({
  title,
  description,
  confirmLabel,
  placeholder = 'Enter a clear reason…',
  defaultReason = '',
  required = true,
  onClose,
  onConfirm,
}: {
  title: string;
  description: string;
  confirmLabel: string;
  placeholder?: string;
  defaultReason?: string;
  required?: boolean;
  onClose: () => void;
  onConfirm: (reason: string) => Promise<void>;
}) {
  const [reason, setReason] = useState(defaultReason);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = reason.trim();
    if (required && !clean) {
      setError('A clear block reason is required.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await onConfirm(clean);
      onClose();
    } catch (err) {
      setError((err as Error).message || 'Action failed.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" style={{ zIndex: 70 }}>
      <div className="glass-card modal-box" style={{ maxWidth: 440 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
          <h3 style={{ margin: 0, fontSize: 16, display: 'flex', alignItems: 'center', gap: 8 }}>
            <ShieldAlert size={17} color="#f87171" />
            {title}
          </h3>
          <button type="button" className="btn btn-secondary btn-sm" onClick={onClose} aria-label="Close">
            <X size={14} />
          </button>
        </div>

        <p style={{ margin: '0 0 12px', fontSize: 12.5, color: 'var(--text-secondary)', lineHeight: 1.5 }}>
          {description}
        </p>

        <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div>
            <label style={{ display: 'block', fontSize: 12, color: 'var(--text-secondary)', marginBottom: 5 }}>
              Reason {required ? '(Required)' : '(Optional)'}
            </label>
            <textarea
              className="input-field"
              rows={3}
              required={required}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder={placeholder}
            />
          </div>

          {error && <div className="pill pill-danger" style={{ padding: '8px 12px', borderRadius: 10 }}>{error}</div>}

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button type="button" className="btn btn-secondary" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="btn btn-danger" disabled={saving}>
              {saving ? 'Applying…' : confirmLabel}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
