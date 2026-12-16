import React from 'react';
import { LogOut, RefreshCw, ShieldCheck } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { ROLE_LABEL_MAP } from '../lib/types';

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
  children,
}: {
  title: string;
  subtitle: string;
  navItems: NavItem[];
  activeTab: string;
  onTabChange: (id: string) => void;
  onRefresh?: () => void;
  refreshing?: boolean;
  children: React.ReactNode;
}) {
  const { profile, signOut } = useAuth();

  return (
    <div className="cyber-shell">
      <div className="cyber-grid-overlay" />
      <div className="dash-layout">
        <aside className="dash-sidebar">
          <div style={{ padding: '6px 8px 12px', borderBottom: '1px solid var(--border-glass)' }}>
            <div className="brand-wordmark">
              <span className="brand-badge">HP</span>
              <div>
                <div className="brand-gradient-text" style={{ fontSize: 16 }}>HUMERA PRO</div>
                <div style={{ fontSize: 10, color: 'var(--text-muted)', letterSpacing: '0.12em' }}>
                  LICENSING CONSOLE
                </div>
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
              padding: 12,
              borderRadius: 'var(--radius-md)',
              background: 'rgba(15, 23, 42, 0.72)',
              border: '1px solid var(--border-glass)',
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
              {profile?.full_name || profile?.email}
            </div>
            <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {profile?.email}
            </div>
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

          {children}
        </main>
      </div>
    </div>
  );
}
