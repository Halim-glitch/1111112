import { useEffect, useState } from 'react';

export interface OwnerBrandingConfig {
  softwareName: string;
  logoUrl: string;
  accentPreset: 'indigo' | 'cyan' | 'emerald' | 'amber' | 'violet';
}

export const OWNER_BRANDING_STORAGE_KEY = 'tatkal_owner_branding_v1';

export function loadOwnerBranding(): OwnerBrandingConfig {
  try {
    const raw = localStorage.getItem(OWNER_BRANDING_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        softwareName: String(parsed?.softwareName || 'TATKAL PRO').trim() || 'TATKAL PRO',
        logoUrl: String(parsed?.logoUrl || '').trim(),
        accentPreset: parsed?.accentPreset || 'indigo',
      };
    }
  } catch {
    // ignore
  }
  return { softwareName: 'TATKAL PRO', logoUrl: '', accentPreset: 'indigo' };
}

export function BrandLogo({
  height = 30,
  variant = 'light',
}: {
  height?: number;
  variant?: 'light' | 'dark';
}) {
  const [branding, setBranding] = useState<OwnerBrandingConfig>(loadOwnerBranding);

  useEffect(() => {
    const sync = () => setBranding(loadOwnerBranding());
    window.addEventListener('tatkal-branding-updated', sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener('tatkal-branding-updated', sync);
      window.removeEventListener('storage', sync);
    };
  }, []);

  const defaultSrc =
    variant === 'dark'
      ? '/brand/tatkal-pro-logo-dark-text.svg'
      : '/brand/tatkal-pro-logo-light-text.svg';

  const src = branding.logoUrl || defaultSrc;

  return (
    <span className={`brand-logo-plate brand-logo-plate--${variant}`} title={branding.softwareName}>
      <img
        src={src}
        alt={branding.softwareName}
        style={{
          height,
          width: 'auto',
          maxWidth: '100%',
          display: 'block',
          objectFit: 'contain',
          position: 'relative',
          zIndex: 1,
        }}
      />
      {branding.logoUrl && (
        <span
          style={{
            marginLeft: 8,
            fontSize: Math.max(12, Math.round(height * 0.48)),
            fontWeight: 900,
            letterSpacing: '0.06em',
            color: variant === 'dark' ? '#0f172a' : '#ffffff',
            position: 'relative',
            zIndex: 1,
            whiteSpace: 'nowrap',
          }}
        >
          {branding.softwareName}
        </span>
      )}
    </span>
  );
}
