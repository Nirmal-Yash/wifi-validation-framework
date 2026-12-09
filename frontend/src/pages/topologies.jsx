import React,{useEffect,useMemo,useRef,useState} from "react";
import {
 Activity,Cable,CheckSquare,ClipboardPaste,Copy,Crosshair,GitCommit,Grid3X3,
 Layers,LayoutGrid,Map as MapIcon,Maximize2,PanelLeftClose,PanelLeftOpen,Plus,Redo2,RotateCcw,Search,SlidersHorizontal,
 SquareDashedMousePointer,Terminal,Trash2,Undo2,Upload,ZoomIn,ZoomOut,
} from "lucide-react";
import {api} from "@/api";
import {useWorkspace} from "@/components/workspace-context";
import {useAsyncLoader,useMutation} from "@/hooks";
import {canPerform} from "@/permissions";
import {downloadBlobFile} from "@/utils";
import {isEditableOrModalTarget,isEditableTarget,nonSelectableChromeProps} from "@/lib/clipboard-guard";
import {autoLayoutTopology,copyTopologySelection,createTopologyHistory,moveTopologyNodes,pasteTopologySelection,removeTopologySelection} from "@/topology-editor";
import {canvasPointToPresentation,createDefaultPresentation,fitPresentationViewport,movePresentationNodes,presentationLayerLocked,presentationLayerVisible,presentationLinkPath,presentationPortPoint,resolveTopologyPresentation,updatePresentationNodePosition,zoomPresentationViewport} from "@/topology-presentation";
import {Button,EmptyState,ErrorState,Field,InlineNotice,LoadingState,Section,StatusBadge} from "@/components/ui";
import {ResourceSelect} from "@/components/resource-controls";
import {Tooltip,TooltipContent,TooltipProvider,TooltipTrigger} from "@/components/ui/tooltip";
import DeviceNodeGlyph from "@/components/topology/DeviceNodeGlyph";
import PacketTracerInspector from "@/components/topology/PacketTracerInspector";
import TopologyMinimap from "@/components/topology/TopologyMinimap";
import TopologyPopoutDrawers from "@/components/topology/TopologyPopoutDrawers";

export const DEFAULT_TOPOLOGY_VIEWPORT=Object.freeze({x:0,y:0,width:1000,height:620});
const VIEWPORT_RATIO=0.62;
const clamp=(value,min,max)=>Math.max(min,Math.min(max,value));

export function zoomTopologyViewport(viewport,factor,anchorX=0.5,anchorY=0.5,aspectRatio=VIEWPORT_RATIO){
 const width=clamp(viewport.width*factor,250,16000);
 const height=width*(Number(aspectRatio)>0?Number(aspectRatio):VIEWPORT_RATIO);
 const worldX=viewport.x+viewport.width*clamp(anchorX,0,1);
 const worldY=viewport.y+viewport.height*clamp(anchorY,0,1);
 return {
  x:clamp(worldX-width*clamp(anchorX,0,1),0,Math.max(0,10000-width)),
  y:clamp(worldY-height*clamp(anchorY,0,1),0,Math.max(0,10000-height)),
  width,height,
 };
}

export function fitTopologyViewport(nodes,aspectRatio=VIEWPORT_RATIO){
 const ratio=Number(aspectRatio)>0?Number(aspectRatio):VIEWPORT_RATIO;
 if(!Array.isArray(nodes)||!nodes.length)return {x:0,y:0,width:DEFAULT_TOPOLOGY_VIEWPORT.width,height:DEFAULT_TOPOLOGY_VIEWPORT.width*ratio};
 const xs=nodes.map(node=>Number(node.x)||0);
 const ys=nodes.map(node=>Number(node.y)||0);
 const minX=Math.min(...xs),maxX=Math.max(...xs);
 const minY=Math.min(...ys),maxY=Math.max(...ys);
 const width=clamp(Math.max(420,maxX-minX+260,(maxY-minY+260)/ratio),250,16000);
 const height=width*ratio;
 const centerX=(minX+maxX)/2,centerY=(minY+maxY)/2;
 return {
  x:clamp(centerX-width/2,0,Math.max(0,10000-width)),
  y:clamp(centerY-height/2,0,Math.max(0,10000-height)),
  width,height,
 };
}

const NODE_PALETTE=[
 {group:"Routers",label:"Cisco IOS Router",node_type:"ROUTER",vendor:"Cisco",operating_system:"IOS",image:"IOSv"},
 {group:"Routers",label:"Arista Router",node_type:"ROUTER",vendor:"Arista",operating_system:"EOS",image:"vEOS"},
 {group:"Routers",label:"Juniper Router",node_type:"ROUTER",vendor:"Juniper",operating_system:"Junos",image:"vSRX"},
 {group:"Routers",label:"GNS3 Router",node_type:"ROUTER",vendor:"GNS3",operating_system:"Dynamips",image:"c7200"},
 {group:"Routers",label:"FRR Router",node_type:"ROUTER",vendor:"FRRouting",operating_system:"FRR",image:"FRR"},
 {group:"Routers",label:"VyOS Router",node_type:"ROUTER",vendor:"VyOS",operating_system:"VyOS",image:"VyOS"},
 {group:"Switches",label:"Cisco Switch",node_type:"SWITCH",vendor:"Cisco",operating_system:"IOS",image:"IOSvL2"},
 {group:"Switches",label:"Arista Switch",node_type:"SWITCH",vendor:"Arista",operating_system:"EOS",image:"vEOS"},
 {group:"Switches",label:"GNS3 Ethernet Switch",node_type:"SWITCH",vendor:"GNS3",operating_system:"GNS3",image:"ethernet_switch"},
 {group:"Switches",label:"Open vSwitch",node_type:"SWITCH",vendor:"Open vSwitch",operating_system:"Linux",image:"Open vSwitch"},
 {group:"Firewalls",label:"Palo Alto Firewall",node_type:"OTHER",vendor:"Palo Alto",operating_system:"PAN-OS",image:"VM-Series"},
 {group:"Firewalls",label:"Linux Firewall",node_type:"OTHER",vendor:"Linux",operating_system:"nftables",image:"Linux"},
 {group:"Wireless",label:"OpenWrt Access Point",node_type:"ACCESS_POINT",vendor:"OpenWrt",operating_system:"OpenWrt",image:"OpenWrt"},
 {group:"Wireless",label:"hostapd Access Point",node_type:"ACCESS_POINT",vendor:"Linux",operating_system:"hostapd",image:"Linux"},
 {group:"Servers",label:"Linux Server",node_type:"OTHER",vendor:"Linux",operating_system:"Ubuntu",image:"Ubuntu Server"},
 {group:"Servers",label:"Docker Host",node_type:"OTHER",vendor:"Docker",operating_system:"Linux",image:"Docker"},
 {group:"Endpoints",label:"Linux Client",node_type:"CLIENT",vendor:"Linux",operating_system:"Ubuntu",image:"Ubuntu Desktop"},
 {group:"Endpoints",label:"Windows Client",node_type:"CLIENT",vendor:"Microsoft",operating_system:"Windows",image:"Windows"},
 {group:"Network utilities",label:"GNS3 NAT Cloud",node_type:"CLOUD",vendor:"GNS3",operating_system:"GNS3",image:"nat"},
 {group:"Network utilities",label:"NAT Gateway",node_type:"OTHER",vendor:"NetRegress",operating_system:"NAT",image:"NAT"},
 {group:"Network utilities",label:"Linux Bridge",node_type:"SWITCH",vendor:"Linux",operating_system:"Bridge",image:"Linux bridge"},
 {group:"Network utilities",label:"Cloud Connection",node_type:"CLOUD",vendor:"NetRegress",operating_system:"Cloud",image:"Cloud"},
];
const PALETTE_GROUPS=[...new Set(NODE_PALETTE.map(item=>item.group))];
const NODE_TYPES=["ROUTER","SWITCH","ACCESS_POINT","CLIENT","MONITOR","CLOUD","OTHER"];
const emptyDefinition=()=>({nodes:[],links:[]});
const localId=prefix=>prefix+"-"+(globalThis.crypto?.randomUUID?globalThis.crypto.randomUUID().slice(0,12):Math.random().toString(36).slice(2,14));

const DEMO_TOPOLOGY_TEMPLATE={
 nodes:[
  {id:"demo-edge",name:"R1 · Branch edge",node_type:"ROUTER",template_id:"",vendor:"Cisco",operating_system:"IOS",image:"IOSv",x:140,y:310,properties:{role:"edge"},interfaces:[
   {name:"GigabitEthernet0/0",adapter:0,port:0,mode:"ROUTED",ip_address:"192.0.2.1/30"},
   {name:"GigabitEthernet0/1",adapter:0,port:1,mode:"ROUTED"},
  ]},
  {id:"demo-switch",name:"SW1 · Access switch",node_type:"SWITCH",template_id:"",vendor:"Cisco",operating_system:"IOS",image:"IOSvL2",x:430,y:310,properties:{role:"access"},interfaces:[
   {name:"GigabitEthernet0/1",adapter:0,port:1,mode:"TRUNK"},
   {name:"GigabitEthernet0/2",adapter:0,port:2,mode:"ACCESS"},
   {name:"GigabitEthernet0/3",adapter:0,port:3,mode:"ACCESS"},
   {name:"GigabitEthernet0/4",adapter:0,port:4,mode:"ACCESS"},
  ]},
  {id:"demo-ap",name:"AP1 · Wi-Fi",node_type:"ACCESS_POINT",template_id:"",vendor:"OpenWrt",operating_system:"OpenWrt",image:"OpenWrt",x:720,y:150,properties:{role:"wireless"},interfaces:[
   {name:"eth0",adapter:0,port:0,mode:"TRUNK"},
   {name:"wlan0",adapter:0,port:1,mode:"WIRELESS"},
  ]},
  {id:"demo-client",name:"Client-01",node_type:"CLIENT",template_id:"",vendor:"Linux",operating_system:"Ubuntu",image:"Ubuntu Desktop",x:720,y:470,properties:{role:"wireless-client"},interfaces:[
   {name:"wlan0",adapter:0,port:0,mode:"WIRELESS"},
  ]},
  {id:"demo-server",name:"SRV1 · Services",node_type:"OTHER",template_id:"",vendor:"Linux",operating_system:"Ubuntu Server",image:"Ubuntu Server",x:970,y:310,properties:{role:"service"},interfaces:[
   {name:"eth0",adapter:0,port:0,mode:"ACCESS",ip_address:"192.0.2.10/24"},
  ]},
 ],
 links:[
  {id:"demo-link-edge-switch",source_node_id:"demo-edge",source_adapter:0,source_port:1,source_interface_name:"GigabitEthernet0/1",target_node_id:"demo-switch",target_adapter:0,target_port:1,target_interface_name:"GigabitEthernet0/1",link_type:"ETHERNET"},
  {id:"demo-link-switch-ap",source_node_id:"demo-switch",source_adapter:0,source_port:2,source_interface_name:"GigabitEthernet0/2",target_node_id:"demo-ap",target_adapter:0,target_port:0,target_interface_name:"eth0",link_type:"ETHERNET"},
  {id:"demo-link-switch-client",source_node_id:"demo-ap",source_adapter:0,source_port:1,source_interface_name:"wlan0",target_node_id:"demo-client",target_adapter:0,target_port:0,target_interface_name:"wlan0",link_type:"WIRELESS"},
  {id:"demo-link-switch-server",source_node_id:"demo-switch",source_adapter:0,source_port:4,source_interface_name:"GigabitEthernet0/4",target_node_id:"demo-server",target_adapter:0,target_port:0,target_interface_name:"eth0",link_type:"ETHERNET"},
 ],
};
function makeDemoTopologyDefinition(){
 const source=JSON.parse(JSON.stringify(DEMO_TOPOLOGY_TEMPLATE));
 const ids=new Map(source.nodes.map(node=>[node.id,localId("node")]));
 return {
  nodes:source.nodes.map(node=>({...node,id:ids.get(node.id)})),
  links:source.links.map(link=>({...link,id:localId("link"),source_node_id:ids.get(link.source_node_id),target_node_id:ids.get(link.target_node_id)})),
 };
}
function TopologyDemoDiagram({compact=false}){
 return <div className={"topology-demo-diagram"+(compact?" is-compact":"")} role="img" aria-label="Illustrative branch office topology with an edge router, access switch, Wi-Fi access point, wireless client and services server">
  <svg viewBox="0 0 1120 620" aria-hidden="true" focusable="false">
   <g className="topology-demo-links">
    <path d="M 205 300 H 350"/><path d="M 510 300 L 675 165"/><path d="M 752 215 V 405"/><path d="M 510 300 H 870"/>
   </g>
   <g className="topology-demo-nodes">
    <g transform="translate(70 250)"><rect width="150" height="100" rx="14"/><text x="75" y="42" textAnchor="middle">R1 · Edge</text><text x="75" y="68" textAnchor="middle" className="sub">ROUTER</text></g>
    <g transform="translate(350 250)"><rect width="160" height="100" rx="14"/><text x="80" y="42" textAnchor="middle">SW1 · Access</text><text x="80" y="68" textAnchor="middle" className="sub">SWITCH</text></g>
    <g transform="translate(675 115)"><rect width="155" height="100" rx="14"/><text x="77" y="42" textAnchor="middle">AP1 · Wi-Fi</text><text x="77" y="68" textAnchor="middle" className="sub">ACCESS POINT</text></g>
    <g transform="translate(675 405)"><rect width="155" height="100" rx="14"/><text x="77" y="42" textAnchor="middle">Client-01</text><text x="77" y="68" textAnchor="middle" className="sub">CLIENT</text></g>
    <g transform="translate(870 250)"><rect width="190" height="100" rx="14"/><text x="95" y="42" textAnchor="middle">SRV1 · Services</text><text x="95" y="68" textAnchor="middle" className="sub">LINUX SERVER</text></g>
   </g>
  </svg>
 </div>;
}

function IconToolButton({label,shortcut,onClick,disabled=false,pressed,variant="ghost",children}){
 return <Tooltip>
  <TooltipTrigger asChild>
   <Button type="button" size="icon-sm" variant={pressed?"primary":variant} aria-label={label} aria-pressed={typeof pressed==="boolean"?pressed:undefined} disabled={disabled} onClick={onClick}>
    {children}
   </Button>
  </TooltipTrigger>
  <TooltipContent>{label}{shortcut?" ("+shortcut+")":""}</TooltipContent>
 </Tooltip>;
}

export default function TopologyStudioPage({user}){
 const workspace=useWorkspace();
 const projects=useAsyncLoader(()=>workspace.activeOrganizationId?api.workspaceProjects({organization_id:workspace.activeOrganizationId}):Promise.resolve({items:[]}),[workspace.activeOrganizationId],{enabled:Boolean(workspace.activeOrganizationId),queryKey:"topology-studio-projects"});
 const [projectId,setProjectId]=useState(workspace.activeProjectId||"");
 const [profileId,setProfileId]=useState("");
 const [revisionId,setRevisionId]=useState("");
 const [scope,setScope]=useState({scope_type:"PROJECT",scope_id:""});
 const [profileForm,setProfileForm]=useState({name:"Wireless topology",description:""});
 const [nodeForm,setNodeForm]=useState({node_type:"ROUTER",name:"Router",template_id:"",x:160,y:180});
 const [linkForm,setLinkForm]=useState({source_node_id:"",source_adapter:0,source_port:0,source_interface_name:"",target_node_id:"",target_adapter:0,target_port:0,target_interface_name:"",link_type:"ETHERNET",network_segment_id:"",vlan_id:""});
 const [interfaceForm,setInterfaceForm]=useState({name:"GigabitEthernet0/0",adapter:0,port:0,mode:"ROUTED",ip_address:"",vlan_id:""});
 const [definition,setDefinition]=useState(emptyDefinition);
 const [selectedNode,setSelectedNode]=useState("");
 const [selectedNodes,setSelectedNodes]=useState([]);
 const [selectedLink,setSelectedLink]=useState("");
 const [linkEditForm,setLinkEditForm]=useState(null);
 const [validation,setValidation]=useState(null);
 const [validationLoading,setValidationLoading]=useState(false);
 const [historyVersion,setHistoryVersion]=useState(0);
 const historyRef=useRef(null),loadedRevisionProfileRef=useRef("");
 if(!historyRef.current)historyRef.current=createTopologyHistory(definition);
 const definitionRef=useRef(definition),canvasRef=useRef(null),dropzoneRef=useRef(null),containerAspectRef=useRef(VIEWPORT_RATIO),dragSessionRef=useRef(null),clipboardRef=useRef(null),zoomWheelRef=useRef(null);
 const [dragging,setDragging]=useState("");
 const [viewport,setViewport]=useState({...DEFAULT_TOPOLOGY_VIEWPORT});
 const [presentationDraft,setPresentationDraft]=useState(null);
 const [presentationDirty,setPresentationDirty]=useState(false);
 const [panning,setPanning]=useState(null);
 const [snapToGrid,setSnapToGrid]=useState(true);
 const [marqueeMode,setMarqueeMode]=useState(false);
 const [marqueeBox,setMarqueeBox]=useState(null);
 const [showLiveObservations,setShowLiveObservations]=useState(false);
 const [nodeSearch,setNodeSearch]=useState("");
 const [consoleTab,setConsoleTab]=useState("validation");
 const [sessionLogs,setSessionLogs]=useState([]);
 const [paletteDropActive,setPaletteDropActive]=useState(false);
 const [portSelection,setPortSelection]=useState(null);
 const [linkMode,setLinkMode]=useState(false);
 const [paletteOpen,setPaletteOpen]=useState(true);
 const [paletteSearch,setPaletteSearch]=useState("");
 const [paletteCategory,setPaletteCategory]=useState("All");
 const [stampItem,setStampItem]=useState(null);
 const [hoveredNodeId,setHoveredNodeId]=useState("");
 const [inspectorOpen,setInspectorOpen]=useState(false);
 const [activePopout,setActivePopout]=useState("");
 const pointerStartRef=useRef(null);
 const [notice,setNotice]=useState("");
 const [error,setError]=useState("");
 const [showProfileForm,setShowProfileForm]=useState(false);
 const [packetTracerFile,setPacketTracerFile]=useState(null);
 const [packetTracerName,setPacketTracerName]=useState("Packet Tracer import");
 const [packetTracerScope,setPacketTracerScope]=useState("PROJECT");
 const [packetTracerLabId,setPacketTracerLabId]=useState("");
 const [packetTracerBusy,setPacketTracerBusy]=useState(false);
 const [packetTracerResult,setPacketTracerResult]=useState(null);
 const [nativeFile,setNativeFile]=useState(null);
 const [nativeName,setNativeName]=useState("Native topology import");
 const [nativeScope,setNativeScope]=useState("PROJECT");
 const [nativeLabId,setNativeLabId]=useState("");
 const [nativeBusy,setNativeBusy]=useState(false);
 const [nativeImportResult,setNativeImportResult]=useState(null);
 const [conversionSourceFile,setConversionSourceFile]=useState(null);
 const [conversionTemplateFile,setConversionTemplateFile]=useState(null);
 const [conversionMapping,setConversionMapping]=useState("");
 const [conversionBusy,setConversionBusy]=useState(false);
 const [conversionReport,setConversionReport]=useState(null);
 const [nativeConfigFile,setNativeConfigFile]=useState(null);
 const [nativeConfigNode,setNativeConfigNode]=useState("");
 const [nativeConfigDevice,setNativeConfigDevice]=useState("");
 const [nativeConfigKind,setNativeConfigKind]=useState("NATIVE_SOURCE");
 const [nativeConfigFormat,setNativeConfigFormat]=useState("IOS_XE_CLI");
 const [nativeConfigBusy,setNativeConfigBusy]=useState(false);
 const profiles=useAsyncLoader(()=>projectId?api.topologies(projectId):Promise.resolve({items:[]}),[projectId],{enabled:Boolean(projectId),queryKey:"topology-studio-profiles"});
 const revisions=useAsyncLoader(()=>profileId?api.topologyRevisions(profileId):Promise.resolve({items:[]}),[profileId],{enabled:Boolean(profileId),queryKey:"topology-studio-revisions"});
 const presentationRevisions=useAsyncLoader(()=>profileId&&revisionId?api.topologyPresentationRevisions(profileId,revisionId):Promise.resolve({items:[]}),[profileId,revisionId],{enabled:Boolean(profileId&&revisionId),queryKey:"topology-presentation-revisions"});
 const nativeSources=useAsyncLoader(()=>profileId?api.topologyNativeSources(profileId):Promise.resolve({items:[]}),[profileId],{enabled:Boolean(profileId),queryKey:"topology-native-sources"});
 const nativeArtifacts=useAsyncLoader(()=>profileId?api.topologyNativeArtifacts(profileId):Promise.resolve({items:[]}),[profileId],{enabled:Boolean(profileId),queryKey:"topology-native-artifacts"});
 const nativeConfigurations=useAsyncLoader(()=>profileId?api.nativeConfigurationSnapshots(profileId,revisionId):Promise.resolve({items:[]}),[profileId,revisionId],{enabled:Boolean(profileId&&revisionId),queryKey:"topology-native-configurations"});
 const nativeOperations=useAsyncLoader(()=>profileId?api.nativeTopologyOperations(profileId):Promise.resolve({items:[]}),[profileId],{enabled:Boolean(profileId),queryKey:"topology-native-operations"});
 const nativeReconciliations=useAsyncLoader(()=>profileId?api.nativeTopologyReconciliations(profileId):Promise.resolve({items:[]}),[profileId],{enabled:Boolean(profileId),queryKey:"topology-native-reconciliations"});
 const [nativeReconciliationSourceId,setNativeReconciliationSourceId]=useState("");
 const [selectedNativeReconciliationId,setSelectedNativeReconciliationId]=useState("");
 const [nativeReconciliationBusy,setNativeReconciliationBusy]=useState(false);
 const mutation=useMutation();
 const projectRows=projects.data?.items||[];
 const profileRows=profiles.data?.items||[];
 const revisionRows=(revisions.data?.items||[]).filter(item=>!profileId||item.profile_id===profileId);
 const presentationRevisionRows=presentationRevisions.data?.items||[];
 const nativeArtifactRows=(nativeArtifacts.data?.items||[]).filter(item=>["GNS3_PROJECT","CML_LAB","EVE_NG_UNL","CISCO_PACKET_TRACER_PKT"].includes(item.format_id));
 const nativeReconciliationSourceRows=nativeArtifactRows.filter(item=>item.topology_revision_id===revisionId);
 const nativeReconciliationSource=nativeReconciliationSourceRows.find(item=>item.source_id===nativeReconciliationSourceId)||nativeReconciliationSourceRows[0]||null;
 const nativeReconciliationPresentation=presentationRevisionRows.filter(item=>item.status==="PUBLISHED"&&item.source_artifact_id===nativeReconciliationSource?.source_id&&item.topology_revision_id===revisionId).sort((a,b)=>(b.revision_number||0)-(a.revision_number||0))[0]||null;
 const nativeReconciliationRows=nativeReconciliations.data?.items||[];
 const selectedNativeReconciliation=nativeReconciliationRows.find(item=>item.reconciliation_id===selectedNativeReconciliationId)||nativeReconciliationRows[0]||null;
 const nativeOperationRows=nativeOperations.data?.items||[];
 const nodes=definition.nodes||[];
 const links=definition.links||[];
 const selectedProfile=profileRows.find(item=>item.profile_id===profileId)||null;
 const selectedRevision=revisionRows.find(item=>item.revision_id===revisionId)||null;
 const activePresentationRevision=presentationRevisionRows.filter(item=>item.topology_revision_id===revisionId&&item.presentation).sort((a,b)=>(b.revision_number||0)-(a.revision_number||0))[0]||null;
 const activePresentation=presentationDraft||activePresentationRevision?.presentation||createDefaultPresentation(definition);
 const presentationModel=resolveTopologyPresentation(definition,activePresentation);
 const isNativePresentation=presentationModel.layoutOrigin==="NATIVE";
 const renderNodes=presentationModel.nodes;
 const renderNodeById=presentationModel.nodeById;
 const activeProfile=profileRows.find(item=>item.profile_id===profileId)||null;
 const activeLabId=activeProfile?.scope_type==="LAB"?activeProfile.lab_id:"";
 const [bindingForm,setBindingForm]=useState({provider_id:"gns3",endpoint_url:"http://127.0.0.1:3080",provider_workspace_id:"",gns3_project_id:"",controller_device_id:"",credential_id:""});
 const providerBinding=useAsyncLoader(()=>activeLabId?api.topologyProviderBinding(activeLabId):Promise.resolve({binding:null}),[activeLabId],{enabled:Boolean(activeLabId),queryKey:"topology-provider-binding"});
 const liveObservations=useAsyncLoader(()=>showLiveObservations&&activeLabId?api.providerObservations(activeLabId,1):Promise.resolve({items:[]}),[showLiveObservations,activeLabId],{enabled:Boolean(showLiveObservations&&activeLabId),queryKey:"topology-live-observations"});
 const latestLiveObservation=showLiveObservations?(liveObservations.data?.items?.[0]||null):null;
 const liveObservedNodeStates=latestLiveObservation?.snapshot?.node_states||latestLiveObservation?.snapshot?.nodes||{};
 const applyHistory=useAsyncLoader(()=>profileId&&activeLabId?api.topologyApplies(profileId):Promise.resolve({items:[]}),[profileId,activeLabId],{enabled:Boolean(profileId&&activeLabId),queryKey:"topology-apply-history"});
 const providerDevices=useAsyncLoader(()=>activeLabId&&projectId?api.devices(projectId,activeLabId,"ACTIVE"):Promise.resolve({items:[]}),[activeLabId,projectId],{enabled:Boolean(activeLabId&&projectId),queryKey:"topology-provider-devices"});
 const providerCredentials=useAsyncLoader(()=>bindingForm.controller_device_id?api.credentials(projectId,bindingForm.controller_device_id):Promise.resolve({items:[]}),[projectId,bindingForm.controller_device_id],{enabled:Boolean(projectId&&bindingForm.controller_device_id),queryKey:"topology-provider-credentials"});
 const nodeCredentials=useAsyncLoader(()=>projectId?api.credentials(projectId):Promise.resolve({items:[]}),[projectId],{enabled:Boolean(projectId&&canPerform(user,"credentials.read",projectId||null)),queryKey:"topology-node-credential-references"});
 const configurationProfiles=useAsyncLoader(()=>projectId?api.configurationProfiles(projectId):Promise.resolve({items:[]}),[projectId],{enabled:Boolean(projectId&&canPerform(user,"configurations.read",projectId||null)),queryKey:"topology-node-configuration-profiles"});
 const [providerCatalog,setProviderCatalog]=useState(null);
 const [providerPlan,setProviderPlan]=useState(null);
 const [providerInterfaces,setProviderInterfaces]=useState(null);
 const [reconciliation,setReconciliation]=useState(null);
 const [lastApply,setLastApply]=useState(null);
 const [confirmApply,setConfirmApply]=useState(false);
 const [providerBusy,setProviderBusy]=useState(false);
 const [providerError,setProviderError]=useState("");
 const selectedNodeRecord=nodes.find(item=>item.id===selectedNode)||null;
 const selectedLinkRecord=links.find(item=>item.id===selectedLink)||null;
 const canManage=canPerform(user,"topology.manage",projectId||null);
 const canPublish=canPerform(user,"topology.publish",projectId||null);
 const canManageProvider=canPerform(user,"topology.provider.manage",projectId||null);
 const canOperateProvider=canPerform(user,"topology.provider.operate",projectId||null);
 const canApplyTopology=canPerform(user,"topology.apply",projectId||null);
 const canManageDevices=canPerform(user,"devices.manage",projectId||null);
 const [roleFilter,setRoleFilter]=useState("ALL");
 const [zoneFilter,setZoneFilter]=useState("ALL");
 const [healthFilter,setHealthFilter]=useState("ALL");
 const [layoutMode,setLayoutMode]=useState("LOGICAL");
 const [showMinimap,setShowMinimap]=useState(true);
 const [userLayoutDirty,setUserLayoutDirty]=useState(false);
 const [savingLayout,setSavingLayout]=useState(false);
 const [syncDevicesBusy,setSyncDevicesBusy]=useState(false);
 const driftRecords=useAsyncLoader(()=>projectId&&activeLabId&&typeof api.driftRecords==="function"?api.driftRecords(projectId,{lab_id:activeLabId,status:"OPEN"}):Promise.resolve({items:[]}),[projectId,activeLabId],{enabled:Boolean(projectId&&activeLabId&&canPerform(user,"devices.read",projectId||null)),queryKey:"topology-open-drift"});
 const deployReadiness=useAsyncLoader(()=>projectId&&activeLabId&&revisionId&&typeof api.deployReadiness==="function"?api.deployReadiness(projectId,activeLabId,revisionId):Promise.resolve(null),[projectId,activeLabId,revisionId],{enabled:Boolean(projectId&&activeLabId&&revisionId),queryKey:"topology-deploy-readiness"});
 const openDriftByDevice=useMemo(()=>{
  const map={};
  for(const item of (driftRecords.data?.items||[])){
   if(item?.device_id)map[item.device_id]=item;
  }
  return map;
 },[driftRecords.data]);
 async function syncRevisionToDevices(){
  if(!profileId||!revisionId||!activeLabId||typeof api.syncTopologyDevices!=="function")return;
  setSyncDevicesBusy(true);setError("");
  try{
   const res=await api.syncTopologyDevices(profileId,revisionId,{lab_id:activeLabId});
   await providerDevices.reload().catch(()=>null);
   setNotice(`Synced ${res?.created?.length||0} new and ${res?.updated?.length||0} existing device(s) into Inventory.`);
  }catch(exc){setError(exc.message||"Device synchronization failed.");}
  finally{setSyncDevicesBusy(false);}
 }
 const binding=providerBinding.data?.binding||null;
 const deviceRows=providerDevices.data?.items||[];
 const credentialRows=(providerCredentials.data?.items||[]).filter(item=>item.credential_type==="API_TOKEN"&&item.status==="ACTIVE");

 useEffect(()=>{
  if(workspace.activeProjectId&&projectRows.some(item=>item.project_id===workspace.activeProjectId)){
   if(projectId!==workspace.activeProjectId){
    setProjectId(workspace.activeProjectId);setProfileId("");setRevisionId("");resetEditorDefinition(emptyDefinition());
   }
  }else if(!projectId&&projectRows.length){
   const first=projectRows[0].project_id;
   setProjectId(first);workspace.selectProject(first);
  }
 },[projects.data,projectId,workspace.activeProjectId]);
 useEffect(()=>{if(!profileId&&profileRows.length)setProfileId(profileRows[0].profile_id);},[profiles.data,profileId]);
 useEffect(()=>{setProviderInterfaces(null);},[selectedNode,activeLabId]);
 useEffect(()=>{
  setProviderCatalog(null);setProviderPlan(null);setProviderInterfaces(null);setReconciliation(null);setLastApply(null);
  setConfirmApply(false);setProviderError("");
  setBindingForm({provider_id:"gns3",endpoint_url:"http://127.0.0.1:3080",provider_workspace_id:"",gns3_project_id:"",controller_device_id:"",credential_id:""});
 },[activeLabId]);
 useEffect(()=>{
  const item=providerBinding.data?.binding;
  if(item)setBindingForm({provider_id:item.provider_id||"gns3",endpoint_url:item.endpoint_url,
   provider_workspace_id:item.provider_workspace_id||item.gns3_project_id||"",gns3_project_id:item.gns3_project_id||item.provider_workspace_id||"",
   controller_device_id:item.controller_device_id,credential_id:item.credential_id});
 },[providerBinding.data]);
 useEffect(()=>{
  if(!credentialRows.some(item=>item.credential_id===bindingForm.credential_id))
   setBindingForm(value=>({...value,credential_id:credentialRows[0]?.credential_id||""}));
 },[providerCredentials.data]);
 useEffect(()=>{
  if(!profileId){loadedRevisionProfileRef.current="";return;}
  if(!revisions.data||revisions.loading||loadedRevisionProfileRef.current===profileId)return;
  loadedRevisionProfileRef.current=profileId;
  const first=revisionRows[0];
  setRevisionId(first?.revision_id||"");
  resetEditorDefinition(first?.definition||emptyDefinition());
 },[profileId,revisions.data,revisions.loading]);
 useEffect(()=>{
  let active=true;
  if(!revisionId||typeof api.topologyUserLayout!=="function")return undefined;
  api.topologyUserLayout(revisionId,projectId||"").then(res=>{
   if(!active||!res?.positions||!Object.keys(res.positions).length)return;
   setEditorDefinition(cur=>({
    ...cur,
    nodes:(cur.nodes||[]).map(n=>res.positions[n.id]?{...n,x:res.positions[n.id].x,y:res.positions[n.id].y}:n),
   }),{record:false});
   setUserLayoutDirty(false);
  }).catch(()=>{});
  return()=>{active=false;};
 },[revisionId,projectId]);
 async function saveUserCanvasLayout(){
  if(!revisionId||typeof api.saveTopologyUserLayout!=="function")return;
  setSavingLayout(true);
  try{
   const positions=Object.fromEntries(nodes.map(n=>[n.id,{x:n.x,y:n.y}]));
   await api.saveTopologyUserLayout(revisionId,{project_id:projectId||undefined,positions,viewport});
   setUserLayoutDirty(false);
   setNotice("Personal canvas layout saved without mutating the immutable TopologyRevision.");
  }catch(exc){setError(exc.message||"Failed to save canvas layout.");}
  finally{setSavingLayout(false);}
 }
 async function discardUserCanvasLayout(){
  if(revisionId&&typeof api.resetTopologyUserLayout==="function"){
   await api.resetTopologyUserLayout(revisionId,projectId||"").catch(()=>{});
  }
  if(selectedRevision?.definition)resetEditorDefinition(selectedRevision.definition);
  setUserLayoutDirty(false);
 }
 useEffect(()=>{
  if(!revisionId){
   const draft=createDefaultPresentation(definitionRef.current||emptyDefinition());
   setPresentationDraft(draft);setPresentationDirty(false);
   setViewport(fitPresentationViewport(resolveTopologyPresentation(definitionRef.current||emptyDefinition(),draft).nodes));
   return;
  }
  const matching=(presentationRevisions.data?.items||[]).filter(item=>item.topology_revision_id===revisionId&&item.presentation).sort((a,b)=>(b.revision_number||0)-(a.revision_number||0));
  const selected=matching[0]?.presentation||createDefaultPresentation(revisionRows.find(item=>item.revision_id===revisionId)?.definition||definitionRef.current);
  setPresentationDraft(selected);setPresentationDirty(false);
  if(selected.viewport?.width&&selected.viewport?.height)setViewport({x:selected.viewport.x,y:selected.viewport.y,width:selected.viewport.width,height:selected.viewport.height});
  else setViewport(fitPresentationViewport(resolveTopologyPresentation(revisionRows.find(item=>item.revision_id===revisionId)?.definition||definitionRef.current,selected).nodes));
 },[revisionId,presentationRevisions.data,revisions.data]);
 useEffect(()=>{
  if(!nodes.some(item=>item.id===linkForm.source_node_id))
   setLinkForm(value=>({...value,source_node_id:nodes[0]?.id||""}));
 },[definition.nodes]);
 useEffect(()=>{
  if(!nodes.some(item=>item.id===linkForm.target_node_id))
   setLinkForm(value=>({...value,target_node_id:nodes[1]?.id||nodes[0]?.id||""}));
 },[definition.nodes]);



 async function importPacketTracer(event){
  event.preventDefault();
  if(!canManage||!projectId||!packetTracerFile||!packetTracerName.trim())return;
  if(packetTracerScope==="LAB"&&!packetTracerLabId.trim()){
   setError("Enter the Lab ID for a Lab-scoped Packet Tracer import.");return;
  }
  setPacketTracerBusy(true);setError("");setNotice("");setPacketTracerResult(null);
  try{
   const payload=new FormData();
   payload.set("project_id",projectId);
   payload.set("name",packetTracerName.trim());
   payload.set("scope_type",packetTracerScope);
   if(packetTracerScope==="LAB")payload.set("scope_id",packetTracerLabId.trim());
   payload.set("file",packetTracerFile);
   const result=await api.importPacketTracerTopology(payload);
   setPacketTracerResult(result);
   loadedRevisionProfileRef.current=result.profile.profile_id;
   setProfileId(result.profile.profile_id);
   setRevisionId(result.revision.revision_id);
   const importedDef=result.revision.definition||emptyDefinition();
   resetEditorDefinition(importedDef);
   const defaultPres=createDefaultPresentation(importedDef);
   setPresentationDraft(defaultPres);
   setPresentationDirty(false);
   setViewport(fitPresentationViewport(resolveTopologyPresentation(importedDef,defaultPres).nodes));
   setNotice("Packet Tracer project imported as a new immutable native source and a DRAFT topology revision. Provider templates remain unmapped until explicitly selected.");
   setPacketTracerFile(null);
   setActivePopout("");
   await Promise.allSettled([profiles.reload(),revisions.reload(),nativeSources.reload()]);
  }catch(exc){
   setError(exc.message||"Packet Tracer import failed.");
  }finally{
   setPacketTracerBusy(false);
  }
 }
 async function exportPacketTracer(sourceId){
  if(!canManage||!profileId||!revisionId)return;
  setPacketTracerBusy(true);setError("");setNotice("");
  try{
   const result=await api.exportPacketTracerRevision(profileId,sourceId,revisionId);
   downloadBlobFile(result.blob,result.filename||"packet-tracer-export.pkt");
   setNotice("Packet Tracer .pkt export generated and codec-read-back verified. Reopening in the Packet Tracer desktop application has not been verified by this environment.");
  }catch(exc){
   setError(exc.message||"Packet Tracer export failed.");
  }finally{
   setPacketTracerBusy(false);
  }
 }

 async function importNativeProject(event){
  event.preventDefault();
  if(!canManage||!projectId||!nativeFile||!nativeName.trim())return;
  if(nativeScope==="LAB"&&!nativeLabId.trim()){
   setError("Enter the Lab ID for a Lab-scoped native topology import.");return;
  }
  setNativeBusy(true);setError("");setNotice("");setNativeImportResult(null);
  try{
   const payload=new FormData();
   payload.set("project_id",projectId);
   payload.set("name",nativeName.trim());
   payload.set("scope_type",nativeScope);
   if(nativeScope==="LAB")payload.set("scope_id",nativeLabId.trim());
   payload.set("file",nativeFile);
   const result=await api.importNativeTopology(payload);
   setNativeImportResult(result);
   loadedRevisionProfileRef.current=result.profile.profile_id;
   setProfileId(result.profile.profile_id);
   setRevisionId(result.revision.revision_id);
   const importedDef=result.revision.definition||emptyDefinition();
   resetEditorDefinition(importedDef);
   const importedPres=result.presentation?.presentation||createDefaultPresentation(importedDef);
   setPresentationDraft(importedPres);
   setPresentationDirty(false);
   if(importedPres.viewport?.width&&importedPres.viewport?.height){
    setViewport({x:importedPres.viewport.x,y:importedPres.viewport.y,width:importedPres.viewport.width,height:importedPres.viewport.height});
   }else{
    setViewport(fitPresentationViewport(resolveTopologyPresentation(importedDef,importedPres).nodes));
   }
   setNativeFile(null);
   setActivePopout("");
   setNotice(result.report?.format_id+" project imported into a new DRAFT topology profile. Publish the canonical and presentation revisions before export.");
   await Promise.allSettled([profiles.reload(),revisions.reload(),presentationRevisions.reload(),nativeArtifacts.reload()]);
  }catch(exc){
   setError(exc.message||"Native topology import failed.");
  }finally{
   setNativeBusy(false);
  }
 }
 async function convertNativeProject(event){
  event.preventDefault();
  if(!canManage||!projectId||!conversionSourceFile||!conversionTemplateFile)return;
  setConversionBusy(true);setError("");setNotice("");setConversionReport(null);
  try{
   const payload=new FormData();
   payload.set("project_id",projectId);
   payload.set("source_file",conversionSourceFile);
   payload.set("target_template",conversionTemplateFile);
   if(conversionMapping.trim())payload.set("mapping_json",conversionMapping.trim());
   const result=await api.convertNativeTopology(payload);
   downloadBlobFile(result.blob,result.filename||"native-topology-conversion");
   setConversionSourceFile(null);setConversionTemplateFile(null);
   setConversionReport(result.report||null);
   await nativeOperations.reload().catch(()=>null);
   setNotice("Structure-preserving cross-vendor project created from the destination template. Review the conversion report; configurations, models and assets are not translated.");
  }catch(exc){
   setError(exc.message||"Cross-vendor topology conversion failed.");
  }finally{
   setConversionBusy(false);
  }
 }
 async function saveNativeConfiguration(event){
  event.preventDefault();
  if(!canManage||!profileId||!selectedRevision||selectedRevision.status!=="PUBLISHED"||!nativeConfigFile||!nativeConfigNode||!nativeConfigDevice)return;
  setNativeConfigBusy(true);setError("");setNotice("");
  try{
   const payload=new FormData();
   payload.set("topology_revision_id",selectedRevision.revision_id);
   payload.set("logical_node_id",nativeConfigNode);
   payload.set("device_id",nativeConfigDevice);
   payload.set("configuration_kind",nativeConfigKind);
   payload.set("format_id",nativeConfigFormat);
   payload.set("file",nativeConfigFile);
   await api.createNativeConfigurationSnapshot(profileId,payload);
   setNativeConfigFile(null);
   await nativeConfigurations.reload().catch(()=>null);
   setNotice("Immutable native configuration snapshot saved with the observed platform/version and capability SHA-256.");
  }catch(exc){setError(exc.message||"Native configuration snapshot could not be saved.");}
  finally{setNativeConfigBusy(false);}
 }
 async function downloadNativeConfiguration(snapshotId){
  try{
   const result=await api.downloadNativeConfigurationSnapshot(profileId,snapshotId);
   downloadBlobFile(result.blob,result.filename||"native-configuration.txt");
  }catch(exc){setError(exc.message||"Native configuration download failed.");}
 }
 async function createNativeReconciliation(){
  if(!canManage||!profileId||!selectedRevision||selectedRevision.status!=="PUBLISHED"||!nativeReconciliationSource||!nativeReconciliationPresentation)return;
  setNativeReconciliationBusy(true);setError("");setNotice("");
  try{
   const result=await api.reconcileNativeTopology(profileId,{
    topology_revision_id:selectedRevision.revision_id,
    presentation_id:nativeReconciliationPresentation.presentation_id,
    source_id:nativeReconciliationSource.source_id,
   });
   setSelectedNativeReconciliationId(result.reconciliation_id);
   await Promise.all([
    nativeReconciliations.reload().catch(()=>null),
    nativeOperations.reload().catch(()=>null),
   ]);
   setNotice("Immutable native reconciliation snapshot saved. Review findings and any recovery-required operations before planning further changes.");
  }catch(exc){
   setError(exc.message||"Native topology reconciliation failed.");
  }finally{
   setNativeReconciliationBusy(false);
  }
 }
 async function exportNativeProject(sourceId){
  if(!canManage||!profileId||!selectedRevision)return;
  const presentation=presentationRevisionRows.find(item=>item.status==="PUBLISHED"&&item.source_artifact_id===sourceId&&item.topology_revision_id===revisionId);
  if(selectedRevision.status!=="PUBLISHED"||!presentation){
   setError("Publish the selected topology revision and its matching native presentation snapshot before exporting.");return;
  }
  setNativeBusy(true);setError("");setNotice("");
  try{
   const result=await api.exportNativeTopologyArtifact(profileId,sourceId,revisionId,presentation.presentation_id);
   downloadBlobFile(result.blob,result.filename||"native-topology-export");
   await nativeOperations.reload().catch(()=>null);
   setNotice("Native project serialized and source-integrity checked. The originating GNS3, CML or EVE-NG application reopen is still an external acceptance test.");
  }catch(exc){
   setError(exc.message||"Native topology export failed.");
  }finally{
   setNativeBusy(false);
  }
 }

 function appendSessionLog(level,message){
  const entry={id:localId("log"),at:new Date().toISOString(),level,message:String(message||"")};
  setSessionLogs(items=>[entry,...items].slice(0,100));
 }
 function updateNodeField(nodeId,field,value){
  if(!canManage)return;
  setEditorDefinition(current=>({
   ...current,
   nodes:current.nodes.map(node=>{
    if(node.id!==nodeId)return node;
    const next={...node};
    if(value===undefined||value===null||value==="")delete next[field];
    else next[field]=value;
    return next;
   }),
  }));
 }
 function addNodeFromPalette(item,point){
  if(!canManage)return null;
  if(nodes.length>=128){setError("The canonical topology limit is 128 nodes.");return null;}
  const ordinal=nodes.length+1;
  const angle=(ordinal-1)*0.9;
  const radius=point?0:Math.min(180,36*(ordinal%5));
  const defaultX=Math.round(viewport.x+viewport.width*0.5+Math.cos(angle)*radius);
  const defaultY=Math.round(viewport.y+viewport.height*0.46+Math.sin(angle)*radius);
  const node={
   id:localId("node"),name:item.label+" "+ordinal,node_type:item.node_type,template_id:"",
   x:Math.max(40,Math.min(9960,Math.round(point?.x??defaultX))),
   y:Math.max(40,Math.min(9960,Math.round(point?.y??defaultY))),
   properties:{},vendor:item.vendor,operating_system:item.operating_system,image:item.image,interfaces:[],
  };
  setEditorDefinition(value=>({...value,nodes:[...value.nodes,node]}));
  setSelectedNode(node.id);setSelectedNodes([node.id]);setSelectedLink("");setLinkEditForm(null);
  setNotice("Added "+node.name+" ("+(item.vendor||node.node_type)+") to canvas. Click node to configure like Packet Tracer.");
  appendSessionLog("INFO","Added logical node "+node.name+" ("+node.node_type+")");
  return node;
 }
 function startPaletteDrag(event,item){
  if(!canManage){event.preventDefault();return;}
  const index=NODE_PALETTE.indexOf(item);
  event.dataTransfer?.setData("application/x-netregress-topology-node",String(index));
  event.dataTransfer?.setData("text/plain","netregress-topology-node:"+index);
  if(event.dataTransfer)event.dataTransfer.effectAllowed="copy";
 }
 function allowPaletteDrop(event){
  if(!canManage)return;
  event.preventDefault();
  if(event.dataTransfer)event.dataTransfer.dropEffect="copy";
  setPaletteDropActive(true);
 }
 function dropPaletteNode(event){
  event.preventDefault();setPaletteDropActive(false);
  if(!canManage)return;
  const raw=event.dataTransfer?.getData("application/x-netregress-topology-node")
   ||event.dataTransfer?.getData("text/plain")?.replace("netregress-topology-node:","");
  if(typeof raw!=="string"||!raw.trim())return;
  const index=Number(raw);
  if(!Number.isInteger(index)||index<0||index>=NODE_PALETTE.length)return;
  addNodeFromPalette(NODE_PALETTE[index],canvasPoint(event));
 }
 function autoLayoutDraft(){
  if(!canManage||!nodes.length)return;
  if(isNativePresentation){
   const initial=presentationDraft||activePresentation;
   const resolved=resolveTopologyPresentation(definitionRef.current,initial);
   const layoutInput={
    ...definitionRef.current,
    nodes:resolved.nodes.map(node=>({...node,x:node.canvasX,y:node.canvasY})),
   };
   const arranged=autoLayoutTopology(layoutInput);
   const positions=new Map(arranged.nodes.map(node=>[node.id,{x:node.x,y:node.y}]));
   const current=new Map((initial.nodes||[]).map(item=>[item.node_id,item]));
   const coordinateSpace=initial.coordinate_space||{};
   const canvas=initial.canvas||{width:1000,height:620};
   const next={
    ...initial,
    nodes:(definitionRef.current.nodes||[]).map(node=>{
     const saved=current.get(node.id)||{node_id:node.id,x:node.x,y:node.y,width:136,height:68,label:node.name||node.id,z_index:0};
     const point=positions.get(node.id);
     if(!point)return saved;
     const native=canvasPointToPresentation(point.x,point.y,coordinateSpace,canvas);
     return {...saved,x:native.x,y:native.y};
    }),
   };
   setPresentationDraft(next);setPresentationDirty(true);
   setViewport(fitPresentationViewport(resolveTopologyPresentation(definitionRef.current,next).nodes));
   setNotice("Automatic layout applied to the presentation only; canonical topology intent and native identities are unchanged.");
   appendSessionLog("INFO","Applied automatic presentation layout to "+nodes.length+" nodes");
   return;
  }
  const arranged=autoLayoutTopology(definitionRef.current);
  setEditorDefinition(arranged);
  setViewport(fitTopologyViewport(arranged.nodes));
  setNotice("Automatic layered layout applied to the local draft.");
  appendSessionLog("INFO","Applied automatic topology layout to "+nodes.length+" nodes");
 }
 function addNodeInterface(nodeId){
  if(!canManage)return;
  const name=String(interfaceForm.name||"").trim();
  const adapter=Number(interfaceForm.adapter),port=Number(interfaceForm.port);
  if(!name||!Number.isInteger(adapter)||!Number.isInteger(port)||adapter<0||adapter>255||port<0||port>255){
   setError("Enter an interface name and valid adapter/port numbers from 0 to 255.");return;
  }
  const existing=nodes.find(node=>node.id===nodeId)?.interfaces||[];
  if(existing.length>=64){setError("A logical node can declare at most 64 interfaces.");return;}
  if(existing.some(item=>item.name===name||(item.adapter===adapter&&item.port===port))){
   setError("Interface names and adapter/port assignments must be unique on a node.");return;
  }
  const item={name,adapter,port,mode:interfaceForm.mode};
  if(interfaceForm.ip_address.trim())item.ip_address=interfaceForm.ip_address.trim();
  if(String(interfaceForm.vlan_id).trim())item.vlan_id=Number(interfaceForm.vlan_id);
  updateNode(nodeId,{interfaces:[...existing,item].sort((a,b)=>a.adapter-b.adapter||a.port-b.port)});
  setInterfaceForm(value=>({...value,name:"Ethernet"+(existing.length+1),port:Number(value.port)+1,ip_address:"",vlan_id:""}));
  setError("");
  appendSessionLog("INFO","Added planned interface "+name+" to "+nodeId);
 }
 function removeNodeInterface(nodeId,interfaceName){
  if(!canManage)return;
  const referenced=links.some(link=>
   (link.source_node_id===nodeId&&link.source_interface_name===interfaceName)
   ||(link.target_node_id===nodeId&&link.target_interface_name===interfaceName)
  );
  if(referenced){setError("This interface is referenced by a link. Remove or reassign that link first.");return;}
  const node=nodes.find(item=>item.id===nodeId);
  updateNode(nodeId,{interfaces:(node?.interfaces||[]).filter(item=>item.name!==interfaceName)});
 }
 function updateNodeInterface(nodeId,interfaceName,patch){
  if(!canManage)return;
  const node=nodes.find(item=>item.id===nodeId);
  updateNode(nodeId,{interfaces:(node?.interfaces||[]).map(item=>item.name===interfaceName?{...item,...patch}:item)});
 }
 function chooseTopologyPort(node,interfaceItem){
  if(!canManage)return;
  const selected={node_id:node.id,interface_name:interfaceItem.name,adapter:interfaceItem.adapter,port:interfaceItem.port};
  if(!portSelection){
   setPortSelection(selected);
   setNotice("Source port "+node.name+" · "+interfaceItem.name+" selected. Choose a destination port.");
   return;
  }
  if(portSelection.node_id===selected.node_id){
   setError("A topology link must connect two different logical nodes.");
   setPortSelection(selected);return;
  }
  if(links.length>=512){setError("The canonical topology limit is 512 links.");setPortSelection(null);return;}
  const link={
   id:localId("link"),
   source_node_id:portSelection.node_id,source_adapter:portSelection.adapter,source_port:portSelection.port,
   source_interface_name:portSelection.interface_name,
   target_node_id:selected.node_id,target_adapter:selected.adapter,target_port:selected.port,
   target_interface_name:selected.interface_name,link_type:"ETHERNET",
  };
  setEditorDefinition(value=>({...value,links:[...value.links,link]}));
  setSelectedLink(link.id);setSelectedNodes([]);setSelectedNode("");setLinkEditForm({...link});
  setPortSelection(null);
  setNotice("Logical link created from the selected ports. Validate before saving.");
  appendSessionLog("INFO","Connected "+portSelection.node_id+"/"+portSelection.interface_name+" to "+selected.node_id+"/"+selected.interface_name);
 }
 function setEditorDefinition(next,{record=true,previous}={}){
  const current=definitionRef.current,candidate=typeof next==="function"?next(current):next,baseline=previous||current;
  if((record&&JSON.stringify(baseline)===JSON.stringify(candidate))||(!record&&JSON.stringify(current)===JSON.stringify(candidate)))return;
  if(record)historyRef.current.commit(candidate,baseline);else historyRef.current.replace(candidate);
  definitionRef.current=candidate;setDefinition(candidate);setValidation(null);
  if(record)setHistoryVersion(value=>value+1);
 }
 function resetEditorDefinition(next){
  const value=next||emptyDefinition();historyRef.current.reset(value);definitionRef.current=value;setDefinition(value);
  setHistoryVersion(value=>value+1);setSelectedNode("");setSelectedNodes([]);setSelectedLink("");setLinkEditForm(null);setPortSelection(null);setValidation(null);
 }
 function undoTopologyEdit(){const value=historyRef.current.undo();if(!value)return;definitionRef.current=value;setDefinition(value);setSelectedNodes(ids=>ids.filter(id=>value.nodes.some(node=>node.id===id)));setSelectedNode(id=>value.nodes.some(node=>node.id===id)?id:"");setSelectedLink(id=>value.links.some(link=>link.id===id)?id:"");setValidation(null);setHistoryVersion(v=>v+1);}
 function redoTopologyEdit(){const value=historyRef.current.redo();if(!value)return;definitionRef.current=value;setDefinition(value);setSelectedNodes(ids=>ids.filter(id=>value.nodes.some(node=>node.id===id)));setSelectedNode(id=>value.nodes.some(node=>node.id===id)?id:"");setSelectedLink(id=>value.links.some(link=>link.id===id)?id:"");setValidation(null);setHistoryVersion(v=>v+1);}
 function copyTopology(){const value=copyTopologySelection(definitionRef.current,selectedNodes,selectedLink);if(!value.nodes.length){clipboardRef.current=null;return;}clipboardRef.current=value;setNotice(value.nodes.length+" node(s) and "+value.links.length+" internal link(s) copied.");}
 function pasteTopology(){if(!canManage||!clipboardRef.current)return;try{const result=pasteTopologySelection(definitionRef.current,clipboardRef.current,{offset:40,idFactory:localId});setEditorDefinition(result.definition);setSelectedNodes(result.nodeIds);setSelectedNode(result.nodeIds[0]||"");setSelectedLink("");setNotice(result.nodeIds.length+" node(s) pasted with new logical IDs.");}catch(exc){setError(exc.message||"Clipboard content could not be pasted.");}}
 function deleteSelectedTopology(){if(!canManage||(!selectedNodes.length&&!selectedLink))return;setEditorDefinition(removeTopologySelection(definitionRef.current,selectedNodes,selectedLink));setSelectedNodes([]);setSelectedNode("");setSelectedLink("");setLinkEditForm(null);setPortSelection(null);setHoveredNodeId("");setInspectorOpen(false);}
 function selectCanvasLink(link){setSelectedLink(link.id);setSelectedNodes([]);setSelectedNode("");setLinkEditForm({...link,link_type:link.link_type||"ETHERNET"});setInspectorOpen(true);}
 function saveSelectedLink(event){event?.preventDefault?.();if(!canManage||!selectedLink||!linkEditForm)return;const next={...linkEditForm,source_adapter:Number(linkEditForm.source_adapter),source_port:Number(linkEditForm.source_port),target_adapter:Number(linkEditForm.target_adapter),target_port:Number(linkEditForm.target_port)};setEditorDefinition(value=>({...value,links:value.links.map(item=>item.id===selectedLink?next:item)}));setNotice("Link endpoint references updated. Validate before saving a revision.");appendSessionLog("INFO","Updated link "+selectedLink+" interface and network intent");}
 function startNodeDrag(event,nodeId){
  event.preventDefault();event.stopPropagation();
  if(linkMode&&canManage){
   const clickedNode=nodes.find(item=>item.id===nodeId);
   if(clickedNode){
    if(!portSelection){
     const iface=(clickedNode.interfaces&&clickedNode.interfaces[0])||{name:"eth0",adapter:0,port:0};
     setPortSelection({node_id:clickedNode.id,interface_name:iface.name,adapter:iface.adapter,port:iface.port});
     setNotice("Quick Link: source "+clickedNode.name+" selected. Click destination node.");
    }else if(portSelection.node_id!==clickedNode.id){
     const iface=(clickedNode.interfaces&&clickedNode.interfaces[0])||{name:"eth0",adapter:0,port:0};
     chooseTopologyPort(clickedNode,iface);
     setLinkMode(false);
    }
   }
   return;
  }
  pointerStartRef.current={nodeId,clientX:event.clientX,clientY:event.clientY,hasModifier:Boolean(event.ctrlKey||event.metaKey||event.shiftKey)};
  if(!canManage){setSelectedNodes([nodeId]);setSelectedNode(nodeId);setSelectedLink("");setInspectorOpen(true);return;}
  if(event.ctrlKey||event.metaKey||event.shiftKey){const next=selectedNodes.includes(nodeId)?selectedNodes.filter(id=>id!==nodeId):[...selectedNodes,nodeId];setSelectedNodes(next);setSelectedNode(next[next.length-1]||"");setSelectedLink("");return;}
  if(presentationLayerLocked(renderNodeById[nodeId]?.layout,presentationModel.layers)){setNotice("This native presentation layer is locked; its node placement is read-only.");setSelectedNodes([nodeId]);setSelectedNode(nodeId);setInspectorOpen(true);return;}
  const ids=selectedNodes.includes(nodeId)?selectedNodes:[nodeId];setSelectedNodes(ids);setSelectedNode(nodeId);setSelectedLink("");
  if(isNativePresentation){
   const initial=presentationDraft||activePresentation;
   dragSessionRef.current={mode:"presentation",nodeIds:ids.slice(),start:canvasPoint(event),initialPresentation:JSON.parse(JSON.stringify(initial))};
  }else{
   dragSessionRef.current={mode:"topology",nodeIds:ids.slice(),start:canvasPoint(event),initialDefinition:JSON.parse(JSON.stringify(definitionRef.current))};
  }
  setDragging(nodeId);event.currentTarget.setPointerCapture?.(event.pointerId);
 }
 function finishCanvasInteraction(event){
  if(marqueeBox){
   const minX=Math.min(marqueeBox.startX,marqueeBox.currentX);
   const maxX=Math.max(marqueeBox.startX,marqueeBox.currentX);
   const minY=Math.min(marqueeBox.startY,marqueeBox.currentY);
   const maxY=Math.max(marqueeBox.startY,marqueeBox.currentY);
   if(maxX-minX>8&&maxY-minY>8){
    const hit=renderNodes.filter(node=>node.canvasX>=minX&&node.canvasX<=maxX&&node.canvasY>=minY&&node.canvasY<=maxY).map(node=>node.id);
    setSelectedNodes(hit);setSelectedNode(hit[0]||"");setSelectedLink("");
   }
   setMarqueeBox(null);
  }
  const session=dragSessionRef.current;
  if(session?.mode==="topology"){setEditorDefinition(definitionRef.current,{record:true,previous:session.initialDefinition});setUserLayoutDirty(true);}
  const startInfo=pointerStartRef.current;
  pointerStartRef.current=null;
  if(startInfo&&!startInfo.hasModifier&&event&&Math.hypot(event.clientX-startInfo.clientX,event.clientY-startInfo.clientY)<=5){
   setSelectedNode(startInfo.nodeId);setSelectedNodes([startInfo.nodeId]);setSelectedLink("");setInspectorOpen(true);
  }else if(!startInfo&&!marqueeBox&&panning&&event&&Math.hypot(event.clientX-panning.clientX,event.clientY-panning.clientY)<=5&&!(event.ctrlKey||event.metaKey||event.shiftKey)){
   setSelectedNodes([]);setSelectedNode("");setSelectedLink("");setLinkEditForm(null);setHoveredNodeId("");setInspectorOpen(false);
  }
  dragSessionRef.current=null;setDragging("");setPanning(null);
 }
 async function validateDraft(){
  if(!canManage)return null;
  setError("");setNotice("");setValidationLoading(true);
  try{const result=await api.validateTopology({project_id:projectId,profile_id:profileId||undefined,definition:definitionRef.current});setValidation(result);setNotice("Topology definition is valid · SHA-256 "+result.content_sha256);appendSessionLog("INFO","Validated draft: "+result.node_count+" nodes and "+result.link_count+" links");return result;}
  catch(exc){setValidation({valid:false,error:exc.message||"Topology validation failed.",code:exc.code||"INVALID_TOPOLOGY"});setError(exc.message||"Topology validation failed.");appendSessionLog("ERROR","Draft validation failed: "+(exc.message||"Unknown error"));return null;}
  finally{setValidationLoading(false);}
 }
 function selectAllNodes(){const ids=nodes.map(node=>node.id);setSelectedNodes(ids);setSelectedNode(ids[0]||"");setSelectedLink("");}
 function nudgeSelectedNodes(dx,dy){
  if(!canManage||!selectedNodes.length)return;
  if(isNativePresentation){
   const next=movePresentationNodes(presentationDraft||activePresentation,selectedNodes,dx,dy);
   setPresentationDraft(next);setPresentationDirty(true);
  }else{
   setEditorDefinition(moveTopologyNodes(definitionRef.current,selectedNodes,dx,dy));
  }
 }
 useEffect(()=>{
  const handler=event=>{
   if(activePopout)return;
   const mod=event.ctrlKey||event.metaKey,key=String(event.key||"").toLowerCase();
   if(inspectorOpen){
    if((key==="delete"||key==="backspace")&&!isEditableTarget(event.target)&&canManage&&(selectedNodes.length||selectedLink)){
     event.preventDefault();deleteSelectedTopology();
    }
    return;
   }
   if(isEditableOrModalTarget(event.target))return;
   if(mod&&key==="z"){event.preventDefault();event.shiftKey?redoTopologyEdit():undoTopologyEdit();return;}
   if(mod&&key==="y"){event.preventDefault();redoTopologyEdit();return;}
   if(mod&&key==="a"){event.preventDefault();selectAllNodes();return;}
   if(mod&&key==="c"){event.preventDefault();copyTopology();return;}
   if(mod&&key==="v"){event.preventDefault();pasteTopology();return;}
   if(key==="delete"||key==="backspace"){if(canManage&&(selectedNodes.length||selectedLink)){event.preventDefault();deleteSelectedTopology();}return;}
   if(key==="+"||key==="="){event.preventDefault();zoomCanvas(0.8);return;}
   if(key==="-"){event.preventDefault();zoomCanvas(1.25);return;}
   if(key==="0"||key==="f"){if(!mod){event.preventDefault();fitCanvas();}return;}
   if(key==="g"){if(!mod){event.preventDefault();setSnapToGrid(v=>!v);}return;}
   if(key==="arrowup"||key==="arrowdown"||key==="arrowleft"||key==="arrowright"){
    event.preventDefault();
    if(selectedNodes.length&&canManage){
     const step=event.shiftKey?2:(snapToGrid?(Number(presentationModel.grid.size)||25):10);
     const dx=key==="arrowleft"?-step:key==="arrowright"?step:0;
     const dy=key==="arrowup"?-step:key==="arrowdown"?step:0;
     nudgeSelectedNodes(dx,dy);
    }else{
     const panStep=40;
     const dx=key==="arrowleft"?-panStep:key==="arrowright"?panStep:0;
     const dy=key==="arrowup"?-panStep:key==="arrowdown"?panStep:0;
     setViewport(v=>({...v,x:Math.max(0,Math.min(10000-v.width,v.x+dx)),y:Math.max(0,Math.min(10000-v.height,v.y+dy))}));
    }
    return;
   }
   if(key==="escape"){
    event.preventDefault();
    if(stampItem){setStampItem(null);return;}
    if(portSelection||linkMode){setPortSelection(null);setLinkMode(false);return;}
    if(marqueeMode||marqueeBox){setMarqueeMode(false);setMarqueeBox(null);return;}
    setSelectedNodes([]);setSelectedNode("");setSelectedLink("");setLinkEditForm(null);
    setHoveredNodeId("");setInspectorOpen(false);
   }
  };
  window.addEventListener("keydown",handler);return()=>window.removeEventListener("keydown",handler);
 },[nodes,selectedNodes,selectedLink,selectedNode,canManage,historyVersion,stampItem,portSelection,linkMode,marqueeMode,marqueeBox,snapToGrid,isNativePresentation,presentationDraft,activePresentation,activePopout,inspectorOpen]);

 const hasUnsavedEdits=()=>{
  if(presentationDirty)return true;
  if(!profileId)return false;
  if((historyRef.current?.cursor??0)>0)return true;
  const baseline=selectedRevision?.definition||emptyDefinition();
  return JSON.stringify(definition)!==JSON.stringify(baseline);
 };
 const confirmDiscardEdits=()=>{
  if(!hasUnsavedEdits())return true;
  if(typeof window==="undefined"||typeof window.confirm!=="function")return true;
  return window.confirm("You have unsaved topology edits. Discard unsaved changes and continue?");
 };
 useEffect(()=>{
  const onBeforeUnload=event=>{
   if(!hasUnsavedEdits())return;
   event.preventDefault();
   event.returnValue="";
  };
  window.addEventListener("beforeunload",onBeforeUnload);
  return ()=>window.removeEventListener("beforeunload",onBeforeUnload);
 });
 function chooseRevision(id){
  if(id===revisionId||!confirmDiscardEdits())return;
  setRevisionId(id);
  const revision=revisionRows.find(item=>item.revision_id===id);
  resetEditorDefinition(revision?.definition||emptyDefinition());
 }
 async function runMutation(action,success){
  setError("");setNotice("");
  try{
   const result=await mutation.run(action);
   setNotice(success);
   appendSessionLog("INFO",success);
   await Promise.all([profiles.reload().catch(()=>null),revisions.reload().catch(()=>null)]);
   return result;
  }catch(exc){
   setError(exc.message||"Topology operation failed.");
   appendSessionLog("ERROR",exc.message||"Topology operation failed.");
   return null;
  }
 }
 function loadDemoTopology(){
  if(!canManage||!profileId)return;
  const sample=makeDemoTopologyDefinition();
  setEditorDefinition(sample);
  setSelectedNodes([]);setSelectedNode("");setSelectedLink("");setLinkEditForm(null);setPortSelection(null);setInspectorOpen(false);
  const presentation=createDefaultPresentation(sample);
  setPresentationDraft(presentation);setPresentationDirty(false);
  setViewport(applyContainerAspect(fitPresentationViewport(resolveTopologyPresentation(sample,presentation).nodes)));
  setNotice("Loaded a 5-node / 4-link sample into the local draft. It is not saved, provider-mapped or deployed; validate and save a revision when ready.");
  appendSessionLog("INFO","Loaded the local five-node demonstration topology");
 }
 async function createDemoProfileAndLoad(){
  if(!canManage||!projectId)return;
  const stamp=new Date().toISOString().replace(/[-:TZ.]/g,"").slice(0,14);
  const result=await runMutation(()=>api.createTopology({
   project_id:projectId,name:"Topology Studio Demo "+stamp,
   description:"Illustrative five-node branch office topology for canvas walkthroughs.",
   scope_type:"PROJECT",scope_id:projectId,
  }),"Sample topology profile created.");
  if(!result?.profile_id)return;
  loadedRevisionProfileRef.current=result.profile_id;
  setProfileId(result.profile_id);setRevisionId("");
  const sample=makeDemoTopologyDefinition();
  resetEditorDefinition(sample);
  const presentation=createDefaultPresentation(sample);
  setPresentationDraft(presentation);setPresentationDirty(false);
  setViewport(fitPresentationViewport(resolveTopologyPresentation(sample,presentation).nodes));
  setShowProfileForm(false);
  setNotice("Demo profile created with an unsaved 5-node / 4-link draft. Validate and save a revision to persist it.");
  appendSessionLog("INFO","Created a demo profile and loaded the local sample topology");
 }
 async function createProfile(event){
  event.preventDefault();
  const result=await runMutation(()=>api.createTopology({
   project_id:projectId,name:profileForm.name,description:profileForm.description,
   scope_type:scope.scope_type,scope_id:scope.scope_type==="PROJECT"?projectId:scope.scope_id
  }),"Topology profile created.");
  if(result?.profile_id){
   setProfileId(result.profile_id);setRevisionId("");resetEditorDefinition(emptyDefinition());setShowProfileForm(false);
  }
 }
 async function toggleProfileStatus(nextStatus){
  if(!canManage||!profileId)return;
  const updated=await runMutation(()=>api.updateTopologyProfile(profileId,{status:nextStatus}),nextStatus==="ARCHIVED"?"Topology profile archived.":"Topology profile reactivated.");
  if(updated?.profile_id){await profiles.reload().catch(()=>null);}
 }
 function addNode(event){
  event.preventDefault();if(!canManage)return;setError("");setNotice("");
  if(!nodeForm.template_id.trim()){
   setError("Enter the provider template reference. Editing never contacts GNS3.");
   return;
  }
  const node={
   id:localId("node"),name:nodeForm.name.trim(),node_type:nodeForm.node_type,
   template_id:nodeForm.template_id.trim(),x:Number(nodeForm.x),y:Number(nodeForm.y),properties:{}
  };
  setEditorDefinition(value=>({...value,nodes:[...value.nodes,node]}));
  setSelectedNode(node.id);setSelectedNodes([node.id]);setSelectedLink("");
  setNodeForm(value=>({...value,
   name:value.node_type[0]+value.node_type.slice(1).toLowerCase()+" "+(nodes.length+2),
   x:Math.min(880,Number(value.x)+80),y:Math.min(520,Number(value.y)+60)
  }));
 }
 function removeNode(id){
  if(!canManage)return;
  const next=removeTopologySelection(definitionRef.current,[id],"");
  setEditorDefinition(next);
  setSelectedNodes(value=>value.filter(item=>item!==id));
  if(selectedNode===id){setSelectedNode("");setInspectorOpen(false);}
  if(selectedLink&&!next.links.some(item=>item.id===selectedLink)){setSelectedLink("");setLinkEditForm(null);}
 }
 function updateNode(id,patch){
  if(!canManage)return;
  setEditorDefinition(value=>({...value,nodes:value.nodes.map(item=>item.id===id?{...item,...patch}:item)}));
 }
 function addLink(event){
  event.preventDefault();if(!canManage)return;setError("");setNotice("");
  if(!linkForm.source_node_id||!linkForm.target_node_id){
   setError("Select both logical node endpoints.");return;
  }
  if(linkForm.source_node_id===linkForm.target_node_id){
   setError("A link cannot connect a node to itself.");return;
  }
  const link={
   id:localId("link"),source_node_id:linkForm.source_node_id,
   source_adapter:Number(linkForm.source_adapter),source_port:Number(linkForm.source_port),
   target_node_id:linkForm.target_node_id,target_adapter:Number(linkForm.target_adapter),
   target_port:Number(linkForm.target_port)
  };
  setEditorDefinition(value=>({...value,links:[...value.links,link]}));setSelectedLink(link.id);setSelectedNodes([]);setSelectedNode("");setLinkEditForm({...link});
 }
 function removeLink(id){
  if(!canManage)return;
  setEditorDefinition(value=>({...value,links:value.links.filter(item=>item.id!==id)}));if(selectedLink===id){setSelectedLink("");setLinkEditForm(null);}
 }
 function canvasPoint(event){
  const svg=canvasRef.current||event.currentTarget;
  const ctm=typeof svg?.getScreenCTM==="function"?svg.getScreenCTM():null;
  if(ctm&&typeof ctm.inverse==="function"){
   let x,y;
   if(typeof svg.createSVGPoint==="function"){
    const pt=svg.createSVGPoint();
    pt.x=event.clientX;pt.y=event.clientY;
    const local=pt.matrixTransform(ctm.inverse());
    x=local.x;y=local.y;
   }else if(typeof DOMPoint==="function"){
    const local=new DOMPoint(event.clientX,event.clientY).matrixTransform(ctm.inverse());
    x=local.x;y=local.y;
   }
   if(Number.isFinite(x)&&Number.isFinite(y)){
    return isNativePresentation?{x,y}:{x:Math.max(0,Math.min(10000,x)),y:Math.max(0,Math.min(10000,y))};
   }
  }
  const rect=svg.getBoundingClientRect();
  const x=viewport.x+(event.clientX-rect.left)*viewport.width/Math.max(1,rect.width);
  const y=viewport.y+(event.clientY-rect.top)*viewport.height/Math.max(1,rect.height);
  return isNativePresentation?{x,y}:{x:Math.max(0,Math.min(10000,x)),y:Math.max(0,Math.min(10000,y))};
 }
 function startCanvasPan(event){
  const target=event.target;
  const isBackground=target===event.currentTarget||target?.dataset?.canvasBackground==="true";
  if(!isBackground||event.button!==0)return;
  event.preventDefault();
  if(stampItem&&canManage){
   addNodeFromPalette(stampItem,canvasPoint(event));
   if(!event.shiftKey)setStampItem(null);
   return;
  }
  if(event.shiftKey||marqueeMode){
   const point=canvasPoint(event);
   setMarqueeBox({startX:point.x,startY:point.y,currentX:point.x,currentY:point.y});
   event.currentTarget.setPointerCapture?.(event.pointerId);
   return;
  }
  setPanning({clientX:event.clientX,clientY:event.clientY,viewport});
  event.currentTarget.setPointerCapture?.(event.pointerId);
 }
 function jumpCanvasViewport(centerX,centerY){
  setViewport(value=>{
   const nextX=centerX-value.width/2;
   const nextY=centerY-value.height/2;
   return {
    ...value,
    x:isNativePresentation?nextX:clamp(nextX,0,Math.max(0,10000-value.width)),
    y:isNativePresentation?nextY:clamp(nextY,0,Math.max(0,10000-value.height)),
   };
  });
 }
 function applyContainerAspect(vp){
  const ratio=containerAspectRef.current||VIEWPORT_RATIO;
  const nextHeight=vp.width*ratio;
  if(Math.abs(vp.height-nextHeight)<0.5)return vp;
  const centerY=vp.y+vp.height/2;
  const nextY=isNativePresentation?centerY-nextHeight/2:clamp(centerY-nextHeight/2,0,Math.max(0,10000-nextHeight));
  return {...vp,y:nextY,height:nextHeight};
 }
 function zoomCanvas(factor,anchorX=0.5,anchorY=0.5){
  const ratio=containerAspectRef.current||VIEWPORT_RATIO;
  setViewport(value=>applyContainerAspect(isNativePresentation?zoomPresentationViewport(value,factor,anchorX,anchorY):zoomTopologyViewport(value,factor,anchorX,anchorY,ratio)));
  if(isNativePresentation)setPresentationDirty(true);
 }
 function zoomCanvasAtPointer(event){
  event.preventDefault();
  const rect=event.currentTarget.getBoundingClientRect();
  const anchorX=(event.clientX-rect.left)/Math.max(1,rect.width);
  const anchorY=(event.clientY-rect.top)/Math.max(1,rect.height);
  zoomCanvas(event.deltaY<0?0.9:1.1,anchorX,anchorY);
 }
 zoomWheelRef.current=zoomCanvasAtPointer;
 useEffect(()=>{
  const svg=canvasRef.current;
  if(!svg)return;
  const handler=event=>zoomWheelRef.current?.(event);
  svg.addEventListener("wheel",handler,{passive:false});
  return ()=>svg.removeEventListener("wheel",handler);
 },[profileId]);
 useEffect(()=>{
  const el=dropzoneRef.current;
  if(!el)return undefined;
  const syncAspect=()=>{
   const rect=el.getBoundingClientRect();
   if(rect.width>40&&rect.height>40){
    const ratio=rect.height/rect.width;
    containerAspectRef.current=ratio;
    setViewport(current=>{
     const nextHeight=current.width*ratio;
     if(Math.abs(current.height-nextHeight)<0.5)return current;
     const centerY=current.y+current.height/2;
     const nextY=isNativePresentation?centerY-nextHeight/2:clamp(centerY-nextHeight/2,0,Math.max(0,10000-nextHeight));
     return {...current,y:nextY,height:nextHeight};
    });
   }
  };
  syncAspect();
  if(typeof ResizeObserver==="function"){
   const observer=new ResizeObserver(()=>syncAspect());
   observer.observe(el);
   return ()=>observer.disconnect();
  }
  window.addEventListener("resize",syncAspect);
  return ()=>window.removeEventListener("resize",syncAspect);
 },[profileId,paletteOpen,isNativePresentation]);
 function fitCanvas(){
  const ratio=containerAspectRef.current||VIEWPORT_RATIO;
  setViewport(applyContainerAspect(isNativePresentation?fitPresentationViewport(renderNodes):fitTopologyViewport(nodes,ratio)));
  if(isNativePresentation)setPresentationDirty(true);
 }
 function onCanvasPointerMove(event){
  if(marqueeBox){
   const point=canvasPoint(event);
   setMarqueeBox(current=>current?{...current,currentX:point.x,currentY:point.y}:null);
   return;
  }
  if(panning){
   const rect=event.currentTarget.getBoundingClientRect();
   const dx=(event.clientX-panning.clientX)*panning.viewport.width/rect.width;
   const dy=(event.clientY-panning.clientY)*panning.viewport.height/rect.height;
   setViewport({
    ...panning.viewport,
    x:isNativePresentation?panning.viewport.x-dx:Math.max(0,Math.min(10000-panning.viewport.width,panning.viewport.x-dx)),
    y:isNativePresentation?panning.viewport.y-dy:Math.max(0,Math.min(10000-panning.viewport.height,panning.viewport.y-dy))
   });
   if(isNativePresentation)setPresentationDirty(true);
   return;
  }
  const session=dragSessionRef.current;if(!session)return;
  const point=canvasPoint(event),gridStep=Math.max(1,Number(presentationModel.grid.size)||25);
  const snapDelta=value=>snapToGrid?Math.round(value/gridStep)*gridStep:Math.round(value);
  const dx=snapDelta(point.x-session.start.x),dy=snapDelta(point.y-session.start.y);
  if(session.mode==="presentation"){
   setPresentationDraft(movePresentationNodes(session.initialPresentation,session.nodeIds,dx,dy));
   setPresentationDirty(true);
  }else{
   setEditorDefinition(moveTopologyNodes(session.initialDefinition,session.nodeIds,dx,dy),{record:false});
  }
 }
 async function saveRevision(event){
  event.preventDefault();if(!canManage)return;
  const checked=await validateDraft();if(!checked?.valid)return;
  const result=await runMutation(()=>api.createTopologyRevision(profileId,{definition:definitionRef.current}),"Immutable topology draft revision created.");
  if(result?.revision_id){setRevisionId(result.revision_id);resetEditorDefinition(result.definition||definitionRef.current);}
 }
 function payloadZoom(value){return Number((1000/value.width).toFixed(4));}
 async function savePresentationSnapshot(){
  if(!canManage||!profileId||!selectedRevision)return;
  if(JSON.stringify(definitionRef.current)!==JSON.stringify(selectedRevision.definition)){
   setError("Save logical topology edits as a new canonical revision before saving its presentation.");return;
  }
  const canonical=selectedRevision.definition||emptyDefinition();
  const existing=presentationDraft||activePresentation;
  const native=existing.layout_origin==="NATIVE"&&Boolean(existing.source_artifact_id);
  const nodeMap=new Map((existing.nodes||[]).map(item=>[item.node_id,item]));
  const linkMap=new Map((existing.links||[]).map(item=>[item.link_id,item]));
  const payload={
   ...existing,schema_version:"1.0",layout_origin:native?"NATIVE":"NETREGRESS",
   coordinate_space:existing.coordinate_space||{unit:"px",origin:"top_left",x_axis:"right",y_axis:"down",scale:1,offset_x:0,offset_y:0},
   canvas:existing.canvas||{width:1000,height:620},
   viewport:{x:viewport.x,y:viewport.y,width:viewport.width,height:viewport.height,zoom:payloadZoom(viewport)},
   grid:existing.grid||{enabled:true,snap:false,size:25},
   layers:existing.layers||[],
   nodes:(canonical.nodes||[]).map(node=>nodeMap.get(node.id)||{node_id:node.id,x:node.x,y:node.y,width:136,height:68,label:node.name||node.id,z_index:0}),
   links:(canonical.links||[]).map(link=>linkMap.get(link.id)||{link_id:link.id,route_style:"direct",z_index:0}),
   drawings:existing.drawings||[],
  };
  const result=await runMutation(
   ()=>api.createTopologyPresentationRevision(profileId,selectedRevision.revision_id,{presentation:payload}),
   "Immutable presentation revision saved; native layout and source provenance retained."
  );
  if(result?.presentation_id){setPresentationDirty(false);await presentationRevisions.reload().catch(()=>null);}
 }
 async function publishPresentationSnapshot(presentationId){
  if(!canPublish||!profileId||!presentationId)return;
  const result=await runMutation(
   ()=>api.publishTopologyPresentationRevision(profileId,presentationId),
   "Canvas presentation snapshot published."
  );
  if(result?.presentation_id)await presentationRevisions.reload().catch(()=>null);
 }
 function restorePresentationViewport(item){
  const saved=item?.presentation?.viewport;
  if(!saved)return;
  setViewport({x:saved.x,y:saved.y,width:saved.width,height:saved.height});
  setNotice("Restored the saved viewport from presentation revision "+item.revision_number+".");
  setError("");
 }
 async function publishRevision(){
  if(!canPublish)return;
  if(!profileId||!revisionId||selectedRevision?.status!=="DRAFT"){
   setError("Select a draft revision to publish.");return;
  }
  await runMutation(
   ()=>api.publishTopologyRevision(profileId,{revision_id:revisionId}),
   "Topology revision published."
  );
 }
 async function runProvider(action,success){
  setProviderError("");setNotice("");
  setProviderBusy(true);
  try{
   const value=await action();
   if(success)setNotice(success);
   appendSessionLog("INFO",success||"Provider operation completed.");
   return value;
  }catch(exc){
   setProviderError(exc.message||"Provider operation failed.");
   appendSessionLog("ERROR",exc.message||"Provider operation failed.");
   return null;
  }finally{setProviderBusy(false);}
 }
 async function saveProviderBinding(event){
  event.preventDefault();
  if(!activeLabId)return;
  const result=await runProvider(
   ()=>api.bindTopologyProvider(activeLabId,bindingForm),
   "Provider binding verified and saved."
  );
  if(result){
   await providerBinding.reload().catch(()=>null);
   setProviderCatalog(null);setProviderPlan(null);setProviderInterfaces(null);setReconciliation(null);
  }
 }
 async function loadProviderCatalog(){
  const result=await runProvider(()=>api.topologyProviderCatalog(activeLabId),"Read-only provider catalogue loaded.");
  if(result)setProviderCatalog(result.catalog);
 }
 async function makeApplyPlan(){
  if(!profileId||selectedRevision?.status!=="PUBLISHED"){
   setProviderError("Select a published revision before planning provider changes.");return;
  }
  const result=await runProvider(
   ()=>api.planTopologyApply(profileId,{revision_id:revisionId}),
   "Dry-run plan refreshed. No provider resources were changed."
  );
  if(result){setProviderPlan(result);setConfirmApply(false);}
 }
 async function applyPublishedTopology(){
  if(!providerPlan?.plan?.can_apply||!confirmApply){
   setProviderError("Review a conflict-free plan and confirm the provider changes.");return;
  }
  const result=await runProvider(()=>api.applyTopology(profileId,{
   revision_id:revisionId,expected_sha256:providerPlan.plan.revision_sha256,confirmed:true
  }),"Topology apply finished. Review the apply record and reconciliation result.");
  if(result){
   setLastApply(result);
   const [planResult,reconcileResult]=await Promise.all([
    api.planTopologyApply(profileId,{revision_id:revisionId}).catch(()=>null),
    api.reconcileTopology(profileId,revisionId).catch(()=>null),
    applyHistory.reload().catch(()=>null)
   ]);
   if(planResult)setProviderPlan(planResult);
   if(reconcileResult)setReconciliation(reconcileResult);
   setConfirmApply(false);
  }else{
   // A controller timeout can still leave a recorded PARTIAL operation.
   await applyHistory.reload().catch(()=>null);
  }
 }
 async function inspectSelectedProviderInterfaces(){
  const providerNodeId=reconciliation?.logical_to_provider?.[selectedNode];
  if(!activeLabId||!providerNodeId){
   setProviderError("Refresh reconciliation and select an observed, mapped node before inspecting provider interfaces.");return;
  }
  const result=await runProvider(
   ()=>api.topologyProviderInterfaces(activeLabId,providerNodeId),
   "Provider-observed interfaces refreshed."
  );
  if(result)setProviderInterfaces(result);
 }
 async function refreshReconciliation(){
  if(!profileId||!revisionId)return;
  setProviderInterfaces(null);
  const result=await runProvider(
   ()=>api.reconcileTopology(profileId,revisionId),
   "Observed provider state reconciled against the selected immutable revision."
  );
  if(result)setReconciliation(result);
 }
 async function operateNode(logicalNodeId,action){
  const result=await runProvider(
   ()=>api.operateTopologyNode(profileId,logicalNodeId,action),
   "Explicit node "+action.toLowerCase()+" request completed."
  );
  if(result)await refreshReconciliation();
 }

 const nodeById=Object.fromEntries(nodes.map(item=>[item.id,item]));
 const selectedNodeMappingStatus=reconciliation?.logical_to_provider?.[selectedNode]
  ?"MAPPED":reconciliation?.missing_nodes?.includes(selectedNode)?"MISSING":"UNKNOWN";
 const selectedProviderNodeId=reconciliation?.logical_to_provider?.[selectedNode]||"";
 const selectedNodeProviderState=providerCatalog?.nodes?.find(item=>item.node_id===selectedProviderNodeId)?.status||"UNKNOWN";
 const selectedLinkMappingStatus=reconciliation?.logical_to_provider_links?.[selectedLink]
  ?"MAPPED":reconciliation?.mismatched_links?.includes(selectedLink)?"MISMATCHED"
  :reconciliation?.missing_links?.includes(selectedLink)?"MISSING":"UNKNOWN";
 const selectedLinkProviderId=reconciliation?.logical_to_provider_links?.[selectedLink]||"Not mapped";
 const hoveredNodeRecord=hoveredNodeId?renderNodes.find(item=>item.id===hoveredNodeId)||null:null;
 const hoverCardPosition=useMemo(()=>{
  if(!hoveredNodeRecord)return null;
  const pctX=((hoveredNodeRecord.canvasX-viewport.x)/Math.max(1,viewport.width))*100;
  const pctY=((hoveredNodeRecord.canvasY-viewport.y)/Math.max(1,viewport.height))*100;
  return {
   left:Math.max(2,Math.min(72,pctX+4))+"%",
   top:Math.max(6,Math.min(70,pctY-8))+"%",
  };
 },[hoveredNodeRecord,viewport.x,viewport.y,viewport.width,viewport.height]);
 const filteredPalette=useMemo(()=>{
  const term=paletteSearch.trim().toLowerCase();
  return NODE_PALETTE.filter(item=>(paletteCategory==="All"||item.group===paletteCategory)&&(!term||[item.label,item.vendor,item.operating_system,item.node_type].some(value=>String(value||"").toLowerCase().includes(term))));
 },[paletteCategory,paletteSearch]);
 const selectProjectAndReset=value=>{
  if(value===projectId||!confirmDiscardEdits())return;
  setProjectId(value);workspace.selectProject(value);setProfileId("");setRevisionId("");resetEditorDefinition(emptyDefinition());
 };
 const selectProfileAndReset=value=>{
  if(value===profileId||!confirmDiscardEdits())return;
  setProfileId(value);setRevisionId("");resetEditorDefinition(emptyDefinition());
 };

 if(projects.loading&&!projects.data)return <LoadingState label="Loading topology workspace…"/>;
 if(projects.error&&!projects.data)return <ErrorState error={projects.error} onRetry={projects.reload}/>;
 return <TooltipProvider delayDuration={250}><div className={"page-stack topology-page"+(profileId?" topology-page--editor":" topology-page--onboarding")}>
  {!profileId?<>
   <div className="module-intro">
    <div className="module-intro-icon">⌘</div>
    <div><strong>Canonical topology studio</strong><p>Build a logical topology using stable node IDs and explicit adapter/port references. Editing and publishing are local data operations; they never provision GNS3 resources.</p></div>
   </div>
   <Section className="topology-scope-panel" title="Workspace scope" subtitle="Topology profiles are isolated by Project and optionally by Lab.">
    <div className="form-grid">
     <Field label="Project">
      <select value={projectId} onChange={event=>selectProjectAndReset(event.target.value)} disabled={projects.loading}>
       <option value="">Select Project</option>
       {projectRows.map(item=><option key={item.project_id} value={item.project_id}>{item.name} · {item.slug}</option>)}
      </select>
     </Field>
     <Field label="Profile">
      <select value={profileId} onChange={event=>selectProfileAndReset(event.target.value)} disabled={!projectId}>
       <option value="">Select topology profile</option>
       {profileRows.map(item=><option key={item.profile_id} value={item.profile_id}>{item.name} · {item.scope_type}</option>)}
      </select>
     </Field>
     {canManage?<div className="form-actions"><Button type="button" variant="outline" onClick={()=>setShowProfileForm(value=>!value)} disabled={!projectId}>{showProfileForm?"Close":"New profile"}</Button></div>:null}
    </div>
    {profiles.error?<InlineNotice tone="danger">{profiles.error.message}</InlineNotice>:null}
    {showProfileForm&&canManage?<form className="form-grid" onSubmit={createProfile}>
     <Field label="Profile name" required><input value={profileForm.name} onChange={event=>setProfileForm({...profileForm,name:event.target.value})} maxLength={120} required/></Field>
     <Field label="Scope"><select value={scope.scope_type} onChange={event=>setScope({...scope,scope_type:event.target.value,scope_id:""})}><option value="PROJECT">Project</option><option value="LAB">Lab</option></select></Field>
     {scope.scope_type==="LAB"?<ResourceSelect label="Lab ID" required value={scope.scope_id} onChange={value=>setScope({...scope,scope_id:value})} items={(workspace?.labs||[]).filter(item=>item.status==="ACTIVE")} getValue={item=>item.lab_id} getLabel={item=>`${item.name} · ${item.provider_id||"lab"}`} placeholder="Select active Lab" allowManualFallback manualPlaceholder="Lab ID" ariaLabel="Lab ID"/>:null}
     <Field label="Description"><input value={profileForm.description} onChange={event=>setProfileForm({...profileForm,description:event.target.value})}/></Field>
     <div className="form-actions"><Button type="submit" loading={mutation.loading} disabled={!projectId||!profileForm.name.trim()||(scope.scope_type==="LAB"&&!scope.scope_id.trim())}>Create profile</Button></div>
    </form>:null}
   </Section>
   <Section className="topology-native-import-panel" title="Unified native project import" subtitle="Import supported GNS3, CML, EVE-NG and Cisco Packet Tracer files through the shared codec, canonical topology and immutable provenance workflow.">
    {canManage?<form className="form-grid" onSubmit={importNativeProject}>
     <Field label="New topology profile name" required><input aria-label="Native topology profile name" value={nativeName} onChange={event=>setNativeName(event.target.value)} maxLength={120} required/></Field>
     <Field label="Import scope"><select aria-label="Native topology import scope" value={nativeScope} onChange={event=>setNativeScope(event.target.value)}><option value="PROJECT">Project</option><option value="LAB">Lab</option></select></Field>
     {nativeScope==="LAB"?<ResourceSelect label="Lab ID" required value={nativeLabId} onChange={setNativeLabId} items={(workspace?.labs||[]).filter(item=>item.status==="ACTIVE")} getValue={item=>item.lab_id} getLabel={item=>`${item.name} · ${item.provider_id||"lab"}`} placeholder="Select active Lab" allowManualFallback manualPlaceholder="Lab ID" ariaLabel="Native topology Lab ID"/>:null}
     <Field label="Native project file" required><input aria-label="GNS3 CML EVE-NG or Packet Tracer project file" type="file" accept=".gns3,.yaml,.yml,.virl,.unl,.pkt,application/json,application/yaml,application/xml,text/xml,application/octet-stream" onChange={event=>setNativeFile(event.target.files?.[0]||null)} required/></Field>
     <div className="form-actions"><Button type="submit" loading={nativeBusy} disabled={!projectId||!nativeFile||!nativeName.trim()||(nativeScope==="LAB"&&!nativeLabId.trim())}>Import native project</Button></div>
    </form>:<p className="muted">Native project import requires topology.manage permission in the selected Project.</p>}
   </Section>
   {notice?<InlineNotice tone="success">{notice}</InlineNotice>:null}
   {error?<InlineNotice tone="danger">{error}</InlineNotice>:null}
   <Section className="topology-onboarding-panel" title="Your topology canvas is ready to start" subtitle="Import a supported native project to create its profile and draft automatically, or open a guided sample design.">
    <div className="topology-onboarding-grid">
     <div className="topology-onboarding-preview">
      <TopologyDemoDiagram/>
      <div className="topology-onboarding-legend"><StatusBadge value="NOT CONFIGURED"/><span>Illustrative design · 5 logical node types · 4 links</span></div>
      <p className="muted">No vendor controller is bound. The preview does not represent running devices, available images or a deployed lab.</p>
     </div>
     <div className="topology-onboarding-actions">
      <h3>Import or build your first topology</h3>
      <p>Use the single <strong>Unified native project import</strong> panel above, or create a sample profile to launch the full-screen Topology Studio canvas.</p>
      {canManage&&projectId?<div className="topology-onboarding-divider"><span>or start from a guided design</span></div>:null}
      {canManage&&projectId?<Button type="button" variant="outline" onClick={createDemoProfileAndLoad} loading={mutation.loading}>Create sample profile and open canvas</Button>:null}
      <p className="muted">Already ran the showcase seeder? Switch the workspace Organization to <strong>NetRegress Demo</strong>, then choose <strong>Network Engineering Showcase</strong>.</p>
     </div>
    </div>
   </Section>
  </>:null}
  {profileId?<div className="topology-studio-shell" {...nonSelectableChromeProps}>
   <div className="topology-studio-topbar">
    <div className="topology-studio-context">
     <select aria-label="Profile" className="topology-studio-select" value={profileId} onChange={event=>selectProfileAndReset(event.target.value)} disabled={!projectId}>
      {profileRows.map(item=><option key={item.profile_id} value={item.profile_id}>{item.name} · {item.scope_type}</option>)}
     </select>
     <select aria-label="Revision" className="topology-studio-select" value={revisionId} onChange={event=>chooseRevision(event.target.value)}>
      <option value="">Unsaved draft</option>
      {revisionRows.map(item=><option key={item.revision_id} value={item.revision_id}>r{item.revision_number} · {item.status}</option>)}
     </select>
     <StatusBadge value={selectedRevision?.status||"DRAFT"}/>
     <Tooltip><TooltipTrigger asChild><Button type="button" size="icon-sm" variant="outline" aria-label="Workspace scope and profiles" onClick={()=>setActivePopout("scope")}><SlidersHorizontal size={14}/></Button></TooltipTrigger><TooltipContent>Scope & Profiles</TooltipContent></Tooltip>
    </div>
    <div className="topology-studio-toolbar" role="toolbar" aria-label="Topology canvas controls">
     <IconToolButton label="Zoom in" shortcut="+" onClick={()=>zoomCanvas(0.8)}><ZoomIn size={15}/></IconToolButton>
     <IconToolButton label="Zoom out" shortcut="-" onClick={()=>zoomCanvas(1.25)}><ZoomOut size={15}/></IconToolButton>
     <span className="topology-zoom-pill" role="status" aria-label="Canvas zoom level">{Math.round(DEFAULT_TOPOLOGY_VIEWPORT.width/Math.max(1,viewport.width)*100)}%</span>
     <IconToolButton label="Fit to nodes" shortcut="F" onClick={fitCanvas}><Maximize2 size={15}/></IconToolButton>
     <span className="topology-toolbar-sep" role="separator" aria-orientation="vertical"/>
     <IconToolButton label="Snap grid" shortcut="G" pressed={snapToGrid} onClick={()=>setSnapToGrid(v=>!v)}><Grid3X3 size={15}/></IconToolButton>
     <IconToolButton label="Box select" pressed={marqueeMode} onClick={()=>setMarqueeMode(v=>!v)}><SquareDashedMousePointer size={15}/></IconToolButton>
     <IconToolButton label="Connect nodes" pressed={linkMode} disabled={!canManage||nodes.length<2} onClick={()=>{setLinkMode(v=>!v);setPortSelection(null);}}><Cable size={15}/></IconToolButton>
     <IconToolButton label="Auto layout" disabled={!canManage||!nodes.length} onClick={autoLayoutDraft}><LayoutGrid size={15}/></IconToolButton>
     <span className="topology-toolbar-sep" role="separator" aria-orientation="vertical"/>
     <IconToolButton label="Undo" shortcut="Ctrl+Z" disabled={!historyRef.current.canUndo} onClick={undoTopologyEdit}><Undo2 size={15}/></IconToolButton>
     <IconToolButton label="Redo" shortcut="Ctrl+Shift+Z" disabled={!historyRef.current.canRedo} onClick={redoTopologyEdit}><Redo2 size={15}/></IconToolButton>
     <IconToolButton label="Copy" shortcut="Ctrl+C" disabled={!selectedNodes.length&&!selectedLink} onClick={copyTopology}><Copy size={15}/></IconToolButton>
     <IconToolButton label="Paste" shortcut="Ctrl+V" disabled={!canManage||!clipboardRef.current} onClick={pasteTopology}><ClipboardPaste size={15}/></IconToolButton>
     <IconToolButton label="Select all" shortcut="Ctrl+A" disabled={!nodes.length} onClick={selectAllNodes}><CheckSquare size={15}/></IconToolButton>
     <IconToolButton label="Delete selected" shortcut="Del" variant="destructive" disabled={!canManage||(!selectedNodes.length&&!selectedLink)} onClick={()=>{deleteSelectedTopology();setInspectorOpen(false);}}><Trash2 size={15}/></IconToolButton>
     <span className="topology-toolbar-sep" role="separator" aria-orientation="vertical"/>
     <IconToolButton label="Live observations" pressed={showLiveObservations} disabled={!activeLabId} onClick={()=>setShowLiveObservations(v=>!v)}><Activity size={15}/></IconToolButton>
     <IconToolButton label="Toggle minimap" pressed={showMinimap} onClick={()=>setShowMinimap(v=>!v)}><MapIcon size={15}/></IconToolButton>
     <Button type="button" size="sm" variant={layoutMode==="PHYSICAL"?"default":"outline"} aria-pressed={layoutMode==="PHYSICAL"} onClick={()=>setLayoutMode(m=>m==="LOGICAL"?"PHYSICAL":"LOGICAL")}><Layers size={13}/>{layoutMode==="PHYSICAL"?"Physical":"Logical"}</Button>
    </div>
    <div className="topology-studio-popouts">
     {userLayoutDirty||hasUnsavedEdits()?<div className="flex items-center gap-1.5 rounded border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 text-xs"><span>Unsaved layout changes</span>{revisionId&&typeof api.saveTopologyUserLayout==="function"?<Button type="button" size="sm" variant="ghost" loading={savingLayout} onClick={saveUserCanvasLayout}>Save</Button>:null}<Button type="button" size="sm" variant="ghost" onClick={discardUserCanvasLayout}><RotateCcw size={12}/>Discard</Button></div>:null}
     {canManageDevices&&revisionId&&activeLabId?<Button type="button" size="sm" variant="outline" loading={syncDevicesBusy} onClick={syncRevisionToDevices}>Sync devices</Button>:null}
     {deployReadiness.data?.status?<StatusBadge value={deployReadiness.data.status}/>:null}
     <Button type="button" size="sm" variant="outline" onClick={()=>setActivePopout("import")}><Upload size={14}/>Import</Button>
     <Button type="button" size="sm" variant="outline" onClick={()=>setActivePopout("revisions")}><GitCommit size={14}/>Revisions</Button>
     <Button type="button" size="sm" variant="outline" onClick={()=>setActivePopout("console")}><Terminal size={14}/>Console</Button>
    </div>
   </div>
   {notice?<InlineNotice tone="success">{notice}</InlineNotice>:null}
   {error?<InlineNotice tone="danger">{error}</InlineNotice>:null}
   {stampItem?<InlineNotice tone="info">Placement mode active: click anywhere on the canvas to drop <strong>{stampItem.label}</strong> (hold Shift for multiple, press Esc to cancel).</InlineNotice>:null}
   {portSelection?<InlineNotice tone="info">Connecting from <strong>{nodeById[portSelection.node_id]?.name||portSelection.node_id}</strong> ({portSelection.interface_name}) · click a destination port or node, or press Esc to cancel.</InlineNotice>:null}
   <div className={"topology-studio-workspace"+(paletteOpen?"":" is-palette-collapsed")}>
    <aside className="topology-palette-rail" aria-label="Device palette">
     <div className="topology-palette-rail-header">
      {paletteOpen?<strong>Device Palette</strong>:null}
      <Button type="button" size="icon-sm" variant="ghost" aria-label={paletteOpen?"Collapse device palette":"Expand device palette"} onClick={()=>setPaletteOpen(v=>!v)}>
       {paletteOpen?<PanelLeftClose size={15}/>:<PanelLeftOpen size={15}/>}
      </Button>
     </div>
     {paletteOpen?<div className="topology-palette-rail-body">
      <input className="topology-palette-filter" aria-label="Filter palette devices" value={paletteSearch} onChange={event=>setPaletteSearch(event.target.value)} placeholder="Search Cisco, Arista, GNS3…"/>
      <div className="topology-palette-pills">
       {["All",...PALETTE_GROUPS].map(group=><button key={group} type="button" className={"topology-palette-pill"+(paletteCategory===group?" is-active":"")} onClick={()=>setPaletteCategory(group)}>{group}</button>)}
      </div>
      <div className="topology-palette-items">
       {filteredPalette.map(item=>{
        const armed=stampItem?.label===item.label;
        return <div key={item.label} className={"topology-palette-card"+(armed?" is-armed":"")} draggable={canManage} onDragStart={event=>startPaletteDrag(event,item)}>
         <button type="button" className="flex flex-1 min-w-0 items-center gap-2 bg-transparent border-0 p-0 text-left text-inherit" disabled={!canManage} onClick={()=>addNodeFromPalette(item)} title={"Click to add "+item.label+" or drag onto canvas"}>
          <svg width="34" height="34" viewBox="-26 -26 52 52" className="flex-shrink-0" aria-hidden="true">
           <DeviceNodeGlyph nodeType={item.node_type} vendor={item.vendor} operatingSystem={item.operating_system} image={item.image} name={item.label} scale={0.78}/>
          </svg>
          <span className="topology-palette-card-copy"><strong>{item.label}</strong><small>{item.vendor} · {item.operating_system}</small></span>
         </button>
         <div className="topology-palette-card-actions">
          <Button type="button" size="icon-sm" variant={armed?"primary":"ghost"} disabled={!canManage} aria-label={armed?"Cancel stamp placement":"Arm stamp placement"} aria-pressed={armed} title={"Click-to-place mode ("+item.label+")"} onClick={()=>setStampItem(current=>current?.label===item.label?null:item)}><Crosshair size={13}/></Button>
         </div>
        </div>;
       })}
      </div>
     </div>:null}
    </aside>
    <div className="topology-canvas-stage">
     <div className="topology-canvas-hud-top">
      <label className="topology-canvas-search-pill">
       <Search size={13} aria-hidden="true"/>
       <input aria-label="Search topology nodes" value={nodeSearch} onChange={event=>setNodeSearch(event.target.value)} placeholder="Find node…"/>
       <span className="muted" role="status">{nodes.filter(node=>!nodeSearch.trim()||[node.name,node.id,node.node_type,node.template_id,node.vendor].some(value=>String(value||"").toLowerCase().includes(nodeSearch.trim().toLowerCase()))).length}/{nodes.length}</span>
      </label>
      <div className="topology-hud-pill" style={{display:"flex",gap:6,alignItems:"center",minHeight:"36px"}}>
       <select aria-label="Filter by role" value={roleFilter} onChange={e=>setRoleFilter(e.target.value)} style={{fontSize:"12px",background:"transparent"}}>
        <option value="ALL">All roles</option>
        <option value="ROUTER">Routers</option>
        <option value="SWITCH">Switches</option>
        <option value="ACCESS_POINT">APs</option>
        <option value="CLIENT">Clients</option>
        <option value="OTHER">Servers/FW</option>
       </select>
       <select aria-label="Filter by zone" value={zoneFilter} onChange={e=>setZoneFilter(e.target.value)} style={{fontSize:"12px",background:"transparent"}}>
        <option value="ALL">All zones</option>
        {[...new Set(renderNodes.map(n=>{const d=deviceRows.find(dev=>dev.logical_node_id===n.id||dev.device_key===n.id);return d?.location||d?.zone||n.properties?.zone||"";}).filter(Boolean))].map(z=><option key={z} value={z}>{z}</option>)}
       </select>
       <select aria-label="Filter by health" value={healthFilter} onChange={e=>setHealthFilter(e.target.value)} style={{fontSize:"12px",background:"transparent"}}>
        <option value="ALL">All health</option>
        <option value="HEALTHY">Healthy</option>
        <option value="DRIFTED">Drifted</option>
        <option value="UNREACHABLE">Unreachable</option>
        <option value="UNCOVERED">Uncovered</option>
       </select>
       {(roleFilter!=="ALL"||zoneFilter!=="ALL"||healthFilter!=="ALL"||nodeSearch.trim())?<button type="button" className="text-link text-xs" onClick={()=>{setRoleFilter("ALL");setZoneFilter("ALL");setHealthFilter("ALL");setNodeSearch("");}}>Reset</button>:null}
      </div>
      <div className="topology-hud-pill" role="status">
       <span>{nodes.length} logical nodes · {links.length} links</span>
       <StatusBadge value={!activeLabId?"NOT CONFIGURED":providerBinding.error||(providerBinding.loading&&!providerBinding.data)?"UNKNOWN":binding?"CONFIGURED":"NOT CONFIGURED"}/>
      </div>
     </div>
     <div ref={dropzoneRef} className={"topology-canvas-dropzone"+(paletteDropActive?" is-drop-active":"")} onDragOver={allowPaletteDrop}
      onDragLeave={event=>{if(event.currentTarget===event.target)setPaletteDropActive(false);}} onDrop={dropPaletteNode}>
      <svg ref={canvasRef} tabIndex="0" viewBox={viewport.x+" "+viewport.y+" "+viewport.width+" "+viewport.height} preserveAspectRatio="xMidYMid meet" role="application" aria-label="Interactive topology canvas; vendor-aware native layout and placement edits are stored separately from canonical network intent." style={{display:"block",width:"100%",minWidth:0,height:"100%",touchAction:"none",cursor:stampItem?"crosshair":linkMode?"crosshair":panning?"grabbing":"grab"}}
       onPointerDown={startCanvasPan} onPointerMove={onCanvasPointerMove} onPointerUp={finishCanvasInteraction} onPointerCancel={finishCanvasInteraction}>
       <defs><pattern id="topology-grid" width={presentationModel.grid.size||25} height={presentationModel.grid.size||25} patternUnits="userSpaceOnUse"><path d={"M "+(presentationModel.grid.size||25)+" 0 L 0 0 0 "+(presentationModel.grid.size||25)} fill="none" stroke="currentColor" strokeOpacity=".08" strokeWidth="1"/></pattern></defs>
       <rect data-canvas-background="true" x={viewport.x-viewport.width} y={viewport.y-viewport.height} width={viewport.width*3} height={viewport.height*3} fill={presentationModel.canvas.background||"var(--background)"}/>
       {presentationModel.grid.enabled?<rect x={viewport.x-viewport.width} y={viewport.y-viewport.height} width={viewport.width*3} height={viewport.height*3} fill="url(#topology-grid)" pointerEvents="none"/>:null}
       {layoutMode==="PHYSICAL"?(()=>{
        const groups=new Map();
        for(const n of renderNodes){
         const dev=deviceRows.find(d=>d.logical_node_id===n.id||d.device_key===n.id);
         const loc=dev?.location||dev?.zone||n.properties?.zone||"Unassigned Rack";
         if(!groups.has(loc))groups.set(loc,[]);
         groups.get(loc).push(n);
        }
        return [...groups.entries()].map(([loc,items])=>{
         const minX=Math.min(...items.map(i=>i.canvasX))-64,maxX=Math.max(...items.map(i=>i.canvasX))+64;
         const minY=Math.min(...items.map(i=>i.canvasY))-58,maxY=Math.max(...items.map(i=>i.canvasY))+58;
         return <g key={"phys-"+loc} pointerEvents="none">
          <rect x={minX} y={minY} width={Math.max(120,maxX-minX)} height={Math.max(100,maxY-minY)} rx="12" fill="color-mix(in srgb,var(--primary) 4%,transparent)" stroke="var(--border)" strokeDasharray="6 4" strokeWidth="1.5"/>
          <text x={minX+10} y={minY+16} fill="var(--muted-foreground)" fontSize="11" fontWeight="600">Zone: {loc} ({items.length})</text>
         </g>;
        });
       })():null}
       {[...presentationModel.drawings].sort((a,b)=>(a.z_index||0)-(b.z_index||0)).filter(item=>presentationLayerVisible(item,presentationModel.layers)).map(item=>{
        const style=item.style||{},stroke=style.stroke||"var(--primary)",fill=style.fill||"none",strokeWidth=style.stroke_width||2,opacity=style.opacity??1;
        if(item.kind==="RECTANGLE")return <rect key={item.id} x={item.canvasX} y={item.canvasY} width={item.width||0} height={item.height||0} rx="2" stroke={stroke} fill={fill} strokeWidth={strokeWidth} opacity={opacity} pointerEvents="none"/>;
        if(item.kind==="ELLIPSE")return <ellipse key={item.id} cx={item.canvasX+(item.width||0)/2} cy={item.canvasY+(item.height||0)/2} rx={(item.width||0)/2} ry={(item.height||0)/2} stroke={stroke} fill={fill} strokeWidth={strokeWidth} opacity={opacity} pointerEvents="none"/>;
        if(item.kind==="LINE"||item.kind==="FREEHAND")return <polyline key={item.id} points={(item.canvasPoints||[]).map(point=>point.x+","+point.y).join(" ")} stroke={stroke} fill="none" strokeWidth={strokeWidth} opacity={opacity} strokeDasharray={style.dash||undefined} pointerEvents="none"/>;
        if(item.kind==="TEXT")return <text key={item.id} x={item.canvasX} y={item.canvasY} fill={stroke} fontSize={style.font_size||14} textAnchor={style.text_align==="center"?"middle":style.text_align==="end"?"end":"start"} opacity={opacity} pointerEvents="none">{item.text||""}</text>;
        return <g key={item.id} pointerEvents="none"><rect x={item.canvasX} y={item.canvasY} width={item.width||120} height={item.height||64} stroke={stroke} fill={fill} strokeDasharray="5 3"/><text x={item.canvasX+6} y={item.canvasY+18} fill="currentColor" fontSize="10">Asset reference · {item.asset_path||"image"}</text></g>;
       })}
       {(()=>{
        const visibleLinks=presentationModel.links.filter(link=>presentationLayerVisible(link.layout,presentationModel.layers));
        const pairTotals=new Map();
        const pairCursors=new Map();
        for(const item of visibleLinks){
         const key=[item.source_node_id,item.target_node_id].sort().join("|");
         pairTotals.set(key,(pairTotals.get(key)||0)+1);
        }
        return visibleLinks.map(link=>{
         const source=renderNodeById[link.source_node_id],target=renderNodeById[link.target_node_id];
         if(!source||!target)return null;
         const pairKey=[link.source_node_id,link.target_node_id].sort().join("|");
         const pairIndex=pairCursors.get(pairKey)||0;
         pairCursors.set(pairKey,pairIndex+1);
         const pairCount=pairTotals.get(pairKey)||1;
         const layout=link.layout||{};
         const d=presentationLinkPath(source,target,link,presentationModel.coordinateSpace,presentationModel.canvas,pairIndex,pairCount);
         return <g key={link.id} role="button" tabIndex="0" aria-label={"Select link "+link.id+" from "+source.name+" to "+target.name}
          aria-pressed={selectedLink===link.id} onPointerDown={event=>event.stopPropagation()}
          onClick={event=>{event.stopPropagation();selectCanvasLink(link);}}
          onKeyDown={event=>{if(event.key==="Enter"||event.key===" "){event.preventDefault();selectCanvasLink(link);}}} style={{cursor:"pointer"}}>
          <path d={d} fill="none" stroke="transparent" strokeWidth="14"/>
          <path d={d} fill="none" stroke={selectedLink===link.id?"var(--warning)":"var(--primary)"} strokeWidth={selectedLink===link.id?4.2:2.6} strokeLinecap="round" strokeDasharray={layout.style?.dash||undefined}/>
          {layout.label?<text x={(source.canvasX+target.canvasX)/2} y={(source.canvasY+target.canvasY)/2-10} fill="currentColor" fontSize="11" fontWeight="600">{layout.label}</text>:null}
          <title>{link.source_interface_name||link.source_adapter+"/"+link.source_port} ↔ {link.target_interface_name||link.target_adapter+"/"+link.target_port}</title>
         </g>;
        });
       })()}
       {[...renderNodes].sort((a,b)=>(a.layout.z_index||0)-(b.layout.z_index||0)).filter(node=>presentationLayerVisible(node.layout,presentationModel.layers)).map(node=>{
        const syncedDevice=deviceRows.find(d=>d.logical_node_id===node.id||d.device_key===node.id);
        const nodeDrift=syncedDevice?openDriftByDevice[syncedDevice.device_id]:null;
        const observedRaw=liveObservedNodeStates?.[node.id];
        const obsStatus=String(observedRaw?.status||observedRaw||"").toUpperCase();
        const nodeZone=syncedDevice?.location||syncedDevice?.zone||node.properties?.zone||"";
        const nodeHealth=obsStatus==="UNREACHABLE"?"UNREACHABLE":nodeDrift?"DRIFTED":observedRaw?"HEALTHY":syncedDevice?"HEALTHY":"UNCOVERED";
        const roleMatches=roleFilter==="ALL"||node.node_type===roleFilter;
        const zoneMatches=zoneFilter==="ALL"||nodeZone===zoneFilter;
        const healthMatches=healthFilter==="ALL"||nodeHealth===healthFilter;
        const matches=roleMatches&&zoneMatches&&healthMatches&&(!nodeSearch.trim()||[node.name,node.id,node.node_type,node.template_id,node.vendor,node.displayLabel].some(value=>String(value||"").toLowerCase().includes(nodeSearch.trim().toLowerCase())));
        const healthStroke=nodeHealth==="DRIFTED"?"#d97706":nodeHealth==="UNREACHABLE"?"#dc2626":nodeHealth==="HEALTHY"?"#16a34a":"#94a3b8";
        const healthDash=nodeHealth==="UNREACHABLE"?"5 3":nodeHealth==="UNCOVERED"?"2 3":undefined;
        const locked=presentationLayerLocked(node.layout,presentationModel.layers);
        const isSelected=selectedNodes.includes(node.id);
        const isHovered=hoveredNodeId===node.id;
        const labelText=String(node.displayLabel||node.name||node.id).slice(0,22);
        const labelWidth=Math.max(72,Math.min(164,labelText.length*7+18));
        const attachedLinks=presentationModel.links.filter(link=>link.source_node_id===node.id||link.target_node_id===node.id);
        return <g key={node.id} transform={"translate("+node.canvasX+" "+node.canvasY+") rotate("+node.rotation+")"} role="button" tabIndex="0"
         aria-label={"Select node "+node.displayLabel} aria-pressed={isSelected}
         onPointerEnter={()=>{if(!dragging)setHoveredNodeId(node.id);}}
         onPointerLeave={()=>setHoveredNodeId(current=>current===node.id?"":current)}
         onFocus={()=>setHoveredNodeId(node.id)}
         onBlur={()=>setHoveredNodeId(current=>current===node.id?"":current)}
         onPointerDown={event=>{setPanning(null);setHoveredNodeId("");startNodeDrag(event,node.id);}}
         onKeyDown={event=>{if(event.key==="Enter"||event.key===" "){event.preventDefault();setSelectedNodes(current=>current.includes(node.id)?current:[node.id]);setSelectedNode(node.id);setSelectedLink("");setInspectorOpen(true);}}}
         style={{cursor:locked?"not-allowed":linkMode?"crosshair":"grab",outline:"none"}} opacity={matches?1:0.22}>
         {isSelected||isHovered||(nodeSearch.trim()&&matches)?<circle cx="0" cy="-6" r="27" fill={isSelected?"color-mix(in srgb,var(--primary) 16%,transparent)":"color-mix(in srgb,var(--ring) 10%,transparent)"} stroke={nodeSearch.trim()&&matches?"var(--warning)":isSelected?"var(--primary)":"var(--ring)"} strokeWidth={isSelected?2.2:1.5} strokeDasharray={isSelected?undefined:"4 3"}/>:null}
        <circle cx="0" cy="-6" r="24" fill="none" stroke={healthStroke} strokeWidth="2" strokeDasharray={healthDash} pointerEvents="none"/>
         <DeviceNodeGlyph nodeType={node.node_type} vendor={node.vendor} operatingSystem={node.operating_system} image={node.image} name={node.name} x={0} y={-6} scale={1.18} selected={isSelected}/>
         <rect x={-labelWidth/2} y="18" width={labelWidth} height="20" rx="6" fill={isSelected?"var(--primary)":"var(--card)"} fillOpacity={isSelected?0.96:0.94} stroke={isSelected?"var(--primary)":"var(--border)"} strokeWidth="1"/>
         <text x="0" y="31.5" textAnchor="middle" fill={isSelected?"#ffffff":"var(--foreground)"} fontSize="11.5" fontWeight="680">{labelText}</text>
         {showLiveObservations&&liveObservedNodeStates?.[node.id]?<g className="topology-live-badge" transform="translate(20 -22)" pointerEvents="none"><circle r="5" fill={String(liveObservedNodeStates[node.id]?.status||liveObservedNodeStates[node.id]||"").toUpperCase()==="STARTED"?"#16a34a":"#d97706"} stroke="var(--background)" strokeWidth="1.5"/></g>:null}
         {nodeDrift?<g transform="translate(-20 -22)" pointerEvents="none"><circle r="5" fill="#dc2626" stroke="var(--background)" strokeWidth="1.5"/><title>{nodeDrift.severity} drift open</title></g>:null}
         {!syncedDevice&&activeLabId?<g transform="translate(-20 12)" pointerEvents="none"><circle r="3.5" fill="#94a3b8" stroke="var(--background)" strokeWidth="1"/><title>Uncovered: node not synced to Device Inventory</title></g>:null}
         {(node.interfaces||[]).map(interfaceItem=>{
          const attached=attachedLinks.find(link=>(link.source_node_id===node.id&&link.source_interface_name===interfaceItem.name)||(link.target_node_id===node.id&&link.target_interface_name===interfaceItem.name));
          const other=attached?(attached.source_node_id===node.id?renderNodeById[attached.target_node_id]:renderNodeById[attached.source_node_id]):null;
          const samePair=attached?attachedLinks.filter(link=>(link.source_node_id===attached.source_node_id&&link.target_node_id===attached.target_node_id)||(link.source_node_id===attached.target_node_id&&link.target_node_id===attached.source_node_id)):[];
          const linkIdx=attached?Math.max(0,samePair.findIndex(item=>item.id===attached.id)):0;
          const point=presentationPortPoint(node,interfaceItem,other,linkIdx,samePair.length||1);
          const portActive=isSelected||isHovered||linkMode||Boolean(portSelection);
          return <g key={interfaceItem.name} role="button" tabIndex="0" aria-label={"Connect port "+node.name+" "+interfaceItem.name}
           opacity={portActive?1:0.55}
           onPointerDown={event=>event.stopPropagation()} onClick={event=>{event.stopPropagation();chooseTopologyPort(node,interfaceItem);}}
           onKeyDown={event=>{if(event.key==="Enter"||event.key===" "){event.preventDefault();chooseTopologyPort(node,interfaceItem);}}} style={{cursor:canManage?"crosshair":"pointer"}}>
           <circle cx={point.x-node.canvasX} cy={point.y-node.canvasY} r={portActive?4.5:3.2} fill={portSelection?.node_id===node.id&&portSelection?.interface_name===interfaceItem.name?"var(--warning)":"var(--primary)"} stroke="var(--background)" strokeWidth="1.4"/>
           <title>{interfaceItem.name} · {interfaceItem.adapter}/{interfaceItem.port}</title>
          </g>;
         })}
        </g>;
       })}
       {marqueeBox?<rect className="topology-marquee-rect" x={Math.min(marqueeBox.startX,marqueeBox.currentX)} y={Math.min(marqueeBox.startY,marqueeBox.currentY)} width={Math.abs(marqueeBox.currentX-marqueeBox.startX)} height={Math.abs(marqueeBox.currentY-marqueeBox.startY)} pointerEvents="none"/>:null}
      </svg>
      {hoveredNodeRecord&&!dragging&&hoverCardPosition?<div className="topology-hovercard" style={hoverCardPosition} role="tooltip">
       <div className="topology-hovercard-head">
        <strong>{hoveredNodeRecord.displayLabel}</strong>
        <StatusBadge value={hoveredNodeRecord.node_type}/>
       </div>
       <div className="topology-hovercard-meta">
        <div><span>Platform</span><span>{[hoveredNodeRecord.vendor,hoveredNodeRecord.operating_system,hoveredNodeRecord.image].filter(Boolean).join(" · ")||"Logical"}</span></div>
        <div><span>Management IP</span><span>{hoveredNodeRecord.management_address||"Unassigned"}</span></div>
        <div><span>Interfaces</span><span>{(hoveredNodeRecord.interfaces||[]).length} port(s)</span></div>
        <div><span>Template</span><span>{hoveredNodeRecord.template_id||"Unmapped"}</span></div>
        {(()=>{const d=deviceRows.find(dev=>dev.logical_node_id===hoveredNodeRecord.id||dev.device_key===hoveredNodeRecord.id);const dr=d?openDriftByDevice[d.device_id]:null;return <><div><span>Firmware</span><span>{d?.firmware_version||"Undeclared"}</span></div><div><span>Health / Drift</span><span>{dr?`${dr.severity} drift open`:d?"Healthy (synced)":"Uncovered"}</span></div></>;})()}
       </div>
       <div className="topology-hovercard-foot">Click device to open Packet Tracer configuration · Tab cycles nodes</div>
      </div>:null}
      {showMinimap?<TopologyMinimap nodes={renderNodes} links={presentationModel.links} nodeById={renderNodeById} viewport={viewport} selectedNodes={selectedNodes} onJumpViewport={jumpCanvasViewport}/>:null}
      <div className="topology-canvas-hud-shortcuts" role="note" aria-label="Topology canvas keyboard shortcuts">
       <code>Esc</code> deselect · <code>Ctrl/Cmd+Z</code> undo · <code>Ctrl/Cmd+C/V</code> copy/paste · <code>Del</code> remove · <code>0</code> fit · <code>G</code> grid
      </div>
      {!nodes.length?<div className="topology-empty-canvas m-3">
       <TopologyDemoDiagram compact/>
       <div className="topology-empty-canvas-copy">
        <strong>Topology canvas is empty</strong>
        <p>Click, stamp, or drag devices from the left Device Palette onto the canvas, or load the 5-node sample topology.</p>
        {canManage&&profileId?<Button type="button" onClick={loadDemoTopology}>Load sample topology into draft</Button>:<span className="muted">Topology editing is read-only for this account.</span>}
       </div>
      </div>:null}
     </div>
    </div>
   </div>
   <PacketTracerInspector
    open={inspectorOpen&&Boolean(selectedNodeRecord||selectedLinkRecord)}
    onOpenChange={setInspectorOpen}
    user={user}
    canManage={canManage}
    canOperateProvider={canOperateProvider}
    selectedNode={selectedNode}
    selectedNodeRecord={selectedNodeRecord}
    selectedLink={selectedLink}
    selectedLinkRecord={selectedLinkRecord}
    linkEditForm={linkEditForm}
    setLinkEditForm={setLinkEditForm}
    nodes={nodes}
    links={links}
    deviceRows={deviceRows}
    isNativePresentation={isNativePresentation}
    renderNodeById={renderNodeById}
    activePresentation={activePresentation}
    setPresentationDraft={setPresentationDraft}
    setPresentationDirty={setPresentationDirty}
    updateNodeField={updateNodeField}
    interfaceForm={interfaceForm}
    setInterfaceForm={setInterfaceForm}
    addNodeInterface={addNodeInterface}
    updateNodeInterface={updateNodeInterface}
    removeNodeInterface={removeNodeInterface}
    chooseTopologyPort={chooseTopologyPort}
    portSelection={portSelection}
    removeNode={removeNode}
    saveSelectedLink={saveSelectedLink}
    removeLink={removeLink}
    providerCatalog={providerCatalog}
    configurationProfiles={configurationProfiles}
    nodeCredentials={nodeCredentials}
    reconciliation={reconciliation}
    selectedNodeMappingStatus={selectedNodeMappingStatus}
    selectedProviderNodeId={selectedProviderNodeId}
    selectedNodeProviderState={selectedNodeProviderState}
    selectedLinkMappingStatus={selectedLinkMappingStatus}
    selectedLinkProviderId={selectedLinkProviderId}
    operateNode={operateNode}
    providerBusy={providerBusy}
    inspectSelectedProviderInterfaces={inspectSelectedProviderInterfaces}
    providerInterfaces={providerInterfaces}
    activeLabId={activeLabId}
    nativeConfigurations={nativeConfigurations}
    selectedRevision={selectedRevision}
    nativeConfigNode={nativeConfigNode}
    setNativeConfigNode={setNativeConfigNode}
    nativeConfigDevice={nativeConfigDevice}
    setNativeConfigDevice={setNativeConfigDevice}
    nativeConfigKind={nativeConfigKind}
    setNativeConfigKind={setNativeConfigKind}
    nativeConfigFormat={nativeConfigFormat}
    setNativeConfigFormat={setNativeConfigFormat}
    setNativeConfigFile={setNativeConfigFile}
    nativeConfigFile={nativeConfigFile}
    nativeConfigBusy={nativeConfigBusy}
    saveNativeConfiguration={saveNativeConfiguration}
    downloadNativeConfiguration={downloadNativeConfiguration}
   />
   <TopologyPopoutDrawers
    activePopout={activePopout}
    setActivePopout={setActivePopout}
    user={user}
    canManage={canManage}
    canPublish={canPublish}
    canManageProvider={canManageProvider}
    canOperateProvider={canOperateProvider}
    canApplyTopology={canApplyTopology}
    projectId={projectId}
    projectRows={projectRows}
    workspace={workspace}
    profileId={profileId}
    profileRows={profileRows}
    selectedProfile={selectedProfile}
    toggleProfileStatus={toggleProfileStatus}
    revisionId={revisionId}
    revisionRows={revisionRows}
    selectedRevision={selectedRevision}
    selectProjectAndReset={selectProjectAndReset}
    selectProfileAndReset={selectProfileAndReset}
    showProfileForm={showProfileForm}
    setShowProfileForm={setShowProfileForm}
    profileForm={profileForm}
    setProfileForm={setProfileForm}
    scope={scope}
    setScope={setScope}
    createProfile={createProfile}
    mutation={mutation}
    profiles={profiles}
    revisions={revisions}
    chooseRevision={chooseRevision}
    loadDemoTopology={loadDemoTopology}
    nativeName={nativeName} setNativeName={setNativeName}
    nativeScope={nativeScope} setNativeScope={setNativeScope}
    nativeLabId={nativeLabId} setNativeLabId={setNativeLabId}
    setNativeFile={setNativeFile} nativeFile={nativeFile}
    nativeBusy={nativeBusy} importNativeProject={importNativeProject}
    nativeImportResult={nativeImportResult}
    packetTracerName={packetTracerName} setPacketTracerName={setPacketTracerName}
    packetTracerScope={packetTracerScope} setPacketTracerScope={setPacketTracerScope}
    packetTracerLabId={packetTracerLabId} setPacketTracerLabId={setPacketTracerLabId}
    setPacketTracerFile={setPacketTracerFile} packetTracerFile={packetTracerFile}
    packetTracerBusy={packetTracerBusy} importPacketTracer={importPacketTracer}
    packetTracerResult={packetTracerResult} exportPacketTracer={exportPacketTracer}
    conversionSourceFile={conversionSourceFile} setConversionSourceFile={setConversionSourceFile}
    conversionTemplateFile={conversionTemplateFile} setConversionTemplateFile={setConversionTemplateFile}
    conversionMapping={conversionMapping} setConversionMapping={setConversionMapping}
    conversionBusy={conversionBusy} convertNativeProject={convertNativeProject}
    conversionReport={conversionReport}
    nativeSources={nativeSources} nativeArtifactRows={nativeArtifactRows}
    nativeArtifacts={nativeArtifacts} exportNativeProject={exportNativeProject}
    nodes={nodes} links={links}
    validation={validation} validationLoading={validationLoading}
    validateDraft={validateDraft} saveRevision={saveRevision} publishRevision={publishRevision}
    presentationRevisions={presentationRevisions} presentationRevisionRows={presentationRevisionRows}
    savePresentationSnapshot={savePresentationSnapshot} publishPresentationSnapshot={publishPresentationSnapshot}
    restorePresentationViewport={restorePresentationViewport} presentationDirty={presentationDirty}
    activePresentationRevision={activePresentationRevision} definitionRef={definitionRef}
    nativeReconciliations={nativeReconciliations} nativeReconciliationSourceRows={nativeReconciliationSourceRows}
    nativeReconciliationSource={nativeReconciliationSource} setNativeReconciliationSourceId={setNativeReconciliationSourceId}
    nativeReconciliationPresentation={nativeReconciliationPresentation} createNativeReconciliation={createNativeReconciliation}
    nativeReconciliationBusy={nativeReconciliationBusy} nativeReconciliationRows={nativeReconciliationRows}
    selectedNativeReconciliation={selectedNativeReconciliation} setSelectedNativeReconciliationId={setSelectedNativeReconciliationId}
    nativeOperations={nativeOperations} nativeOperationRows={nativeOperationRows}
    activeLabId={activeLabId} providerBinding={providerBinding} binding={binding}
    bindingForm={bindingForm} setBindingForm={setBindingForm}
    saveProviderBinding={saveProviderBinding} providerBusy={providerBusy}
    providerCredentials={providerCredentials} credentialRows={credentialRows}
    deviceRows={deviceRows} providerError={providerError}
    loadProviderCatalog={loadProviderCatalog} providerCatalog={providerCatalog}
    makeApplyPlan={makeApplyPlan} refreshReconciliation={refreshReconciliation}
    providerPlan={providerPlan} confirmApply={confirmApply} setConfirmApply={setConfirmApply}
    applyPublishedTopology={applyPublishedTopology} reconciliation={reconciliation}
    selectedProviderNodeId={selectedProviderNodeId} inspectSelectedProviderInterfaces={inspectSelectedProviderInterfaces}
    providerInterfaces={providerInterfaces} operateNode={operateNode}
    lastApply={lastApply} applyHistory={applyHistory} sessionLogs={sessionLogs}
    api={api} runProvider={runProvider} driftRows={driftRecords.data?.items||[]}
   />
  </div>:null}
 </div></TooltipProvider>;
}
