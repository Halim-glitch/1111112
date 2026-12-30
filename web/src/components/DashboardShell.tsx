import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Eye,
  EyeOff,
  KeyRound,
  LogOut,
  Menu,
  Monitor,
  Moon,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  Sun,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { supabase } from '../lib/supabase';
import { formatUsername, type LicenseKey, type MemberBreakdown, ROLE_LABEL_MAP } from '../lib/types';
import { BrandLogo } from './BrandLogo';
import { PortalNotificationBanner } from './PortalNotificationBanner';

export interface NavItem {
  id: string;
  label: string;
  icon: React.ReactNode;
  group?: string;
}

interface GlobalSearchResult {
  id: string;
  kind: 'Tab' | 'User' | 'License';
  title: string;
  subtitle: string;
  badge: string;
  onSelect: () => void;
}

function highlightMatch(text: string, query: string): React.ReactNode {
  const q = query.trim();
  if (!q) return text;
  const idx = text.toLowerCase().indexOf(q.toLowerCase());
  if (idx === -1) return text;
  return (
    <>
      {text.slice(0, idx)}
      <mark className="global-search-mark">{text.slice(idx, idx + q.length)}</mark>
      {text.slice(idx + q.length)}
    </>
  );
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
  searchableRecords,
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
  searchableRecords?: {
    licenses?: LicenseKey[];
    members?: MemberBreakdown[];
    onSelectMember?: (member: MemberBreakdown) => void;
    onSelectLicense?: (lic: LicenseKey) => void;
  };
  children: React.ReactNode;
}) {
  const { profile, signOut } = useAuth();
  const { preference, setPreference } = useTheme();
  const [showPwdModal, setShowPwdModal] = useState(false);
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showNewPwd, setShowNewPwd] = useState(false);
  const [savingPwd, setSavingPwd] = useState(false);
  const [pwdError, setPwdError] = useState<string | null>(null);
  const [pwdSuccess, setPwdSuccess] = useState<string | null>(null);

  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
  const [searchQuery, setSearchQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [highlightedIdx, setHighlightedIdx] = useState(0);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const searchBoxRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inInput =
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA' ||
        target?.tagName === 'SELECT' ||
        target?.isContentEditable;
      if ((e.key === 'k' && (e.ctrlKey || e.metaKey)) || (e.key === '/' && !inInput)) {
        e.preventDefault();
        searchInputRef.current?.focus();
        setSearchOpen(true);
      }
    };
    const onClickOutside = (e: MouseEvent) => {
      if (searchBoxRef.current && !searchBoxRef.current.contains(e.target as Node)) {
        setSearchOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('mousedown', onClickOutside);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('mousedown', onClickOutside);
    };
  }, []);

  const groupedNav = useMemo(() => {
    const groups: Array<{ name: string; items: NavItem[] }> = [];
    const map = new Map<string, NavItem[]>();
    for (const item of navItems) {
      const gName = item.group || 'Navigation';
      let arr = map.get(gName);
      if (!arr) {
        arr = [];
        map.set(gName, arr);
        groups.push({ name: gName, items: arr });
      }
      arr.push(item);
    }
    return groups;
  }, [navItems]);

  const searchResults = useMemo<GlobalSearchResult[]>(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    const results: GlobalSearchResult[] = [];

    for (const item of navItems) {
      if (item.label.toLowerCase().includes(q) || item.id.toLowerCase().includes(q) || (item.group ?? '').toLowerCase().includes(q)) {
        results.push({
          id: `tab:${item.id}`,
          kind: 'Tab',
          title: item.label,
          subtitle: item.group ? `Section • ${item.group}` : 'Navigation Section',
          badge: 'Go to tab',
          onSelect: () => {
            onTabChange(item.id);
            setSearchOpen(false);
            setSearchQuery('');
          },
        });
      }
    }

    const members = searchableRecords?.members ?? [];
    for (const m of members) {
      const uname = formatUsername(m.email);
      if (
        uname.toLowerCase().includes(q) ||
        (m.full_name ?? '').toLowerCase().includes(q) ||
        m.role.toLowerCase().includes(q)
      ) {
        results.push({
          id: `user:${m.id}`,
          kind: 'User',
          title: `${m.full_name || uname} (@${uname})`,
          subtitle: `${ROLE_LABEL_MAP[m.role]} • ${m.is_active ? 'Active' : 'Blocked'}`,
          badge: ROLE_LABEL_MAP[m.role],
          onSelect: () => {
            if (searchableRecords?.onSelectMember) {
              searchableRecords.onSelectMember(m);
            } else {
              const targetTab = navItems.find((n) => n.id === 'branches')?.id || navItems.find((n) => n.id === 'overview')?.id;
              if (targetTab) onTabChange(targetTab);
            }
            setSearchOpen(false);
          },
        });
      }
      if (results.length >= 18) break;
    }

    const licenses = searchableRecords?.licenses ?? [];
    for (const lic of licenses) {
      if (
        (lic.key_name ?? '').toLowerCase().includes(q) ||
        lic.key_prefix.toLowerCase().includes(q) ||
        (lic.device_name ?? '').toLowerCase().includes(q) ||
        lic.status.toLowerCase().includes(q)
      ) {
        results.push({
          id: `lic:${lic.id}`,
          kind: 'License',
          title: lic.key_name ? `${lic.key_name} (${lic.key_prefix}…)` : `${lic.key_prefix}…`,
          subtitle: `Status: ${lic.status}${lic.device_name ? ` • ${lic.device_name}` : ''}`,
          badge: lic.status.toUpperCase(),
          onSelect: () => {
            if (searchableRecords?.onSelectLicense) {
              searchableRecords.onSelectLicense(lic);
            } else {
              const targetTab = navItems.find((n) => n.id === 'licenses')?.id || navItems.find((n) => n.id === 'keys')?.id;
              if (targetTab) onTabChange(targetTab);
            }
            setSearchOpen(false);
          },
        });
      }
      if (results.length >= 25) break;
    }

    return results;
  }, [searchQuery, navItems, searchableRecords, onTabChange]);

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
    <div className="cyber-shell dashboard-colorful">
      <div className="cyber-grid-overlay" />
      <div className="dash-layout">
        <aside className="dash-sidebar">
          <div style={{ padding: '6px 8px 12px', borderBottom: '1px solid var(--border-glass)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
              <BrandLogo height={24} />
              <div style={{ fontSize: 10, color: 'var(--text-muted)', letterSpacing: '0.12em' }}>
                LICENSING CONSOLE
              </div>
            </div>
            <button
              type="button"
              className="btn btn-secondary btn-sm mobile-nav-toggle"
              onClick={() => setMobileNavOpen((v) => !v)}
              aria-label={mobileNavOpen ? 'Close navigation' : 'Open navigation'}
            >
              {mobileNavOpen ? <X size={15} /> : <Menu size={15} />}
            </button>
          </div>

          <nav
            className={`dash-sidebar-nav-wrap ${mobileNavOpen ? '' : 'is-collapsed-mobile'}`}
            style={{ display: 'flex', flexDirection: 'column', gap: 2, flex: 1 }}
          >
            {groupedNav.map((group) => {
              const hasMultipleGroups = groupedNav.length > 1;
              const isCollapsed = Boolean(collapsedGroups[group.name]);
              return (
                <div key={group.name} className="dash-nav-group">
                  {hasMultipleGroups && (
                    <button
                      type="button"
                      className="dash-nav-group-btn"
                      onClick={() =>
                        setCollapsedGroups((prev) => ({ ...prev, [group.name]: !prev[group.name] }))
                      }
                    >
                      <span>{group.name}</span>
                      {isCollapsed ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
                    </button>
                  )}
                  {!isCollapsed &&
                    group.items.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        className={`dash-nav-btn ${activeTab === item.id ? 'is-active' : ''}`}
                        onClick={() => {
                          onTabChange(item.id);
                          setMobileNavOpen(false);
                        }}
                      >
                        {item.icon}
                        <span>{item.label}</span>
                      </button>
                    ))}
                </div>
              );
            })}
          </nav>

          <div
            style={{
              padding: 13,
              borderRadius: 'var(--radius-md)',
              background: 'linear-gradient(155deg, #f8fafc, #eff6ff)',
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

            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10, flex: '1 1 320px', justifyContent: 'flex-end' }}>
              <div ref={searchBoxRef} className="global-search-wrap">
                <div className="global-search-input-box">
                  <Search
                    size={15}
                    style={{ position: 'absolute', left: 12, color: 'var(--text-muted)', pointerEvents: 'none' }}
                  />
                  <input
                    ref={searchInputRef}
                    type="search"
                    className="input-field"
                    aria-label="Global Search"
                    placeholder="Global search tabs, users, keys…"
                    value={searchQuery}
                    style={{ paddingLeft: 35, paddingRight: searchQuery ? 34 : 56, height: 38, fontSize: 13 }}
                    onFocus={() => setSearchOpen(true)}
                    onChange={(e) => {
                      setSearchQuery(e.target.value);
                      setHighlightedIdx(0);
                      setSearchOpen(true);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') {
                        setSearchOpen(false);
                        return;
                      }
                      if (!searchResults.length) return;
                      if (e.key === 'ArrowDown') {
                        e.preventDefault();
                        setHighlightedIdx((prev) => (prev + 1) % searchResults.length);
                      } else if (e.key === 'ArrowUp') {
                        e.preventDefault();
                        setHighlightedIdx((prev) => (prev - 1 + searchResults.length) % searchResults.length);
                      } else if (e.key === 'Enter') {
                        e.preventDefault();
                        const chosen = searchResults[highlightedIdx] ?? searchResults[0];
                        chosen?.onSelect();
                      }
                    }}
                  />
                  {searchQuery ? (
                    <button
                      type="button"
                      aria-label="Clear search"
                      onClick={() => {
                        setSearchQuery('');
                        searchInputRef.current?.focus();
                      }}
                      style={{
                        position: 'absolute',
                        right: 8,
                        background: 'transparent',
                        border: 'none',
                        color: 'var(--text-muted)',
                        cursor: 'pointer',
                        padding: 4,
                        display: 'inline-flex',
                      }}
                    >
                      <X size={14} />
                    </button>
                  ) : (
                    <span className="global-search-kbd">/</span>
                  )}
                </div>

                {searchOpen && searchQuery.trim().length > 0 && (
                  <div className="global-search-dropdown" role="listbox" aria-label="Global Search Results">
                    {searchResults.length === 0 ? (
                      <div style={{ padding: '14px 12px', fontSize: 12.5, color: 'var(--text-muted)', textAlign: 'center' }}>
                        No matching tabs, users, or licenses found for &ldquo;{searchQuery.trim()}&rdquo;.
                      </div>
                    ) : (
                      searchResults.map((res, idx) => (
                        <button
                          key={res.id}
                          type="button"
                          role="option"
                          aria-selected={idx === highlightedIdx}
                          className={`global-search-item ${idx === highlightedIdx ? 'is-highlighted' : ''}`}
                          onMouseEnter={() => setHighlightedIdx(idx)}
                          onClick={res.onSelect}
                        >
                          <div style={{ minWidth: 0 }}>
                            <div style={{ fontSize: 13, fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              {highlightMatch(res.title, searchQuery)}
                            </div>
                            <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              {res.subtitle}
                            </div>
                          </div>
                          <span
                            className={`pill ${
                              res.kind === 'Tab'
                                ? 'pill-cyan'
                                : res.kind === 'User'
                                  ? 'pill-role-master'
                                  : 'pill-ok'
                            }`}
                            style={{ fontSize: 10.5, flexShrink: 0 }}
                          >
                            {res.badge}
                          </span>
                        </button>
                      ))
                    )}
                  </div>
                )}
              </div>

              <div className="theme-switcher" role="group" aria-label="Theme switcher" style={{ display: 'inline-flex', borderRadius: 10, border: '1px solid var(--border-glass)', background: 'var(--bg-surface)', padding: 2, gap: 2 }}>
                <button
                  type="button"
                  className={`btn btn-sm ${preference === 'light' ? 'btn-primary' : 'btn-secondary'}`}
                  style={{ padding: '4px 8px', fontSize: 11.5, border: 'none' }}
                  onClick={() => setPreference('light')}
                  title="Light Theme"
                >
                  <Sun size={13} /> Light
                </button>
                <button
                  type="button"
                  className={`btn btn-sm ${preference === 'dark' ? 'btn-primary' : 'btn-secondary'}`}
                  style={{ padding: '4px 8px', fontSize: 11.5, border: 'none' }}
                  onClick={() => setPreference('dark')}
                  title="Dark Theme"
                >
                  <Moon size={13} /> Dark
                </button>
                <button
                  type="button"
                  className={`btn btn-sm ${preference === 'system' ? 'btn-primary' : 'btn-secondary'}`}
                  style={{ padding: '4px 8px', fontSize: 11.5, border: 'none' }}
                  onClick={() => setPreference('system')}
                  title="System Auto Theme"
                >
                  <Monitor size={13} /> Auto
                </button>
              </div>

              {onRefresh && (
                <button type="button" className="btn btn-secondary btn-sm" onClick={onRefresh} disabled={refreshing}>
                  <RefreshCw size={14} className={refreshing ? 'spin' : ''} />
                  {refreshing ? 'Refreshing…' : 'Refresh Data'}
                </button>
              )}
            </div>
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
                background: 'linear-gradient(125deg, #ecfdf5, #eff6ff 55%, #f5f3ff)',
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
