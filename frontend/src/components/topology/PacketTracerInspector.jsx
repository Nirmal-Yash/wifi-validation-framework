import React,{useEffect,useState} from "react";
import {Cpu,HardDrive,Network,PlugZap,Server,Settings2,Terminal,Trash2} from "lucide-react";
import {canPerform} from "@/permissions";
import {Button,EmptyState,Field,StatusBadge} from "@/components/ui";
import {ResourceSelect} from "@/components/resource-controls";
import {Tabs,TabsContent,TabsList,TabsTrigger} from "@/components/ui/tabs";
import {Sheet,SheetContent,SheetDescription,SheetHeader,SheetTitle} from "@/components/ui/sheet";
import DeviceNodeGlyph from "@/components/topology/DeviceNodeGlyph";
import {updatePresentationNodePosition} from "@/topology-presentation";

const NODE_TYPES=["ROUTER","SWITCH","ACCESS_POINT","CLIENT","MONITOR","CLOUD","OTHER"];

/**
 * Cisco Packet Tracer-inspired tabbed inspector for a selected logical node or link.
 */
export default function PacketTracerInspector({
 open,
 onOpenChange,
 user,
 canManage,
 canOperateProvider,
 selectedNode,
 selectedNodeRecord,
 selectedLink,
 selectedLinkRecord,
 linkEditForm,
 setLinkEditForm,
 nodes=[],
 links=[],
 deviceRows=[],
 isNativePresentation,
 renderNodeById={},
 activePresentation,
 setPresentationDraft,
 setPresentationDirty,
 updateNodeField,
 interfaceForm,
 setInterfaceForm,
 addNodeInterface,
 updateNodeInterface,
 removeNodeInterface,
 chooseTopologyPort,
 portSelection,
 removeNode,
 saveSelectedLink,
 removeLink,
 providerCatalog,
 configurationProfiles,
 nodeCredentials,
 reconciliation,
 selectedNodeMappingStatus,
 selectedProviderNodeId,
 selectedNodeProviderState,
 selectedLinkMappingStatus,
 selectedLinkProviderId,
 operateNode,
 providerBusy,
 inspectSelectedProviderInterfaces,
 providerInterfaces,
 activeLabId,
 nativeConfigurations,
 selectedRevision,
 nativeConfigNode,
 setNativeConfigNode,
 nativeConfigDevice,
 setNativeConfigDevice,
 nativeConfigKind,
 setNativeConfigKind,
 nativeConfigFormat,
 setNativeConfigFormat,
 setNativeConfigFile,
 nativeConfigFile,
 nativeConfigBusy,
 saveNativeConfiguration,
 downloadNativeConfiguration,
}){
 const [activeTab,setActiveTab]=useState("physical");
 const [configSection,setConfigSection]=useState("settings");
 const [selectedInterface,setSelectedInterface]=useState("");

 useEffect(()=>{
  if(selectedNodeRecord){
   const firstIface=selectedNodeRecord.interfaces?.[0]?.name||"";
   setSelectedInterface(current=>(selectedNodeRecord.interfaces||[]).some(i=>i.name===current)?current:firstIface);
   if(setNativeConfigNode&&nativeConfigNode!==selectedNodeRecord.id)setNativeConfigNode(selectedNodeRecord.id);
  }
 },[selectedNodeRecord?.id]);

 const nodeInterfaces=selectedNodeRecord?.interfaces||[];
 const activeInterfaceObj=nodeInterfaces.find(item=>item.name===selectedInterface)||null;
 const nodeSnapshots=(nativeConfigurations?.data?.items||[]).filter(item=>item.logical_node_id===selectedNode);

 const linkForInterface=ifaceName=>links.find(link=>
  (link.source_node_id===selectedNode&&link.source_interface_name===ifaceName)
  ||(link.target_node_id===selectedNode&&link.target_interface_name===ifaceName)
 );

 return <Sheet open={open} onOpenChange={onOpenChange}>
  <SheetContent side="right" size="wide" aria-label="Device and link inspector">
   {selectedNodeRecord?<>
    <SheetHeader>
     <div className="flex items-center gap-3">
      <svg width="52" height="52" viewBox="-28 -28 56 56" aria-hidden="true">
       <DeviceNodeGlyph nodeType={selectedNodeRecord.node_type} vendor={selectedNodeRecord.vendor} operatingSystem={selectedNodeRecord.operating_system} image={selectedNodeRecord.image} name={selectedNodeRecord.name}/>
      </svg>
      <div className="min-w-0 flex-1">
       <div className="flex flex-wrap items-center gap-2">
        <SheetTitle>{selectedNodeRecord.name}</SheetTitle>
        <StatusBadge value={selectedNodeRecord.node_type}/>
        <StatusBadge value={selectedNodeMappingStatus}/>
       </div>
       <SheetDescription>
        {[selectedNodeRecord.vendor,selectedNodeRecord.operating_system,selectedNodeRecord.image].filter(Boolean).join(" · ")||"Logical device"} · ID <code>{selectedNodeRecord.id}</code>
       </SheetDescription>
      </div>
      {canManage?<Button type="button" size="sm" variant="destructive" aria-label="Delete selected node" onClick={()=>{removeNode(selectedNode);onOpenChange(false);}}><Trash2 size={14}/>Delete</Button>:null}
     </div>
    </SheetHeader>

    <Tabs value={activeTab} onValueChange={setActiveTab} className="mt-3">
     <TabsList aria-label="Cisco Packet Tracer inspector tabs">
      <TabsTrigger value="physical"><HardDrive size={13}/>Physical</TabsTrigger>
      <TabsTrigger value="config"><Settings2 size={13}/>Config</TabsTrigger>
      <TabsTrigger value="cli"><Terminal size={13}/>CLI / Snapshots</TabsTrigger>
      <TabsTrigger value="attributes"><Server size={13}/>Attributes & Provider</TabsTrigger>
     </TabsList>

     <TabsContent value="physical" className="pt-inspector-shell">
      <div className="pt-physical-bay">
       <div className="topology-inspector-heading">
        <strong>Device Chassis & Interface Modules</strong>
        <span className="muted">{nodeInterfaces.length} port(s) configured</span>
       </div>
       <div className="key-grid">
        <div className="key-item"><dt>Hardware / Image</dt><dd>{selectedNodeRecord.image||selectedNodeRecord.operating_system||"Generic"}</dd></div>
        <div className="key-item"><dt>CPU Cores</dt><dd>{selectedNodeRecord.cpu_cores??"Default"}</dd></div>
        <div className="key-item"><dt>Memory</dt><dd>{selectedNodeRecord.memory_mb?selectedNodeRecord.memory_mb+" MB":"Default"}</dd></div>
        <div className="key-item"><dt>Management IP</dt><dd>{selectedNodeRecord.management_address||"Unassigned"}</dd></div>
       </div>
       <div className="pt-port-grid">
        {nodeInterfaces.length?nodeInterfaces.map(item=>{
         const attached=linkForInterface(item.name);
         const isPortArmed=portSelection?.node_id===selectedNodeRecord.id&&portSelection?.interface_name===item.name;
         return <div className="pt-port-slot" key={item.name}>
          <div className="flex items-center gap-2 min-w-0">
           <span className={"pt-port-led"+(isPortArmed?" is-active":attached?" is-up":"")} title={attached?"Linked":"Unconnected"}/>
           <div className="min-w-0">
            <strong className="block truncate text-[11px]">{item.name}</strong>
            <small className="block text-[9px] text-muted-foreground">Slot {item.adapter}/{item.port} · {item.mode||"OTHER"}{item.ip_address?" · "+item.ip_address:""}</small>
           </div>
          </div>
          <div className="flex items-center gap-1">
           <Button type="button" size="sm" variant={isPortArmed?"primary":"outline"} aria-label={"Connect port "+item.name} onClick={()=>chooseTopologyPort(selectedNodeRecord,item)} disabled={!canManage} title="Connect port to another device"><PlugZap size={12}/></Button>
           <Button type="button" size="sm" variant="ghost" aria-label={"Configure interface "+item.name} onClick={()=>{setSelectedInterface(item.name);setConfigSection("interface");setActiveTab("config");}} title="Configure interface"><Settings2 size={12}/></Button>
          </div>
         </div>;
        }):<EmptyState title="No interfaces added" message="Add interface modules below to cable ports on the canvas."/>}
       </div>
      </div>
      {canManage?<div className="topology-interface-editor">
       <div className="topology-inspector-heading"><strong>Add Interface Module</strong><span className="muted">Adapter / Port 0–255</span></div>
       <form className="form-grid" onSubmit={event=>{event.preventDefault();addNodeInterface(selectedNode);}}>
        <Field label="Interface name" required><input value={interfaceForm.name} onChange={event=>setInterfaceForm({...interfaceForm,name:event.target.value})} required/></Field>
        <Field label="Adapter"><input type="number" min="0" max="255" value={interfaceForm.adapter} onChange={event=>setInterfaceForm({...interfaceForm,adapter:event.target.value})}/></Field>
        <Field label="Port"><input type="number" min="0" max="255" value={interfaceForm.port} onChange={event=>setInterfaceForm({...interfaceForm,port:event.target.value})}/></Field>
        <Field label="Mode"><select value={interfaceForm.mode} onChange={event=>setInterfaceForm({...interfaceForm,mode:event.target.value})}><option>ACCESS</option><option>TRUNK</option><option>ROUTED</option><option>WIRELESS</option><option>OTHER</option></select></Field>
        <Field label="IP address / prefix"><input value={interfaceForm.ip_address} onChange={event=>setInterfaceForm({...interfaceForm,ip_address:event.target.value})} placeholder="192.0.2.1/24"/></Field>
        <Field label="VLAN"><input type="number" min="1" max="4094" value={interfaceForm.vlan_id} onChange={event=>setInterfaceForm({...interfaceForm,vlan_id:event.target.value})}/></Field>
        <div className="form-actions"><Button type="submit">Add interface</Button></div>
       </form>
      </div>:null}
     </TabsContent>

     <TabsContent value="config" className="pt-inspector-shell">
      <div className="pt-config-split">
       <nav className="pt-config-tree" aria-label="Device configuration sections">
        <span className="pt-config-tree-heading">Global</span>
        <button type="button" className={"pt-config-tree-item"+(configSection==="settings"?" is-active":"")} onClick={()=>setConfigSection("settings")}>Settings & Identity</button>
        <button type="button" className={"pt-config-tree-item"+(configSection==="management"?" is-active":"")} onClick={()=>setConfigSection("management")}>Management & Bindings</button>
        <span className="pt-config-tree-heading">Interfaces ({nodeInterfaces.length})</span>
        {nodeInterfaces.map(item=><button key={item.name} type="button" className={"pt-config-tree-item"+(configSection==="interface"&&selectedInterface===item.name?" is-active":"")} onClick={()=>{setSelectedInterface(item.name);setConfigSection("interface");}}>
         <span className="truncate">{item.name}</span>
         <span className={"pt-port-led"+(linkForInterface(item.name)?" is-up":"")}/>
        </button>)}
       </nav>
       <div className="pt-config-pane">
        {configSection==="settings"?<div className="topology-inspector-grid">
         <Field label="Display Name"><input value={selectedNodeRecord.name} onChange={event=>updateNodeField(selectedNode,"name",event.target.value)} disabled={!canManage}/></Field>
         <Field label="Logical ID"><input value={selectedNodeRecord.id} readOnly/></Field>
         <Field label="Node Type"><select value={selectedNodeRecord.node_type} onChange={event=>updateNodeField(selectedNode,"node_type",event.target.value)} disabled={!canManage}>{NODE_TYPES.map(type=><option key={type}>{type}</option>)}</select></Field>
         <Field label="Vendor"><input value={selectedNodeRecord.vendor||""} onChange={event=>updateNodeField(selectedNode,"vendor",event.target.value)} disabled={!canManage}/></Field>
         <Field label="Operating System"><input value={selectedNodeRecord.operating_system||""} onChange={event=>updateNodeField(selectedNode,"operating_system",event.target.value)} disabled={!canManage}/></Field>
         <Field label="OS / Appliance Image"><input value={selectedNodeRecord.image||""} onChange={event=>updateNodeField(selectedNode,"image",event.target.value)} disabled={!canManage}/></Field>
         <Field label={isNativePresentation?"Presentation X":"Canvas X"}><input type="number" min={isNativePresentation?-100000:0} max="100000" value={isNativePresentation?(renderNodeById[selectedNode]?.canvasX??selectedNodeRecord.x):selectedNodeRecord.x} onChange={event=>{if(isNativePresentation){setPresentationDraft(current=>updatePresentationNodePosition(current||activePresentation,selectedNode,"x",Number(event.target.value)));setPresentationDirty(true);}else updateNodeField(selectedNode,"x",Number(event.target.value));}} disabled={!canManage}/></Field>
         <Field label={isNativePresentation?"Presentation Y":"Canvas Y"}><input type="number" min={isNativePresentation?-100000:0} max="100000" value={isNativePresentation?(renderNodeById[selectedNode]?.canvasY??selectedNodeRecord.y):selectedNodeRecord.y} onChange={event=>{if(isNativePresentation){setPresentationDraft(current=>updatePresentationNodePosition(current||activePresentation,selectedNode,"y",Number(event.target.value)));setPresentationDirty(true);}else updateNodeField(selectedNode,"y",Number(event.target.value));}} disabled={!canManage}/></Field>
         <Field label="CPU Cores"><input type="number" min="1" max="128" value={selectedNodeRecord.cpu_cores??""} onChange={event=>updateNodeField(selectedNode,"cpu_cores",event.target.value===""?undefined:Number(event.target.value))} disabled={!canManage}/></Field>
         <Field label="Memory (MB)"><input type="number" min="128" max="1048576" value={selectedNodeRecord.memory_mb??""} onChange={event=>updateNodeField(selectedNode,"memory_mb",event.target.value===""?undefined:Number(event.target.value))} disabled={!canManage}/></Field>
        </div>:null}

        {configSection==="management"?<div className="topology-inspector-grid">
         <Field label="Management IP / Prefix"><input value={selectedNodeRecord.management_address||""} onChange={event=>updateNodeField(selectedNode,"management_address",event.target.value)} disabled={!canManage} placeholder="192.0.2.10/24"/></Field>
         <Field label="Default Gateway"><input value={selectedNodeRecord.default_gateway||""} onChange={event=>updateNodeField(selectedNode,"default_gateway",event.target.value)} disabled={!canManage} placeholder="192.0.2.1"/></Field>
         <Field label="VLAN ID"><input type="number" min="1" max="4094" value={selectedNodeRecord.vlan_id??""} onChange={event=>updateNodeField(selectedNode,"vlan_id",event.target.value===""?undefined:Number(event.target.value))} disabled={!canManage}/></Field>
         <Field label="Provider Template ID">
          {providerCatalog?.templates?.length?<select value={selectedNodeRecord.template_id||""} onChange={event=>updateNodeField(selectedNode,"template_id",event.target.value)} disabled={!canManage}>
           <option value="">Unmapped logical node</option>{providerCatalog.templates.map(item=><option key={item.template_id} value={item.template_id}>{item.name||item.template_id} · {item.template_id}</option>)}
           {selectedNodeRecord.template_id&&!providerCatalog.templates.some(item=>item.template_id===selectedNodeRecord.template_id)?<option value={selectedNodeRecord.template_id}>{selectedNodeRecord.template_id} · outside catalogue</option>:null}
          </select>:<input value={selectedNodeRecord.template_id||""} onChange={event=>updateNodeField(selectedNode,"template_id",event.target.value)} disabled={!canManage} placeholder="Unmapped logical node"/>}
         </Field>
         <Field label="Configuration Profile"><select value={selectedNodeRecord.configuration_profile_id||""} onChange={event=>updateNodeField(selectedNode,"configuration_profile_id",event.target.value)} disabled={!canManage||!canPerform(user,"configurations.read")}>
          <option value="">No profile bound</option>{configurationProfiles?.data?.items?.map(item=><option key={item.profile_id} value={item.profile_id}>{item.name} · {item.status}</option>)}
          {selectedNodeRecord.configuration_profile_id&&!configurationProfiles?.data?.items?.some(item=>item.profile_id===selectedNodeRecord.configuration_profile_id)?<option value={selectedNodeRecord.configuration_profile_id}>{selectedNodeRecord.configuration_profile_id} · outside available list</option>:null}
         </select></Field>
         <Field label="Credential Vault Reference"><select value={selectedNodeRecord.credential_ref_id||""} onChange={event=>updateNodeField(selectedNode,"credential_ref_id",event.target.value)} disabled={!canManage||!canPerform(user,"credentials.read")}>
          <option value="">No credential reference</option>{nodeCredentials?.data?.items?.map(item=><option key={item.credential_id} value={item.credential_id}>{item.label} · {item.credential_id}</option>)}
          {selectedNodeRecord.credential_ref_id&&!nodeCredentials?.data?.items?.some(item=>item.credential_id===selectedNodeRecord.credential_ref_id)?<option value={selectedNodeRecord.credential_ref_id}>{selectedNodeRecord.credential_ref_id} · outside available list</option>:null}
         </select></Field>
        </div>:null}

        {configSection==="interface"?(activeInterfaceObj?<div className="space-y-3">
         <div className="topology-inspector-heading"><strong>{activeInterfaceObj.name}</strong><small className="muted">Adapter {activeInterfaceObj.adapter} / Port {activeInterfaceObj.port}</small></div>
         <div className="topology-inspector-grid">
          <Field label="Mode"><select aria-label={"Mode "+activeInterfaceObj.name} value={activeInterfaceObj.mode||"OTHER"} disabled={!canManage} onChange={event=>updateNodeInterface(selectedNode,activeInterfaceObj.name,{mode:event.target.value})}><option>ACCESS</option><option>TRUNK</option><option>ROUTED</option><option>WIRELESS</option><option>OTHER</option></select></Field>
          <Field label="Adapter"><input aria-label={"Adapter "+activeInterfaceObj.name} type="number" min="0" max="255" disabled={!canManage} value={activeInterfaceObj.adapter} onChange={event=>updateNodeInterface(selectedNode,activeInterfaceObj.name,{adapter:Number(event.target.value)})}/></Field>
          <Field label="Port"><input aria-label={"Port "+activeInterfaceObj.name} type="number" min="0" max="255" disabled={!canManage} value={activeInterfaceObj.port} onChange={event=>updateNodeInterface(selectedNode,activeInterfaceObj.name,{port:Number(event.target.value)})}/></Field>
          <Field label="IP address"><input aria-label={"IP address "+activeInterfaceObj.name} disabled={!canManage} value={activeInterfaceObj.ip_address||""} onChange={event=>updateNodeInterface(selectedNode,activeInterfaceObj.name,{ip_address:event.target.value})}/></Field>
          <Field label="VLAN"><input aria-label={"VLAN "+activeInterfaceObj.name} type="number" min="1" max="4094" disabled={!canManage} value={activeInterfaceObj.vlan_id??""} onChange={event=>updateNodeInterface(selectedNode,activeInterfaceObj.name,{vlan_id:event.target.value===""?undefined:Number(event.target.value)})}/></Field>
         </div>
         <div className="button-row">
          <Button type="button" size="sm" variant="outline" onClick={()=>chooseTopologyPort(selectedNodeRecord,activeInterfaceObj)} disabled={!canManage}><PlugZap size={13}/>Connect port</Button>
          <Button type="button" size="sm" variant="destructive" onClick={()=>removeNodeInterface(selectedNode,activeInterfaceObj.name)} disabled={!canManage}><Trash2 size={13}/>Remove interface</Button>
         </div>
        </div>:<EmptyState title="No interface selected" message="Add an interface under the Physical tab or choose one from the left tree."/>):null}
       </div>
      </div>
     </TabsContent>

     <TabsContent value="cli" className="pt-inspector-shell">
      <div className="topology-observed-panel">
       <div className="topology-inspector-heading"><strong>Native Configuration Snapshots</strong><span className="muted">{nodeSnapshots.length} recorded</span></div>
       {nodeSnapshots.length?nodeSnapshots.map(snap=><div className="operations-detail-row" key={snap.snapshot_id}>
        <span><strong>{snap.format_id} · {snap.configuration_kind}</strong><small>{snap.platform} {snap.software_version} · {snap.sha256.slice(0,12)}…</small></span>
        <Button type="button" size="sm" variant="outline" onClick={()=>downloadNativeConfiguration(snap.snapshot_id)} disabled={!canPerform(user,"configurations.read")}>Download</Button>
       </div>):<p className="muted">No immutable native configuration snapshots are attached to this logical node yet.</p>}
      </div>
      {canManage?<form className="topology-interface-editor" onSubmit={saveNativeConfiguration}>
       <div className="topology-inspector-heading"><strong>Attach Secret-Free Snapshot</strong><span className="muted">{selectedRevision?.status==="PUBLISHED"?"Ready (Published revision)":"Requires published revision"}</span></div>
       <div className="topology-inspector-grid">
        <ResourceSelect label="Managed Device" required value={nativeConfigDevice} onChange={setNativeConfigDevice} items={deviceRows.filter(item=>!item.status||item.status==="ACTIVE")} getValue={item=>item.device_id} getLabel={item=>`${item.name} · ${item.vendor||item.device_type} · ${item.device_id}`} placeholder="Select managed Device" allowManualFallback manualPlaceholder="dev_…" ariaLabel="Managed Device ID"/>
        <Field label="Snapshot kind"><select value={nativeConfigKind} onChange={event=>setNativeConfigKind(event.target.value)}><option value="NATIVE_SOURCE">Native source configuration</option><option value="CANDIDATE_CONFIG">Candidate configuration</option></select></Field>
        <Field label="Native format"><select value={nativeConfigFormat} onChange={event=>setNativeConfigFormat(event.target.value)}><option value="FRR_CONF">Linux / FRR</option><option value="LINUX_NETWORKD">systemd-networkd</option><option value="NFTABLES">nftables</option><option value="IOS_XE_CLI">Cisco IOS / IOS-XE</option><option value="EOS_CLI">Arista EOS</option><option value="JUNOS_SET">Juniper Junos set</option><option value="PANOS_SET">Palo Alto PAN-OS set</option></select></Field>
        <Field label="Config file (secret-free)" required><input type="file" accept=".conf,.network,.nft,.txt,.cfg,.set,text/plain" onChange={event=>setNativeConfigFile(event.target.files?.[0]||null)} required/></Field>
       </div>
       <div className="form-actions"><Button type="submit" size="sm" loading={nativeConfigBusy} disabled={!canManage||selectedRevision?.status!=="PUBLISHED"||!nativeConfigFile||!nativeConfigDevice}>Save snapshot</Button></div>
      </form>:null}
     </TabsContent>

     <TabsContent value="attributes" className="pt-inspector-shell">
      <div className="topology-observed-panel">
       <div className="topology-inspector-heading"><strong>Provider Mapping & Observed State</strong><StatusBadge value={selectedNodeMappingStatus}/></div>
       <div className="operations-detail-row"><span>Provider resource ID</span><code>{selectedProviderNodeId||"Not mapped"}</code></div>
       <div className="operations-detail-row"><span>Observed node state</span><StatusBadge value={selectedNodeProviderState}/></div>
       <div className="operations-detail-row"><span>Configured template</span><code>{selectedNodeRecord.template_id||"Unmapped"}</code></div>
       <p className="muted">Observed state comes strictly from provider catalogue or reconciliation responses.</p>
       <div className="button-row">
        {selectedProviderNodeId&&activeLabId?<Button type="button" size="sm" variant="outline" onClick={inspectSelectedProviderInterfaces} loading={providerBusy}>Inspect provider interfaces</Button>:null}
        {canOperateProvider&&selectedProviderNodeId?<>
         <Button type="button" size="sm" variant="outline" onClick={()=>operateNode(selectedNode,"start")} loading={providerBusy}>Start node</Button>
         <Button type="button" size="sm" variant="ghost" onClick={()=>operateNode(selectedNode,"stop")} loading={providerBusy}>Stop node</Button>
        </>:null}
       </div>
       {providerInterfaces?.provider_node_id===selectedProviderNodeId&&selectedProviderNodeId?<div className="mt-2 border-t border-border pt-2">
        <strong className="text-[11px]">Provider-observed interfaces</strong>
        {providerInterfaces.interfaces?.length?<ul className="mt-1 space-y-1 text-[10px]">{providerInterfaces.interfaces.map((item,i)=><li key={i}>Adapter {item.adapter_number} · Port {item.port_number} · {item.name||item.short_name||"Unnamed"}</li>)}</ul>:<p className="muted">No interfaces reported by provider.</p>}
       </div>:null}
      </div>
      <div className="topology-inspector-footer">
       <Button type="button" variant="destructive" disabled={!canManage} onClick={()=>{removeNode(selectedNode);onOpenChange(false);}}><Trash2 size={14}/>Remove node and attached links</Button>
      </div>
     </TabsContent>
    </Tabs>
   </>:selectedLinkRecord&&linkEditForm?<>
    <SheetHeader>
     <div className="flex items-center justify-between gap-3">
      <div className="min-w-0 flex-1">
       <div className="flex flex-wrap items-center gap-2">
        <Network size={18}/>
        <SheetTitle>Link Inspector</SheetTitle>
        <StatusBadge value={selectedLinkMappingStatus}/>
       </div>
       <SheetDescription>Link ID <code>{selectedLinkRecord.id}</code> · Provider ID <code>{selectedLinkProviderId}</code></SheetDescription>
      </div>
      {canManage?<Button type="button" size="sm" variant="destructive" aria-label="Delete selected link" onClick={()=>{removeLink(selectedLink);onOpenChange(false);}}><Trash2 size={14}/>Delete</Button>:null}
     </div>
    </SheetHeader>
    <div className="pt-inspector-shell mt-3">
     <div className="topology-inspector-grid">
      <Field label="Source node"><select value={linkEditForm.source_node_id} onChange={event=>setLinkEditForm({...linkEditForm,source_node_id:event.target.value})} disabled={!canManage}>{nodes.map(node=><option key={node.id} value={node.id}>{node.name}</option>)}</select></Field>
      <Field label="Source interface"><select value={linkEditForm.source_interface_name||""} onChange={event=>{const node=nodes.find(item=>item.id===linkEditForm.source_node_id);const item=(node?.interfaces||[]).find(value=>value.name===event.target.value);setLinkEditForm({...linkEditForm,source_interface_name:event.target.value,source_adapter:item?.adapter??linkEditForm.source_adapter,source_port:item?.port??linkEditForm.source_port});}} disabled={!canManage}><option value="">Select interface</option>{(nodes.find(node=>node.id===linkEditForm.source_node_id)?.interfaces||[]).map(item=><option key={item.name}>{item.name}</option>)}</select></Field>
      <Field label="Destination node"><select value={linkEditForm.target_node_id} onChange={event=>setLinkEditForm({...linkEditForm,target_node_id:event.target.value})} disabled={!canManage}>{nodes.map(node=><option key={node.id} value={node.id}>{node.name}</option>)}</select></Field>
      <Field label="Destination interface"><select value={linkEditForm.target_interface_name||""} onChange={event=>{const node=nodes.find(item=>item.id===linkEditForm.target_node_id);const item=(node?.interfaces||[]).find(value=>value.name===event.target.value);setLinkEditForm({...linkEditForm,target_interface_name:event.target.value,target_adapter:item?.adapter??linkEditForm.target_adapter,target_port:item?.port??linkEditForm.target_port});}} disabled={!canManage}><option value="">Select interface</option>{(nodes.find(node=>node.id===linkEditForm.target_node_id)?.interfaces||[]).map(item=><option key={item.name}>{item.name}</option>)}</select></Field>
      <Field label="Source adapter"><input type="number" min="0" max="255" value={linkEditForm.source_adapter} onChange={event=>setLinkEditForm({...linkEditForm,source_adapter:event.target.value})} disabled={!canManage}/></Field>
      <Field label="Source port"><input type="number" min="0" max="255" value={linkEditForm.source_port} onChange={event=>setLinkEditForm({...linkEditForm,source_port:event.target.value})} disabled={!canManage}/></Field>
      <Field label="Target adapter"><input type="number" min="0" max="255" value={linkEditForm.target_adapter} onChange={event=>setLinkEditForm({...linkEditForm,target_adapter:event.target.value})} disabled={!canManage}/></Field>
      <Field label="Target port"><input type="number" min="0" max="255" value={linkEditForm.target_port} onChange={event=>setLinkEditForm({...linkEditForm,target_port:event.target.value})} disabled={!canManage}/></Field>
      <Field label="Link type"><select value={linkEditForm.link_type||"ETHERNET"} onChange={event=>setLinkEditForm({...linkEditForm,link_type:event.target.value})} disabled={!canManage}><option>ETHERNET</option><option>WIRELESS</option><option>SERIAL</option><option>TUNNEL</option><option>OTHER</option></select></Field>
      <Field label="Network segment"><input value={linkEditForm.network_segment_id||""} onChange={event=>setLinkEditForm({...linkEditForm,network_segment_id:event.target.value})} disabled={!canManage}/></Field>
      <Field label="VLAN association"><input type="number" min="1" max="4094" value={linkEditForm.vlan_id??""} onChange={event=>setLinkEditForm({...linkEditForm,vlan_id:event.target.value===""?"":Number(event.target.value)})} disabled={!canManage}/></Field>
     </div>
     <div className="form-actions">
      <Button type="button" onClick={saveSelectedLink} disabled={!canManage}>Save link endpoint changes</Button>
      <Button type="button" variant="destructive" onClick={()=>{removeLink(selectedLink);onOpenChange(false);}} disabled={!canManage}><Trash2 size={14}/>Remove link</Button>
     </div>
    </div>
   </>:<EmptyState title="Select a device or link" message="Click any node or link on the topology canvas to open its Packet Tracer-style configuration inspector."/>}
  </SheetContent>
 </Sheet>;
}
