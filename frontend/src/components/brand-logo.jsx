import React from "react";

export function NetRegressLogo({
  size = 34,
  className = "",
  showFrame = false,
  withWordmark = false,
}) {
  const mark = (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      className={`nr-logo ${className}`.trim()}
      aria-hidden="true"
    >
      {showFrame ? (
        <rect
          x="2"
          y="2"
          width="60"
          height="60"
          rx="14"
          fill="transparent"
          stroke="var(--border)"
          strokeWidth="1.75"
        />
      ) : null}
      {/* Maroon/garnet right branch (drawn first so blue peak node overlaps naturally) */}
      <line
        x1="36.5"
        y1="21.5"
        x2="49"
        y2="43.5"
        stroke="var(--nr-logo-right, #7F1D1D)"
        strokeWidth="10"
        strokeLinecap="round"
      />
      <circle cx="49" cy="43.5" r="8.6" fill="var(--nr-logo-right, #7F1D1D)" />
      {/* Vivid electric-blue left branch & peak node */}
      <line
        x1="15.5"
        y1="42"
        x2="36.5"
        y2="21.5"
        stroke="var(--nr-logo-left, #2563EB)"
        strokeWidth="11.5"
        strokeLinecap="round"
      />
      <circle cx="15.5" cy="42" r="8.8" fill="var(--nr-logo-left, #2563EB)" />
      <circle cx="36.5" cy="21.5" r="8.2" fill="var(--nr-logo-left, #2563EB)" />
    </svg>
  );

  if (!withWordmark) return mark;

  return (
    <span className="inline-flex items-center gap-2.5">
      {mark}
      <span className="font-bold tracking-tight text-foreground" style={{ fontSize: Math.round(size * 0.56) }}>
        NetRegress
      </span>
    </span>
  );
}
