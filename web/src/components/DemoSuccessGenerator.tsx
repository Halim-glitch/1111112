import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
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
  fetchSystemSettings,
  listDemoSuccessImages,
  saveDemoSuccessImage,
  setDemoGeneratorRoles,
  updateSystemSetting,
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

const SOFTWARE_PAYMENT_MODES = ['PAYTMUPIQR', 'PHONEPEUPIQR', 'UPI'] as const;
type SoftwarePaymentMode = (typeof SOFTWARE_PAYMENT_MODES)[number];
type DemoEngineMode = 'WEB' | 'WEB 2' | 'WEB 3' | 'APP';

function generateRandomUserId(): string {
  const prefix = RANDOM_ID_PREFIXES[Math.floor(Math.random() * RANDOM_ID_PREFIXES.length)];
  const num = Math.floor(100 + Math.random() * 9000);
  return `${prefix}${num}`;
}

/** Fresh unique 10-digit PNR masked in exact 3+7X software format (e.g. 621XXXXXXX, 684XXXXXXX). */
function generateUniqueMaskedPnr(): string {
  const lead = String(Math.floor(100 + Math.random() * 899));
  return `${lead}XXXXXXX`;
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

function formatFareNumeric(raw: string): string {
  const cleaned = String(raw || '').replace(/[^\d.]/g, '');
  const n = parseFloat(cleaned);
  if (!Number.isFinite(n) || n <= 0) return '3893.6';
  return cleaned;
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

function drawSvgPath(
  ctx: CanvasRenderingContext2D,
  pathData: string,
  x: number,
  y: number,
  scale: number,
  fillStyle: string,
) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  ctx.fillStyle = fillStyle;
  ctx.fill(new Path2D(pathData));
  ctx.restore();
}

/**
 * Exact Path2D SVGs copied directly from ticket-panel.html & ticket-panel.js
 */
const SVG_TROPHY =
  'M12 2.2c-1.6 0-3 .9-3.7 2.2H6.2c-.7 0-1.2.6-1.1 1.3l.5 3.2c.3 1.7 1.5 3.1 3.1 3.7.4 1.1 1.2 2 2.3 2.4v2.2H8.5c-.4 0-.7.3-.7.7v1.1c0 .4.3.7.7.7h7c.4 0 .7-.3.7-.7v-1.1c0-.4-.3-.7-.7-.7H13v-2.2c1.1-.4 1.9-1.3 2.3-2.4 1.6-.6 2.8-2 3.1-3.7l.5-3.2c.1-.7-.4-1.3-1.1-1.3h-2.1C15 3.1 13.6 2.2 12 2.2zm-4.6 3.5h1.1c0 .5.1 1 .2 1.4H7.8l-.4-1.4zm9.2 0l-.4 1.4h-1.1c.1-.4.2-.9.2-1.4h1.3zM12 4c.9 0 1.7.5 2.1 1.3H9.9C10.3 4.5 11.1 4 12 4zm0 8.2c-1.3 0-2.4-.8-2.8-1.9h5.6c-.4 1.1-1.5 1.9-2.8 1.9z';
const SVG_TRAIN =
  'M12 2C8.13 2 5 3.79 5 7v9c0 1.66 1.34 3 3 3l-1 1.5V22h2.5l1.5-2h2l1.5 2H18v-1.5L17 19c1.66 0 3-1.34 3-3V7c0-3.21-3.13-5-8-5zM7.5 17c-.83 0-1.5-.67-1.5-1.5S6.67 14 7.5 14s1.5.67 1.5 1.5S8.33 17 7.5 17zm9 0c-.83 0-1.5-.67-1.5-1.5s.67-1.5 1.5-1.5 1.5.67 1.5 1.5-.67 1.5-1.5 1.5zM17 12H7V7h10v5z';
const SVG_USER =
  'M12 12a4 4 0 1 0-4-4 4 4 0 0 0 4 4zm0 2c-4.42 0-8 2.24-8 5v1h16v-1c0-2.76-3.58-5-8-5z';
const SVG_PAY_DOC =
  'M6 2a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8l-6-6H6Zm7 1.5L18.5 9H13V3.5ZM8 12h8v1.8H8V12Zm0 4h6v1.8H8V16Z';
const SVG_HOME = 'M12 3l9 8h-3v9h-5v-6H11v6H6v-9H3l9-8z';
const SVG_CLOUD =
  'M6.5 14A4.5 4.5 0 0 1 6.2 5.1 5.5 5.5 0 0 1 16.8 4.2 4 4 0 0 1 18.5 14H6.5z';

/**
 * Renders the exact TATKAL PRO Light-Theme Booking Success Card (matching ui_booking_success_light.png + ticket-panel.html icons):
 * - Zero "DEMO" watermark, badge, or label anywhere inside the image.
 * - Uses exact Amount (₹...) and Available Seats (AVL-XX) without any "BOOK" / "51 BOOK" suffix.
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
  pairNumber: 1 | 2;
  amountText: string;
  avlSeats: number;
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

  ctx.clearRect(0, 0, W, H);
  drawRoundedRect(ctx, 4, 4, W - 8, H - 8, 22);
  const outerGrad = ctx.createLinearGradient(0, 0, W, H);
  outerGrad.addColorStop(0, '#ec4899');
  outerGrad.addColorStop(0.5, '#f472b6');
  outerGrad.addColorStop(1, '#db2777');
  ctx.fillStyle = outerGrad;
  ctx.fill();
  ctx.lineWidth = 4;
  ctx.strokeStyle = '#f472b6';
  ctx.stroke();

  ctx.save();
  drawRoundedRect(ctx, 6, 6, W - 12, H - 12, 20);
  ctx.clip();

  // 1. Header Bar (Crisp White Card inside Pink Outer Shell)
  const headH = 56;
  drawRoundedRect(ctx, 14, 12, W - 28, headH, 12);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.strokeStyle = 'rgba(244, 114, 182, 0.55)';
  ctx.lineWidth = 1.5;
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

  // PAIR pill (1 or 2 person icons)
  drawRoundedRect(ctx, 448, 20, 130, 34, 17);
  ctx.fillStyle = '#dcfce7';
  ctx.fill();
  ctx.strokeStyle = '#16a34a';
  ctx.lineWidth = 2;
  ctx.stroke();
  if (params.pairNumber === 2) {
    drawSvgPath(ctx, SVG_USER, 456, 28, 0.72, '#86efac');
    drawSvgPath(ctx, SVG_USER, 470, 28, 0.72, '#22c55e');
  } else {
    drawSvgPath(ctx, SVG_USER, 464, 27, 0.85, '#22c55e');
  }
  ctx.fillStyle = '#14532d';
  ctx.font = '800 16px "Segoe UI", system-ui, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText(`PAIR ${params.pairNumber}`, 494, 43);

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

  // 2. Success Status Bar (Vivid Green Strip inside Pink Card)
  const sy = 80;
  drawRoundedRect(ctx, 14, sy, W - 28, 46, 23);
  const sucGrad = ctx.createLinearGradient(14, sy, W - 14, sy);
  sucGrad.addColorStop(0, '#16a34a');
  sucGrad.addColorStop(1, '#22c55e');
  ctx.fillStyle = sucGrad;
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  drawSvgPath(ctx, SVG_TROPHY, 34, sy + 11, 1.0, '#fde047');
  ctx.textAlign = 'left';
  ctx.fillStyle = '#ffffff';
  ctx.font = '800 18px "Segoe UI", system-ui, sans-serif';
  ctx.fillText('Success By TATKAL PRO', 72, sy + 29);

  // Outlined PNR pill (3 digits + 7 X's)
  drawRoundedRect(ctx, 382, sy + 7, 224, 32, 16);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.strokeStyle = '#bbf7d0';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.textAlign = 'center';
  ctx.fillStyle = '#047857';
  ctx.font = '800 17px "Segoe UI", system-ui, sans-serif';
  ctx.fillText(`PNR ${params.pnrMasked}`, 494, sy + 29);

  // 3. Summary Bar (sky-blue pill + diagonal stripes on right + exact Material Train SVG)
  const jy = 138;
  drawRoundedRect(ctx, 14, jy, W - 28, 44, 22);
  const jGrad = ctx.createLinearGradient(14, jy, W - 14, jy);
  jGrad.addColorStop(0, '#f0f9ff');
  jGrad.addColorStop(0.85, '#e0f2fe');
  jGrad.addColorStop(1, '#dbeafe');
  ctx.fillStyle = jGrad;
  ctx.fill();

  // Diagonal right stripes inside summary pill
  ctx.save();
  drawRoundedRect(ctx, 14, jy, W - 28, 44, 22);
  ctx.clip();
  ctx.strokeStyle = 'rgba(147, 197, 253, 0.35)';
  ctx.lineWidth = 5;
  for (let sx = W - 95; sx < W + 20; sx += 12) {
    ctx.beginPath();
    ctx.moveTo(sx, jy + 48);
    ctx.lineTo(sx + 26, jy - 4);
    ctx.stroke();
  }
  ctx.restore();

  drawRoundedRect(ctx, 14, jy, W - 28, 44, 22);
  ctx.strokeStyle = '#93c5fd';
  ctx.lineWidth = 2;
  ctx.stroke();

  drawSvgPath(ctx, SVG_TRAIN, 30, jy + 10, 1.0, '#1d4ed8');
  const quotaDisplay = params.quota === 'GENERAL' ? 'GN' : params.quota;
  ctx.textAlign = 'left';
  ctx.fillStyle = '#0f172a';
  ctx.font = '800 19px "Segoe UI", system-ui, sans-serif';
  const sumText = `${params.fromCode}_${params.toCode} ${params.trainNo} ${params.travelClass}:${quotaDisplay}`;
  ctx.fillText(sumText, 64, jy + 29);
  const tw = ctx.measureText(sumText).width;
  ctx.fillStyle = '#0284c7';
  ctx.fillText(` ${params.journeyDate}`, 64 + tw, jy + 29);

  // 4. Row Two: User ID & Payment Mode pills
  const py = 194;
  const halfW = (W - 38) / 2;

  drawRoundedRect(ctx, 14, py, halfW, 44, 22);
  const idGrad = ctx.createLinearGradient(14, py, 14 + halfW, py + 44);
  idGrad.addColorStop(0, '#f0f9ff');
  idGrad.addColorStop(1, '#e0f2fe');
  ctx.fillStyle = idGrad;
  ctx.fill();
  ctx.strokeStyle = '#7dd3fc';
  ctx.lineWidth = 2;
  ctx.stroke();
  drawSvgPath(ctx, SVG_USER, 30, py + 11, 0.92, '#0284c7');
  ctx.textAlign = 'left';
  ctx.fillStyle = '#0f172a';
  ctx.font = '800 17px "Segoe UI", system-ui, sans-serif';
  ctx.fillText(params.userId, 58, py + 28);
  ctx.textAlign = 'right';
  ctx.fillStyle = '#475569';
  ctx.fillText('⌄', 14 + halfW - 18, py + 25);

  const px2 = 24 + halfW;
  drawRoundedRect(ctx, px2, py, halfW, 44, 22);
  const payGrad = ctx.createLinearGradient(px2, py, px2 + halfW, py + 44);
  payGrad.addColorStop(0, '#faf5ff');
  payGrad.addColorStop(1, '#f3e8ff');
  ctx.fillStyle = payGrad;
  ctx.fill();
  ctx.strokeStyle = '#d8b4fe';
  ctx.lineWidth = 2;
  ctx.stroke();
  drawSvgPath(ctx, SVG_PAY_DOC, px2 + 16, py + 11, 0.92, '#7e22ce');
  ctx.textAlign = 'left';
  ctx.fillStyle = '#581c87';
  ctx.font = '800 16.5px "Segoe UI", system-ui, sans-serif';
  ctx.fillText(params.paymentMode, px2 + 44, py + 28);
  ctx.textAlign = 'right';
  ctx.fillStyle = '#6b21a8';
  ctx.fillText('⌄', px2 + halfW - 18, py + 25);

  // 5. Row Three: Home IP | Quota | API (colorful light-themed fills)
  const qy = 250;
  const thirdW = (W - 48) / 3;

  // Pill 1: Home IP
  const ipX = 14;
  drawRoundedRect(ctx, ipX, qy, thirdW, 42, 21);
  const ipGrad = ctx.createLinearGradient(ipX, qy, ipX + thirdW, qy + 42);
  ipGrad.addColorStop(0, '#ecfeff');
  ipGrad.addColorStop(1, '#cffafe');
  ctx.fillStyle = ipGrad;
  ctx.fill();
  ctx.strokeStyle = '#67e8f9';
  ctx.lineWidth = 2;
  ctx.stroke();
  drawSvgPath(ctx, SVG_HOME, ipX + 16, qy + 10, 0.92, '#0284c7');
  ctx.textAlign = 'left';
  ctx.fillStyle = '#155e75';
  ctx.font = '800 17px "Segoe UI", system-ui, sans-serif';
  ctx.fillText('Home IP', ipX + 44, qy + 27);
  ctx.textAlign = 'right';
  ctx.fillStyle = '#0e7490';
  ctx.fillText('⌄', ipX + thirdW - 16, qy + 24);

  // Pill 2: Quota (TQ / PT / TPI)
  const qtX = 14 + thirdW + 10;
  drawRoundedRect(ctx, qtX, qy, thirdW, 42, 21);
  const qtGrad = ctx.createLinearGradient(qtX, qy, qtX + thirdW, qy + 42);
  qtGrad.addColorStop(0, '#fefce8');
  qtGrad.addColorStop(1, '#fef3c7');
  ctx.fillStyle = qtGrad;
  ctx.fill();
  ctx.strokeStyle = '#fcd34d';
  ctx.lineWidth = 2;
  ctx.stroke();
  drawSvgPath(ctx, SVG_TRAIN, qtX + 16, qy + 10, 0.92, '#b45309');
  ctx.textAlign = 'left';
  ctx.fillStyle = '#78350f';
  ctx.font = '800 17px "Segoe UI", system-ui, sans-serif';
  ctx.fillText(quotaDisplay, qtX + 44, qy + 27);
  ctx.textAlign = 'right';
  ctx.fillStyle = '#92400e';
  ctx.fillText('⌄', qtX + thirdW - 16, qy + 24);

  // Pill 3: API (mint-green filled pill + green cloud)
  const apiX = 14 + 2 * (thirdW + 10);
  drawRoundedRect(ctx, apiX, qy, thirdW, 42, 21);
  const apiGrad = ctx.createLinearGradient(apiX, qy, apiX + thirdW, qy + 42);
  apiGrad.addColorStop(0, '#f0fdf4');
  apiGrad.addColorStop(1, '#dcfce7');
  ctx.fillStyle = apiGrad;
  ctx.fill();
  ctx.strokeStyle = '#86efac';
  ctx.lineWidth = 2;
  ctx.stroke();
  drawSvgPath(ctx, SVG_CLOUD, apiX + 14, qy + 8, 1.45, '#16a34a');
  ctx.textAlign = 'center';
  ctx.fillStyle = '#ffffff';
  ctx.font = '800 8px "Segoe UI", sans-serif';
  ctx.fillText('API', apiX + 31, qy + 25);
  ctx.textAlign = 'left';
  ctx.fillStyle = '#14532d';
  ctx.font = '800 17px "Segoe UI", system-ui, sans-serif';
  ctx.fillText('API', apiX + 52, qy + 27);
  ctx.textAlign = 'right';
  ctx.fillStyle = '#15803d';
  ctx.fillText('⌄', apiX + thirdW - 16, qy + 24);

  // 6. Bottom Run-Slot Bar (Rose Pink Footer matching SuccessCardView)
  const by = 306;
  const leftW = 304;

  drawRoundedRect(ctx, 14, by, W - 28, 66, 16);
  const footGrad = ctx.createLinearGradient(14, by, W - 14, by);
  footGrad.addColorStop(0, '#db2777');
  footGrad.addColorStop(1, '#ec4899');
  ctx.fillStyle = footGrad;
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.45)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(46, by + 33, 14, 0, Math.PI * 2);
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 2.2;
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(46, by + 25);
  ctx.lineTo(46, by + 33);
  ctx.lineTo(52, by + 36);
  ctx.stroke();

  ctx.textAlign = 'left';
  ctx.fillStyle = '#ffffff';
  ctx.font = '900 25px "Segoe UI", monospace';
  ctx.fillText(params.bookedTime, 74, by + 35);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
  ctx.font = '800 11px "Segoe UI", system-ui, sans-serif';
  ctx.fillText('BOOKED TIME', 74, by + 53);

  const rx = 24 + leftW;
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.38)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(rx - 5, by + 10);
  ctx.lineTo(rx - 5, by + 56);
  ctx.stroke();
  ctx.fill();
  ctx.strokeStyle = '#22c55e';
  ctx.lineWidth = 2.2;
  ctx.stroke();

  [10, 15, 20, 25].forEach((bh, i) => {
    ctx.fillStyle = '#16a34a';
    ctx.fillRect(rx + 20 + i * 7, by + 46 - bh, 4, bh);
  });

  ctx.textAlign = 'left';
  ctx.fillStyle = '#064e3b';
  ctx.font = '900 21px "Segoe UI", system-ui, sans-serif';
  ctx.fillText(`AVL-${params.avlSeats}|${params.amountText}`, rx + 58, by + 40);

  // Bottom accent strip under clock box
  ctx.fillStyle = '#0284c7';
  ctx.fillRect(14, H - 6, leftW, 4);

  ctx.restore();
  return canvas.toDataURL('image/png');
}

export function DemoSuccessGenerator({ role }: DemoSuccessGeneratorProps) {
  const [config, setConfig] = useState<DemoGeneratorConfig>({
    enabled: role === 'owner',
    roles: { admin: false, super_seller: false, seller: false },
  });
  const [web3Enabled, setWeb3Enabled] = useState(false);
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
  const [engineMode, setEngineMode] = useState<DemoEngineMode>('WEB 2');
  const [pairNumber, setPairNumber] = useState<1 | 2>(1);
  const [amountInput, setAmountInput] = useState('3893.6');
  const [avlInput, setAvlInput] = useState('72');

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
      const [cfg, settings] = await Promise.all([
        fetchDemoGeneratorConfig(),
        fetchSystemSettings().catch(() => []),
      ]);
      setConfig(cfg);
      const w3 = settings.find((s) => s.key === 'demo_generator_web3');
      setWeb3Enabled(Boolean(w3?.value));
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

  const handleToggleWeb3 = async (enabled: boolean) => {
    setSavingRoles(true);
    setError(null);
    try {
      await updateSystemSetting('demo_generator_web3', enabled);
      setWeb3Enabled(enabled);
      setNotice(`WEB 3 demo generation ${enabled ? 'enabled' : 'disabled'}.`);
    } catch (err) {
      setError((err as Error).message || 'Failed to update WEB 3 setting.');
    } finally {
      setSavingRoles(false);
    }
  };

  const engineBlockedReason = useMemo(() => {
    if (engineMode === 'APP') {
      return 'APP mode does not generate demo/success cards. Select WEB or WEB 2.';
    }
    if (engineMode === 'WEB 3' && !web3Enabled) {
      return 'WEB 3 demo generation is disabled by Owner. Select WEB or WEB 2.';
    }
    return null;
  }, [engineMode, web3Enabled]);

  const executeRenderAndSave = async (bookedTime: string) => {
    if (engineBlockedReason || engineMode === 'APP') {
      setError(engineBlockedReason || 'APP mode is blocked.');
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const fromCode = normalizeStationCode(fromStation);
      const toCode = normalizeStationCode(toStation);
      const cleanTrain = trainNo.trim() || '05077';
      const cleanUid = userId.trim() || generateRandomUserId();
      const pnrMasked = generateUniqueMaskedPnr();
      const resolvedPayMode =
        paymentMode === 'AUTO'
          ? SOFTWARE_PAYMENT_MODES[Math.floor(Math.random() * SOFTWARE_PAYMENT_MODES.length)]
          : paymentMode;
      const avlSeats = Math.max(1, Math.min(999, parseInt(avlInput, 10) || 72));
      const amountText = formatFareNumeric(amountInput);

      const dataUrl = renderSuccessCardDataUrl({
        fromCode,
        toCode,
        trainNo: cleanTrain,
        travelClass,
        quota,
        journeyDate: journeyDate.trim() || defaultJourneyDateStr(),
        userId: cleanUid,
        paymentMode: resolvedPayMode,
        pairNumber,
        amountText,
        avlSeats,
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
      setNotice(`Generated ${fromCode}_${toCode} (${cleanTrain}) · PNR ${pnrMasked} at ${bookedTime}.`);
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
    if (engineBlockedReason) {
      setError(engineBlockedReason);
      return;
    }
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
            <h2 style={{ margin: 0, fontSize: 15.5, fontWeight: 700 }}>Demo Images — Role &amp; Engine Access (Owner Only)</h2>
          </div>
          <p style={{ margin: '0 0 12px', fontSize: 12.5, color: 'var(--text-secondary)' }}>
            Deny-by-default: unchecked roles have the tab hidden and backend RPCs blocked. APP mode is always disabled for demo generation.
          </p>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center' }}>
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
                    border: `1px solid ${checked ? '#38bdf8' : '#cbd5e1'}`,
                    background: checked ? '#eff6ff' : '#f8fafc',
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
            <label
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 8,
                padding: '8px 14px',
                borderRadius: 10,
                border: `1px solid ${web3Enabled ? '#c084fc' : '#cbd5e1'}`,
                background: web3Enabled ? '#f5f3ff' : '#f8fafc',
                fontSize: 13,
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              <input
                type="checkbox"
                checked={web3Enabled}
                disabled={savingRoles}
                onChange={(e) => void handleToggleWeb3(e.target.checked)}
              />
              Allow WEB 3: {web3Enabled ? 'Enabled' : 'Disabled'}
            </label>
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
                <label style={{ display: 'block', fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 4 }}>Amount (Fare)</label>
                <input
                  className="input-field mono"
                  type="text"
                  required
                  value={amountInput}
                  onChange={(e) => setAmountInput(e.target.value)}
                  placeholder="3893.6"
                />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 4 }}>Available Seats (AVL)</label>
                <input
                  className="input-field mono"
                  type="number"
                  min={1}
                  max={999}
                  required
                  value={avlInput}
                  onChange={(e) => setAvlInput(e.target.value)}
                  placeholder="72"
                />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 4 }}>Pair</label>
                <select className="input-field" value={pairNumber} onChange={(e) => setPairNumber(Number(e.target.value) as 1 | 2)}>
                  <option value={1}>PAIR 1</option>
                  <option value={2}>PAIR 2</option>
                </select>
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
                  <option value="AUTO">Auto (PAYTMUPIQR / PHONEPEUPIQR / UPI)</option>
                  <option value="PAYTMUPIQR">PAYTMUPIQR</option>
                  <option value="PHONEPEUPIQR">PHONEPEUPIQR</option>
                  <option value="UPI">UPI</option>
                </select>
              </div>
              <div>
                <label style={{ display: 'block', fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 4 }}>Engine Mode</label>
                <select className="input-field" value={engineMode} onChange={(e) => setEngineMode(e.target.value as DemoEngineMode)}>
                  <option value="WEB">WEB</option>
                  <option value="WEB 2">WEB 2</option>
                  {web3Enabled && <option value="WEB 3">WEB 3</option>}
                  <option value="APP">APP (Blocked)</option>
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

              {engineBlockedReason && (
                <div
                  className="pill pill-danger"
                  style={{ gridColumn: '1 / -1', padding: '10px 14px', borderRadius: 10, display: 'flex', alignItems: 'center', gap: 8 }}
                >
                  <AlertTriangle size={15} />
                  {engineBlockedReason}
                </div>
              )}

              <div style={{ gridColumn: '1 / -1', display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 12, marginTop: 4 }}>
                <button type="submit" className="btn btn-primary" disabled={busy || timerLeft !== null || Boolean(engineBlockedReason)}>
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
                        border: `1.5px solid ${checked ? '#2563eb' : '#e2e8f0'}`,
                        background: '#ffffff',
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
                          ID: <strong style={{ color: '#0f172a' }}>{item.irctc_user_id}</strong> • {item.pnr_masked}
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
