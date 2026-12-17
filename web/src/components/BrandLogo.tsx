export function BrandLogo({
  height = 30,
  variant = 'light',
}: {
  height?: number;
  variant?: 'light' | 'dark';
}) {
  const src =
    variant === 'dark'
      ? '/brand/speed-pro-logo-dark-text.svg'
      : '/brand/speed-pro-logo-light-text.svg';

  return (
    <img
      src={src}
      alt="SPEED PRO"
      style={{
        height,
        width: 'auto',
        maxWidth: '100%',
        display: 'block',
        objectFit: 'contain',
      }}
    />
  );
}
