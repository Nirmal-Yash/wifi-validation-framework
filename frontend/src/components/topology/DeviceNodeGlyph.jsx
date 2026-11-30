import React from "react";

/**
 * Render an industry-standard network device vector glyph inside an SVG topology node card.
 */
export default function DeviceNodeGlyph({ nodeType, x = 0, y = 0, selected = false }) {
  const kind = String(nodeType || "ROUTER").toUpperCase();
  const stroke = selected ? "#ffffff" : "var(--primary)";
  const badgeFill = selected ? "rgba(255,255,255,0.18)" : "rgba(37,99,235,0.10)";

  let icon;
  if (kind.includes("SWITCH")) {
    icon = (
      <g stroke={stroke} strokeWidth="1.4" fill="none" strokeLinecap="round" strokeLinejoin="round">
        <rect x="-6.5" y="-5" width="13" height="10" rx="1.8" />
        <path d="M-3.5 -1.5 L3.5 -1.5 M1.5 -3.5 L3.5 -1.5 L1.5 0.5" />
        <path d="M3.5 1.8 L-3.5 1.8 M-1.5 -0.2 L-3.5 1.8 L-1.5 3.8" />
      </g>
    );
  } else if (kind.includes("AP") || kind.includes("WIFI") || kind.includes("WIRELESS")) {
    icon = (
      <g stroke={stroke} strokeWidth="1.4" fill="none" strokeLinecap="round">
        <circle cx="0" cy="3" r="1.4" fill={stroke} />
        <path d="M-3.5 0 A4.8 4.8 0 0 1 3.5 0" />
        <path d="M-6 -2.5 A8.2 8.2 0 0 1 6 -2.5" />
      </g>
    );
  } else if (kind.includes("FIREWALL")) {
    icon = (
      <g stroke={stroke} strokeWidth="1.35" fill="none" strokeLinejoin="round">
        <rect x="-6" y="-5" width="12" height="10" rx="1.5" />
        <path d="M-6 -1.5 H6 M-6 1.8 H6 M-1.5 -5 V-1.5 M2 -1.5 V1.8 M-1.5 1.8 V5" />
      </g>
    );
  } else if (kind.includes("CLOUD") || kind.includes("WAN")) {
    icon = (
      <path
        d="M-4 3.5 H4.2 A2.6 2.6 0 0 0 4.6 -1.6 A3.6 3.6 0 0 0 -2.4 -2.2 A2.8 2.8 0 0 0 -4 3.5 Z"
        fill="none"
        stroke={stroke}
        strokeWidth="1.4"
        strokeLinejoin="round"
      />
    );
  } else if (kind.includes("CLIENT") || kind.includes("HOST") || kind.includes("STATION") || kind.includes("LINUX")) {
    icon = (
      <g stroke={stroke} strokeWidth="1.4" fill="none" strokeLinejoin="round">
        <rect x="-5.5" y="-5" width="11" height="7.5" rx="1.2" />
        <path d="M-7 4.5 H7 M-2 2.5 L-2.6 4.5 M2 2.5 L2.6 4.5" strokeLinecap="round" />
      </g>
    );
  } else if (kind.includes("CONTROLLER") || kind.includes("SERVER")) {
    icon = (
      <g stroke={stroke} strokeWidth="1.35" fill="none">
        <rect x="-5.5" y="-5.5" width="11" height="4.2" rx="1" />
        <rect x="-5.5" y="0.5" width="11" height="4.2" rx="1" />
        <circle cx="-3" cy="-3.4" r="0.8" fill={stroke} />
        <circle cx="-3" cy="2.6" r="0.8" fill={stroke} />
      </g>
    );
  } else {
    // Canonical router glyph: circle with cross-arrows.
    icon = (
      <g stroke={stroke} strokeWidth="1.4" fill="none" strokeLinecap="round">
        <circle cx="0" cy="0" r="6" />
        <path d="M-3.4 -3.4 L3.4 3.4 M3.4 -3.4 L-3.4 3.4" />
      </g>
    );
  }

  return (
    <g className="topology-node-glyph" transform={`translate(${x} ${y})`} pointerEvents="none">
      <circle cx="0" cy="0" r="10.5" fill={badgeFill} stroke={stroke} strokeOpacity="0.35" strokeWidth="1" />
      {icon}
    </g>
  );
}
