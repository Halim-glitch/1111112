import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Download, ExternalLink, Eye, EyeOff, Lock, RefreshCw, ShieldCheck, User } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { getRememberPreference, setRememberPreference, supabase } from '../lib/supabase';
import { fetchPortalInstallerLinks } from '../lib/api';
import { type InstallerLinks, ROLE_ROUTE_MAP, usernameToAuthEmail } from '../lib/types';
import { BrandLogo } from '../components/BrandLogo';
import { SoftwareDownloadSection } from '../components/SoftwareDownloadSection';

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

  useEffect(() => {
    void fetchPortalInstallerLinks()
      .then(setInstallerLinks)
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
                placeholder="e.g. halim or sujit"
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
            <div className="pill pill-danger" role="alert" style={{ padding: '9px 12px', borderRadius: 10 }}>
              {activeError}
            </div>
          )}

          <button type="submit" className="btn btn-primary" disabled={submitting} style={{ marginTop: 4 }}>
            <ShieldCheck size={16} />
            {submitting ? 'Authenticating…' : 'Login to HUMERA PRO'}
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
        </div>
      </main>

      <SoftwareDownloadSection />
    </div>
  );
}
