import React, { useState } from 'react';
import { Eye, EyeOff, UserPlus, X } from 'lucide-react';
import { provisionDownlineUser } from '../lib/api';
import { AppRole, CHILD_ROLE_MAP, ROLE_LABEL_MAP } from '../lib/types';

export function CreateChildModal({
  parentRole,
  availableQuota,
  onClose,
  onCreated,
}: {
  parentRole: AppRole;
  availableQuota: number;
  onClose: () => void;
  onCreated: () => void;
}) {
  const childRole = CHILD_ROLE_MAP[parentRole];
  const [username, setUsername] = useState('');
  const [fullName, setFullName] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [initialQuota, setInitialQuota] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!childRole) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await provisionDownlineUser({
        username: username.trim().toLowerCase(),
        password,
        fullName: fullName.trim() || username.trim(),
        initialQuota: Number(initialQuota) || 0,
      });
      onCreated();
      onClose();
    } catch (err) {
      setError((err as Error).message || 'Could not create user.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="create-child-title">
      <div className="glass-card modal-box" style={{ maxWidth: 460 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16 }}>
          <h3 id="create-child-title" style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
            <UserPlus size={18} color="var(--cyan)" />
            Create {ROLE_LABEL_MAP[childRole]} Account
          </h3>
          <button type="button" className="btn btn-secondary btn-sm" onClick={onClose} aria-label="Close">
            <X size={15} />
          </button>
        </div>

        <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 13 }}>
          <div>
            <label style={{ display: 'block', fontSize: 12, color: 'var(--text-secondary)', marginBottom: 5 }}>
              Full Name
            </label>
            <input
              className="input-field"
              type="text"
              required
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder={`e.g. ${ROLE_LABEL_MAP[childRole]} Name`}
            />
          </div>

          <div>
            <label style={{ display: 'block', fontSize: 12, color: 'var(--text-secondary)', marginBottom: 5 }}>
              Username (login ID)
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
              placeholder="e.g. sujit"
            />
          </div>

          <div>
            <label style={{ display: 'block', fontSize: 12, color: 'var(--text-secondary)', marginBottom: 5 }}>
              Initial Password (min 6 characters)
            </label>
            <div style={{ position: 'relative' }}>
              <input
                className="input-field"
                style={{ paddingRight: 40 }}
                type={showPassword ? 'text' : 'password'}
                required
                minLength={6}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Simple password (min 6 chars)"
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                style={{
                  position: 'absolute',
                  right: 10,
                  top: '50%',
                  transform: 'translateY(-50%)',
                  background: 'none',
                  border: 'none',
                  color: 'var(--text-secondary)',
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
            <label style={{ display: 'block', fontSize: 12, color: 'var(--text-secondary)', marginBottom: 5 }}>
              Initial Keys to Transfer (Deducted from your available: {availableQuota})
            </label>
            <input
              className="input-field"
              type="number"
              min={0}
              max={availableQuota}
              value={initialQuota}
              onChange={(e) => setInitialQuota(Math.max(0, Number(e.target.value) || 0))}
            />
          </div>

          {error && <div className="pill pill-danger" style={{ padding: '8px 12px', borderRadius: 10 }}>{error}</div>}

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 6 }}>
            <button type="button" className="btn btn-secondary" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={submitting}>
              {submitting ? 'Creating…' : `Create ${ROLE_LABEL_MAP[childRole]}`}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
