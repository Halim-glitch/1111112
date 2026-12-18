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

const SOFTWARE_PAYMENT_MODES = ['PHONEPEUPIQR', 'PAYTMUPIQR', 'UPI'] as const;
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
 * Renders the 100% exact TATKAL PRO Light-Theme Booking Success Card (matching ui_booking_success_light.png):
 * - 640x390 (2x retina crisp) matching the 320x195 compact panel proportions
 * - Top header: mint-white gradient, cyan monitor orb + FROM_TO, gold crown + TATKAL PRO + blue wave, PAIR 1 pill, red power
 * - Status bar: soft mint pill, gold trophy, "Success By TATKAL PRO APP - ", outlined "PNR XXXXXXXXXX" pill
 * - Summary bar: sky-blue pill, train icon, FROM_TO TRAIN CLASS:QUOTA DATE, subtle diagonal stripes on right
 * - Row 2: white glossy pills with icons + chevrons ([User ID] [Payment Mode: PHONEPEUPIQR/PAYTMUPIQR/UPI])
 * - Row 3: white glossy pills ([Home IP] [Quota] [API])
 * - Bottom run-slot: [Blue-bordered Clock + BOOKED TIME]  [Green-bordered Signal Bars + BOOKED / AVL]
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
  const W = 640;
  const H = 390;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable');

  // Transparent/clean light card outer background
  ctx.clearRect(0, 0, W, H);
  drawRoundedRect(ctx, 4, 4, W - 8, H - 8, 22);
  ctx.fillStyle = '#f8fafc';
  ctx.fill();
  ctx.lineWidth = 4;
  ctx.strokeStyle = '#10b981';
  ctx.stroke();

  // Clip inside card
  ctx.save();
  drawRoundedRect(ctx, 6, 6, W - 12, H - 12, 20);
  ctx.clip();

  // 1. Header Bar (mint-white gradient)
  const headH = 62;
  const headGrad = ctx.createLinearGradient(0, 6, W, 6);
  headGrad.addColorStop(0, '#d1fae5');
  headGrad.addColorStop(0.5, '#ecfdf5');
  headGrad.addColorStop(1, '#e0f2fe');
  ctx.fillStyle = headGrad;
  ctx.fillRect(6, 6, W - 12, headH);
  ctx.strokeStyle = '#a7f3d0';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(6, 6 + headH);
  ctx.lineTo(W - 6, 6 + headH);
  ctx.stroke();

  // Cyan monitor orb
  ctx.beginPath();
  ctx.arc(36, 37, 17, 0, Math.PI * 2);
  const orbGrad = ctx.createLinearGradient(19, 20, 53, 54);
  orbGrad.addColorStop(0, '#38bdf8');
  orbGrad.addColorStop(1, '#0284c7');
  ctx.fillStyle = orbGrad;
  ctx.fill();
  ctx.strokeStyle = '#7dd3fc';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 2;
  ctx.strokeRect(27, 30, 18, 12);
  ctx.beginPath();
  ctx.moveTo(32, 46);
  ctx.lineTo(40, 46);
  ctx.stroke();

  // FROM_TO title
  ctx.textAlign = 'left';
  ctx.fillStyle = '#0f172a';
  ctx.font = '800 21px "Segoe UI", system-ui, sans-serif';
  ctx.fillText(`${params.fromCode}_${params.toCode}`, 62, 44);

  // Center Gold Crown + TATKAL PRO + underline
  ctx.fillStyle = '#f59e0b';
  ctx.beginPath();
  ctx.moveTo(300, 22);
  ctx.lineTo(306, 10);
  ctx.lineTo(314, 17);
  ctx.lineTo(320, 7);
  ctx.lineTo(326, 17);
  ctx.lineTo(334, 10);
  ctx.lineTo(340, 22);
  ctx.closePath();
  ctx.fill();

  ctx.textAlign = 'center';
  ctx.fillStyle = '#0f2942';
  ctx.font = '900 20px "Segoe UI", system-ui, sans-serif';
  ctx.fillText('TATKAL PRO', 320, 43);
  ctx.fillStyle = '#0ea5e9';
  ctx.fillRect(268, 49, 104, 3);
  ctx.beginPath();
  ctx.arc(320, 50.5, 4, 0, Math.PI * 2);
  ctx.fillStyle = '#10b981';
  ctx.fill();

  // PAIR 1 pill
  drawRoundedRect(ctx, 448, 20, 130, 34, 17);
  ctx.fillStyle = '#dcfce7';
  ctx.fill();
  ctx.strokeStyle = '#16a34a';
  ctx.lineWidth = 2;
  ctx.stroke();
  // Green person dot
  ctx.beginPath();
  ctx.arc(474, 34, 5, 0, Math.PI * 2);
  ctx.fillStyle = '#22c55e';
  ctx.fill();
  ctx.beginPath();
  ctx.arc(474, 44, 7, Math.PI, 0);
  ctx.fill();
  ctx.fillStyle = '#14532d';
  ctx.font = '800 16px "Segoe UI", system-ui, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText('PAIR 1', 490, 43);

  // Red power circle
  ctx.beginPath();
  ctx.arc(604, 37, 17, 0, Math.PI * 2);
  ctx.fillStyle = '#fff1f2';
  ctx.fill();
  ctx.strokeStyle = '#fda4af';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(604, 38, 7, -Math.PI * 0.3, Math.PI * 1.3);
  ctx.strokeStyle = '#ef4444';
  ctx.lineWidth = 2.2;
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(604, 28);
  ctx.lineTo(604, 36);
  ctx.stroke();

  // 2. Success Status Bar
  const sy = 80;
  drawRoundedRect(ctx, 14, sy, W - 28, 46, 23);
  const sucGrad = ctx.createLinearGradient(14, sy, W - 14, sy);
  sucGrad.addColorStop(0, '#ecfdf5');
  sucGrad.addColorStop(0.5, '#d1fae5');
  sucGrad.addColorStop(1, '#ecfdf5');
  ctx.fillStyle = sucGrad;
  ctx.fill();
  ctx.strokeStyle = '#10b981';
  ctx.lineWidth = 2;
  ctx.stroke();

  // Gold trophy
  ctx.fillStyle = '#eab308';
  ctx.beginPath();
  ctx.arc(64, sy + 20, 8, 0, Math.PI);
  ctx.lineTo(56, sy + 14);
  ctx.lineTo(72, sy + 14);
  ctx.closePath();
  ctx.fill();
  ctx.fillRect(62, sy + 26, 4, 6);
  ctx.fillRect(58, sy + 32, 12, 3);

  ctx.textAlign = 'left';
  ctx.fillStyle = '#064e3b';
  ctx.font = '800 18px "Segoe UI", system-ui, sans-serif';
  ctx.fillText('Success By TATKAL PRO APP -', 90, sy + 29);

  // Outlined PNR pill
  drawRoundedRect(ctx, 386, sy + 7, 202, 32, 16);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.strokeStyle = '#10b981';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.textAlign = 'center';
  ctx.fillStyle = '#047857';
  ctx.font = '800 17px "Segoe UI", system-ui, sans-serif';
  ctx.fillText(`PNR ${params.pnrMasked}`, 487, sy + 29);

  // 3. Summary Bar (sky-blue pill + diagonal right stripes)
  const jy = 138;
  drawRoundedRect(ctx, 14, jy, W - 28, 44, 22);
  const jGrad = ctx.createLinearGradient(14, jy, W - 14, jy);
  jGrad.addColorStop(0, '#f0f9ff');
  jGrad.addColorStop(0.85, '#e0f2fe');
  jGrad.addColorStop(1, '#dbeafe');
  ctx.fillStyle = jGrad;
  ctx.fill();
  ctx.strokeStyle = '#93c5fd';
  ctx.lineWidth = 2;
  ctx.stroke();

  // Blue train icon
  ctx.fillStyle = '#0284c7';
  drawRoundedRect(ctx, 34, jy + 11, 16, 20, 4);
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(37, jy + 14, 10, 6);

  const quotaDisplay = params.quota === 'GENERAL' ? 'GN' : params.quota;
  ctx.textAlign = 'left';
  ctx.fillStyle = '#0f172a';
  ctx.font = '800 19px "Segoe UI", system-ui, sans-serif';
  const sumText = `${params.fromCode}_${params.toCode} ${params.trainNo} ${params.travelClass}:${quotaDisplay}`;
  ctx.fillText(sumText, 64, jy + 29);
  const tw = ctx.measureText(sumText).width;
  ctx.fillStyle = '#0284c7';
  ctx.fillText(` ${params.journeyDate}`, 64 + tw, jy + 29);

  // 4. Row Two: White pills with colored borders & icons + chevrons
  const py = 194;
  const halfW = (W - 38) / 2;

  // Left: IRCTC ID pill
  drawRoundedRect(ctx, 14, py, halfW, 44, 22);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.strokeStyle = '#bfdbfe';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(38, py + 17, 5, 0, Math.PI * 2);
  ctx.fillStyle = '#0284c7';
  ctx.fill();
  ctx.beginPath();
  ctx.arc(38, py + 29, 8, Math.PI, 0);
  ctx.fill();
  ctx.textAlign = 'left';
  ctx.fillStyle = '#0f172a';
  ctx.font = '700 17px "Segoe UI", system-ui, sans-serif';
  ctx.fillText(params.userId, 58, py + 28);
  ctx.textAlign = 'right';
  ctx.fillStyle = '#475569';
  ctx.fillText('⌄', 14 + halfW - 18, py + 25);

  // Right: Payment Mode pill
  const px2 = 24 + halfW;
  drawRoundedRect(ctx, px2, py, halfW, 44, 22);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.strokeStyle = '#d8b4fe';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.fillStyle = '#7e22ce';
  drawRoundedRect(ctx, px2 + 16, py + 12, 16, 20, 3);
  ctx.fill();
  ctx.textAlign = 'left';
  ctx.fillStyle = '#0f172a';
  ctx.font = '700 17px "Segoe UI", system-ui, sans-serif';
  ctx.fillText(params.paymentMode, px2 + 44, py + 28);
  ctx.textAlign = 'right';
  ctx.fillStyle = '#475569';
  ctx.fillText('⌄', px2 + halfW - 18, py + 25);

  // 5. Row Three: Home IP | Quota | API
  const qy = 250;
  const thirdW = (W - 48) / 3;
  const rowThree = [
    { label: 'Home IP', border: '#7dd3fc', iconBg: '#0284c7' },
    { label: quotaDisplay, border: '#c4b5fd', iconBg: '#4f46e5' },
    { label: 'API', border: '#4ade80', iconBg: '#16a34a' },
  ];
  rowThree.forEach((p, idx) => {
    const px = 14 + idx * (thirdW + 10);
    drawRoundedRect(ctx, px, qy, thirdW, 42, 21);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.strokeStyle = p.border;
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.fillStyle = p.iconBg;
    ctx.beginPath();
    ctx.arc(px + 26, qy + 21, 9, 0, Math.PI * 2);
    ctx.fill();

    ctx.textAlign = 'left';
    ctx.fillStyle = '#0f172a';
    ctx.font = '800 17px "Segoe UI", system-ui, sans-serif';
    ctx.fillText(p.label, px + 44, qy + 27);
    ctx.textAlign = 'right';
    ctx.fillStyle = '#475569';
    ctx.fillText('⌄', px + thirdW - 16, qy + 24);
  });

  // 6. Bottom Run-Slot Bar (Blue-bordered BOOKED TIME | Green-bordered Fare/Booked)
  const by = 306;
  const leftW = 310;
  const rightW = W - 38 - leftW;

  drawRoundedRect(ctx, 14, by, leftW, 66, 18);
  ctx.fillStyle = '#f0f9ff';
  ctx.fill();
  ctx.strokeStyle = '#38bdf8';
  ctx.lineWidth = 2.2;
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(46, by + 33, 14, 0, Math.PI * 2);
  ctx.strokeStyle = '#0284c7';
  ctx.lineWidth = 2.2;
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(46, by + 25);
  ctx.lineTo(46, by + 33);
  ctx.lineTo(52, by + 36);
  ctx.stroke();

  ctx.textAlign = 'left';
  ctx.fillStyle = '#0369a1';
  ctx.font = '900 26px "Segoe UI", monospace';
  ctx.fillText(params.bookedTime, 74, by + 35);
  ctx.fillStyle = '#0f172a';
  ctx.font = '800 11px "Segoe UI", system-ui, sans-serif';
  ctx.fillText('BOOKED TIME', 74, by + 53);

  const rx = 24 + leftW;
  drawRoundedRect(ctx, rx, by, rightW, 66, 18);
  ctx.fillStyle = '#f0fdf4';
  ctx.fill();
  ctx.strokeStyle = '#22c55e';
  ctx.lineWidth = 2.2;
  ctx.stroke();

  [10, 15, 20, 25].forEach((bh, i) => {
    ctx.fillStyle = '#16a34a';
    ctx.fillRect(rx + 20 + i * 7, by + 46 - bh, 4, bh);
  });

  const avlNum = 12 + (parseInt(params.trainNo.slice(-2) || '15', 10) % 45);
  const secNum = 24 + (parseInt(params.bookedTime.slice(-2) || '10', 10) % 30);
  ctx.fillStyle = '#064e3b';
  ctx.font = '800 21px "Segoe UI", system-ui, sans-serif';
  ctx.fillText(`AVL-${avlNum}|${secNum} · BOOKED`, rx + 58, by + 40);

  ctx.restore();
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
                  <option value="UPI">UPI</option>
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
