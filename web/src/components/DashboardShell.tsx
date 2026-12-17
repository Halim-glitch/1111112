import React, { useState } from 'react';
import { Eye, EyeOff, KeyRound, LogOut, RefreshCw, ShieldCheck, Sparkles, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { supabase } from '../lib/supabase';
import { formatUsername, ROLE_LABEL_MAP } from '../lib/types';
import { BrandLogo } from './BrandLogo';
import { PortalNotificationBanner } from './PortalNotificationBanner';

export interface NavItem {
  id: string;
  label: string;
  icon: React.ReactNode;
}

export function DashboardShell({
  title,
  subtitle,
  navItems,
  activeTab,
  onTabChange,
  onRefresh,
  refreshing,
  bannerSummary,
  children,
}: {
  title: string;
  subtitle: string;
  navItems: NavItem[];
  activeTab: string;
  onTabChange: (id: string) => void;
  onRefresh?: () => void;
  refreshing?: boolean;
  bannerSummary?: {
    totalKeys?: number;
    activeKeys?: number;
    availableQuota?: number;
  };
  children: React.ReactNode;
}) {
  const { profile, signOut } = useAuth();
  const [showPwdModal, setShowPwdModal] = useState(false);
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showNewPwd, setShowNewPwd] = useState(false);
  const [savingPwd, setSavingPwd] = useState(false);
  const [pwdError, setPwdError] = useState<string | null>(null);
  const [pwdSuccess, setPwdSuccess] = useState<string | null>(null);

  const handlePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwdError(null);
    setPwdSuccess(null);
    if (newPassword.length < 6) {
      setPwdError('Password must be at least 6 characters.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setPwdError('Passwords do not match.');
      return;
    }
    setSavingPwd(true);
    try {
      await supabase.auth.refreshSession().catch(() => null);
      const { error } = await supabase.auth.updateUser({ password: newPassword });
      if (error) {
        setPwdError(error.message);
      } else {
        setPwdSuccess('Password updated successfully.');
        setNewPassword('');
        setConfirmPassword('');
      }
    } catch (err) {
      setPwdError((err as Error).message || 'Could not update password.');
    } finally {
      setSavingPwd(false);
    }
  };

  return (
    <div className="cyber-shell">
      <div className="cyber-grid-overlay" />
      <div className="dash-layout">
        <aside className="dash-sidebar">
          <div style={{ padding: '6px 8px 12px', borderBottom: '1px solid var(--border-glass)' }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
              <BrandLogo height={24} />
              <div style={{ fontSize: 10, color: 'var(--text-muted)', letterSpacing: '0.12em' }}>
                LICENSING CONSOLE
              </div>
            </div>
          </div>

          <nav style={{ display: 'flex', flexDirection: 'column', gap: 4, flex: 1 }}>
            {navItems.map((item) => (
              <button
                key={item.id}
                type="button"
                className={`dash-nav-btn ${activeTab === item.id ? 'is-active' : ''}`}
                onClick={() => onTabChange(item.id)}
              >
                {item.icon}
                <span>{item.label}</span>
              </button>
            ))}
          </nav>

          <div
            style={{
              padding: 13,
              borderRadius: 'var(--radius-md)',
              background: 'linear-gradient(155deg, rgba(19, 34, 68, 0.86), rgba(9, 15, 34, 0.94))',
              border: '1px solid rgba(96, 165, 250, 0.26)',
              boxShadow: 'inset 0 1px 0 rgba(224, 242, 254, 0.14)',
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
              <span className="pill pill-cyan">
                <ShieldCheck size={12} />
                {profile ? ROLE_LABEL_MAP[profile.role] : 'User'}
              </span>
            </div>
            <div style={{ fontSize: 13, fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {profile?.full_name || formatUsername(profile?.email)}
            </div>
            <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              @{formatUsername(profile?.email)}
            </div>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => {
                setPwdError(null);
                setPwdSuccess(null);
                setNewPassword('');
                setConfirmPassword('');
                setShowPwdModal(true);
              }}
            >
              <KeyRound size={14} />
              Change Password
            </button>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => void signOut()}>
              <LogOut size={14} />
              Sign Out
            </button>
          </div>
        </aside>

        <main className="dash-main">
          <header
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 14,
              marginBottom: 22,
            }}
          >
            <div>
              <h1 style={{ margin: 0, fontSize: 22, fontWeight: 800, letterSpacing: '-0.01em' }}>{title}</h1>
              <p style={{ margin: '4px 0 0', fontSize: 13, color: 'var(--text-secondary)' }}>{subtitle}</p>
            </div>
            {onRefresh && (
              <button type="button" className="btn btn-secondary btn-sm" onClick={onRefresh} disabled={refreshing}>
                <RefreshCw size={14} className={refreshing ? 'spin' : ''} />
                {refreshing ? 'Refreshing…' : 'Refresh Data'}
              </button>
            )}
          </header>

          {profile && (
            <div
              className="glass-card"
              role="status"
              style={{
                padding: '12px 16px',
                marginBottom: 14,
                display: 'flex',
                flexWrap: 'wrap',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
                background: 'linear-gradient(125deg, rgba(16, 185, 129, 0.14), rgba(6, 182, 212, 0.12) 55%, rgba(139, 92, 246, 0.14))',
                borderColor: 'rgba(56, 189, 248, 0.38)',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <Sparkles size={18} color="var(--cyan)" />
                <div>
                  <div style={{ fontSize: 15, fontWeight: 800, letterSpacing: '-0.01em' }}>
                    Welcome to {profile.full_name?.trim() || formatUsername(profile.email)}
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 2 }}>
                    Signed in as {ROLE_LABEL_MAP[profile.role]} (@{formatUsername(profile.email)}) • TATKAL PRO Console
                  </div>
                </div>
              </div>
              <span className="pill pill-ok">Active Session</span>
            </div>
          )}

          <PortalNotificationBanner summaryStats={bannerSummary} />

          {children}
        </main>
      </div>

      {showPwdModal && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="change-pwd-title">
          <div className="glass-card modal-box" style={{ maxWidth: 420 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 }}>
              <h3 id="change-pwd-title" style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
                <KeyRound size={17} color="var(--cyan)" />
                Change My Password
              </h3>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setShowPwdModal(false)}
                aria-label="Close"
              >
                <X size={15} />
              </button>
            </div>

            <form onSubmit={handlePasswordSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div>
                <label style={{ display: 'block', fontSize: 12, color: 'var(--text-secondary)', marginBottom: 5 }}>
                  New Password (min 6 characters)
                </label>
                <div style={{ position: 'relative' }}>
                  <input
                    className="input-field"
                    style={{ paddingRight: 40 }}
                    type={showNewPwd ? 'text' : 'password'}
                    required
                    minLength={6}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="Enter new password"
                  />
                  <button
                    type="button"
                    onClick={() => setShowNewPwd((v) => !v)}
                    aria-label={showNewPwd ? 'Hide password' : 'Show password'}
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
                    {showNewPwd ? <EyeOff size={15} /> : <Eye size={15} />}
                  </button>
                </div>
              </div>

              <div>
                <label style={{ display: 'block', fontSize: 12, color: 'var(--text-secondary)', marginBottom: 5 }}>
                  Confirm New Password
                </label>
                <input
                  className="input-field"
                  type={showNewPwd ? 'text' : 'password'}
                  required
                  minLength={6}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Re-enter new password"
                />
              </div>

              {pwdError && <div className="pill pill-danger" style={{ padding: '8px 12px', borderRadius: 10 }}>{pwdError}</div>}
              {pwdSuccess && <div className="pill pill-ok" style={{ padding: '8px 12px', borderRadius: 10 }}>{pwdSuccess}</div>}

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 4 }}>
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => setShowPwdModal(false)}>
                  Close
                </button>
                <button type="submit" className="btn btn-primary btn-sm" disabled={savingPwd}>
                  {savingPwd ? 'Saving…' : 'Update Password'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
