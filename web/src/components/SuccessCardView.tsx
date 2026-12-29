import type { SuccessCardSettings, SuccessCardThemeId } from '../lib/types';

export interface SuccessThemePreset {
  id: SuccessCardThemeId;
  name: string;
  outerBg: string;
  borderColor: string;
  swooshColor: string;
  headerBg: string;
  successStripBg: string;
  footerBg: string;
}

export const SUCCESS_THEME_PRESETS: SuccessThemePreset[] = [
  {
    id: 'electric-blue',
    name: 'Electric Blue',
    outerBg: 'linear-gradient(145deg, #0ea5e9 0%, #38bdf8 45%, #0284c7 100%)',
    borderColor: '#38bdf8',
    swooshColor: 'rgba(255, 255, 255, 0.34)',
    headerBg: '#ffffff',
    successStripBg: 'linear-gradient(90deg, #16a34a 0%, #22c55e 100%)',
    footerBg: 'linear-gradient(90deg, #0284c7 0%, #0ea5e9 100%)',
  },
  {
    id: 'midnight-gold',
    name: 'Midnight Gold',
    outerBg: 'linear-gradient(145deg, #0f172a 0%, #1e293b 60%, #b45309 100%)',
    borderColor: '#f59e0b',
    swooshColor: 'rgba(251, 191, 36, 0.32)',
    headerBg: '#fefce8',
    successStripBg: 'linear-gradient(90deg, #16a34a 0%, #22c55e 100%)',
    footerBg: 'linear-gradient(90deg, #0f172a 0%, #b45309 100%)',
  },
  {
    id: 'rose-pink',
    name: 'Rose Pink',
    outerBg: 'linear-gradient(145deg, #ec4899 0%, #f472b6 50%, #db2777 100%)',
    borderColor: '#f472b6',
    swooshColor: 'rgba(255, 255, 255, 0.36)',
    headerBg: '#ffffff',
    successStripBg: 'linear-gradient(90deg, #16a34a 0%, #22c55e 100%)',
    footerBg: 'linear-gradient(90deg, #db2777 0%, #ec4899 100%)',
  },
  {
    id: 'fresh-green',
    name: 'Fresh Green',
    outerBg: 'linear-gradient(145deg, #16a34a 0%, #84cc16 50%, #15803d 100%)',
    borderColor: '#4ade80',
    swooshColor: 'rgba(255, 255, 255, 0.34)',
    headerBg: '#ffffff',
    successStripBg: 'linear-gradient(90deg, #16a34a 0%, #22c55e 100%)',
    footerBg: 'linear-gradient(90deg, #15803d 0%, #16a34a 100%)',
  },
  {
    id: 'neon-violet',
    name: 'Neon Violet',
    outerBg: 'linear-gradient(145deg, #4c1d95 0%, #7c3aed 50%, #6d28d9 100%)',
    borderColor: '#a78bfa',
    swooshColor: 'rgba(255, 255, 255, 0.32)',
    headerBg: '#ffffff',
    successStripBg: 'linear-gradient(90deg, #16a34a 0%, #22c55e 100%)',
    footerBg: 'linear-gradient(90deg, #4c1d95 0%, #6d28d9 100%)',
  },
  {
    id: 'sunset-orange',
    name: 'Sunset Orange',
    outerBg: 'linear-gradient(145deg, #ea580c 0%, #f59e0b 52%, #d97706 100%)',
    borderColor: '#fb923c',
    swooshColor: 'rgba(255, 255, 255, 0.34)',
    headerBg: '#ffffff',
    successStripBg: 'linear-gradient(90deg, #16a34a 0%, #22c55e 100%)',
    footerBg: 'linear-gradient(90deg, #c2410c 0%, #ea580c 100%)',
  },
  {
    id: 'ocean-teal',
    name: 'Ocean Teal',
    outerBg: 'linear-gradient(145deg, #0f766e 0%, #06b6d4 52%, #0e7490 100%)',
    borderColor: '#2dd4bf',
    swooshColor: 'rgba(255, 255, 255, 0.32)',
    headerBg: '#ffffff',
    successStripBg: 'linear-gradient(90deg, #16a34a 0%, #22c55e 100%)',
    footerBg: 'linear-gradient(90deg, #0f766e 0%, #0891b2 100%)',
  },
  {
    id: 'soft-lavender',
    name: 'Soft Lavender',
    outerBg: 'linear-gradient(145deg, #9333ea 0%, #c084fc 52%, #a855f7 100%)',
    borderColor: '#c084fc',
    swooshColor: 'rgba(255, 255, 255, 0.34)',
    headerBg: '#ffffff',
    successStripBg: 'linear-gradient(90deg, #16a34a 0%, #22c55e 100%)',
    footerBg: 'linear-gradient(90deg, #7e22ce 0%, #a855f7 100%)',
  },
  {
    id: 'sky-blue',
    name: 'Sky Blue',
    outerBg: 'linear-gradient(145deg, #2563eb 0%, #60a5fa 52%, #0284c7 100%)',
    borderColor: '#60a5fa',
    swooshColor: 'rgba(255, 255, 255, 0.36)',
    headerBg: '#ffffff',
    successStripBg: 'linear-gradient(90deg, #16a34a 0%, #22c55e 100%)',
    footerBg: 'linear-gradient(90deg, #1d4ed8 0%, #2563eb 100%)',
  },
  {
    id: 'mint-aqua',
    name: 'Mint Aqua',
    outerBg: 'linear-gradient(145deg, #059669 0%, #2dd4bf 52%, #10b981 100%)',
    borderColor: '#34d399',
    swooshColor: 'rgba(255, 255, 255, 0.34)',
    headerBg: '#ffffff',
    successStripBg: 'linear-gradient(90deg, #16a34a 0%, #22c55e 100%)',
    footerBg: 'linear-gradient(90deg, #047857 0%, #0d9488 100%)',
  },
];

export const DEFAULT_SUCCESS_CARD_SETTINGS: SuccessCardSettings = {
  themeMode: 'fixed',
  fixedThemeId: 'rose-pink',
  selectedThemeIds: ['rose-pink'],
  cardWidth: 340,
  padding: 7,
  fontSize: 12,
  borderRadius: 14,
  shadowStrength: 18,
  headerBg: '',
  successStripBg: '',
  footerBg: '',
  autoHideUserId: true,
  hiddenUserIdLabel: 'XXXXXX',
  showHiddenUserIdRow: true,
  maskPnr: true,
  showRouteRow: true,
  showPaymentRow: true,
  showTagsRow: true,
  showFooterRow: true,
  animationEnabled: true,
  notificationDurationSec: 8,
};

export function getSuccessThemePreset(themeId: SuccessCardThemeId): SuccessThemePreset {
  return SUCCESS_THEME_PRESETS.find((t) => t.id === themeId) || SUCCESS_THEME_PRESETS[0];
}

export function maskPnrValue(pnr: string, mask: boolean): string {
  const digits = String(pnr || '').replace(/[^0-9A-Za-z]/g, '');
  if (!digits) return '';
  if (!mask) return digits;
  if (digits.length <= 3) return digits;
  return `${digits.slice(0, 3)}${'X'.repeat(digits.length - 3)}`;
}

export interface SuccessCardData {
  routeCode: string;
  pairLabel?: string;
  trainNo?: string;
  travelClass?: string;
  quota?: string;
  journeyDate?: string;
  pnr?: string;
  userId?: string;
  isConfirmedSuccess?: boolean;
  paymentLabel?: string;
  ipLabel?: string;
  engineLabel?: string;
  bookedTime?: string;
  availabilityText?: string;
  isDemo?: boolean;
}

interface SuccessCardViewProps {
  data: SuccessCardData;
  themeId: SuccessCardThemeId;
  settings: SuccessCardSettings;
  onClose?: () => void;
}

function TrainIcon({ color = '#1d4ed8', size = 13 }: { color?: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true" style={{ flexShrink: 0 }}>
      <path
        fill={color}
        d="M12 2C8.13 2 5 3.79 5 7v9c0 1.66 1.34 3 3 3l-1 1.5V22h2.5l1.5-2h2l1.5 2H18v-1.5L17 19c1.66 0 3-1.34 3-3V7c0-3.21-3.13-5-8-5zM7.5 17c-.83 0-1.5-.67-1.5-1.5S6.67 14 7.5 14s1.5.67 1.5 1.5S8.33 17 7.5 17zm9 0c-.83 0-1.5-.67-1.5-1.5s.67-1.5 1.5-1.5 1.5.67 1.5 1.5-.67 1.5-1.5 1.5zM17 12H7V7h10v5z"
      />
    </svg>
  );
}

function UserIcon({ color = '#0284c7', size = 12 }: { color?: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true" style={{ flexShrink: 0 }}>
      <path fill={color} d="M12 12a4 4 0 1 0-4-4 4 4 0 0 0 4 4zm0 2c-4.42 0-8 2.24-8 5v1h16v-1c0-2.76-3.58-5-8-5z" />
    </svg>
  );
}

function DocIcon({ color = '#9333ea', size = 12 }: { color?: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true" style={{ flexShrink: 0 }}>
      <path fill={color} d="M6 2a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8l-6-6H6Zm7 1.5L18.5 9H13V3.5ZM8 12h8v1.8H8V12Zm0 4h6v1.8H8V16Z" />
    </svg>
  );
}

function HomeIcon({ color = '#0f172a', size = 12 }: { color?: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true" style={{ flexShrink: 0 }}>
      <path fill={color} d="M12 3l9 8h-3v9h-5v-6H11v6H6v-9H3l9-8z" />
    </svg>
  );
}

function ApiCloudIcon({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={Math.round(size * 0.78)} viewBox="0 0 24 18" fill="none" aria-hidden="true" style={{ flexShrink: 0 }}>
      <path fill="#16a34a" d="M6.5 15A4.5 4.5 0 0 1 6.2 6.1 5.5 5.5 0 0 1 16.8 5.2 4 4 0 0 1 18.5 15H6.5z" />
      <text x="12" y="12.2" textAnchor="middle" fill="#ffffff" fontSize="5.8" fontWeight="900" fontFamily="Segoe UI, sans-serif">
        API
      </text>
    </svg>
  );
}

function ClockIcon({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true" style={{ flexShrink: 0 }}>
      <circle cx="12" cy="12" r="9" stroke="#ffffff" strokeWidth="2.1" />
      <path d="M12 7v5l3.2 2" stroke="#ffffff" strokeWidth="2.1" strokeLinecap="round" />
    </svg>
  );
}

function SignalBarsIcon({ size = 15 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true" style={{ flexShrink: 0 }}>
      <rect x="2.5" y="15" width="3.5" height="6" rx="0.8" fill="#ffffff" />
      <rect x="8" y="11.5" width="3.5" height="9.5" rx="0.8" fill="#ffffff" />
      <rect x="13.5" y="7.5" width="3.5" height="13.5" rx="0.8" fill="#ffffff" />
      <rect x="19" y="3.5" width="3.5" height="17.5" rx="0.8" fill="#ffffff" />
    </svg>
  );
}

export function SuccessCardView({ data, themeId, settings, onClose }: SuccessCardViewProps) {
  const preset = getSuccessThemePreset(themeId);
  const headerPillBg = settings.headerBg.trim() || preset.headerBg;
  const stripStyle = settings.successStripBg.trim() || preset.successStripBg;
  const footerStyle = settings.footerBg.trim() || preset.footerBg;

  const pnrText = data.pnr ? maskPnrValue(data.pnr, settings.maskPnr) : '';
  const showUserBlock =
    Boolean(data.userId) || (Boolean(data.isConfirmedSuccess) && settings.autoHideUserId && settings.showHiddenUserIdRow);
  const displayedUserText =
    data.isConfirmedSuccess && settings.autoHideUserId
      ? settings.hiddenUserIdLabel || '✕ ID hidden'
      : data.userId || '';

  const routeSummary = [
    data.routeCode,
    data.trainNo,
    data.travelClass && data.quota ? `${data.travelClass}:${data.quota}` : data.travelClass || data.quota,
    data.journeyDate,
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div
      style={{
        width: '100%',
        maxWidth: settings.cardWidth,
        borderRadius: settings.borderRadius,
        border: `2px solid ${preset.borderColor}`,
        background: preset.outerBg,
        padding: settings.padding,
        paddingTop: settings.padding + 16,
        fontSize: settings.fontSize,
        boxShadow: `0 10px ${Math.max(8, settings.shadowStrength)}px rgba(2, 6, 23, 0.28)`,
        position: 'relative',
        overflow: 'hidden',
        transition: settings.animationEnabled ? 'transform 180ms ease, opacity 180ms ease' : 'none',
        color: '#0f172a',
      }}
    >
      {/* Top layered curved swoosh waves (never behind text) */}
      <svg
        aria-hidden="true"
        viewBox="0 0 340 44"
        preserveAspectRatio="none"
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          width: '100%',
          height: 44,
          pointerEvents: 'none',
          zIndex: 1,
        }}
      >
        <path d="M0 16 C 95 2, 220 34, 340 6 L 340 0 L 0 0 Z" fill={preset.swooshColor} />
        <path d="M0 28 C 120 10, 240 42, 340 18 L 340 0 L 0 0 Z" fill="rgba(255,255,255,0.14)" />
      </svg>

      {/* Gold Crown overlapping top center of white header pill */}
      <div
        aria-hidden="true"
        style={{
          position: 'relative',
          display: 'flex',
          justifyContent: 'center',
          marginBottom: -9,
          marginTop: -12,
          zIndex: 4,
        }}
      >
        <svg width="30" height="19" viewBox="0 0 30 19" fill="none">
          <path
            d="M3 16L1 4.5L8.5 9.5L15 2L21.5 9.5L29 4.5L27 16H3Z"
            fill="url(#crownGradExact)"
            stroke="#b45309"
            strokeWidth="1.2"
          />
          <defs>
            <linearGradient id="crownGradExact" x1="1" y1="2" x2="29" y2="16" gradientUnits="userSpaceOnUse">
              <stop stopColor="#fef08a" />
              <stop offset="0.55" stopColor="#fbbf24" />
              <stop offset="1" stopColor="#d97706" />
            </linearGradient>
          </defs>
        </svg>
      </div>

      <div style={{ position: 'relative', zIndex: 2, display: 'flex', flexDirection: 'column', gap: 5 }}>
        {/* 1. White Header Pill: Train Icon + BDTS_LAU | TATKAL PRO | PAIR 1 */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 6,
            padding: '5px 8px',
            borderRadius: Math.max(7, settings.borderRadius - 5),
            background: headerPillBg,
            color: '#0f172a',
            boxShadow: '0 2px 6px rgba(15, 23, 42, 0.14)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 5, minWidth: 0 }}>
            <span
              style={{
                width: 17,
                height: 17,
                borderRadius: 4,
                background: '#0284c7',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0,
              }}
            >
              <TrainIcon color="#ffffff" size={11} />
            </span>
            <span style={{ fontWeight: 900, fontSize: settings.fontSize, letterSpacing: '0.01em', whiteSpace: 'nowrap' }}>
              {data.routeCode}
            </span>
          </div>

          <span style={{ fontWeight: 900, fontSize: settings.fontSize + 1, letterSpacing: '0.03em', whiteSpace: 'nowrap' }}>
            TATKAL PRO
          </span>

          <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
            {data.pairLabel && (
              <span
                style={{
                  fontSize: Math.max(10, settings.fontSize - 1),
                  fontWeight: 800,
                  padding: '1px 6px',
                  borderRadius: 5,
                  border: '1.5px solid #334155',
                  color: '#0f172a',
                  background: '#ffffff',
                  whiteSpace: 'nowrap',
                }}
              >
                {data.pairLabel}
              </span>
            )}
            {onClose && (
              <button
                type="button"
                onClick={onClose}
                aria-label="Close notification"
                style={{
                  border: 'none',
                  background: '#ef4444',
                  color: '#fff',
                  width: 17,
                  height: 17,
                  borderRadius: 999,
                  fontSize: 11,
                  fontWeight: 900,
                  cursor: 'pointer',
                  lineHeight: 1,
                }}
              >
                ×
              </button>
            )}
          </div>
        </div>

        {/* 2. Solid Green Success Strip + White Check Circle + Masked PNR */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
            padding: '5px 9px',
            borderRadius: 999,
            background: stripStyle,
            color: '#ffffff',
            fontWeight: 800,
            boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.28)',
          }}
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, minWidth: 0, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
            <span
              style={{
                width: 16,
                height: 16,
                borderRadius: 999,
                background: '#ffffff',
                color: '#16a34a',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontSize: 11,
                fontWeight: 900,
                flexShrink: 0,
              }}
            >
              ✓
            </span>
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>Success By TATKAL PRO</span>
          </span>
          {pnrText && (
            <span style={{ fontFamily: 'monospace', fontWeight: 900, fontSize: settings.fontSize - 0.5, whiteSpace: 'nowrap' }}>
              PNR {pnrText}
            </span>
          )}
        </div>

        {/* 3. Accent-Filled Route Summary Row (Train Details + Train Number Chip) */}
        {settings.showRouteRow && routeSummary && (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 7,
              padding: '5px 9px',
              borderRadius: Math.max(7, settings.borderRadius - 5),
              background: 'linear-gradient(135deg, #eff6ff 0%, #dbeafe 100%)',
              border: '1px solid #93c5fd',
              color: '#0f172a',
              fontWeight: 800,
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
            }}
          >
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, minWidth: 0, overflow: 'hidden' }}>
              <TrainIcon color="#1d4ed8" size={14} />
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {data.routeCode} {data.travelClass || ''}{data.quota ? `:${data.quota}` : ''} {data.journeyDate || ''}
              </span>
            </span>
            {data.trainNo && (
              <span
                style={{
                  background: '#1d4ed8',
                  color: '#ffffff',
                  borderRadius: 6,
                  padding: '1px 7px',
                  fontSize: Math.max(10, settings.fontSize - 1.5),
                  fontWeight: 900,
                  flexShrink: 0,
                }}
              >
                {data.trainNo}
              </span>
            )}
          </div>
        )}

        {/* 4. Color-Tinted Split Row: User ID Badge | PhonePe / Payment Chip */}
        {settings.showPaymentRow && (showUserBlock || data.paymentLabel) && (
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: showUserBlock && data.paymentLabel ? '1fr 1fr' : '1fr',
              gap: 6,
              color: '#0f172a',
            }}
          >
            {showUserBlock && (
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 6,
                  padding: '4px 8px',
                  borderRadius: Math.max(7, settings.borderRadius - 5),
                  background: 'linear-gradient(135deg, #f0f9ff 0%, #e0f2fe 100%)',
                  border: '1px solid #7dd3fc',
                  fontWeight: 800,
                  color: data.isConfirmedSuccess && settings.autoHideUserId ? '#dc2626' : '#0f172a',
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                }}
              >
                <UserIcon color="#0284c7" size={13} />
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{displayedUserText}</span>
              </div>
            )}
            {data.paymentLabel && (
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 6,
                  padding: '4px 8px',
                  borderRadius: Math.max(7, settings.borderRadius - 5),
                  background: 'linear-gradient(135deg, #faf5ff 0%, #f3e8ff 100%)',
                  border: '1px solid #d8b4fe',
                  fontWeight: 800,
                  color: '#581c87',
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                }}
              >
                <DocIcon color="#7e22ce" size={13} />
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{data.paymentLabel}</span>
              </div>
            )}
          </div>
        )}

        {/* 5. Multi-Color Tag Strip: Home IP | TQ/TPI | API */}
        {settings.showTagsRow && (data.ipLabel || data.quota || data.engineLabel) && (
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: '1fr 1fr 1fr',
              gap: 6,
              color: '#0f172a',
              fontWeight: 800,
              fontSize: Math.max(10, settings.fontSize - 1),
            }}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 5,
                padding: '4px 6px',
                borderRadius: Math.max(7, settings.borderRadius - 5),
                background: 'linear-gradient(135deg, #ecfeff 0%, #cffafe 100%)',
                border: '1px solid #67e8f9',
                color: '#155e75',
              }}
            >
              <HomeIcon color="#0284c7" size={12} />
              <span>{data.ipLabel || 'Home IP'}</span>
            </div>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 5,
                padding: '4px 6px',
                borderRadius: Math.max(7, settings.borderRadius - 5),
                background: 'linear-gradient(135deg, #fefce8 0%, #fef3c7 100%)',
                border: '1px solid #fcd34d',
                color: '#78350f',
              }}
            >
              <TrainIcon color="#b45309" size={12} />
              <span>{data.quota || 'PT'}</span>
            </div>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 5,
                padding: '4px 6px',
                borderRadius: Math.max(7, settings.borderRadius - 5),
                background: 'linear-gradient(135deg, #f0fdf4 0%, #dcfce7 100%)',
                border: '1px solid #86efac',
                color: '#14532d',
              }}
            >
              <ApiCloudIcon size={17} />
              <span>{data.engineLabel || 'API'}</span>
            </div>
          </div>
        )}

        {/* 6. Theme-Colored Split Footer: Clock + BOOKED TIME | Signal + AVL */}
        {settings.showFooterRow && (data.bookedTime || data.availabilityText) && (
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: '1fr 1.15fr',
              alignItems: 'center',
              borderRadius: Math.max(7, settings.borderRadius - 5),
              background: footerStyle,
              color: '#ffffff',
              overflow: 'hidden',
              boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.22)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 7, padding: '5px 9px' }}>
              <ClockIcon size={17} />
              <div style={{ display: 'flex', flexDirection: 'column', lineHeight: 1.05 }}>
                <span style={{ fontFamily: 'monospace', fontWeight: 900, fontSize: settings.fontSize + 2 }}>
                  {data.bookedTime || ''}
                </span>
                <span style={{ fontSize: 8, fontWeight: 800, letterSpacing: '0.06em', opacity: 0.9 }}>
                  BOOKED TIME
                </span>
              </div>
            </div>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 6,
                padding: '7px 9px',
                borderLeft: '1px solid rgba(255,255,255,0.34)',
                fontFamily: 'monospace',
                fontWeight: 900,
                fontSize: settings.fontSize + 1,
                whiteSpace: 'nowrap',
              }}
            >
              <SignalBarsIcon size={14} />
              <span>{data.availabilityText || ''}</span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
