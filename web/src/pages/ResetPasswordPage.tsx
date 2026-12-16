import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { KeyRound } from 'lucide-react';
import { supabase } from '../lib/supabase';

export function ResetPasswordPage() {
  const navigate = useNavigate();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (password.length < 6) {
      setError('Password must be at least 6 characters.');
      return;
    }
    if (password !== confirm) {
      setError('Passwords do not match.');
      return;
    }
    setSaving(true);
    try {
      const { error: updateErr } = await supabase.auth.updateUser({ password });
      if (updateErr) {
        setError(updateErr.message);
      } else {
        setDone(true);
        setTimeout(() => navigate('/', { replace: true }), 1500);
      }
    } catch (err) {
      setError((err as Error).message || 'Could not update password.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="cyber-shell" style={{ display: 'grid', placeItems: 'center', padding: 20 }}>
      <div className="cyber-grid-overlay" />
      <div className="glass-card glass-card-3d" style={{ width: '100%', maxWidth: 420, padding: 26 }}>
        <div className="brand-wordmark" style={{ justifyContent: 'center', marginBottom: 14 }}>
          <span className="brand-badge">HP</span>
          <span className="brand-gradient-text">HUMERA PRO</span>
        </div>
        <h2 style={{ margin: '0 0 14px', fontSize: 18, textAlign: 'center' }}>Set New Password</h2>

        {done ? (
          <div className="pill pill-ok" style={{ padding: '10px 14px', borderRadius: 10 }}>
            Password updated successfully. Redirecting…
          </div>
        ) : (
          <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <input
              className="input-field"
              type="password"
              required
              minLength={6}
              placeholder="New password (min 6 chars)"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
            <input
              className="input-field"
              type="password"
              required
              minLength={6}
              placeholder="Confirm new password"
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
            />
            {error && <div className="pill pill-danger" style={{ padding: '8px 12px', borderRadius: 10 }}>{error}</div>}
            <button type="submit" className="btn btn-primary" disabled={saving}>
              <KeyRound size={15} />
              {saving ? 'Saving…' : 'Update Password'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
