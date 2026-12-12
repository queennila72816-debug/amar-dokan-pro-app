import React, { useId } from 'react';
import { Clock, Landmark, Layers, Wallet } from 'lucide-react';
import { PaymentMethod } from '../../types';

interface BrandLogoProps {
  selected?: boolean;
  className?: string;
  size?: number;
}

/**
 * Official bKash origami bird emblem (magenta #E2136E / #B50B53).
 * Renders inside a crisp white rounded backing tile when selected on green
 * buttons so the official brand colors retain high visual contrast.
 */
export const BkashBrandLogo: React.FC<BrandLogoProps> = ({
  selected = false,
  className = '',
  size,
}) => {
  const dim = size ? `${size}px` : selected ? '16px' : '18px';
  const tileDim = size ? `${Math.max(18, size + 2)}px` : '20px';
  const iconSvg = (
    <svg
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      style={{ width: dim, height: dim }}
      className="shrink-0"
    >
      {/* Upper wing facet */}
      <path d="M27.5 11L44 27.5L31.5 34.5L22 20.5L27.5 11Z" fill="#C40C5B" />
      {/* Tail left wedge */}
      <path d="M12 24.5L25.5 29.5L21 40.5L12 24.5Z" fill="#9E0848" />
      {/* Primary body / chest origami facet */}
      <path d="M22 20.5L44 27.5L28.5 53L21 40.5L22 20.5Z" fill="#E2136E" />
      {/* Forward neck & head */}
      <path d="M44 27.5L53 24.5L46.5 35.5L38 39L44 27.5Z" fill="#F02B80" />
      {/* Beak tip */}
      <path d="M53 24.5L58 27L46.5 35.5L53 24.5Z" fill="#B50B53" />
      {/* Lower tail fold */}
      <path d="M21 40.5L28.5 53L16 49.5L21 40.5Z" fill="#C40C5B" />
    </svg>
  );

  if (selected) {
    return (
      <span
        style={{ width: tileDim, height: tileDim }}
        className={`inline-flex items-center justify-center rounded-[5px] bg-white shadow-2xs shrink-0 ${className}`}
      >
        {iconSvg}
      </span>
    );
  }

  return (
    <span
      style={{ width: dim, height: dim }}
      className={`inline-flex items-center justify-center shrink-0 ${className}`}
    >
      {iconSvg}
    </span>
  );
};

/**
 * Official Nagad circular flame/orbit emblem (orange-red #F7941D -> #ED1C24).
 * Renders inside a crisp white rounded backing tile when selected on green
 * buttons to preserve brand fidelity and contrast.
 */
export const NagadBrandLogo: React.FC<BrandLogoProps> = ({
  selected = false,
  className = '',
  size,
}) => {
  const rawId = useId().replace(/:/g, '');
  const gradMainId = `nagad-grad-${rawId}`;
  const gradAccentId = `nagad-accent-${rawId}`;
  const dim = size ? `${size}px` : selected ? '16px' : '18px';
  const tileDim = size ? `${Math.max(18, size + 2)}px` : '20px';

  const iconSvg = (
    <svg
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      style={{ width: dim, height: dim }}
      className="shrink-0"
    >
      <defs>
        <linearGradient id={gradMainId} x1="10" y1="10" x2="54" y2="54" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#F7941D" />
          <stop offset="55%" stopColor="#F15A24" />
          <stop offset="100%" stopColor="#ED1C24" />
        </linearGradient>
        <linearGradient id={gradAccentId} x1="20" y1="16" x2="46" y2="48" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FDB913" />
          <stop offset="100%" stopColor="#EC1C24" />
        </linearGradient>
      </defs>
      {/* Outer dynamic ring */}
      <path
        d="M32 7C18.193 7 7 18.193 7 32C7 45.807 18.193 57 32 57C45.807 57 57 45.807 57 32C57 25.49 54.51 19.56 50.43 15.11C52.14 19.35 52.8 24.3 51.45 29.7C48.88 39.96 39.32 47.4 28.45 46.7C19.65 46.13 13.4 39.2 13.75 30.8C14.1 22.35 21.15 15.6 29.65 15.6C32.7 15.6 35.45 16.45 37.8 17.9C36.05 11.4 34.4 7 32 7Z"
        fill={`url(#${gradMainId})`}
      />
      {/* Inner crescent flame swoosh */}
      <path
        d="M22.5 31.5C22.5 24.9 27.9 19.5 34.5 19.5C39.2 19.5 43.3 22.2 45.3 26.2C42.6 24.5 39.2 23.9 35.8 24.7C30.4 26 26.9 31.1 27.9 36.4C28.7 40.7 32.3 43.7 36.5 44.1C33.7 45.2 30.4 45.2 27.4 43.8C24.3 41.8 22.5 37.1 22.5 31.5Z"
        fill={`url(#${gradAccentId})`}
      />
      {/* Signature spark dot */}
      <circle cx="43.5" cy="14.5" r="4.2" fill="#F7941D" />
    </svg>
  );

  if (selected) {
    return (
      <span
        style={{ width: tileDim, height: tileDim }}
        className={`inline-flex items-center justify-center rounded-[5px] bg-white shadow-2xs shrink-0 ${className}`}
      >
        {iconSvg}
      </span>
    );
  }

  return (
    <span
      style={{ width: dim, height: dim }}
      className={`inline-flex items-center justify-center shrink-0 ${className}`}
    >
      {iconSvg}
    </span>
  );
};

interface PaymentMethodIconProps {
  method: PaymentMethod;
  selected?: boolean;
  size?: number;
}

export const PaymentMethodIcon: React.FC<PaymentMethodIconProps> = ({
  method,
  selected = false,
  size = 18,
}) => {
  const iconClass = `shrink-0 ${selected ? 'text-white' : 'text-slate-600'}`;
  const iconStyle = { width: `${size}px`, height: `${size}px` };

  switch (method) {
    case 'cash':
      return <Wallet strokeWidth={2} style={iconStyle} className={iconClass} />;
    case 'bkash':
      return <BkashBrandLogo selected={selected} size={size} />;
    case 'nagad':
      return <NagadBrandLogo selected={selected} size={size} />;
    case 'bank':
    case 'card':
      return <Landmark strokeWidth={2} style={iconStyle} className={iconClass} />;
    case 'due':
      return <Clock strokeWidth={2} style={iconStyle} className={iconClass} />;
    case 'mixed':
      return <Layers strokeWidth={2} style={iconStyle} className={iconClass} />;
    default:
      return <Wallet strokeWidth={2} style={iconStyle} className={iconClass} />;
  }
};
