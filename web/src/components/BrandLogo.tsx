export function BrandLogo({
  height = 30,
  variant = 'light',
}: {
  height?: number;
  variant?: 'light' | 'dark';
}) {
  const src =
    variant === 'dark'
      ? '/brand/tatkal-pro-logo-dark-text.svg'
      : '/brand/tatkal-pro-logo-light-text.svg';

  return (
    <img
      src={src}
      alt="TATKAL PRO"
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
