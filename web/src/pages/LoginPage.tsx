import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Check, Copy, Download, ExternalLink, Eye, EyeOff, KeyRound, Lock, RefreshCw, ShieldCheck, User } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { getRememberPreference, setRememberPreference, supabase } from '../lib/supabase';
import { createLoginDemoKey, fetchLoginPublicConfig, fetchPortalInstallerLinks } from '../lib/api';
import { type InstallerLinks, type LoginPublicConfig, ROLE_ROUTE_MAP, usernameToAuthEmail } from '../lib/types';
import { BrandLogo } from '../components/BrandLogo';

export function LoginPage() {
  const navigate = useNavigate();
  const { session, profile, authError, clearAuthError, refreshProfile } = useAuth();

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [rememberSession, setRememberSession] = useState(getRememberPreference);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [installerLinks, setInstallerLinks] = useState<InstallerLinks>({
    download_setup_url: '',
    update_setup_url: '',
  });
  const [loginDemoConfig, setLoginDemoConfig] = useState<LoginPublicConfig>({
    login_demo_create_enabled: false,
    demo_key_duration_days: 2,
  });
  const [creatingDemo, setCreatingDemo] = useState(false);
  const [demoKeyResult, setDemoKeyResult] = useState<{ key: string; duration_days: number } | null>(null);
  const [demoError, setDemoError] = useState<string | null>(null);
  const [copiedDemo, setCopiedDemo] = useState(false);

  useEffect(() => {
    void fetchPortalInstallerLinks()
      .then(setInstallerLinks)
      .catch(() => {});
    void fetchLoginPublicConfig()
      .then(setLoginDemoConfig)
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (session && profile && profile.is_active) {
      navigate(ROLE_ROUTE_MAP[profile.role], { replace: true });
    }
  }, [session, profile, navigate]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    clearAuthError();
    setError(null);

    const authEmail = usernameToAuthEmail(username);
    if (!authEmail) {
      setError('Enter your username.');
      return;
    }

    setSubmitting(true);
    try {
      setRememberPreference(rememberSession);
      const { data, error: signInErr } = await supabase.auth.signInWithPassword({
        email: authEmail,
        password,
      });
      if (signInErr) {
        setError(signInErr.message);
        return;
      }
      if (!data.session || !data.user) {
        setError('Authentication failed: no session returned.');
        return;
      }

      const verifiedProfile = await refreshProfile(data.session);
      if (verifiedProfile && verifiedProfile.is_active) {
        navigate(ROLE_ROUTE_MAP[verifiedProfile.role], { replace: true });
      }
    } catch (err) {
      setError((err as Error).message || 'Login failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCreateLoginDemoKey = async () => {
    setDemoError(null);
    setCreatingDemo(true);
    try {
      const res = await createLoginDemoKey();
      setDemoKeyResult({ key: res.key, duration_days: res.duration_days });
    } catch (err) {
      setDemoError((err as Error).message || 'Could not create demo key.');
    } finally {
      setCreatingDemo(false);
    }
  };

  const handleCopyDemoKey = async () => {
    if (!demoKeyResult?.key) return;
    await navigator.clipboard.writeText(demoKeyResult.key);
    setCopiedDemo(true);
    setTimeout(() => setCopiedDemo(false), 1600);
  };

  const activeError = error || authError;

  return (
    <div
      className="cyber-shell login-aurora-shell"
      style={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '32px 16px 48px',
        gap: 22,
      }}
    >
      <div className="cyber-grid-overlay cyber-grid-overlay--animated" />
      <div className="aurora-orb aurora-orb--1" />
      <div className="aurora-orb aurora-orb--2" />
      <div className="aurora-orb aurora-orb--3" />
      <svg
        className="login-wave-svg"
        viewBox="0 0 1440 320"
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        <defs>
          <linearGradient id="loginWaveGrad1" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="rgba(79, 70, 229, 0.14)" />
            <stop offset="50%" stopColor="rgba(6, 182, 212, 0.12)" />
            <stop offset="100%" stopColor="rgba(16, 185, 129, 0.14)" />
          </linearGradient>
          <linearGradient id="loginWaveGrad2" x1="100%" y1="0%" x2="0%" y2="0%">
            <stop offset="0%" stopColor="rgba(245, 158, 11, 0.12)" />
            <stop offset="50%" stopColor="rgba(139, 92, 246, 0.10)" />
            <stop offset="100%" stopColor="rgba(37, 99, 235, 0.12)" />
          </linearGradient>
        </defs>
        <path
          fill="url(#loginWaveGrad1)"
          d="M0,192L60,176C120,160,240,128,360,138.7C480,149,600,203,720,213.3C840,224,960,192,1080,165.3C1200,139,1320,117,1380,106.7L1440,96L1440,320L1380,320C1320,320,1200,320,1080,320C960,320,840,320,720,320C600,320,480,320,360,320C240,320,120,320,60,320L0,320Z"
        />
        <path
          fill="url(#loginWaveGrad2)"
          d="M0,256L80,234.7C160,213,320,171,480,176C640,181,800,235,960,245.3C1120,256,1280,224,1360,208L1440,192L1440,320L1360,320C1280,320,1120,320,960,320C800,320,640,320,480,320C320,320,160,320,80,320L0,320Z"
        />
      </svg>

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
          <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 10 }}>
            <BrandLogo height={34} />
          </div>
          <p style={{ margin: 0, fontSize: 13, color: 'var(--text-secondary)' }}>
            Sign in to the Licensing & Distribution Console
          </p>
        </div>

        <form onSubmit={handleLogin} style={{ display: 'flex', flexDirection: 'column', gap: 15 }}>
          <div>
            <label htmlFor="login-username" style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--text-secondary)', marginBottom: 6 }}>
              Username
            </label>
            <div style={{ position: 'relative' }}>
              <User size={15} style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
              <input
                id="login-username"
                className="input-field"
                style={{ paddingLeft: 36 }}
                type="text"
                autoComplete="username"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                required
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="Enter operator username"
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

          <div style={{ display: 'flex', alignItems: 'center', fontSize: 12.5 }}>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 7, cursor: 'pointer', color: 'var(--text-secondary)' }}>
              <input
                type="checkbox"
                checked={rememberSession}
                onChange={(e) => setRememberSession(e.target.checked)}
              />
              <span>Remember session</span>
            </label>
          </div>

          {activeError && (
            <div className="pill pill-danger login-error-shake" role="alert" style={{ padding: '9px 12px', borderRadius: 10 }}>
              {activeError}
            </div>
          )}

          <button type="submit" className="btn btn-primary" disabled={submitting} style={{ marginTop: 4 }}>
            {submitting ? <span className="btn-spinner" aria-hidden="true" /> : <ShieldCheck size={16} />}
            {submitting ? 'Authenticating…' : 'Login to TATKAL PRO'}
          </button>
        </form>

        <div
          style={{
            marginTop: 20,
            paddingTop: 16,
            borderTop: '1px solid var(--border-glass)',
            display: 'flex',
            flexDirection: 'column',
            gap: 10,
          }}
        >
          <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: '0.08em', textTransform: 'uppercase', color: 'var(--cyan)', textAlign: 'center' }}>
            Desktop Installer &amp; Updates
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            {installerLinks.download_setup_url ? (
              <a
                href={installerLinks.download_setup_url}
                target="_blank"
                rel="noopener noreferrer"
                className="btn btn-download-setup"
                style={{ textDecoration: 'none' }}
              >
                <Download size={14} />
                <span>Download Setup</span>
                <ExternalLink size={11} />
              </a>
            ) : (
              <span
                className="btn btn-secondary btn-sm"
                style={{ opacity: 0.65, cursor: 'default', justifyContent: 'center' }}
                title="Owner can set this URL inside Owner Dashboard -> Settings"
              >
                <Download size={14} />
                <span>Download Setup</span>
              </span>
            )}

            {installerLinks.update_setup_url ? (
              <a
                href={installerLinks.update_setup_url}
                target="_blank"
                rel="noopener noreferrer"
                className="btn btn-update-setup"
                style={{ textDecoration: 'none' }}
              >
                <RefreshCw size={14} />
                <span>Update Setup</span>
                <ExternalLink size={11} />
              </a>
            ) : (
              <span
                className="btn btn-secondary btn-sm"
                style={{ opacity: 0.65, cursor: 'default', justifyContent: 'center' }}
                title="Owner can set this URL inside Owner Dashboard -> Settings"
              >
                <RefreshCw size={14} />
                <span>Update Setup</span>
              </span>
            )}
          </div>

          {loginDemoConfig.login_demo_create_enabled && (
            <div style={{ marginTop: 6, display: 'flex', flexDirection: 'column', gap: 10 }}>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => void handleCreateLoginDemoKey()}
                disabled={creatingDemo}
                style={{
                  borderColor: '#c4b5fd',
                  background: 'linear-gradient(135deg, #f5f3ff, #eff6ff)',
                  color: '#4c1d95',
                }}
              >
                <KeyRound size={15} />
                {creatingDemo ? 'Generating Demo Key…' : 'Demo Key Create'}
              </button>

              {demoError && (
                <div className="pill pill-danger login-error-shake" role="alert" style={{ padding: '8px 12px', borderRadius: 10 }}>
                  {demoError}
                </div>
              )}

              {demoKeyResult && (
                <div
                  style={{
                    padding: '10px 12px',
                    borderRadius: 10,
                    background: 'rgba(16, 185, 129, 0.12)',
                    border: '1px solid rgba(52, 211, 153, 0.5)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 10,
                  }}
                >
                  <div>
                    <div style={{ fontSize: 11, fontWeight: 700, color: '#6ee7b7', textTransform: 'uppercase' }}>
                      Demo Key ({demoKeyResult.duration_days} Days)
                    </div>
                    <div className="mono" style={{ fontSize: 16, fontWeight: 900, letterSpacing: '0.08em', color: '#ffffff' }}>
                      {demoKeyResult.key}
                    </div>
                  </div>
                  <button type="button" className="btn btn-primary btn-sm" onClick={() => void handleCopyDemoKey()}>
                    {copiedDemo ? <Check size={13} /> : <Copy size={13} />}
                    {copiedDemo ? 'Copied' : 'Copy'}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
