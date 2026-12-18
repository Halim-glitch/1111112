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

const SOFTWARE_PAYMENT_MODES = ['PHONEPEUPIQR', 'PAYTMUPIQR', 'IRCUPIID', 'RAZORPAYUPI'] as const;
type SoftwarePaymentMode = (typeof SOFTWARE_PAYMENT_MODES)[number];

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
 * Renders the exact TATKAL PRO Ticket Panel Success Card (`ticket-panel.html` body.is-success):
 * - Header: monitor orb + FROM_TO | PAIR 1 | power
 * - Status: Trophy + Success By TATKAL PRO APP · PNR <masked>
 * - Summary: Train icon + FROM_TO TRAIN CLASS:QUOTA DATE
 * - Row 2: [User ID pill] [Payment Mode pill (PHONEPEUPIQR / PAYTMUPIQR / IRCUPIID / RAZORPAYUPI)]
 * - Row 3: [Home IP] [Quota] [API]
 * - Bottom run-slot: [Clock + HH:MM:SS + BOOKED TIME]  [Signal Bars + AVL-XX|XX]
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
  paymentMode: string;
  bookedTime: string;
  pnrMasked: string;
}): string {
  const W = 820;
  const H = 480;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable');

  // Outer backdrop
  ctx.fillStyle = '#030b14';
  ctx.fillRect(0, 0, W, H);

  // Main Panel Frame (matches body.is-success .panel)
  const cx = 18;
  const cy = 16;
  const cw = W - 36;
  const ch = H - 32;

  const cardGrad = ctx.createLinearGradient(cx, cy, cx + cw, cy + ch);
  cardGrad.addColorStop(0, '#051624');
  cardGrad.addColorStop(0.52, '#082334');
  cardGrad.addColorStop(1, '#030e18');

  drawRoundedRect(ctx, cx, cy, cw, ch, 18);
  ctx.fillStyle = cardGrad;
  ctx.fill();
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = '#34d399';
  ctx.stroke();

  drawRoundedRect(ctx, cx + 3, cy + 3, cw - 6, ch - 6, 16);
  ctx.lineWidth = 1;
  ctx.strokeStyle = 'rgba(253, 224, 71, 0.45)';
  ctx.stroke();

  // 1. Header Row
  drawRoundedRect(ctx, cx + 8, cy + 8, cw - 16, 48, 12);
  const headGrad = ctx.createLinearGradient(cx + 8, cy + 8, cx + cw - 8, cy + 8);
  headGrad.addColorStop(0, 'rgba(6, 78, 59, 0.78)');
  headGrad.addColorStop(1, 'rgba(14, 116, 144, 0.62)');
  ctx.fillStyle = headGrad;
  ctx.fill();

  // Cyan monitor orb
  ctx.beginPath();
  ctx.arc(cx + 34, cy + 32, 13, 0, Math.PI * 2);
  ctx.fillStyle = '#0284c7';
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = '#38bdf8';
  ctx.stroke();
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 1.6;
  ctx.strokeRect(cx + 27, cy + 27, 14, 9);

  // FROM_TO title
  ctx.textAlign = 'left';
  ctx.fillStyle = '#ffffff';
  ctx.font = '800 20px system-ui, Segoe UI, sans-serif';
  ctx.fillText(`${params.fromCode}_${params.toCode}`, cx + 56, cy + 39);

  // Vertical separator + PAIR 1 badge + red power button
  ctx.strokeStyle = 'rgba(186, 230, 253, 0.28)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(cx + cw - 182, cy + 16);
  ctx.lineTo(cx + cw - 182, cy + 48);
  ctx.stroke();

  drawRoundedRect(ctx, cx + cw - 168, cy + 18, 110, 28, 14);
  ctx.fillStyle = '#16a34a';
  ctx.fill();
  ctx.strokeStyle = '#4ade80';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.fillStyle = '#ffffff';
  ctx.font = '800 13px system-ui, Segoe UI, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('PAIR 1', cx + cw - 113, cy + 37);

  ctx.beginPath();
  ctx.arc(cx + cw - 34, cy + 32, 13, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(239, 68, 68, 0.22)';
  ctx.fill();
  ctx.strokeStyle = '#f87171';
  ctx.lineWidth = 2;
  ctx.stroke();

  // 2. Success Status Bar
  const sy = cy + 68;
  drawRoundedRect(ctx, cx + 14, sy, cw - 28, 48, 10);
  const sucGrad = ctx.createLinearGradient(cx + 14, sy, cx + cw - 14, sy);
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
  ctx.font = '800 18px system-ui, Segoe UI, sans-serif';
  ctx.fillText(`★  Success By TATKAL PRO APP  ·  PNR ${params.pnrMasked}`, cx + 32, sy + 30);

  // 3. Summary Line Bar
  const jy = sy + 60;
  drawRoundedRect(ctx, cx + 14, jy, cw - 28, 44, 10);
  const jGrad = ctx.createLinearGradient(cx + 14, jy, cx + cw - 14, jy);
  jGrad.addColorStop(0, 'rgba(14, 116, 144, 0.72)');
  jGrad.addColorStop(1, 'rgba(30, 58, 138, 0.68)');
  ctx.fillStyle = jGrad;
  ctx.fill();
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.55)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  const quotaDisplay = params.quota === 'GENERAL' ? 'GN' : params.quota;
  ctx.fillStyle = '#ffffff';
  ctx.font = '800 18px system-ui, Segoe UI, sans-serif';
  ctx.fillText(
    `${params.fromCode}_${params.toCode}   ${params.trainNo}   ${params.travelClass}:${quotaDisplay}`,
    cx + 32,
    jy + 28,
  );
  ctx.fillStyle = '#fde047';
  ctx.textAlign = 'right';
  ctx.fillText(params.journeyDate, cx + cw - 32, jy + 28);

  // 4. Row Two: ID Pill & Payment Mode Pill (exact ticket-panel.html .row.two)
  const py = jy + 56;
  const halfW = (cw - 40) / 2;

  // Left: IRCTC ID pill
  drawRoundedRect(ctx, cx + 14, py, halfW, 44, 10);
  ctx.fillStyle = 'rgba(241, 245, 249, 0.96)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.7)';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.textAlign = 'left';
  ctx.fillStyle = '#0f172a';
  ctx.font = '800 16px system-ui, Segoe UI, sans-serif';
  ctx.fillText(params.userId, cx + 32, py + 28);
  ctx.textAlign = 'right';
  ctx.fillStyle = '#475569';
  ctx.fillText('▾', cx + halfW - 2, py + 28);

  // Right: Payment pill
  drawRoundedRect(ctx, cx + 26 + halfW, py, halfW, 44, 10);
  ctx.fillStyle = 'rgba(59, 7, 100, 0.9)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(192, 132, 252, 0.75)';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.textAlign = 'left';
  ctx.fillStyle = '#ffffff';
  ctx.font = '800 16px system-ui, Segoe UI, sans-serif';
  ctx.fillText(params.paymentMode, cx + 44 + halfW, py + 28);
  ctx.textAlign = 'right';
  ctx.fillStyle = '#e9d5ff';
  ctx.fillText('▾', cx + cw - 30, py + 28);

  // 5. Row Three: Home IP | Quota | API (exact ticket-panel.html .row.three)
  const qy = py + 54;
  const thirdW = (cw - 52) / 3;
  const rowThreePills = [
    { label: 'Home IP', bg: 'rgba(15, 23, 42, 0.88)', border: 'rgba(56, 189, 248, 0.55)' },
    { label: quotaDisplay, bg: 'rgba(30, 27, 75, 0.88)', border: 'rgba(129, 140, 248, 0.6)' },
    { label: 'API', bg: 'rgba(20, 83, 45, 0.85)', border: 'rgba(74, 222, 128, 0.75)' },
  ];
  rowThreePills.forEach((p, idx) => {
    const px = cx + 14 + idx * (thirdW + 12);
    drawRoundedRect(ctx, px, qy, thirdW, 42, 10);
    ctx.fillStyle = p.bg;
    ctx.fill();
    ctx.strokeStyle = p.border;
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.textAlign = 'center';
    ctx.fillStyle = '#ffffff';
    ctx.font = '800 16px system-ui, Segoe UI, sans-serif';
    ctx.fillText(`${p.label}  ▾`, px + thirdW / 2, qy + 27);
  });

  // 6. Bottom Run-Slot Bar (exact ticket-panel.html .run-slot: BOOKED TIME + AVL metrics)
  const by = qy + 56;
  const clockW = (cw - 40) * 0.6;
  const metW = (cw - 40) * 0.4;

  // Left: Clock Box (is-frozen BOOKED TIME)
  drawRoundedRect(ctx, cx + 14, by, clockW, 66, 12);
  const clkGrad = ctx.createLinearGradient(cx + 14, by, cx + 14 + clockW, by);
  clkGrad.addColorStop(0, 'rgba(6, 78, 59, 0.85)');
  clkGrad.addColorStop(1, 'rgba(14, 116, 144, 0.75)');
  ctx.fillStyle = clkGrad;
  ctx.fill();
  ctx.strokeStyle = '#34d399';
  ctx.lineWidth = 1.8;
  ctx.stroke();

  // Clock icon
  ctx.beginPath();
  ctx.arc(cx + 44, by + 33, 14, 0, Math.PI * 2);
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(cx + 44, by + 24);
  ctx.lineTo(cx + 44, by + 33);
  ctx.lineTo(cx + 51, by + 36);
  ctx.stroke();

  ctx.textAlign = 'left';
  ctx.fillStyle = '#ffffff';
  ctx.font = '800 24px monospace';
  ctx.fillText(params.bookedTime, cx + 72, by + 35);
  ctx.fillStyle = '#a7f3d0';
  ctx.font = '700 11px system-ui, Segoe UI, sans-serif';
  ctx.fillText('BOOKED TIME', cx + 72, by + 53);

  // Right: Metrics Box (AVL-XX|XX)
  const mx = cx + 26 + clockW;
  drawRoundedRect(ctx, mx, by, metW, 66, 12);
  ctx.fillStyle = 'rgba(15, 23, 42, 0.88)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.5)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // Green signal bars
  [10, 16, 22, 28].forEach((bh, i) => {
    ctx.fillStyle = '#16a34a';
    ctx.fillRect(mx + 22 + i * 7, by + 46 - bh, 4, bh);
  });

  const avlNum = 12 + (parseInt(params.trainNo.slice(-2) || '15', 10) % 45);
  const secNum = 24 + (parseInt(params.bookedTime.slice(-2) || '10', 10) % 30);
  ctx.textAlign = 'left';
  ctx.fillStyle = '#e2e8f0';
  ctx.font = '800 18px monospace';
  ctx.fillText(`AVL-${avlNum}|${secNum}`, mx + 60, by + 39);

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
  const [paymentMode, setPaymentMode] = useState<'AUTO' | SoftwarePaymentMode>('AUTO');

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
      const resolvedPayMode =
        paymentMode === 'AUTO'
          ? SOFTWARE_PAYMENT_MODES[Math.floor(Math.random() * SOFTWARE_PAYMENT_MODES.length)]
          : paymentMode;
      const dataUrl = renderSuccessCardDataUrl({
        fromCode,
        toCode,
        trainNo: cleanTrain,
        travelClass,
        quota,
        journeyDate: journeyDate.trim() || defaultJourneyDateStr(),
        userId: cleanUid,
        paymentMode: resolvedPayMode,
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
              <div>
                <label style={{ display: 'block', fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 4 }}>Payment Mode</label>
                <select className="input-field" value={paymentMode} onChange={(e) => setPaymentMode(e.target.value as 'AUTO' | SoftwarePaymentMode)}>
                  <option value="AUTO">Auto (PhonePe / Paytm / UPI)</option>
                  <option value="PHONEPEUPIQR">PHONEPEUPIQR (PhonePe)</option>
                  <option value="PAYTMUPIQR">PAYTMUPIQR (Paytm)</option>
                  <option value="IRCUPIID">IRCUPIID (UPI)</option>
                  <option value="RAZORPAYUPI">RAZORPAYUPI (UPI)</option>
                </select>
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
                    ? `Generating in ${timerLeft}s…`
                    : busy
                      ? 'Rendering…'
                      : 'Generate Success Image'}
                </button>
                {timerLeft !== null && (
                  <span className="pill pill-warn" style={{ fontFamily: 'monospace' }}>
                    {ruleWindow.label} • Ticking: {formatSecondsToHms(Math.max(0, parseHmsToSeconds(pendingBookedTime || windowStart, 36054) - timerLeft))}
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
