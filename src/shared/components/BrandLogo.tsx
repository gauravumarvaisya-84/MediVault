interface BrandLogoProps {
  size?: number;
  alt: string;
}

/**
 * Renders the color-updated MediVault stethoscope emblem (/assets/medivault-emblem.png).
 */
export function BrandLogo({ size = 44, alt }: BrandLogoProps) {
  return (
    <img
      src="/assets/medivault-emblem.png"
      alt={alt}
      width={size}
      height={size}
      style={{
        width: size,
        height: size,
        borderRadius: Math.round(size * 0.25),
        objectFit: 'cover',
        display: 'block',
        flexShrink: 0,
      }}
    />
  );
}
