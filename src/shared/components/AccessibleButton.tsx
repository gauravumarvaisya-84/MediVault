import React from 'react';

interface AccessibleButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  label: string;
  icon?: React.ReactNode;
  variant?: 'default' | 'primary' | 'active';
}

/**
 * Accessible button that always pairs icons with visible text labels
 * and preserves a comfortable 46px+ touch target.
 */
export function AccessibleButton({
  label,
  icon,
  variant = 'default',
  className = '',
  type = 'button',
  ...rest
}: AccessibleButtonProps) {
  const variantClass =
    variant === 'primary'
      ? 'mv-btn mv-btn-primary'
      : variant === 'active'
        ? 'mv-btn mv-btn-active'
        : 'mv-btn';

  return (
    <button type={type} className={`${variantClass} ${className}`.trim()} {...rest}>
      {icon ? <span aria-hidden="true">{icon}</span> : null}
      <span>{label}</span>
    </button>
  );
}
