import { useEffect, useState } from 'react';
import { CheckCircle2, History, Palette, RotateCcw, Save, Sparkles } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { fetchSystemSettings, updateSystemSetting } from '../lib/api';
import { formatUsername, type SuccessCardThemeId, type SuccessCardThemeMode } from '../lib/types';
import { SUCCESS_THEME_PRESETS } from './SuccessCardView';

const PANEL_POOL_STORAGE_KEY = 'tatkal_ticket_panel_theme_pool_v1';
const PANEL_AUDIT_STORAGE_KEY = 'tatkal_ticket_panel_audit_v1';
const PANEL_SETTING_KEY = 'ticket_panel_theme_config';

interface TicketPanelAuditEntry {
  actorId: string;
  actorUsername: string;
  actorName: string;
  selectedThemeIds: SuccessCardThemeId[];
  rotationMode: SuccessCardThemeMode;
  updatedAt: string;
}

interface TicketPanelConfig {
  rotationMode: SuccessCardThemeMode;
  fixedThemeId: SuccessCardThemeId;
  selectedThemeIds: SuccessCardThemeId[];
  auditTrail: TicketPanelAuditEntry[];
}

const ALL_THEME_IDS = SUCCESS_THEME_PRESETS.map((t) => t.id);

function loadLocalAudit(): TicketPanelAuditEntry[] {
  try {
    const raw = localStorage.getItem(PANEL_AUDIT_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {
    // ignore
  }
  return [];
}

function loadLocalPool(): SuccessCardThemeId[] {
  try {
    const raw = localStorage.getItem(PANEL_POOL_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        const valid = parsed.filter((id): id is SuccessCardThemeId => ALL_THEME_IDS.includes(id));
        if (valid.length > 0) return valid.slice(0, 10);
      }
    }
  } catch {
    // ignore
  }
  return ALL_THEME_IDS;
}

export function TicketPanelDesigner() {
  const { profile } = useAuth();
  const [rotationMode, setRotationMode] = useState<SuccessCardThemeMode>('sequential');
  const [fixedThemeId, setFixedThemeId] = useState<SuccessCardThemeId>('electric-blue');
  const [selectedThemeIds, setSelectedThemeIds] = useState<SuccessCardThemeId[]>(loadLocalPool);
  const [previewThemeId, setPreviewThemeId] = useState<SuccessCardThemeId>('electric-blue');
  const [themeDeck, setThemeDeck] = useState<SuccessCardThemeId[]>([]);
  const [showAllThemes, setShowAllThemes] = useState(true);
  const [auditTrail, setAuditTrail] = useState<TicketPanelAuditEntry[]>(loadLocalAudit);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    void fetchSystemSettings()
      .then((rows) => {
        if (!alive) return;
        const row = rows.find((r) => r.key === PANEL_SETTING_KEY)?.value as Partial<TicketPanelConfig> | undefined;
        if (row && typeof row === 'object') {
          if (row.rotationMode === 'fixed' || row.rotationMode === 'sequential' || row.rotationMode === 'random') {
            setRotationMode(row.rotationMode);
          }
          if (row.fixedThemeId && ALL_THEME_IDS.includes(row.fixedThemeId)) {
            setFixedThemeId(row.fixedThemeId);
            setPreviewThemeId(row.fixedThemeId);
          }
          if (Array.isArray(row.selectedThemeIds) && row.selectedThemeIds.length > 0) {
            const valid = row.selectedThemeIds.filter((id): id is SuccessCardThemeId => ALL_THEME_IDS.includes(id)).slice(0, 10);
            if (valid.length > 0) {
              setSelectedThemeIds(valid);
              try {
                localStorage.setItem(PANEL_POOL_STORAGE_KEY, JSON.stringify(valid));
              } catch {
                // ignore
              }
            }
          }
          if (Array.isArray(row.auditTrail) && row.auditTrail.length > 0) {
            setAuditTrail(row.auditTrail);
            try {
              localStorage.setItem(PANEL_AUDIT_STORAGE_KEY, JSON.stringify(row.auditTrail));
            } catch {
              // ignore
            }
          }
        }
      })
      .catch(() => {})
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, []);

  const toggleThemeInPool = (id: SuccessCardThemeId) => {
    setSelectedThemeIds((prev) => {
      const exists = prev.includes(id);
      if (exists && prev.length <= 1) return prev;
      return exists ? prev.filter((x) => x !== id) : [...prev, id].slice(0, 10);
    });
  };

  const handleTestNext = () => {
    const pool = selectedThemeIds.length > 0 ? selectedThemeIds : ALL_THEME_IDS;
    if (pool.length === 1) {
      setPreviewThemeId(pool[0]);
      return;
    }
    let deck = themeDeck.filter((id) => pool.includes(id));
    if (deck.length === 0) {
      deck = [...pool];
      for (let i = deck.length - 1; i > 0; i -= 1) {
        const j = Math.floor(Math.random() * (i + 1));
        [deck[i], deck[j]] = [deck[j], deck[i]];
      }
      if (deck.length > 1 && deck[0] === previewThemeId) {
        [deck[0], deck[1]] = [deck[1], deck[0]];
      }
    }
    const next = deck.shift()!;
    setThemeDeck(deck);
    setPreviewThemeId(next);
  };

  const handleSave = async () => {
    setSaving(true);
    setError(null);
    setNotice(null);
    const cleanPool = (selectedThemeIds.length > 0 ? selectedThemeIds : ALL_THEME_IDS).slice(0, 10);
    const newAudit: TicketPanelAuditEntry = {
      actorId: profile?.id || 'owner',
      actorUsername: formatUsername(profile?.email) || 'owner',
      actorName: profile?.full_name?.trim() || formatUsername(profile?.email) || 'Owner',
      selectedThemeIds: cleanPool,
      rotationMode,
      updatedAt: new Date().toISOString(),
    };
    const nextAuditTrail = [newAudit, ...auditTrail].slice(0, 15);
    const payload: TicketPanelConfig = {
      rotationMode,
      fixedThemeId,
      selectedThemeIds: cleanPool,
      auditTrail: nextAuditTrail,
    };

    try {
      localStorage.setItem(PANEL_POOL_STORAGE_KEY, JSON.stringify(cleanPool));
      localStorage.setItem(PANEL_AUDIT_STORAGE_KEY, JSON.stringify(nextAuditTrail));
    } catch {
      // ignore storage errors
    }

    try {
      await updateSystemSetting(PANEL_SETTING_KEY, payload);
      setAuditTrail(nextAuditTrail);
      setNotice(`Saved ${cleanPool.length}/10 Ticket Panel theme(s) & recorded Owner selection audit.`);
    } catch (err) {
      setAuditTrail(nextAuditTrail);
      setError((err as Error).message || 'Saved locally, but remote sync failed.');
    } finally {
      setSaving(false);
    }
  };

  const previewPreset = SUCCESS_THEME_PRESETS.find((t) => t.id === previewThemeId) ?? SUCCESS_THEME_PRESETS[0];
  const latestAudit = auditTrail[0] ?? null;

  if (loading) {
    return <div className="glass-card" style={{ padding: 24 }}>Loading Ticket Panel Designer…</div>;
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      {error && <div className="pill pill-danger" style={{ padding: '9px 14px', borderRadius: 10 }}>{error}</div>}
      {notice && <div className="pill pill-ok" style={{ padding: '9px 14px', borderRadius: 10 }}>{notice}</div>}

      <section className="glass-card" style={{ padding: 18 }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 10, marginBottom: 12 }}>
          <div>
            <h2 style={{ margin: 0, fontSize: 16, fontWeight: 800, display: 'flex', alignItems: 'center', gap: 8 }}>
              <Palette size={16} color="var(--cyan)" /> Ticket Panel Designer — 10 Themes
            </h2>
            <p style={{ margin: '3px 0 0', fontSize: 12, color: 'var(--text-secondary)' }}>
              Select up to 10 themes for live Ticket Panels &amp; Pair sessions ({selectedThemeIds.length}/10 active). Success Card themes remain independent.
            </p>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => setShowAllThemes((v) => !v)}
            >
              {showAllThemes ? 'Single Preview' : 'View All 10 Ticket Panels'}
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => setSelectedThemeIds(ALL_THEME_IDS)}
            >
              Select All 10
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => {
                setRotationMode('sequential');
                setFixedThemeId('electric-blue');
                setSelectedThemeIds(ALL_THEME_IDS);
                setPreviewThemeId('electric-blue');
              }}
            >
              <RotateCcw size={14} /> Reset Default
            </button>
            <button type="button" className="btn btn-secondary btn-sm" onClick={handleTestNext}>
              <Sparkles size={14} /> Test Next Theme
            </button>
            <button type="button" className="btn btn-primary btn-sm" disabled={saving} onClick={() => void handleSave()}>
              <Save size={14} /> {saving ? 'Saving…' : 'Save Ticket Panel Themes'}
            </button>
          </div>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(136px, 1fr))', gap: 10, marginBottom: 16 }}>
          {SUCCESS_THEME_PRESETS.map((t) => {
            const isPreview = previewThemeId === t.id;
            const inPool = selectedThemeIds.includes(t.id);
            return (
              <div
                key={t.id}
                style={{
                  padding: 8,
                  borderRadius: 10,
                  border: isPreview ? `2px solid ${t.borderColor}` : '1px solid #e2e8f0',
                  background: isPreview ? '#eff6ff' : '#ffffff',
                  color: '#0f172a',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 6,
                }}
              >
                <button
                  type="button"
                  onClick={() => {
                    setPreviewThemeId(t.id);
                    if (rotationMode === 'fixed') setFixedThemeId(t.id);
                  }}
                  style={{
                    textAlign: 'left',
                    padding: 0,
                    border: 'none',
                    background: 'transparent',
                    color: 'inherit',
                    cursor: 'pointer',
                  }}
                >
                  <div style={{ height: 18, borderRadius: 6, background: t.outerBg, border: `1px solid ${t.borderColor}`, marginBottom: 6 }} />
                  <div style={{ fontSize: 11.5, fontWeight: 700 }}>{t.name}</div>
                </button>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 11, color: '#475569', cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={inPool}
                    onChange={() => toggleThemeInPool(t.id)}
                  />
                  In Rotation
                </label>
              </div>
            );
          })}
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 16, alignItems: 'start' }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div>
              <label style={{ display: 'block', fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 4 }}>
                Ticket Panel Rotation Mode
              </label>
              <select
                className="input-field"
                value={rotationMode}
                onChange={(e) => setRotationMode(e.target.value as SuccessCardThemeMode)}
              >
                <option value="sequential">Sequential across selected pool</option>
                <option value="random">Random from selected pool</option>
                <option value="fixed">Fixed theme</option>
              </select>
            </div>
            <div>
              <label style={{ display: 'block', fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 4 }}>
                Fixed Theme (when Fixed mode is active)
              </label>
              <select
                className="input-field"
                value={fixedThemeId}
                onChange={(e) => {
                  const id = e.target.value as SuccessCardThemeId;
                  setFixedThemeId(id);
                  setPreviewThemeId(id);
                }}
              >
                {SUCCESS_THEME_PRESETS.map((t) => (
                  <option key={t.id} value={t.id}>{t.name}</option>
                ))}
              </select>
            </div>
          </div>

          <div
            style={{
              borderRadius: 16,
              padding: 8,
              border: `2px solid ${previewPreset.borderColor}`,
              background: previewPreset.outerBg,
              boxShadow: '0 12px 28px rgba(15, 23, 42, 0.14)',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: previewPreset.headerBg, borderRadius: 10, padding: '6px 10px', marginBottom: 6 }}>
              <strong style={{ fontSize: 13, color: '#0f172a' }}>BDTS_LAU</strong>
              <strong style={{ fontSize: 13, color: '#0f172a' }}>TATKAL PRO</strong>
              <span className="pill" style={{ background: '#ffffff', border: `1px solid ${previewPreset.borderColor}`, color: '#0f172a', fontSize: 10.5 }}>
                PAIR 1
              </span>
            </div>
            <div style={{ background: '#16a34a', color: '#ffffff', borderRadius: 999, padding: '5px 10px', fontSize: 11.5, fontWeight: 800, marginBottom: 6, textAlign: 'center' }}>
              Ready - STANDBY • {previewPreset.name}
            </div>
            <div style={{ background: '#ffffff', color: '#0f172a', borderRadius: 999, padding: '5px 10px', fontSize: 11.5, fontWeight: 700, marginBottom: 6 }}>
              BDTS_LAU 19027 SL:PT 26-12
            </div>
            <div style={{ background: '#ffffff', color: '#0f172a', borderRadius: 999, padding: '5px 10px', fontSize: 11, fontWeight: 700, marginBottom: 6, display: 'flex', justifyContent: 'space-around' }}>
              <span>Home IP</span><span>PT</span><span>API</span>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 6 }}>
              <div style={{ textAlign: 'center', padding: '6px 0', borderRadius: 999, background: '#2563eb', color: '#ffffff', fontSize: 11, fontWeight: 800 }}>WEB 2</div>
              <div style={{ textAlign: 'center', padding: '6px 0', borderRadius: 999, background: '#f59e0b', color: '#ffffff', fontSize: 11, fontWeight: 800 }}>WEB 3</div>
              <div style={{ textAlign: 'center', padding: '6px 0', borderRadius: 999, background: '#7c3aed', color: '#ffffff', fontSize: 11, fontWeight: 800 }}>APP</div>
            </div>
          </div>
        </div>

        {showAllThemes && (
          <div style={{ marginTop: 18 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
              <h3 style={{ margin: 0, fontSize: 14.5, fontWeight: 800 }}>Ticket Panel Preview — All 10 Themes</h3>
              <span className="pill pill-cyan">MODE: {rotationMode.toUpperCase()} • {selectedThemeIds.length}/10 ACTIVE</span>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))', gap: 14 }}>
              {SUCCESS_THEME_PRESETS.map((t) => {
                const inPool = selectedThemeIds.includes(t.id);
                return (
                  <div key={t.id} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12, fontWeight: 700, color: '#334155' }}>
                      <span>{t.name}</span>
                      <span style={{ fontSize: 10.5, color: inPool ? '#059669' : '#94a3b8' }}>
                        {inPool ? 'In Pool' : 'Excluded'}
                      </span>
                    </div>
                    <div
                      onClick={() => setPreviewThemeId(t.id)}
                      style={{
                        cursor: 'pointer',
                        borderRadius: 14,
                        padding: 7,
                        border: `2px solid ${t.borderColor}`,
                        background: t.outerBg,
                        opacity: inPool ? 1 : 0.48,
                        boxShadow: '0 8px 20px rgba(15, 23, 42, 0.12)',
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: t.headerBg, borderRadius: 8, padding: '4px 8px', marginBottom: 5, fontSize: 11, fontWeight: 800, color: '#0f172a' }}>
                        <span>BDTS_LAU</span>
                        <span>TATKAL PRO</span>
                        <span style={{ border: '1px solid #94a3b8', borderRadius: 6, padding: '1px 5px', fontSize: 9.5 }}>PAIR 1</span>
                      </div>
                      <div style={{ background: '#16a34a', color: '#ffffff', borderRadius: 999, padding: '4px 8px', fontSize: 10.5, fontWeight: 800, marginBottom: 5, textAlign: 'center' }}>
                        Ready - STANDBY
                      </div>
                      <div style={{ background: '#ffffff', color: '#0f172a', borderRadius: 999, padding: '4px 8px', fontSize: 10.5, fontWeight: 700, marginBottom: 5 }}>
                        BDTS_LAU 19027 SL:PT 26-12
                      </div>
                      <div style={{ background: '#ffffff', color: '#0f172a', borderRadius: 999, padding: '4px 8px', fontSize: 10, fontWeight: 700, marginBottom: 5, display: 'flex', justifyContent: 'space-around' }}>
                        <span>Home IP</span><span>PT</span><span>API</span>
                      </div>
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 5 }}>
                        <div style={{ textAlign: 'center', padding: '4px 0', borderRadius: 999, background: '#2563eb', color: '#ffffff', fontSize: 10, fontWeight: 800 }}>WEB 2</div>
                        <div style={{ textAlign: 'center', padding: '4px 0', borderRadius: 999, background: '#f59e0b', color: '#ffffff', fontSize: 10, fontWeight: 800 }}>WEB 3</div>
                        <div style={{ textAlign: 'center', padding: '4px 0', borderRadius: 999, background: '#7c3aed', color: '#ffffff', fontSize: 10, fontWeight: 800 }}>APP</div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </section>

      <section className="glass-card" style={{ padding: 18 }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 10, marginBottom: 12 }}>
          <h3 style={{ margin: 0, fontSize: 15, fontWeight: 800, display: 'flex', alignItems: 'center', gap: 8 }}>
            <History size={16} color="var(--purple)" />
            Owner Selection Audit (Read-Only)
          </h3>
          {latestAudit && (
            <span className="pill pill-ok">
              <CheckCircle2 size={12} />
              Last updated by @{latestAudit.actorUsername} ({latestAudit.actorName}) • {new Date(latestAudit.updatedAt).toLocaleString()}
            </span>
          )}
        </div>
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Owner</th>
                <th>Rotation Mode</th>
                <th>Selected Ticket Panel Themes</th>
                <th>Saved At</th>
              </tr>
            </thead>
            <tbody>
              {auditTrail.length === 0 ? (
                <tr>
                  <td colSpan={4} style={{ textAlign: 'center', color: 'var(--text-muted)', padding: 16 }}>
                    No Ticket Panel theme saves recorded yet. Click &ldquo;Save Ticket Panel Themes&rdquo; above to log the active selection.
                  </td>
                </tr>
              ) : (
                auditTrail.map((entry, idx) => (
                  <tr key={`${entry.updatedAt}-${idx}`}>
                    <td>
                      <strong>@{entry.actorUsername}</strong>{' '}
                      <span style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>({entry.actorName})</span>
                    </td>
                    <td><span className="pill pill-cyan">{entry.rotationMode}</span></td>
                    <td>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                        {entry.selectedThemeIds.map((tid) => (
                          <span key={tid} className="pill pill-role-admin" style={{ fontSize: 10.5, padding: '2px 7px' }}>
                            {tid}
                          </span>
                        ))}
                      </div>
                    </td>
                    <td style={{ fontSize: 12 }}>{new Date(entry.updatedAt).toLocaleString()}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
