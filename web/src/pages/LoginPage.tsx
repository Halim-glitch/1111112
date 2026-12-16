import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Eye, EyeOff, Lock, Mail, ShieldCheck } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { getRememberPreference, setRememberPreference, supabase } from '../lib/supabase';
import { fetchMyProfile } from '../lib/api';
import { ROLE_ROUTE_MAP } from '../lib/types';
import { SoftwareDownloadSection } from '../components/SoftwareDownloadSection';

export function LoginPage() {
  const navigate = useNavigate();
  const { session, profile, authError, clearAuthError, refreshProfile } = useAuth();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [rememberSession, setRememberSession] = useState(getRememberPreference);
  const [forgotMode, setForgotMode] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  useEffect(() => {
    if (session && profile && profile.is_active) {
      navigate(ROLE_ROUTE_MAP[profile.role], { replace: true });
    }
  }, [session, profile, navigate]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    clearAuthError();
    setError(null);
    setInfo(null);
    setSubmitting(true);
    try {
      setRememberPreference(rememberSession);
      const { data, error: signInErr } = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password,
      });
      if (signInErr) {
        setError(signInErr.message);
        return;
      }
      if (!data.user) {
        setError('Authentication failed: no session returned.');
        return;
      }

      const verifiedProfile = await fetchMyProfile(data.user.id);
      if (!verifiedProfile) {
        await supabase.auth.signOut();
        setError('Your account profile does not exist. Contact your administrator.');
        return;
      }
      if (!verifiedProfile.is_active) {
        await supabase.auth.signOut();
        setError('Your account has been disabled. Contact your administrator.');
        return;
      }

      await refreshProfile();
      navigate(ROLE_ROUTE_MAP[verifiedProfile.role], { replace: true });
    } catch (err) {
      setError((err as Error).message || 'Login failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleForgotPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfo(null);
    if (!email.trim()) {
      setError('Enter your registered email address first.');
      return;
    }
    setSubmitting(true);
    try {
      const origin = window.location.origin;
      const isHostedPreviewOrLocal =
        origin.startsWith('http://localhost') ||
        origin.startsWith('http://127.0.0.1') ||
        origin.endsWith('.vercel.app');
      const redirectBase = isHostedPreviewOrLocal
        ? origin
        : (import.meta.env.VITE_SITE_URL as string) || origin;
      const { error: resetErr } = await supabase.auth.resetPasswordForEmail(email.trim(), {
        redirectTo: `${redirectBase.replace(/\/+$/, '')}/auth/reset-password`,
      });
      if (resetErr) {
        setError(resetErr.message);
      } else {
        setInfo('Password reset link sent. Check your inbox and open the link to set a new password.');
      }
    } catch (err) {
      setError((err as Error).message || 'Could not send reset email.');
    } finally {
      setSubmitting(false);
    }
  };

  const activeError = error || authError;

  return (
    <div
      className="cyber-shell"
      style={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '32px 16px 48px',
        gap: 22,
      }}
    >
      <div className="cyber-grid-overlay" />

      <main
        className="glass-card glass-card-3d"
        style={{
          width: '100%',
          maxWidth: 440,
          padding: '28px 28px 26px',
          zIndex: 1,
        }}
      >
        <div style={{ textAlign: 'center', marginBottom: 22 }}>
          <div className="brand-wordmark" style={{ justifyContent: 'center', marginBottom: 8 }}>
            <span className="brand-badge">HP</span>
            <span className="brand-gradient-text" style={{ fontSize: 22 }}>HUMERA PRO</span>
          </div>
          <p style={{ margin: 0, fontSize: 13, color: 'var(--text-secondary)' }}>
            {forgotMode ? 'Reset your account password' : 'Sign in to the Licensing & Distribution Console'}
          </p>
        </div>

        {forgotMode ? (
          <form onSubmit={handleForgotPassword} style={{ display: 'flex', flexDirection: 'column', gap: 15 }}>
            <div>
              <label htmlFor="reset-email" style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--text-secondary)', marginBottom: 6 }}>
                Registered Email
              </label>
              <div style={{ position: 'relative' }}>
                <Mail size={15} style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
                <input
                  id="reset-email"
                  className="input-field"
                  style={{ paddingLeft: 36 }}
                  type="email"
                  autoComplete="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="owner@humerapro.local"
                />
              </div>
            </div>

            {activeError && <div className="pill pill-danger" style={{ padding: '9px 12px', borderRadius: 10 }}>{activeError}</div>}
            {info && <div className="pill pill-ok" style={{ padding: '9px 12px', borderRadius: 10 }}>{info}</div>}

            <button type="submit" className="btn btn-primary" disabled={submitting}>
              {submitting ? 'Sending link…' : 'Send Password Reset Link'}
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => {
                setForgotMode(false);
                setError(null);
                setInfo(null);
              }}
            >
              Back to Sign In
            </button>
          </form>
        ) : (
          <form onSubmit={handleLogin} style={{ display: 'flex', flexDirection: 'column', gap: 15 }}>
            <div>
              <label htmlFor="login-email" style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--text-secondary)', marginBottom: 6 }}>
                Email Address
              </label>
              <div style={{ position: 'relative' }}>
                <Mail size={15} style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
                <input
                  id="login-email"
                  className="input-field"
                  style={{ paddingLeft: 36 }}
                  type="email"
                  autoComplete="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="owner@humerapro.local"
                />
              </div>
            </div>

            <div>
              <label htmlFor="login-password" style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--text-secondary)', marginBottom: 6 }}>
                Password
              </label>
              <div style={{ position: 'relative' }}>
                <Lock size={15} style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
                <input
                  id="login-password"
                  className="input-field"
                  style={{ paddingLeft: 36, paddingRight: 40 }}
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter your password"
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
                    background: 'transparent',
                    border: 'none',
                    color: 'var(--text-secondary)',
                    cursor: 'pointer',
                    padding: 4,
                  }}
                >
                  {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 12.5 }}>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 7, cursor: 'pointer', color: 'var(--text-secondary)' }}>
                <input
                  type="checkbox"
                  checked={rememberSession}
                  onChange={(e) => setRememberSession(e.target.checked)}
                />
                <span>Remember session</span>
              </label>

              <button
                type="button"
                onClick={() => {
                  setForgotMode(true);
                  setError(null);
                  setInfo(null);
                }}
                style={{
                  background: 'transparent',
                  border: 'none',
                  color: 'var(--cyan)',
                  cursor: 'pointer',
                  fontSize: 12.5,
                  fontWeight: 600,
                }}
              >
                Forgot password?
              </button>
            </div>

            {activeError && (
              <div className="pill pill-danger" role="alert" style={{ padding: '9px 12px', borderRadius: 10 }}>
                {activeError}
              </div>
            )}
            {info && <div className="pill pill-ok" style={{ padding: '9px 12px', borderRadius: 10 }}>{info}</div>}

            <button type="submit" className="btn btn-primary" disabled={submitting} style={{ marginTop: 4 }}>
              <ShieldCheck size={16} />
              {submitting ? 'Authenticating…' : 'Login to HUMERA PRO'}
            </button>
          </form>
        )}
      </main>

      <div style={{ width: '100%', display: 'flex', justifyContent: 'center', zIndex: 1 }}>
        <SoftwareDownloadSection />
      </div>
    </div>
  );
}
