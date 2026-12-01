/**
 * Vendor and emulator brand monogram mapping for Topology Studio device symbols.
 * Maps vendor/OS/image strings to crisp single-letter emblems (C, A, J, G, F, etc.).
 */
const VENDOR_PROFILES=[
 {match:["cisco","ios","packet tracer","cml"],letter:"C",color:"#049FD9",name:"Cisco"},
 {match:["arista","eos","veos"],letter:"A",color:"#2563EB",name:"Arista"},
 {match:["juniper","junos","vsrx","vmx"],letter:"J",color:"#16A34A",name:"Juniper"},
 {match:["gns3"],letter:"G",color:"#0EA5E9",name:"GNS3"},
 {match:["frr","frrouting"],letter:"F",color:"#EA580C",name:"FRRouting"},
 {match:["vyos"],letter:"V",color:"#6366F1",name:"VyOS"},
 {match:["palo","pan-os","panos"],letter:"P",color:"#DC2626",name:"Palo Alto"},
 {match:["openwrt"],letter:"O",color:"#0D9488",name:"OpenWrt"},
 {match:["docker"],letter:"D",color:"#0284C7",name:"Docker"},
 {match:["microsoft","windows"],letter:"M",color:"#4F46E5",name:"Microsoft"},
 {match:["eve-ng","eve"],letter:"E",color:"#0891B2",name:"EVE-NG"},
 {match:["linux","ubuntu","hostapd","openvswitch","open vswitch","bridge","nftables"],letter:"L",color:"#D97706",name:"Linux"},
];

export function resolveVendorBadge({vendor="",operating_system="",image="",name=""}={}){
 const haystack=[vendor,operating_system,image,name].join(" ").toLowerCase();
 for(const profile of VENDOR_PROFILES){
  if(profile.match.some(token=>haystack.includes(token))){
   return {letter:profile.letter,color:profile.color,label:profile.name};
  }
 }
 const cleanVendor=String(vendor||"").trim();
 if(cleanVendor){
  return {letter:cleanVendor[0].toUpperCase(),color:"#475569",label:cleanVendor};
 }
 return {letter:"",color:"#64748b",label:""};
}

export function classifyDeviceSymbol(nodeType="",{vendor="",operating_system="",image="",name=""}={}){
 const kind=String(nodeType||"ROUTER").toUpperCase();
 const meta=[vendor,operating_system,image,name].join(" ").toLowerCase();
 if(kind.includes("SWITCH")||meta.includes("switch")||meta.includes("bridge"))return "SWITCH";
 if(kind.includes("AP")||kind.includes("WIFI")||kind.includes("WIRELESS")||meta.includes("access point")||meta.includes("hostapd")||meta.includes("openwrt"))return "ACCESS_POINT";
 if(kind.includes("FIREWALL")||meta.includes("firewall")||meta.includes("palo")||meta.includes("pan-os")||meta.includes("nftables"))return "FIREWALL";
 if(kind.includes("CLOUD")||kind.includes("WAN")||meta.includes("cloud"))return "CLOUD";
 if(kind.includes("MONITOR")||meta.includes("monitor"))return "MONITOR";
 if(kind.includes("CLIENT")||kind.includes("HOST")||kind.includes("STATION")||meta.includes("desktop")||meta.includes("windows"))return "CLIENT";
 if(kind.includes("SERVER")||meta.includes("server")||meta.includes("docker")||meta.includes("ubuntu")||meta.includes("controller"))return "SERVER";
 if(kind.includes("ROUTER")||meta.includes("router"))return "ROUTER";
 return "OTHER";
}
