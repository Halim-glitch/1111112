import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Eye,
  Grid,
  Palette,
  RotateCcw,
  Save,
  Sparkles,
} from 'lucide-react';
import { fetchSuccessCardSettings, saveSuccessCardSettings } from '../lib/api';
import type { SuccessCardSettings, SuccessCardThemeId, SuccessCardThemeMode } from '../lib/types';
import {
  DEFAULT_SUCCESS_CARD_SETTINGS,
  SUCCESS_THEME_PRESETS,
  SuccessCardView,
  type SuccessCardData,
} from './SuccessCardView';

interface DemoFormState {
  routeCode: string;
  trainNo: string;
  travelClass: string;
  quota: string;
  journeyDate: string;
  pnr: string;
  userId: string;
  paymentLabel: string;
  bookedTime: string;
  availabilityText: string;
  confirmedSuccess: boolean;
}

const DEFAULT_DEMO_FORM: DemoFormState = {
  routeCode: 'BDTS_LAU',
  trainNo: '19027',
  travelClass: 'SL',
  quota: 'PT',
  journeyDate: '26-12',
  pnr: '6849102345',
  userId: 'chandakums01',
  paymentLabel: 'PAYTMUPIQR',
  bookedTime: '11:01:06',
  availabilityText: 'AVL-51|2953.6',
  confirmedSuccess: true,
};

export function SuccessCardDesigner() {
  const [savedSettings, setSavedSettings] = useState<SuccessCardSettings>(DEFAULT_SUCCESS_CARD_SETTINGS);
  const [draft, setDraft] = useState<SuccessCardSettings>(DEFAULT_SUCCESS_CARD_SETTINGS);
  const [selectedTheme, setSelectedTheme] = useState<SuccessCardThemeId>('electric-blue');
  const [themeDeck, setThemeDeck] = useState<SuccessCardThemeId[]>([]);
  const [showAllThemes, setShowAllThemes] = useState(false);

  const [demoForm, setDemoForm] = useState<DemoFormState>(DEFAULT_DEMO_FORM);
  const [testToastVisible, setTestToastVisible] = useState(false);
  const [testToastTheme, setTestToastTheme] = useState<SuccessCardThemeId>('electric-blue');

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    void fetchSuccessCardSettings()
      .then((loaded) => {
        if (!alive) return;
        if (loaded) {
          const merged = { ...DEFAULT_SUCCESS_CARD_SETTINGS, ...loaded };
          setSavedSettings(merged);
          setDraft(merged);
          setSelectedTheme(merged.fixedThemeId);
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

  const hasUnsaved = JSON.stringify(draft) !== JSON.stringify(savedSettings);

  const previewData: SuccessCardData = {
    routeCode: demoForm.routeCode.trim() || 'BDTS_LAU',
    pairLabel: 'PAIR 1',
    trainNo: demoForm.trainNo.trim(),
    travelClass: demoForm.travelClass.trim(),
    quota: demoForm.quota.trim(),
    journeyDate: demoForm.journeyDate.trim(),
    pnr: demoForm.pnr.trim(),
    userId: demoForm.userId.trim(),
    isConfirmedSuccess: demoForm.confirmedSuccess,
    paymentLabel: demoForm.paymentLabel.trim(),
    ipLabel: 'Home IP',
    engineLabel: 'API',
    bookedTime: demoForm.bookedTime.trim(),
    availabilityText: demoForm.availabilityText.trim(),
    isDemo: true,
  };

  const handleSave = async () => {
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const resPool = draft.selectedThemeIds?.length
        ? draft.selectedThemeIds
        : SUCCESS_THEME_PRESETS.map((t) => t.id);
      await saveSuccessCardSettings({ ...draft, selectedThemeIds: resPool });
      try {
        localStorage.setItem('tatkal_success_theme_pool_v1', JSON.stringify(resPool));
      } catch {
        // ignore storage errors
      }
      setSavedSettings({ ...draft, selectedThemeIds: resPool });
      setNotice(`Success Card Designer settings saved (${resPool.length} template(s) in rotation).`);
    } catch (err) {
      setError((err as Error).message || 'Failed to save settings.');
    } finally {
      setSaving(false);
    }
  };

  const handleReset = () => {
    setDraft(DEFAULT_SUCCESS_CARD_SETTINGS);
    setSelectedTheme(DEFAULT_SUCCESS_CARD_SETTINGS.fixedThemeId);
    setNotice('Reset to default settings (click Save to apply to production).');
  };

  const activePool =
    draft.selectedThemeIds && draft.selectedThemeIds.length > 0
      ? draft.selectedThemeIds
      : SUCCESS_THEME_PRESETS.map((t) => t.id);

  const toggleThemeInPool = (id: SuccessCardThemeId) => {
    setDraft((prev) => {
      const current = prev.selectedThemeIds && prev.selectedThemeIds.length > 0
        ? prev.selectedThemeIds
        : SUCCESS_THEME_PRESETS.map((t) => t.id);
      const exists = current.includes(id);
      if (exists && current.length <= 1) return prev;
      const next = exists ? current.filter((x) => x !== id) : [...current, id].slice(0, 10);
      return { ...prev, selectedThemeIds: next };
    });
  };

  const handleTestSuccessCard = () => {
    const pool = activePool.length > 0 ? activePool : SUCCESS_THEME_PRESETS.map((t) => t.id);
    if (pool.length === 1) {
      setTestToastTheme(pool[0]);
      setTestToastVisible(true);
      return;
    }
    let deck = themeDeck.filter((id) => pool.includes(id));
    if (deck.length === 0) {
      deck = [...pool];
      for (let i = deck.length - 1; i > 0; i -= 1) {
        const j = Math.floor(Math.random() * (i + 1));
        [deck[i], deck[j]] = [deck[j], deck[i]];
      }
      if (deck.length > 1 && deck[0] === testToastTheme) {
        [deck[0], deck[1]] = [deck[1], deck[0]];
      }
    }
    const nextTheme = deck.shift()!;
    setThemeDeck(deck);
    setTestToastTheme(nextTheme);
    setTestToastVisible(true);
  };

  if (loading) {
    return <div className="glass-card" style={{ padding: 24 }}>Loading Success Card Designer…</div>;
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      {error && <div className="pill pill-danger" style={{ padding: '9px 14px', borderRadius: 10 }}>{error}</div>}
      {notice && <div className="pill pill-ok" style={{ padding: '9px 14px', borderRadius: 10 }}>{notice}</div>}
      {hasUnsaved && (
        <div className="pill pill-warn" style={{ padding: '8px 14px', borderRadius: 10 }}>
          Unsaved changes — visible in Live Preview only until you click Save.
        </div>
      )}

      {/* 10 Theme Thumbnails */}
      <section className="glass-card" style={{ padding: 18 }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 10, marginBottom: 12 }}>
          <div>
            <h2 style={{ margin: 0, fontSize: 16, fontWeight: 800, display: 'flex', alignItems: 'center', gap: 8 }}>
              <Palette size={16} color="var(--cyan)" /> Success Card &amp; Ticket Panel Designer — 10 Themes
            </h2>
            <p style={{ margin: '3px 0 0', fontSize: 12, color: 'var(--text-secondary)' }}>
              Click any theme to preview, toggle up to 10 templates in rotation ({activePool.length}/10 active across Ticket Panel &amp; Success Card), and customize card layout.
            </p>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() =>
                setDraft((p) => ({
                  ...p,
                  selectedThemeIds: SUCCESS_THEME_PRESETS.map((t) => t.id),
                }))
              }
            >
              Select All 10
            </button>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setShowAllThemes((v) => !v)}>
              <Grid size={14} /> {showAllThemes ? 'Single Preview' : 'View All 10 Themes'}
            </button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={handleReset}>
              <RotateCcw size={14} /> Reset Default
            </button>
            <button type="button" className="btn btn-secondary btn-sm" onClick={handleTestSuccessCard}>
              <Sparkles size={14} /> Test Success Card
            </button>
            <button type="button" className="btn btn-primary btn-sm" disabled={saving} onClick={() => void handleSave()}>
              <Save size={14} /> {saving ? 'Saving…' : 'Save'}
            </button>
          </div>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(132px, 1fr))', gap: 10 }}>
          {SUCCESS_THEME_PRESETS.map((t, idx) => {
            const active = selectedTheme === t.id;
            const inPool = activePool.includes(t.id);
            return (
              <div
                key={t.id}
                style={{
                  padding: 8,
                  borderRadius: 10,
                  border: active ? `2px solid ${t.borderColor}` : '1px solid #e2e8f0',
                  background: active ? '#eff6ff' : '#ffffff',
                  color: '#0f172a',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 6,
                }}
              >
                <button
                  type="button"
                  onClick={() => {
                    setSelectedTheme(t.id);
                    if (draft.themeMode === 'fixed') {
                      setDraft((p) => ({ ...p, fixedThemeId: t.id }));
                    }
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
                  <div style={{ fontSize: 11.5, fontWeight: 700 }}>Tatkal Pro #{idx + 1}</div>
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
      </section>

      {/* Live Preview + Local Test Notification */}
      <section className="glass-card" style={{ padding: 18 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
          <h3 style={{ margin: 0, fontSize: 15, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 8 }}>
            <Eye size={15} color="var(--cyan)" /> Success Card Preview (DEMO)
          </h3>
          <span className="pill pill-cyan">Mode: {draft.themeMode.toUpperCase()}</span>
        </div>

        {testToastVisible && (
          <div style={{ marginBottom: 16, padding: 12, borderRadius: 12, background: 'rgba(16, 185, 129, 0.12)', border: '1px solid rgba(52, 211, 153, 0.45)' }}>
            <div style={{ fontSize: 11.5, fontWeight: 700, color: '#047857', marginBottom: 8, display: 'flex', alignItems: 'center', gap: 6 }}>
              <CheckCircle2 size={14} /> Tatkal Pro — Booking Success Preview
            </div>
            <SuccessCardView
              data={previewData}
              themeId={testToastTheme}
              settings={draft}
              onClose={() => setTestToastVisible(false)}
            />
          </div>
        )}

        {showAllThemes ? (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(310px, 1fr))', gap: 14 }}>
            {SUCCESS_THEME_PRESETS.map((t, idx) => (
              <div key={t.id} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <span style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--text-secondary)' }}>Tatkal Pro #{idx + 1}</span>
                <SuccessCardView data={previewData} themeId={t.id} settings={draft} />
              </div>
            ))}
          </div>
        ) : (
          <div style={{ display: 'flex', justifyContent: 'center', padding: '8px 0' }}>
            <SuccessCardView data={previewData} themeId={selectedTheme} settings={draft} />
          </div>
        )}
      </section>

      {/* Controls Grid: Designer Settings + Safe DEMO Form */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: 18 }}>
        <section className="glass-card" style={{ padding: 18 }}>
          <h3 style={{ margin: '0 0 12px', fontSize: 15, fontWeight: 700 }}>Theme, Layout &amp; Privacy Controls</h3>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <div>
              <label style={{ display: 'block', fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 4 }}>Theme Rotation Mode</label>
              <select
                className="input-field"
                value={draft.themeMode}
                onChange={(e) => setDraft((p) => ({ ...p, themeMode: e.target.value as SuccessCardThemeMode }))}
              >
                <option value="sequential">Sequential (Default)</option>
                <option value="fixed">Fixed</option>
                <option value="random">Random</option>
              </select>
            </div>
            <div>
              <label style={{ display: 'block', fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 4 }}>Fixed Theme</label>
              <select
                className="input-field"
                value={draft.fixedThemeId}
                onChange={(e) => {
                  const id = e.target.value as SuccessCardThemeId;
                  setDraft((p) => ({ ...p, fixedThemeId: id }));
                  setSelectedTheme(id);
                }}
              >
                {SUCCESS_THEME_PRESETS.map((t, idx) => (
                  <option key={t.id} value={t.id}>Tatkal Pro Style #{idx + 1}</option>
                ))}
              </select>
            </div>
            <div>
              <label style={{ display: 'block', fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 4 }}>Card Width ({draft.cardWidth}px)</label>
              <input type="range" min={300} max={460} value={draft.cardWidth} onChange={(e) => setDraft((p) => ({ ...p, cardWidth: Number(e.target.value) }))} />
            </div>
            <div>
              <label style={{ display: 'block', fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 4 }}>Padding ({draft.padding}px)</label>
              <input type="range" min={4} max={16} value={draft.padding} onChange={(e) => setDraft((p) => ({ ...p, padding: Number(e.target.value) }))} />
            </div>
            <div>
              <label style={{ display: 'block', fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 4 }}>Font Size ({draft.fontSize}px)</label>
              <input type="range" min={10} max={15} value={draft.fontSize} onChange={(e) => setDraft((p) => ({ ...p, fontSize: Number(e.target.value) }))} />
            </div>
            <div>
              <label style={{ display: 'block', fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 4 }}>Corner Radius ({draft.borderRadius}px)</label>
              <input type="range" min={6} max={24} value={draft.borderRadius} onChange={(e) => setDraft((p) => ({ ...p, borderRadius: Number(e.target.value) }))} />
            </div>
            <div>
              <label style={{ display: 'block', fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 4 }}>Shadow ({draft.shadowStrength}px)</label>
              <input type="range" min={0} max={36} value={draft.shadowStrength} onChange={(e) => setDraft((p) => ({ ...p, shadowStrength: Number(e.target.value) }))} />
            </div>
            <div>
              <label style={{ display: 'block', fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 4 }}>Duration (sec)</label>
              <input className="input-field" type="number" min={2} max={60} value={draft.notificationDurationSec} onChange={(e) => setDraft((p) => ({ ...p, notificationDurationSec: Number(e.target.value) }))} />
            </div>
            <div>
              <label style={{ display: 'block', fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 4 }}>Header Color Override</label>
              <input className="input-field" value={draft.headerBg} onChange={(e) => setDraft((p) => ({ ...p, headerBg: e.target.value }))} placeholder="Theme default" />
            </div>
            <div>
              <label style={{ display: 'block', fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 4 }}>Success Strip Override</label>
              <input className="input-field" value={draft.successStripBg} onChange={(e) => setDraft((p) => ({ ...p, successStripBg: e.target.value }))} placeholder="Theme default" />
            </div>
            <div>
              <label style={{ display: 'block', fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 4 }}>Footer Color Override</label>
              <input className="input-field" value={draft.footerBg} onChange={(e) => setDraft((p) => ({ ...p, footerBg: e.target.value }))} placeholder="Theme default" />
            </div>
            <div>
              <label style={{ display: 'block', fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 4 }}>Hidden User ID Label</label>
              <input className="input-field" value={draft.hiddenUserIdLabel} onChange={(e) => setDraft((p) => ({ ...p, hiddenUserIdLabel: e.target.value }))} />
            </div>
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 14, marginTop: 12, fontSize: 12.5 }}>
            <label style={{ display: 'inline-flex', gap: 6 }}>
              <input type="checkbox" checked={draft.autoHideUserId} onChange={(e) => setDraft((p) => ({ ...p, autoHideUserId: e.target.checked }))} /> Auto-hide User ID on success
            </label>
            <label style={{ display: 'inline-flex', gap: 6 }}>
              <input type="checkbox" checked={draft.showHiddenUserIdRow} onChange={(e) => setDraft((p) => ({ ...p, showHiddenUserIdRow: e.target.checked }))} /> Show hidden ID label
            </label>
            <label style={{ display: 'inline-flex', gap: 6 }}>
              <input type="checkbox" checked={draft.maskPnr} onChange={(e) => setDraft((p) => ({ ...p, maskPnr: e.target.checked }))} /> Mask PNR
            </label>
            <label style={{ display: 'inline-flex', gap: 6 }}>
              <input type="checkbox" checked={draft.animationEnabled} onChange={(e) => setDraft((p) => ({ ...p, animationEnabled: e.target.checked }))} /> Fade/Slide Animation
            </label>
            <label style={{ display: 'inline-flex', gap: 6 }}>
              <input type="checkbox" checked={draft.showRouteRow} onChange={(e) => setDraft((p) => ({ ...p, showRouteRow: e.target.checked }))} /> Route Row
            </label>
            <label style={{ display: 'inline-flex', gap: 6 }}>
              <input type="checkbox" checked={draft.showPaymentRow} onChange={(e) => setDraft((p) => ({ ...p, showPaymentRow: e.target.checked }))} /> Payment Row
            </label>
            <label style={{ display: 'inline-flex', gap: 6 }}>
              <input type="checkbox" checked={draft.showTagsRow} onChange={(e) => setDraft((p) => ({ ...p, showTagsRow: e.target.checked }))} /> Tags Row
            </label>
            <label style={{ display: 'inline-flex', gap: 6 }}>
              <input type="checkbox" checked={draft.showFooterRow} onChange={(e) => setDraft((p) => ({ ...p, showFooterRow: e.target.checked }))} /> Footer Row
            </label>
          </div>
        </section>

        <section className="glass-card" style={{ padding: 18 }}>
          <h3 style={{ margin: '0 0 6px', fontSize: 15, fontWeight: 700 }}>Safe DEMO Sample Form (Local Test Only)</h3>
          <p style={{ margin: '0 0 12px', fontSize: 12, color: 'var(--text-secondary)' }}>
            All fields below are strictly DEMO sample data — never triggers real booking, payment, or production events.
          </p>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <div>
              <label style={{ display: 'block', fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 4 }}>DEMO Station</label>
              <input className="input-field" value={demoForm.routeCode} onChange={(e) => setDemoForm((p) => ({ ...p, routeCode: e.target.value }))} />
            </div>
            <div>
              <label style={{ display: 'block', fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 4 }}>DEMO Train No</label>
              <input className="input-field" value={demoForm.trainNo} onChange={(e) => setDemoForm((p) => ({ ...p, trainNo: e.target.value }))} />
            </div>
            <div>
              <label style={{ display: 'block', fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 4 }}>DEMO Class</label>
              <input className="input-field" value={demoForm.travelClass} onChange={(e) => setDemoForm((p) => ({ ...p, travelClass: e.target.value }))} />
            </div>
            <div>
              <label style={{ display: 'block', fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 4 }}>DEMO Date</label>
              <input className="input-field" value={demoForm.journeyDate} onChange={(e) => setDemoForm((p) => ({ ...p, journeyDate: e.target.value }))} />
            </div>
            <div>
              <label style={{ display: 'block', fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 4 }}>DEMO PNR</label>
              <input className="input-field mono" value={demoForm.pnr} onChange={(e) => setDemoForm((p) => ({ ...p, pnr: e.target.value }))} />
            </div>
            <div>
              <label style={{ display: 'block', fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 4 }}>DEMO User ID</label>
              <input className="input-field mono" value={demoForm.userId} onChange={(e) => setDemoForm((p) => ({ ...p, userId: e.target.value }))} />
            </div>
            <div>
              <label style={{ display: 'block', fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 4 }}>DEMO Payment Label</label>
              <input className="input-field" value={demoForm.paymentLabel} onChange={(e) => setDemoForm((p) => ({ ...p, paymentLabel: e.target.value }))} />
            </div>
            <div>
              <label style={{ display: 'block', fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 4 }}>DEMO Booked Time</label>
              <input className="input-field mono" value={demoForm.bookedTime} onChange={(e) => setDemoForm((p) => ({ ...p, bookedTime: e.target.value }))} />
            </div>
            <div>
              <label style={{ display: 'block', fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 4 }}>DEMO Availability</label>
              <input className="input-field mono" value={demoForm.availabilityText} onChange={(e) => setDemoForm((p) => ({ ...p, availabilityText: e.target.value }))} />
            </div>
            <div style={{ display: 'flex', alignItems: 'flex-end' }}>
              <label style={{ display: 'inline-flex', gap: 6, fontSize: 12.5, paddingBottom: 8 }}>
                <input type="checkbox" checked={demoForm.confirmedSuccess} onChange={(e) => setDemoForm((p) => ({ ...p, confirmedSuccess: e.target.checked }))} /> Simulate Confirmed Success (Auto-Hide ID)
              </label>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
