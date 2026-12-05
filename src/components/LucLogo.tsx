import React from 'react';

interface LucLogoProps {
  size?: number;
  className?: string;
}

export function LucLogo({ size = 36, className = '' }: LucLogoProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="lucPurpleGrad" x1="8" y1="8" x2="56" y2="56" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#A855F7" />
          <stop offset="55%" stopColor="#7C3AED" />
          <stop offset="100%" stopColor="#5B21B6" />
        </linearGradient>
        <linearGradient id="lucTurquoiseGrad" x1="16" y1="12" x2="52" y2="48" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#2DD4BF" />
          <stop offset="100%" stopColor="#06B6D4" />
        </linearGradient>
      </defs>

      {/* Outer geometric hexagon frame */}
      <path
        d="M32 4L56 18V46L32 60L8 46V18L32 4Z"
        fill="#0B1126"
        stroke="url(#lucPurpleGrad)"
        strokeWidth="2.5"
      />

      {/* Inner geometric turquoise prism facet */}
      <path
        d="M32 10L50 20.5V43.5L32 54L14 43.5V20.5L32 10Z"
        stroke="url(#lucTurquoiseGrad)"
        strokeOpacity="0.45"
        strokeWidth="1.25"
      />

      {/* Geometric 'L' + AI crystalline core */}
      <path
        d="M23 19V42H41"
        stroke="url(#lucPurpleGrad)"
        strokeWidth="4.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M33 21L43 27V36"
        stroke="url(#lucTurquoiseGrad)"
        strokeWidth="3.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="43" cy="27" r="2.6" fill="#2DD4BF" />
      <circle cx="23" cy="19" r="2.4" fill="#C084FC" />
    </svg>
  );
}
