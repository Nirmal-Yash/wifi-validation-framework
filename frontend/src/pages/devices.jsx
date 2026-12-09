import React,{useEffect,useState} from "react";
import {Activity,KeyRound,Pencil,Plus,RotateCcw,Router as RouterLucide} from "lucide-react";
import {api} from "@/api";
import {useWorkspace} from "@/components/workspace-context";
import {useAsyncLoader,useMutation} from "@/hooks";
import {canPerform} from "@/permissions";
import {OperationModeBar} from "@/components/operation-mode";
import {useNotifications} from "@/components/notifications";
import {AdvancedJsonEditor,CapabilitiesEditor,CredentialSelect,ResourceSelect,ScopeIndicator} from "@/components/resource-controls";
import {navigate} from "@/router";
import {Button,ConfirmDialog,DataTable,EmptyState,ErrorState,Field,InlineNotice,LoadingState,Section,StatusBadge} from "@/components/ui";
import {Dialog,DialogContent,DialogDescription,DialogFooter,DialogHeader,DialogTitle} from "@/components/ui/dialog";

const DEVICE_TYPES=["ROUTER","ACCESS_POINT","CLIENT","MONITOR","SWITCH","SERVER","OTHER"];
const CAPABILITIES={
 supports_wpa2:true,supports_wpa3:false,supports_2ghz:true,supports_5ghz:true,
 supports_6ghz:false,supports_reboot:true,supports_firmware_flash:false,
 supports_rollback:false,supports_rssi:true,supports_packet_capture:true,
 supports_ssh:true,supports_tftp:false
};
const emptyForm=()=>({
 name:"",device_key:"",device_type:"ROUTER",host:"",port:22,vendor:"",model:"",
 username:"",lab_id:"",capabilities:JSON.stringify(CAPABILITIES,null,2),metadata:"{}"
});

export default function DevicesPage({user}){
 const workspace=useWorkspace();
 const projects=useAsyncLoader(()=>workspace.activeOrganizationId?api.workspaceProjects({organization_id:workspace.activeOrganizationId}):Promise.resolve({items:[]}),[workspace.activeOrganizationId],{enabled:Boolean(workspace.activeOrganizationId),queryKey:"device-inventory-projects"});
 const [projectId,setProjectId]=useState(workspace.activeProjectId||"");
 const [labId,setLabId]=useState(workspace.activeLabId||"");
 const [statusFilter,setStatusFilter]=useState("ACTIVE");
 const [form,setForm]=useState(emptyForm);
 const [showCreate,setShowCreate]=useState(false);
 const [editingDevice,setEditingDevice]=useState(null);
 const [confirmArchiveTarget,setConfirmArchiveTarget]=useState(null);
 const [mode,setMode]=useState("directory");
 const [selectedDeviceId,setSelectedDeviceId]=useState("");
 const [observationDeviceId,setObservationDeviceId]=useState("");
 const [latestObservation,setLatestObservation]=useState(null);
 const [credentialReference,setCredentialReference]=useState("");
 const [notice,setNotice]=useState("");
 const [error,setError]=useState("");
 const canRead=canPerform(user,"devices.read",projectId||null);
 const canManage=canPerform(user,"devices.manage",projectId||null);
 const canOperate=canPerform(user,"devices.operate",projectId||null);
 const observationHistory=useAsyncLoader(
  ()=>observationDeviceId?api.deviceObservations(observationDeviceId):Promise.resolve({items:[]}),
  [observationDeviceId,canRead],{enabled:Boolean(observationDeviceId&&canRead),queryKey:"device-network-observations"}
 );
 const labs=useAsyncLoader(()=>projectId?api.workspaceLabs(projectId):Promise.resolve({items:[]}),
  [projectId],{enabled:Boolean(projectId),queryKey:"device-inventory-labs"});
 const devices=useAsyncLoader(()=>projectId?api.devices(projectId,labId||undefined,statusFilter||undefined):Promise.resolve({items:[]}),
  [projectId,labId,statusFilter],{enabled:Boolean(projectId),queryKey:"device-inventory-list"});
 const credentials=useAsyncLoader(()=>projectId&&typeof api.credentials==="function"?api.credentials(projectId):Promise.resolve({items:[]}),
  [projectId],{enabled:Boolean(projectId),queryKey:"device-inventory-credentials"});
 const matrixLoader=useAsyncLoader(()=>projectId&&typeof api.firmwareMatrix==="function"?api.firmwareMatrix(projectId):Promise.resolve({items:[]}),
  [projectId],{enabled:Boolean(projectId),queryKey:"device-firmware-matrix"});
 const[matrixForm,setMatrixForm]=useState({vendor:"Cisco",hardware_model:"",firmware_version:"",support_tier:"RECOMMENDED"});
 const mutation=useMutation();
 const {notify}=useNotifications();
 const projectItems=projects.data?.items||[];
 const labItems=(labs.data?.items||[]).filter(item=>item.status==="ACTIVE");

 useEffect(()=>{
  if(workspace.activeProjectId&&projectItems.some(item=>item.project_id===workspace.activeProjectId)){
   if(projectId!==workspace.activeProjectId){
    setProjectId(workspace.activeProjectId);setLabId(workspace.activeLabId||"");
    setShowCreate(false);setSelectedDeviceId("");setObservationDeviceId("");setLatestObservation(null);setCredentialReference("");
   }
  }else if(projectId&&!projectItems.some(item=>item.project_id===projectId)){
   setProjectId("");setLabId("");setSelectedDeviceId("");setCredentialReference("");
  }else if(!projectId&&projectItems.length){
   const first=projectItems[0].project_id;setProjectId(first);workspace.selectProject(first);
  }
 },[projects.data,projectId,workspace.activeProjectId,workspace.activeLabId]);
 useEffect(()=>{
  if(!labs.loading&&labs.data&&labId&&!labItems.some(item=>item.lab_id===labId)){
   setLabId("");workspace.selectLab("");
  }
 },[labs.data,labs.loading,labId]);
 async function createDevice(event){
  event.preventDefault();setError("");setNotice("");
  let capabilities,metadata;
  try{capabilities=JSON.parse(form.capabilities);metadata=JSON.parse(form.metadata);}
  catch{setError("Capabilities and metadata must be valid JSON objects.");return;}
  if(!capabilities||Array.isArray(capabilities)||typeof capabilities!=="object"||
     !metadata||Array.isArray(metadata)||typeof metadata!=="object"){
   setError("Capabilities and metadata must each be JSON objects.");return;
  }
  try{
   await mutation.run(()=>api.createDevice({
    project_id:projectId,lab_id:form.lab_id,device_key:form.device_key,
    name:form.name,device_type:form.device_type,host:form.host,
    port:Number(form.port),vendor:form.vendor,model:form.model,username:form.username,
    capabilities,metadata
   }));
   setNotice("Device inventory record created. No connection or network operation was started.");
   notify({title:"Device registered",description:`${form.name} (${form.device_type}) added to Lab inventory.`,tone:"success",category:"CONFIG",route:"/devices"});
   setForm(emptyForm());setShowCreate(false);await devices.reload();
  }catch(exc){setError(exc.message||"Device could not be created.");}
 }
 async function linkCredential(event){
  event.preventDefault();setError("");setNotice("");
  if(!selectedDeviceId||!credentialReference.trim()){setError("Choose a device and enter the credential ID.");return;}
  try{
   await mutation.run(()=>api.updateDevice(selectedDeviceId,{credential_id:credentialReference.trim()}));
   setNotice("Opaque vault credential reference linked. No secret value was read or returned.");
   notify({title:"Device credential linked",description:"Linked opaque Credential Vault ID to device.",tone:"success",category:"SECURITY",route:"/devices"});
   setCredentialReference("");await devices.reload();
  }catch(exc){setError(exc.message||"Credential reference could not be linked.");}
 }
 async function captureObservation(item){
  setError("");setNotice("");
  if(!item.credential_id){setError("Link an active same-device SSH_PASSWORD credential before collecting observations.");return;}
  if(item.capabilities?.supports_ssh===false){setError("This device is declared as not supporting SSH.");return;}
  setObservationDeviceId(item.device_id);
  setMode("observations");
  try{
   const result=await mutation.run(()=>api.captureDeviceObservation(item.device_id));
   setLatestObservation(result);
   setNotice("Read-only interface counters captured from "+item.name+". No device configuration was changed.");
   await observationHistory.reload().catch(()=>null);
  }catch(exc){setError(exc.message||"Device observation failed.");}
 }
 async function archiveDevice(item){
  setError("");setNotice("");
  try{
   await mutation.run(()=>api.updateDevice(item.device_id,{status:"ARCHIVED"}));
   setNotice(item.name+" archived. The record and audit trail remain stored.");
   notify({title:"Device archived",description:`${item.name} moved to ARCHIVED status.`,tone:"warning",category:"CONFIG",route:"/devices"});
   setConfirmArchiveTarget(null);
   await devices.reload();
  }catch(exc){setConfirmArchiveTarget(null);setError(exc.message||"Device could not be archived.");}
 }
 async function reactivateDevice(item){
  setError("");setNotice("");
  try{
   await mutation.run(()=>api.updateDevice(item.device_id,{status:"ACTIVE"}));
   setNotice(item.name+" reactivated.");
   notify({title:"Device reactivated",description:`${item.name} restored to ACTIVE inventory.`,tone:"success",category:"CONFIG",route:"/devices"});
   await devices.reload();
  }catch(exc){setError(exc.message||"Device could not be reactivated.");}
 }
 async function saveEditedDevice(event){
  event.preventDefault();
  if(!editingDevice)return;
  setError("");setNotice("");
  try{
   await mutation.run(()=>api.updateDevice(editingDevice.device_id,{
    name:editingDevice.name,host:editingDevice.host,port:Number(editingDevice.port),
    vendor:editingDevice.vendor,model:editingDevice.model,username:editingDevice.username,
   }));
   setNotice("Device inventory record updated.");
   notify({title:"Device updated",description:`Saved changes for ${editingDevice.name}.`,tone:"success",category:"CONFIG",route:"/devices"});
   setEditingDevice(null);
   await devices.reload();
  }catch(exc){setError(exc.message||"Device could not be updated.");}
 }

 if(projects.loading&&!projects.data)return <LoadingState label="Loading Project inventory…"/>;
 if(projects.error&&!projects.data)return <ErrorState error={projects.error} onRetry={projects.reload}/>;
 const activeDevices=(devices.data?.items||[]).filter(item=>(item.status||"ACTIVE")==="ACTIVE");
 const labNameById=Object.fromEntries(labItems.map(item=>[item.lab_id,item.name]));

 return <div className="page-stack">
  <div className="module-intro"><div className="module-intro-icon"><RouterLucide size={18}/></div><div><strong>Managed device inventory</strong><p>Devices are owned by a Project and Lab. Secrets remain in the OS credential vault; the database stores only an opaque credential reference.</p></div></div>
  <OperationModeBar activeMode={mode} onModeChange={setMode} label="Device inventory modes" modes={[
   {id:"directory",label:"Inventory Directory",description:"Devices & actions",icon:RouterLucide,badge:(devices.data?.items||[]).length},
   {id:"firmware",label:"Firmware Matrix",description:"Compatibility tiers & upgrade checks",icon:RouterLucide,badge:(matrixLoader.data?.items||[]).length},
   ...(canManage?[{id:"credentials",label:"Vault Linking",description:"Bind opaque credential IDs",icon:KeyRound}]:[]),
   ...(canRead?[{id:"observations",label:"Interface Observations",description:"Read-only SSH counters",icon:Activity}]:[]),
  ]}/>
  <Section title="Inventory scope" subtitle="Select the Project and optionally narrow the list to one Lab or status." actions={canManage?<Button size="sm" onClick={()=>{setForm({...emptyForm(),lab_id:labId});setShowCreate(value=>!value);setMode("directory");}}><Plus size={14}/>{showCreate?"Close":"Register device"}</Button>:null}>
   <div className="form-grid">
    <Field label="Project"><select value={projectId} onChange={event=>{const value=event.target.value;setProjectId(value);workspace.selectProject(value);setLabId("");setShowCreate(false);}}><option value="">Select Project</option>{projectItems.map(item=><option key={item.project_id} value={item.project_id}>{item.name} · {item.slug}</option>)}</select></Field>
    <Field label="Lab filter"><select value={labId} onChange={event=>{setLabId(event.target.value);setObservationDeviceId("");setLatestObservation(null);workspace.selectLab(event.target.value);}} disabled={!projectId||labs.loading}><option value="">All Labs</option>{labItems.map(item=><option key={item.lab_id} value={item.lab_id}>{item.name}</option>)}</select></Field>
    <Field label="Lifecycle status"><select value={statusFilter} onChange={event=>setStatusFilter(event.target.value)}><option value="ACTIVE">Active only</option><option value="ARCHIVED">Archived only</option><option value="">All statuses</option></select></Field>
   </div>
   <div style={{marginTop:12}}>
    <ScopeIndicator
     globalProjectName={workspace.selectedProject?.name}
     globalLabName={workspace.selectedLab?.name}
     localProjectId={projectId}
     localProjectName={projectItems.find(p=>p.project_id===projectId)?.name}
     localLabId={labId}
     localLabName={labItems.find(l=>l.lab_id===labId)?.name}
     isOverride={Boolean((workspace.activeProjectId&&projectId!==workspace.activeProjectId)||(workspace.activeLabId&&labId!==workspace.activeLabId))}
     onReset={()=>{setProjectId(workspace.activeProjectId||"");setLabId(workspace.activeLabId||"");}}
    />
   </div>
   {projects.error?<InlineNotice tone="danger">{projects.error.message}</InlineNotice>:null}
   {labs.error?<InlineNotice tone="danger">{labs.error.message}</InlineNotice>:null}
  </Section>
  {notice?<InlineNotice tone="success">{notice}</InlineNotice>:null}
  {error?<InlineNotice tone="danger">{error}</InlineNotice>:null}
  {mode==="directory"&&showCreate&&canManage?<Section title="Register device" subtitle="This creates an inventory record only. It does not connect to the device or change its configuration.">
   <form className="form-grid" onSubmit={createDevice}>
    <Field label="Lab" required><select value={form.lab_id} onChange={event=>setForm({...form,lab_id:event.target.value})} required><option value="">Select active Lab</option>{labItems.map(item=><option key={item.lab_id} value={item.lab_id}>{item.name} · {item.lab_id.slice(0,8)}</option>)}</select></Field>
    <Field label="Device key" required hint="Stable, unique key within this Lab."><input value={form.device_key} onChange={event=>setForm({...form,device_key:event.target.value})} maxLength={64} pattern="[A-Za-z0-9][A-Za-z0-9_.-]{0,63}" required/></Field>
    <Field label="Display name" required><input value={form.name} onChange={event=>setForm({...form,name:event.target.value})} maxLength={120} required/></Field>
    <Field label="Device type" required><select value={form.device_type} onChange={event=>setForm({...form,device_type:event.target.value})}>{DEVICE_TYPES.map(item=><option key={item}>{item}</option>)}</select></Field>
    <Field label="Host / IP address" required><input value={form.host} onChange={event=>setForm({...form,host:event.target.value})} maxLength={253} placeholder="192.168.10.1" required/></Field>
    <Field label="SSH port"><input type="number" min="1" max="65535" value={form.port} onChange={event=>setForm({...form,port:event.target.value})}/></Field>
    <Field label="Vendor"><input value={form.vendor} onChange={event=>setForm({...form,vendor:event.target.value})} maxLength={80}/></Field>
    <Field label="Model"><input value={form.model} onChange={event=>setForm({...form,model:event.target.value})} maxLength={120}/></Field>
    <Field label="SSH username"><input value={form.username} onChange={event=>setForm({...form,username:event.target.value})} maxLength={128}/></Field>
    <div className="form-grid-span-all"><CapabilitiesEditor value={form.capabilities} onChange={capabilities=>setForm({...form,capabilities})}/></div>
    <div className="form-grid-span-all"><AdvancedJsonEditor label="Metadata JSON" value={form.metadata} onChange={metadata=>setForm({...form,metadata})} rows={4} hint="Never include passwords, tokens, PSKs, private keys or credential material."/></div>
    <div className="form-actions form-grid-span-all"><Button type="submit" loading={mutation.loading} disabled={!projectId||!labItems.length}>Save inventory record</Button></div>
   </form>
   {!labItems.length?<InlineNotice tone="warning">Create an active Lab before registering devices.</InlineNotice>:null}
  </Section>:null}
  {mode==="directory"?<Section title="Devices" subtitle={(devices.data?.items?.length||0)+" record(s) in the selected scope"}>
   {devices.loading?<LoadingState variant="table" label="Loading devices…"/>:devices.error?<ErrorState error={devices.error} onRetry={devices.reload}/>:null}
   <DataTable caption="Managed device inventory" rows={devices.data?.items||[]} rowKey={item=>item.device_id} columns={[
    {key:"name",label:"Device",render:item=><div className="run-table-identity"><strong>{item.name}</strong><span className="muted mono">{item.device_key}</span><code className="table-secondary" title={item.device_id}>{item.device_id}</code></div>},
    {key:"device_type",label:"Type & Status",render:item=><div className="stack" style={{gap:4}}><StatusBadge value={item.device_type}/>{item.status&&item.status!=="ACTIVE"?<StatusBadge value={item.status}/>:null}</div>},
    {key:"host",label:"Endpoint",render:item=><span className="mono">{item.host}:{item.port}</span>},
    {key:"vendor",label:"Hardware & Lab",render:item=><div className="run-table-identity"><span>{(item.vendor||"—")+(item.model?" · "+item.model:"")}</span><span className="muted">{labNameById[item.lab_id]||item.lab_id.slice(0,12)}</span></div>},
    {key:"firmware_version",label:"Firmware",render:item=>{
     const compat=Array.isArray(item.compatible_firmware_versions)&&item.compatible_firmware_versions.length;
     const isOk=!item.firmware_version||!compat||item.compatible_firmware_versions.includes(item.firmware_version);
     return <div className="stack" style={{gap:4}}><span>{item.firmware_version||"—"}</span>{item.firmware_version?<StatusBadge value={isOk?(compat?"COMPATIBLE":"UNDECLARED"):"INCOMPATIBLE"} kind="firmware"/>:null}</div>;
    }},
    {key:"credential_id",label:"Vault reference",render:item=>item.credential_id?<code title={item.credential_id}>{item.credential_id}</code>:"Not linked"},
    {key:"actions",label:"Actions",render:item=>{
     const isArchived=(item.status||"ACTIVE")==="ARCHIVED";
     return <div className="button-row">
      {canRead?<Button size="sm" variant="ghost" onClick={()=>{setObservationDeviceId(item.device_id);setLatestObservation(null);setMode("observations");}}>History</Button>:null}
      {canOperate&&!isArchived?<Button size="sm" variant="outline" disabled={mutation.loading||!item.credential_id||item.capabilities?.supports_ssh===false} title={!item.credential_id?"Link an active same-device SSH_PASSWORD credential first":"Collect read-only network interface counters"} onClick={()=>captureObservation(item)}>Observe</Button>:null}
      {canManage&&!isArchived?<Button size="sm" variant="ghost" disabled={mutation.loading} onClick={()=>setEditingDevice({...item})}><Pencil size={13}/>Edit</Button>:null}
      {canManage&&!isArchived?<Button size="sm" variant="ghost" disabled={mutation.loading} onClick={()=>setConfirmArchiveTarget(item)}>Archive</Button>:null}
      {canManage&&isArchived?<Button size="sm" variant="outline" disabled={mutation.loading} onClick={()=>reactivateDevice(item)}><RotateCcw size={13}/>Reactivate</Button>:null}
      {!canRead&&!canOperate&&!canManage?"—":null}
     </div>;
    }}
   ]} emptyTitle="No devices in this scope" emptyMessage="Register the first device, switch lifecycle status, or choose another Lab."/>
  </Section>:null}
  {mode==="observations"&&canRead?(observationDeviceId?<Section title="Network interface observations" subtitle="Read-only Linux RX/TX counters collected through host-key-verified SSH. Snapshots are immutable and SHA-256 verified." actions={<Button size="sm" variant="outline" onClick={()=>observationHistory.reload()}>Refresh history</Button>}>
   {observationHistory.loading?<LoadingState label="Loading device observation history…"/>:null}
   {observationHistory.error?<InlineNotice tone="danger">{observationHistory.error.message}</InlineNotice>:null}
   {latestObservation?.device_id===observationDeviceId?<div className="environment-summary"><strong>Latest capture</strong><span>{new Date(latestObservation.captured_at).toLocaleString()}</span><code>{latestObservation.payload_sha256}</code></div>:null}
   <DataTable caption="Immutable network interface observation history" rows={observationHistory.data?.items||[]} rowKey={item=>item.observation_id} columns={[
    {key:"captured_at",label:"Captured",render:item=>new Date(item.captured_at).toLocaleString()},
    {key:"source",label:"Source"},
    {key:"observed_by",label:"Operator"},
    {key:"payload_sha256",label:"SHA-256",render:item=><code>{item.payload_sha256}</code>}
   ]} emptyTitle="No persisted observations" emptyMessage="Use Observe on a managed Device to collect its current interface counters."/>
   <DataTable caption="Observed interface counters" rows={(observationHistory.data?.items||[]).flatMap(item=>(item.snapshot?.metrics||[]).map(metric=>({...metric,observation_id:item.observation_id})))} rowKey={(item,index)=>item.observation_id+"-"+item.interface+"-"+item.metric+"-"+index} columns={[
    {key:"interface",label:"Interface",render:item=><code>{item.interface}</code>},
    {key:"metric",label:"Counter"},
    {key:"value",label:"Observed value",align:"right",render:item=>item.value.toLocaleString()},
    {key:"unit",label:"Unit"},
    {key:"captured_at",label:"Captured",render:item=>new Date(item.captured_at).toLocaleString()}
   ]} emptyTitle="No counter samples" emptyMessage="The source has not returned any validated interface counters."/>
   <InlineNotice tone="info">Counters are source-observed values. Rates require at least two time-separated samples and are not inferred from a single snapshot. Virtual interface counters are not physical RF certification.</InlineNotice>
  </Section>:<EmptyState title="Select a device to inspect" message="Click History or Observe on any device in the Inventory Directory."/>):null}
  {mode==="firmware"?<Section title="Firmware Compatibility Matrix" subtitle="Hardware-model firmware tiers evaluated before Configuration publish and Deployment.">
   {canManage?<form className="form-grid" onSubmit={async e=>{e.preventDefault();await mutation.run(()=>api.importFirmwareMatrix({project_id:projectId,entries:[matrixForm]}));setMatrixForm({vendor:"Cisco",hardware_model:"",firmware_version:"",support_tier:"RECOMMENDED"});await matrixLoader.reload();}}>
    <Field label="Vendor" required><input value={matrixForm.vendor} onChange={e=>setMatrixForm({...matrixForm,vendor:e.target.value})} required/></Field>
    <Field label="Hardware Model" required><input value={matrixForm.hardware_model} onChange={e=>setMatrixForm({...matrixForm,hardware_model:e.target.value})} required placeholder="e.g. C9300-48P"/></Field>
    <Field label="Firmware Version" required><input value={matrixForm.firmware_version} onChange={e=>setMatrixForm({...matrixForm,firmware_version:e.target.value})} required placeholder="e.g. 17.12.1"/></Field>
    <Field label="Support Tier"><select value={matrixForm.support_tier} onChange={e=>setMatrixForm({...matrixForm,support_tier:e.target.value})}>{["RECOMMENDED","SUPPORTED","DEPRECATED","UNSUPPORTED"].map(t=><option key={t}>{t}</option>)}</select></Field>
    <div className="form-actions form-grid-span-all"><Button type="submit" loading={mutation.loading}>Add compatibility entry</Button>{typeof api.createChangeRequest==="function"?<Button type="button" variant="outline" onClick={async()=>{const cr=await mutation.run(()=>api.createChangeRequest({project_id:projectId,lab_id:labId||labItems[0]?.lab_id,title:`Simulate firmware upgrade to ${matrixForm.firmware_version||"target"}`,change_type:"FIRMWARE",target_firmware_version:matrixForm.firmware_version||undefined}));navigate(`/changes/${encodeURIComponent(cr.change_id)}`);}}>Simulate upgrade regression</Button>:null}</div>
   </form>:null}
   <div className="mt-4"><DataTable caption="Project firmware compatibility matrix" rows={matrixLoader.data?.items||[]} rowKey={m=>m.matrix_id} columns={[
    {key:"vendor",label:"Vendor"},{key:"hardware_model",label:"Model"},{key:"firmware_version",label:"Firmware"},
    {key:"support_tier",label:"Tier",render:m=><StatusBadge value={m.support_tier} kind="firmware"/>},{key:"source",label:"Source"},
   ]} emptyTitle="No matrix entries yet" emptyMessage="Import vendor/model entries manually or sync Catalyst Center from Operations."/></div>
  </Section>:null}
  {mode==="credentials"&&canManage?<Section title="Link an OS-vault credential" subtitle="Select the target Device and choose an active vault credential registered for that Device.">
   <form className="form-grid" onSubmit={linkCredential}>
    <Field label="Device"><select value={selectedDeviceId} onChange={event=>{setSelectedDeviceId(event.target.value);setCredentialReference("");}} required><option value="">Select device</option>{activeDevices.map(item=><option key={item.device_id} value={item.device_id}>{item.name} · {item.vendor||item.device_type} · {item.host}</option>)}</select></Field>
    <CredentialSelect label="Credential" value={credentialReference} onChange={setCredentialReference} credentials={credentials.data?.items||[]} deviceId={selectedDeviceId} required allowManualFallback/>
    <div className="form-actions"><Button type="submit" variant="outline" disabled={mutation.loading||!activeDevices.length}>Link credential reference</Button></div>
   </form>
  </Section>:null}
  <ConfirmDialog open={Boolean(confirmArchiveTarget)} danger title={"Archive device "+(confirmArchiveTarget?.name||"")+"?"} message="Archiving blocks new observations and pipeline runs targeting this device while preserving immutable audit and telemetry history." confirmLabel="Archive device" loading={mutation.loading} onCancel={()=>setConfirmArchiveTarget(null)} onConfirm={()=>archiveDevice(confirmArchiveTarget)}/>
  <Dialog open={Boolean(editingDevice)} onOpenChange={open=>!open&&setEditingDevice(null)}>
   <DialogContent className="max-w-xl">
    <DialogHeader>
     <DialogTitle>Edit device · {editingDevice?.name}</DialogTitle>
     <DialogDescription>Update endpoint host, port, or hardware metadata. Ownership and device key remain immutable.</DialogDescription>
    </DialogHeader>
    {editingDevice?<form className="form-grid compact" onSubmit={saveEditedDevice}>
     <Field label="Display name" required><input value={editingDevice.name||""} onChange={event=>setEditingDevice({...editingDevice,name:event.target.value})} maxLength={120} required/></Field>
     <Field label="Host / IP address" required><input value={editingDevice.host||""} onChange={event=>setEditingDevice({...editingDevice,host:event.target.value})} maxLength={253} required/></Field>
     <Field label="SSH port"><input type="number" min="1" max="65535" value={editingDevice.port||22} onChange={event=>setEditingDevice({...editingDevice,port:event.target.value})}/></Field>
     <Field label="SSH username"><input value={editingDevice.username||""} onChange={event=>setEditingDevice({...editingDevice,username:event.target.value})} maxLength={128}/></Field>
     <Field label="Vendor"><input value={editingDevice.vendor||""} onChange={event=>setEditingDevice({...editingDevice,vendor:event.target.value})} maxLength={80}/></Field>
     <Field label="Model"><input value={editingDevice.model||""} onChange={event=>setEditingDevice({...editingDevice,model:event.target.value})} maxLength={120}/></Field>
     <DialogFooter className="form-grid-span-all"><Button type="button" variant="outline" onClick={()=>setEditingDevice(null)}>Cancel</Button><Button type="submit" loading={mutation.loading}>Save changes</Button></DialogFooter>
    </form>:null}
   </DialogContent>
  </Dialog>
 </div>;
}
