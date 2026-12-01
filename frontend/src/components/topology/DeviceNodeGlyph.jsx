import React from "react";
import {classifyDeviceSymbol,resolveVendorBadge} from "@/components/topology/vendor-icons";

/**
 * Industry-standard network device vector symbol with vendor monogram badge
 * (e.g., Router with 'A' for Arista, 'C' for Cisco, 'G' for GNS3, 'J' for Juniper).
 */
export default function DeviceNodeGlyph({
 nodeType,
 vendor="",
 operatingSystem="",
 image="",
 name="",
 x=0,
 y=0,
 scale=1,
 selected=false,
 showVendorBadge=true,
}){
 const symbol=classifyDeviceSymbol(nodeType,{vendor,operating_system:operatingSystem,image,name});
 const badge=resolveVendorBadge({vendor,operating_system:operatingSystem,image,name});
 const stroke=selected?"#ffffff":"var(--primary)";
 const fillBody=selected?"color-mix(in srgb,var(--primary) 88%,#0f172a)":"var(--card)";
 const fillInner=selected?"rgba(255,255,255,0.16)":"color-mix(in srgb,var(--primary) 12%,var(--surface-2))";

 let icon;
 if(symbol==="ROUTER"){
  icon=<g>
   <circle cx="0" cy="0" r="19" fill={fillBody} stroke={stroke} strokeWidth="2.2"/>
   <circle cx="0" cy="0" r="15.5" fill={fillInner}/>
   <g stroke={stroke} strokeWidth="1.9" fill="none" strokeLinecap="round" strokeLinejoin="round">
    <path d="M-8 -8 L-2.5 -2.5 M-8 -8 H-4 M-8 -8 V-4"/>
    <path d="M8 -8 L2.5 -2.5 M8 -8 H4 M8 -8 V-4"/>
    <path d="M-8 8 L-2.5 2.5 M-8 8 H-4 M-8 8 V4"/>
    <path d="M8 8 L2.5 2.5 M8 8 H4 M8 8 V4"/>
   </g>
  </g>;
 }else if(symbol==="SWITCH"){
  icon=<g>
   <rect x="-20" y="-13" width="40" height="26" rx="5" fill={fillBody} stroke={stroke} strokeWidth="2.2"/>
   <rect x="-17" y="-10" width="34" height="20" rx="3" fill={fillInner}/>
   <g stroke={stroke} strokeWidth="1.9" fill="none" strokeLinecap="round" strokeLinejoin="round">
    <path d="M-11 -4.5 H10 M6.5 -7.5 L10 -4.5 L6.5 -1.5"/>
    <path d="M11 4.5 H-10 M-6.5 1.5 L-10 4.5 L-6.5 7.5"/>
   </g>
  </g>;
 }else if(symbol==="ACCESS_POINT"){
  icon=<g>
   <rect x="-18" y="-2" width="36" height="17" rx="5" fill={fillBody} stroke={stroke} strokeWidth="2.1"/>
   <rect x="-14" y="2" width="28" height="9" rx="2.5" fill={fillInner}/>
   <circle cx="-8" cy="6.5" r="1.7" fill={stroke}/>
   <circle cx="0" cy="6.5" r="1.7" fill={stroke}/>
   <circle cx="8" cy="6.5" r="1.7" fill={stroke}/>
   <g stroke={stroke} strokeWidth="1.9" fill="none" strokeLinecap="round">
    <path d="M-7 -6.5 A10 10 0 0 1 7 -6.5"/>
    <path d="M-12 -11 A17 17 0 0 1 12 -11"/>
    <path d="M-17 -15.5 A24 24 0 0 1 17 -15.5"/>
   </g>
  </g>;
 }else if(symbol==="FIREWALL"){
  icon=<g>
   <rect x="-19" y="-15" width="38" height="30" rx="5" fill={fillBody} stroke={stroke} strokeWidth="2.2"/>
   <rect x="-16" y="-12" width="32" height="24" rx="3" fill={fillInner}/>
   <g stroke={stroke} strokeWidth="1.5" opacity="0.9">
    <path d="M-16 -4 H16 M-16 4 H16"/>
    <path d="M-6 -12 V-4 M6 -12 V-4 M0 -4 V4 M-8 4 V12 M8 4 V12"/>
   </g>
  </g>;
 }else if(symbol==="CLOUD"){
  icon=<g>
   <path d="M-11 11 H12 A8 8 0 0 0 13 -4.5 A11 11 0 0 0 -8 -6 A8.5 8.5 0 0 0 -11 11 Z" fill={fillBody} stroke={stroke} strokeWidth="2.2" strokeLinejoin="round"/>
   <path d="M-8 7 H9.5 A5.5 5.5 0 0 0 10 -2.5 A8 8 0 0 0 -5 -3.5 A6 6 0 0 0 -8 7 Z" fill={fillInner}/>
  </g>;
 }else if(symbol==="CLIENT"){
  icon=<g>
   <rect x="-17" y="-15" width="34" height="22" rx="3.5" fill={fillBody} stroke={stroke} strokeWidth="2.1"/>
   <rect x="-13.5" y="-11.5" width="27" height="15" rx="1.5" fill={fillInner}/>
   <path d="M-5 7 L-7 14 H7 L5 7 M-12 14 H12" stroke={stroke} strokeWidth="2" fill="none" strokeLinecap="round" strokeLinejoin="round"/>
  </g>;
 }else if(symbol==="SERVER"){
  icon=<g>
   <rect x="-16" y="-17" width="32" height="34" rx="4.5" fill={fillBody} stroke={stroke} strokeWidth="2.1"/>
   <rect x="-12" y="-13" width="24" height="10.5" rx="2" fill={fillInner} stroke={stroke} strokeWidth="1.2"/>
   <rect x="-12" y="1.5" width="24" height="10.5" rx="2" fill={fillInner} stroke={stroke} strokeWidth="1.2"/>
   <circle cx="-7.5" cy="-7.8" r="1.6" fill={stroke}/>
   <circle cx="-7.5" cy="6.8" r="1.6" fill={stroke}/>
   <path d="M-2 -7.8 H8 M-2 6.8 H8" stroke={stroke} strokeWidth="1.5" strokeLinecap="round"/>
  </g>;
 }else if(symbol==="MONITOR"){
  icon=<g>
   <circle cx="0" cy="0" r="18" fill={fillBody} stroke={stroke} strokeWidth="2.1"/>
   <circle cx="0" cy="0" r="14" fill={fillInner}/>
   <path d="M-11 2 H-6 L-3 -6 L2 7 L5 -2 H11" stroke={stroke} strokeWidth="2" fill="none" strokeLinecap="round" strokeLinejoin="round"/>
  </g>;
 }else{
  icon=<g>
   <rect x="-18" y="-15" width="36" height="30" rx="6" fill={fillBody} stroke={stroke} strokeWidth="2.1"/>
   <circle cx="0" cy="0" r="7" fill={fillInner} stroke={stroke} strokeWidth="1.8"/>
   <circle cx="0" cy="0" r="2.2" fill={stroke}/>
  </g>;
 }

 return <g className="topology-node-glyph" transform={`translate(${x} ${y}) scale(${scale})`} pointerEvents="none">
  {icon}
  {showVendorBadge&&badge.letter?<g transform="translate(14 -14)">
   <circle cx="0" cy="0" r="8.5" fill={badge.color} stroke="var(--card)" strokeWidth="2"/>
   <text x="0" y="3.5" textAnchor="middle" fill="#ffffff" fontSize="10" fontWeight="800" fontFamily="var(--nr-font-sans,sans-serif)">{badge.letter}</text>
  </g>:null}
 </g>;
}
