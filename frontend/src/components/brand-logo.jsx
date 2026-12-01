import React from "react";

export function NetRegressLogo({
  size = 34,
  className = "",
  showFrame = true,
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
          fill="#FFFFFF"
          stroke="#E2E8F0"
          strokeWidth="2"
        />
      ) : null}
      {/* Maroon right branch (drawn first so blue peak node overlaps naturally) */}
      <line
        x1="36.5"
        y1="21.5"
        x2="49"
        y2="43.5"
        stroke="#5B1F22"
        strokeWidth="10"
        strokeLinecap="round"
      />
      <circle cx="49" cy="43.5" r="8.6" fill="#5B1F22" />
      {/* Vivid electric-blue left branch & peak node */}
      <line
        x1="15.5"
        y1="42"
        x2="36.5"
        y2="21.5"
        stroke="#1620FF"
        strokeWidth="11.5"
        strokeLinecap="round"
      />
      <circle cx="15.5" cy="42" r="8.8" fill="#1620FF" />
      <circle cx="36.5" cy="21.5" r="8.2" fill="#1620FF" />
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
