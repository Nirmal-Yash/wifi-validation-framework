import React, { useId } from "react";

export function NetRegressLogo({ size = 34, className = "", showFrame = true }) {
  const uid = useId().replace(/:/g, "");
  const bgId = `nr-bg-${uid}`;
  const traceId = `nr-trace-${uid}`;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      className={`nr-logo ${className}`.trim()}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={bgId} x1="8" y1="6" x2="58" y2="60" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#0f172a" />
          <stop offset="100%" stopColor="#132a3e" />
        </linearGradient>
        <linearGradient id={traceId} x1="14" y1="14" x2="52" y2="52" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#38bdf8" />
          <stop offset="100%" stopColor="#2dd4bf" />
        </linearGradient>
      </defs>
      {showFrame ? (
        <rect
          x="3"
          y="3"
          width="58"
          height="58"
          rx="14"
          fill={`url(#${bgId})`}
          stroke={`url(#${traceId})`}
          strokeWidth="2.2"
        />
      ) : null}
      <path
        d="M17 45V19L33 45V19"
        stroke="#f8fafc"
        strokeWidth="4.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M33 21H42C46.5 21 49.5 24 49.5 28C49.5 32 46.5 35 42 35H33M40.5 35L48.5 45"
        stroke={`url(#${traceId})`}
        strokeWidth="4.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="17" cy="19" r="3" fill="#38bdf8" stroke="#0f172a" strokeWidth="1.2" />
      <circle cx="33" cy="19" r="3" fill="#38bdf8" stroke="#0f172a" strokeWidth="1.2" />
      <circle cx="17" cy="45" r="3" fill="#2dd4bf" stroke="#0f172a" strokeWidth="1.2" />
      <circle cx="48.5" cy="45" r="3.2" fill="#2dd4bf" stroke="#0f172a" strokeWidth="1.2" />
    </svg>
  );
}
