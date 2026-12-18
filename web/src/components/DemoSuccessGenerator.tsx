import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckSquare,
  Clock,
  Download,
  RefreshCw,
  Shield,
  Sparkles,
  Square,
  Trash2,
} from 'lucide-react';
import {
  deleteDemoSuccessImages,
  fetchDemoGeneratorConfig,
  listDemoSuccessImages,
  saveDemoSuccessImage,
  setDemoGeneratorRoles,
} from '../lib/api';
import type { AppRole, DemoGeneratorConfig, DemoSuccessImage } from '../lib/types';

interface DemoSuccessGeneratorProps {
  role: AppRole;
}

const RANDOM_ID_PREFIXES = [
  'AmitK', 'RohanM', 'SujitP', 'VikramS', 'RahulD', 'KaranV', 'NikhilR',
  'DeepakB', 'ArjunN', 'ImranS', 'FaisalA', 'AnasK', 'TarunG', 'ManishT',
  'SagarJ', 'PrakashR', 'KishoreM', 'VikasY', 'RakeshC', 'NitinP',
];

const PAYMENT_LABELS = ['PHONEPEUPIQR', 'PAYTMUPIQR', 'IRCTC EWALLET', 'HDFC UPI'];

function generateRandomUserId(): string {
  const prefix = RANDOM_ID_PREFIXES[Math.floor(Math.random() * RANDOM_ID_PREFIXES.length)];
  const num = Math.floor(100 + Math.random() * 9000);
  return `${prefix}${num}`;
}

function generateMaskedPnr(): string {
  const d1 = Math.floor(1 + Math.random() * 8);
  const d234 = Math.floor(100 + Math.random() * 900);
  return `${d1}${d234}XXXXXX`;
}

function normalizeStationCode(raw: string): string {
  const clean = raw.trim().toUpperCase();
  if (!clean) return 'NDLS';
  const paren = clean.match(/\(([A-Z]{2,5})\)/);
  if (paren) return paren[1];
  const firstToken = clean.split(/[\s,-]+/)[0] || clean;
  return firstToken.replace(/[^A-Z0-9]/g, '').slice(0, 6) || 'NDLS';
}

function defaultJourneyDateStr(): string {
  const d = new Date();
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  return `${dd}-${mm}`;
}

function parseHmsToSeconds(hms: string, fallbackSec: number): number {
  const parts = hms.trim().split(':').map((x) => parseInt(x, 10));
  if (parts.length !== 3 || parts.some((n) => Number.isNaN(n))) return fallbackSec;
  const [h, m, s] = parts;
  return Math.max(0, Math.min(86399, h * 3600 + m * 60 + s));
}

function formatSecondsToHms(totalSec: number): string {
  const s = ((totalSec % 86400) + 86400) % 86400;
  const hh = String(Math.floor(s / 3600)).padStart(2, '0');
  const mm = String(Math.floor((s % 3600) / 60)).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

function randomTimeInWindow(startHms: string, endHms: string): string {
  const a = parseHmsToSeconds(startHms, 36054);
  const b = parseHmsToSeconds(endHms, 36070);
  const lo = Math.min(a, b);
  const hi = Math.max(a, b);
  const pick = lo + Math.floor(Math.random() * (hi - lo + 1));
  return formatSecondsToHms(pick);
}

function getDefaultWindowForRule(
  travelClass: string,
  quota: string,
  acTatkalWindow: '11:00' | '10:00',
): { start: string; end: string; label: string } {
  const q = quota.toUpperCase();
  const c = travelClass.toUpperCase();
  if (q === 'GENERAL' || q === 'GN' || c === 'GN') {
    return { start: '08:00:54', end: '08:01:10', label: 'General (08:00:54 – 08:01:10)' };
  }
  if (c === '3A' || c === '2A' || c === '1A') {
    if (acTatkalWindow === '10:00') {
      return { start: '10:00:54', end: '10:01:10', label: 'AC Tatkal (10:00:54 – 10:01:10)' };
    }
    return { start: '11:00:54', end: '11:01:10', label: 'AC Tatkal (11:00:54 – 11:01:10)' };
  }
  return { start: '10:00:54', end: '10:01:10', label: 'Sleeper Tatkal (10:00:54 – 10:01:10)' };
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

/**
 * Renders the standard TATKAL PRO Booking Success card onto a Canvas.
 * IMPORTANT: Zero "DEMO" watermark, badge, or label anywhere inside the image.
 */
function renderSuccessCardDataUrl(params: {
  fromCode: string;
  toCode: string;
  trainNo: string;
  travelClass: string;
  quota: string;
  journeyDate: string;
  userId: string;
  bookedTime: string;
  pnrMasked: string;
}): string {
  const W = 920;
  const H = 520;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable');

  // Outer backdrop
  ctx.fillStyle = '#040a14';
  ctx.fillRect(0, 0, W, H);

  // Subtle emerald/cyan ambient glow
  const glow = ctx.createRadialGradient(W * 0.5, 60, 20, W * 0.5, H * 0.5, W * 0.65);
  glow.addColorStop(0, 'rgba(16, 185, 129, 0.25)');
  glow.addColorStop(0.55, 'rgba(14, 116, 144, 0.14)');
  glow.addColorStop(1, 'rgba(4, 10, 20, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, H);

  // Main Card Container
  const cx = 24;
  const cy = 22;
  const cw = W - 48;
  const ch = H - 44;

  const cardGrad = ctx.createLinearGradient(cx, cy, cx + cw, cy + ch);
  cardGrad.addColorStop(0, '#061a29');
  cardGrad.addColorStop(0.55, '#082738');
  cardGrad.addColorStop(1, '#04121d');

  drawRoundedRect(ctx, cx, cy, cw, ch, 22);
  ctx.fillStyle = cardGrad;
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = '#34d399';
  ctx.stroke();

  // Inner gold highlight border
  drawRoundedRect(ctx, cx + 4, cy + 4, cw - 8, ch - 8, 19);
  ctx.lineWidth = 1;
  ctx.strokeStyle = 'rgba(253, 224, 71, 0.45)';
  ctx.stroke();

  // Header bar
  drawRoundedRect(ctx, cx + 10, cy + 10, cw - 20, 56, 14);
  const headGrad = ctx.createLinearGradient(cx + 10, cy + 10, cx + cw - 10, cy + 10);
  headGrad.addColorStop(0, 'rgba(6, 78, 59, 0.85)');
  headGrad.addColorStop(1, 'rgba(14, 116, 144, 0.65)');
  ctx.fillStyle = headGrad;
  ctx.fill();

  // Monitor orb
  ctx.beginPath();
  ctx.arc(cx + 42, cy + 38, 15, 0, Math.PI * 2);
  ctx.fillStyle = '#0ea5e9';
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = '#7dd3fc';
  ctx.stroke();
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 14px system-ui, Segoe UI, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('PC', cx + 42, cy + 43);

  // Title FROM_TO
  ctx.textAlign = 'left';
  ctx.fillStyle = '#ffffff';
  ctx.font = '800 22px system-ui, Segoe UI, sans-serif';
  ctx.fillText(`${params.fromCode}_${params.toCode}`, cx + 70, cy + 46);

  // PAIR 1 green pill
  drawRoundedRect(ctx, cx + cw - 196, cy + 21, 122, 34, 17);
  ctx.fillStyle = '#16a34a';
  ctx.fill();
  ctx.strokeStyle = '#4ade80';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.fillStyle = '#ffffff';
  ctx.font = '800 14px system-ui, Segoe UI, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('PAIR 1', cx + cw - 135, cy + 43);

  // Power button circle
  ctx.beginPath();
  ctx.arc(cx + cw - 40, cy + 38, 15, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(239, 68, 68, 0.25)';
  ctx.fill();
  ctx.strokeStyle = '#f87171';
  ctx.lineWidth = 2;
  ctx.stroke();

  // Status Success Banner
  const sy = cy + 82;
  drawRoundedRect(ctx, cx + 18, sy, cw - 36, 56, 12);
  const sucGrad = ctx.createLinearGradient(cx + 18, sy, cx + cw - 18, sy);
  sucGrad.addColorStop(0, '#065f46');
  sucGrad.addColorStop(0.55, '#059669');
  sucGrad.addColorStop(1, '#0d9488');
  ctx.fillStyle = sucGrad;
  ctx.fill();
  ctx.strokeStyle = '#6ee7b7';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.textAlign = 'left';
  ctx.fillStyle = '#fef08a';
  ctx.font = '800 20px system-ui, Segoe UI, sans-serif';
  ctx.fillText(`★  Success By TATKAL PRO APP  ·  PNR ${params.pnrMasked}`, cx + 38, sy + 35);

  // Journey Line Pill
  const jy = sy + 72;
  drawRoundedRect(ctx, cx + 18, jy, cw - 36, 52, 12);
  const jGrad = ctx.createLinearGradient(cx + 18, jy, cx + cw - 18, jy);
  jGrad.addColorStop(0, 'rgba(14, 116, 144, 0.72)');
  jGrad.addColorStop(1, 'rgba(30, 58, 138, 0.65)');
  ctx.fillStyle = jGrad;
  ctx.fill();
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.6)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  const quotaDisplay = params.quota === 'GENERAL' ? 'GN' : params.quota;
  ctx.fillStyle = '#ffffff';
  ctx.font = '800 21px system-ui, Segoe UI, sans-serif';
  ctx.fillText(
    `${params.fromCode}_${params.toCode}   ${params.trainNo}   ${params.travelClass}:${quotaDisplay}`,
    cx + 38,
    jy + 33,
  );
  ctx.fillStyle = '#fde047';
  ctx.textAlign = 'right';
  ctx.fillText(params.journeyDate, cx + cw - 38, jy + 33);

  // Two middle pills: User ID & Payment Method
  const py = jy + 68;
  const halfW = (cw - 50) / 2;
  const payName = PAYMENT_LABELS[Math.floor(Math.random() * PAYMENT_LABELS.length)];

  drawRoundedRect(ctx, cx + 18, py, halfW, 50, 12);
  ctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.55)';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.textAlign = 'left';
  ctx.fillStyle = '#38bdf8';
  ctx.font = '700 13px system-ui, Segoe UI, sans-serif';
  ctx.fillText('IRCTC ID', cx + 34, py + 18);
  ctx.fillStyle = '#ffffff';
  ctx.font = '800 18px system-ui, Segoe UI, sans-serif';
  ctx.fillText(params.userId, cx + 34, py + 39);

  drawRoundedRect(ctx, cx + 32 + halfW, py, halfW, 50, 12);
  ctx.fillStyle = 'rgba(30, 27, 75, 0.85)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(168, 85, 247, 0.6)';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.fillStyle = '#c084fc';
  ctx.font = '700 13px system-ui, Segoe UI, sans-serif';
  ctx.fillText('PAYMENT', cx + 48 + halfW, py + 18);
  ctx.fillStyle = '#ffffff';
  ctx.font = '800 18px system-ui, Segoe UI, sans-serif';
  ctx.fillText(payName, cx + 48 + halfW, py + 39);

  // Three small pills: Home IP | Quota | API
  const qy = py + 64;
  const thirdW = (cw - 64) / 3;
  const smallPills = [
    { label: 'Home IP', border: 'rgba(56, 189, 248, 0.55)', bg: 'rgba(15, 23, 42, 0.85)' },
    { label: quotaDisplay, border: 'rgba(56, 189, 248, 0.55)', bg: 'rgba(15, 23, 42, 0.85)' },
    { label: 'API', border: 'rgba(74, 222, 128, 0.75)', bg: 'rgba(20, 83, 45, 0.75)' },
  ];
  smallPills.forEach((p, idx) => {
    const px = cx + 18 + idx * (thirdW + 14);
    drawRoundedRect(ctx, px, qy, thirdW, 44, 12);
    ctx.fillStyle = p.bg;
    ctx.fill();
    ctx.strokeStyle = p.border;
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.textAlign = 'center';
    ctx.fillStyle = '#ffffff';
    ctx.font = '800 17px system-ui, Segoe UI, sans-serif';
    ctx.fillText(p.label, px + thirdW / 2, qy + 28);
  });

  // Bottom Booked Time Bar
  const by = qy + 58;
  drawRoundedRect(ctx, cx + 18, by, cw - 36, 58, 14);
  const botGrad = ctx.createLinearGradient(cx + 18, by, cx + cw - 18, by);
  botGrad.addColorStop(0, 'rgba(6, 78, 59, 0.85)');
  botGrad.addColorStop(1, 'rgba(30, 58, 138, 0.75)');
  ctx.fillStyle = botGrad;
  ctx.fill();
  ctx.strokeStyle = 'rgba(52, 211, 153, 0.7)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.textAlign = 'left';
  ctx.fillStyle = '#a7f3d0';
  ctx.font = '700 13px system-ui, Segoe UI, sans-serif';
  ctx.fillText('BOOKED TIME', cx + 38, by + 22);
  ctx.fillStyle = '#ffffff';
  ctx.font = '800 22px monospace';
  ctx.fillText(params.bookedTime, cx + 38, by + 46);

  ctx.textAlign = 'right';
  ctx.fillStyle = '#fde047';
  ctx.font = '800 18px system-ui, Segoe UI, sans-serif';
  ctx.fillText('CONFIRMED · TATKAL PRO', cx + cw - 38, by + 36);

  return canvas.toDataURL('image/png');
}

export function DemoSuccessGenerator({ role }: DemoSuccessGeneratorProps) {
  const [config, setConfig] = useState<DemoGeneratorConfig>({
    enabled: role === 'owner',
    roles: { admin: false, super_seller: false, seller: false },
  });
  const [savingRoles, setSavingRoles] = useState(false);

  const [fromStation, setFromStation] = useState('HWH');
  const [toStation, setToStation] = useState('LTT');
  const [trainNo, setTrainNo] = useState('05077');
  const [travelClass, setTravelClass] = useState<'SL' | '3A' | '2A' | '1A' | 'GN'>('SL');
  const [quota, setQuota] = useState<'TQ' | 'PT' | 'GENERAL'>('TQ');
  const [acTatkalWindow, setAcTatkalWindow] = useState<'11:00' | '10:00'>('11:00');
  const [journeyDate, setJourneyDate] = useState(defaultJourneyDateStr);
  const [userId, setUserId] = useState(generateRandomUserId);

  const ruleWindow = useMemo(
    () => getDefaultWindowForRule(travelClass, quota, acTatkalWindow),
    [travelClass, quota, acTatkalWindow],
  );
  const [windowStart, setWindowStart] = useState(ruleWindow.start);
  const [windowEnd, setWindowEnd] = useState(ruleWindow.end);
  const [countdownSec, setCountdownSec] = useState(3);

  useEffect(() => {
    setWindowStart(ruleWindow.start);
    setWindowEnd(ruleWindow.end);
  }, [ruleWindow.start, ruleWindow.end]);

  const [timerLeft, setTimerLeft] = useState<number | null>(null);
  const [pendingBookedTime, setPendingBookedTime] = useState<string | null>(null);
  const timerRef = useRef<number | null>(null);

  const [images, setImages] = useState<DemoSuccessImage[]>([]);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [loadingList, setLoadingList] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    setLoadingList(true);
    setError(null);
    try {
      const cfg = await fetchDemoGeneratorConfig();
      setConfig(cfg);
      if (cfg.enabled) {
        const list = await listDemoSuccessImages();
        setImages(list);
      } else {
        setImages([]);
      }
    } catch (err) {
      setError((err as Error).message || 'Failed to load Demo Image Generator.');
    } finally {
      setLoadingList(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
    return () => {
      if (timerRef.current) window.clearInterval(timerRef.current);
    };
  }, [loadAll]);

  const handleSaveRoleToggles = async (nextRoles: DemoGeneratorConfig['roles']) => {
    setSavingRoles(true);
    setError(null);
    setNotice(null);
    try {
      const res = await setDemoGeneratorRoles(
        nextRoles.admin,
        nextRoles.super_seller,
        nextRoles.seller,
      );
      setConfig((prev) => ({ ...prev, roles: res.roles }));
      setNotice('Role access updated for Demo Success Image Generator.');
    } catch (err) {
      setError((err as Error).message || 'Failed to update role toggles.');
    } finally {
      setSavingRoles(false);
    }
  };

  const executeRenderAndSave = async (bookedTime: string) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const fromCode = normalizeStationCode(fromStation);
      const toCode = normalizeStationCode(toStation);
      const cleanTrain = trainNo.trim() || '05077';
      const cleanUid = userId.trim() || generateRandomUserId();
      const pnrMasked = generateMaskedPnr();
      const dataUrl = renderSuccessCardDataUrl({
        fromCode,
        toCode,
        trainNo: cleanTrain,
        travelClass,
        quota,
        journeyDate: journeyDate.trim() || defaultJourneyDateStr(),
        userId: cleanUid,
        bookedTime,
        pnrMasked,
      });

      const saved = await saveDemoSuccessImage({
        fromCode,
        toCode,
        trainNo: cleanTrain,
        travelClass,
        quota,
        irctcUserId: cleanUid,
        bookedTime,
        pnrMasked,
        imageDataUrl: dataUrl,
      });
      setImages((prev) => [saved, ...prev]);
      setUserId(generateRandomUserId());
      setNotice(`Generated ${fromCode}_${toCode} (${cleanTrain}) at ${bookedTime}.`);
    } catch (err) {
      setError((err as Error).message || 'Failed to generate image.');
    } finally {
      setBusy(false);
      setTimerLeft(null);
      setPendingBookedTime(null);
    }
  };

  const handleGenerate = (e: React.FormEvent) => {
    e.preventDefault();
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    const targetTime = randomTimeInWindow(windowStart, windowEnd);
    const waitSec = Math.max(0, Math.min(10, Number(countdownSec) || 0));
    if (waitSec === 0) {
      void executeRenderAndSave(targetTime);
      return;
    }
    setPendingBookedTime(targetTime);
    setTimerLeft(waitSec);
    let rem = waitSec;
    timerRef.current = window.setInterval(() => {
      rem -= 1;
      if (rem <= 0) {
        if (timerRef.current) window.clearInterval(timerRef.current);
        timerRef.current = null;
        setTimerLeft(0);
        void executeRenderAndSave(targetTime);
      } else {
        setTimerLeft(rem);
      }
    }, 1000);
  };

  const triggerDownload = (item: DemoSuccessImage) => {
    const a = document.createElement('a');
    a.href = item.image_data_url;
    a.download = `${item.from_code}_${item.to_code}_${item.train_no}_${item.booked_time.replace(/:/g, '')}.png`;
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  const handleBulkDownload = async () => {
    const list = images.filter((i) => selectedIds.has(i.id));
    if (!list.length) return;
    setNotice(`Downloading ${list.length} selected image(s)…`);
    for (const item of list) {
      triggerDownload(item);
      await new Promise((r) => setTimeout(r, 220));
    }
  };

  const handleBulkDelete = async (ids: string[]) => {
    if (!ids.length) return;
    if (!window.confirm(`Delete ${ids.length} demo image(s)? Real booking success images are untouched.`)) {
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await deleteDemoSuccessImages(ids);
      setImages((prev) => prev.filter((i) => !ids.includes(i.id)));
      setSelectedIds((prev) => {
        const next = new Set(prev);
        for (const id of ids) next.delete(id);
        return next;
      });
      setNotice(`Deleted ${res.deleted_count} demo image(s).`);
    } catch (err) {
      setError((err as Error).message || 'Delete failed.');
    } finally {
      setBusy(false);
    }
  };

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const allSelected = images.length > 0 && selectedIds.size === images.length;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      {error && <div className="pill pill-danger" style={{ padding: '9px 14px', borderRadius: 10 }}>{error}</div>}
      {notice && <div className="pill pill-ok" style={{ padding: '9px 14px', borderRadius: 10 }}>{notice}</div>}

      {role === 'owner' && (
        <section className="glass-card" style={{ padding: 18 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
            <Shield size={16} color="var(--cyan)" />
            <h2 style={{ margin: 0, fontSize: 15.5, fontWeight: 700 }}>Demo Images — Role Access Control (Owner Only)</h2>
          </div>
          <p style={{ margin: '0 0 12px', fontSize: 12.5, color: 'var(--text-secondary)' }}>
            Control which roles can see and use the standalone Demo Images tab. When disabled, the tab and backend RPCs are hidden/blocked for that role.
          </p>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, alignItems: 'center' }}>
            {([
              { key: 'admin', label: 'Admin' },
              { key: 'super_seller', label: 'Super Seller' },
              { key: 'seller', label: 'Seller' },
            ] as const).map((item) => {
              const checked = config.roles[item.key];
              return (
                <label
                  key={item.key}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 8,
                    padding: '8px 14px',
                    borderRadius: 10,
                    border: `1px solid ${checked ? 'rgba(34, 211, 238, 0.5)' : 'rgba(148, 163, 184, 0.25)'}`,
                    background: checked ? 'rgba(34, 211, 238, 0.12)' : 'rgba(15, 23, 42, 0.45)',
                    fontSize: 13,
                    fontWeight: 600,
                    cursor: 'pointer',
                  }}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={savingRoles}
                    onChange={(e) => {
                      const next = { ...config.roles, [item.key]: e.target.checked };
                      void handleSaveRoleToggles(next);
                    }}
                  />
                  {item.label}: {checked ? 'Enabled' : 'Hidden'}
                </label>
              );
            })}
          </div>
        </section>
      )}

      {!config.enabled ? (
        <section className="glass-card" style={{ padding: 24, textAlign: 'center', color: 'var(--text-secondary)' }}>
          Demo Images generator is currently disabled for your role by the Owner.
        </section>
      ) : (
        <>
          <section className="glass-card" style={{ padding: 18 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, marginBottom: 12 }}>
              <div>
                <h2 style={{ margin: 0, fontSize: 16, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 8 }}>
                  <Sparkles size={16} color="var(--cyan)" /> Demo Success Image Generator
                </h2>
                <p style={{ margin: '3px 0 0', fontSize: 12, color: 'var(--text-secondary)' }}>
                  Saved to dedicated Demo Images storage (never mixed with real Booking Success captures). Rendered images contain no "DEMO" watermark.
                </p>
              </div>
              <span className="pill pill-cyan">{ruleWindow.label}</span>
            </div>

            <form onSubmit={handleGenerate} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 12 }}>
              <div>
                <label style={{ display: 'block', fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 4 }}>From Station</label>
                <input className="input-field" required value={fromStation} onChange={(e) => setFromStation(e.target.value)} placeholder="HWH or Howrah" />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 4 }}>To Station</label>
                <input className="input-field" required value={toStation} onChange={(e) => setToStation(e.target.value)} placeholder="LTT or Mumbai" />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 4 }}>Train Number</label>
                <input className="input-field mono" required value={trainNo} onChange={(e) => setTrainNo(e.target.value)} placeholder="05077" />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 4 }}>Class</label>
                <select className="input-field" value={travelClass} onChange={(e) => setTravelClass(e.target.value as typeof travelClass)}>
                  <option value="SL">SL (Sleeper)</option>
                  <option value="3A">3A (AC 3 Tier)</option>
                  <option value="2A">2A (AC 2 Tier)</option>
                  <option value="1A">1A (AC First)</option>
                  <option value="GN">GN (General)</option>
                </select>
              </div>
              <div>
                <label style={{ display: 'block', fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 4 }}>Quota / Type</label>
                <select className="input-field" value={quota} onChange={(e) => setQuota(e.target.value as typeof quota)}>
                  <option value="TQ">TQ (Tatkal)</option>
                  <option value="PT">PT (Premium Tatkal)</option>
                  <option value="GENERAL">GENERAL</option>
                </select>
              </div>
              <div>
                <label style={{ display: 'block', fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 4 }}>Date (DD-MM)</label>
                <input className="input-field mono" value={journeyDate} onChange={(e) => setJourneyDate(e.target.value)} placeholder="18-12" />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 4 }}>Auto User ID</label>
                <div style={{ display: 'flex', gap: 6 }}>
                  <input className="input-field mono" value={userId} onChange={(e) => setUserId(e.target.value)} />
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    title="Regenerate random User ID"
                    onClick={() => setUserId(generateRandomUserId())}
                  >
                    <RefreshCw size={13} />
                  </button>
                </div>
              </div>
              {(travelClass === '3A' || travelClass === '2A' || travelClass === '1A') && quota !== 'GENERAL' && (
                <div>
                  <label style={{ display: 'block', fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 4 }}>AC Tatkal Window</label>
                  <select className="input-field" value={acTatkalWindow} onChange={(e) => setAcTatkalWindow(e.target.value as '11:00' | '10:00')}>
                    <option value="11:00">11:00:54 – 11:01:10</option>
                    <option value="10:00">10:00:54 – 10:01:10</option>
                  </select>
                </div>
              )}
              <div>
                <label style={{ display: 'block', fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 4 }}>Window Start</label>
                <input className="input-field mono" value={windowStart} onChange={(e) => setWindowStart(e.target.value)} />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 4 }}>Window End</label>
                <input className="input-field mono" value={windowEnd} onChange={(e) => setWindowEnd(e.target.value)} />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 4 }}>Timer (sec)</label>
                <input
                  className="input-field"
                  type="number"
                  min={0}
                  max={10}
                  value={countdownSec}
                  onChange={(e) => setCountdownSec(Number(e.target.value))}
                />
              </div>

              <div style={{ gridColumn: '1 / -1', display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 12, marginTop: 4 }}>
                <button type="submit" className="btn btn-primary" disabled={busy || timerLeft !== null}>
                  <Clock size={15} />
                  {timerLeft !== null
                    ? `Generating in ${timerLeft}s (${pendingBookedTime})…`
                    : busy
                      ? 'Rendering…'
                      : 'Generate Success Image'}
                </button>
                {timerLeft !== null && (
                  <span className="pill pill-warn" style={{ fontFamily: 'monospace' }}>
                    Live Timer: {timerLeft}s • Target Booked Time: {pendingBookedTime}
                  </span>
                )}
              </div>
            </form>
          </section>

          <section className="glass-card" style={{ padding: 18 }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 10, marginBottom: 14 }}>
              <h3 style={{ margin: 0, fontSize: 15.5, fontWeight: 700 }}>Demo Images ({images.length})</h3>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  disabled={!images.length}
                  onClick={() => {
                    if (allSelected) setSelectedIds(new Set());
                    else setSelectedIds(new Set(images.map((i) => i.id)));
                  }}
                >
                  {allSelected ? <CheckSquare size={14} /> : <Square size={14} />}
                  {allSelected ? 'Deselect All' : 'Select All'}
                </button>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={!selectedIds.size || busy}
                  onClick={() => void handleBulkDownload()}
                >
                  <Download size={14} /> Download Selected ({selectedIds.size})
                </button>
                <button
                  type="button"
                  className="btn btn-danger btn-sm"
                  disabled={!selectedIds.size || busy}
                  onClick={() => void handleBulkDelete(Array.from(selectedIds))}
                >
                  <Trash2 size={14} /> Delete Selected ({selectedIds.size})
                </button>
              </div>
            </div>

            {loadingList ? (
              <div style={{ padding: 24, textAlign: 'center', color: 'var(--text-secondary)' }}>Loading demo images…</div>
            ) : images.length === 0 ? (
              <div style={{ padding: 24, textAlign: 'center', color: 'var(--text-secondary)' }}>
                No demo images generated yet. Use the form above to generate one.
              </div>
            ) : (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))', gap: 14 }}>
                {images.map((item) => {
                  const checked = selectedIds.has(item.id);
                  return (
                    <div
                      key={item.id}
                      style={{
                        borderRadius: 14,
                        border: `1.5px solid ${checked ? 'rgba(34, 211, 238, 0.75)' : 'rgba(148, 163, 184, 0.22)'}`,
                        background: 'rgba(15, 23, 42, 0.55)',
                        padding: 10,
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 8,
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                        <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 700, cursor: 'pointer' }}>
                          <input type="checkbox" checked={checked} onChange={() => toggleSelect(item.id)} />
                          {item.from_code}_{item.to_code} · {item.train_no} ({item.travel_class}:{item.quota})
                        </label>
                        <span className="mono" style={{ fontSize: 11, color: 'var(--cyan)' }}>{item.booked_time}</span>
                      </div>
                      <img
                        src={item.image_data_url}
                        alt={`${item.from_code}_${item.to_code} ${item.train_no}`}
                        style={{ width: '100%', borderRadius: 10, display: 'block', border: '1px solid rgba(52, 211, 153, 0.35)' }}
                      />
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                        <span style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
                          ID: <strong style={{ color: '#e2e8f0' }}>{item.irctc_user_id}</strong>
                        </span>
                        <div style={{ display: 'flex', gap: 6 }}>
                          <button type="button" className="btn btn-secondary btn-sm" onClick={() => triggerDownload(item)}>
                            <Download size={12} /> Download
                          </button>
                          <button type="button" className="btn btn-danger btn-sm" disabled={busy} onClick={() => void handleBulkDelete([item.id])}>
                            <Trash2 size={12} />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
