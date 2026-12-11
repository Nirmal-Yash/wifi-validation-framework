import React,{useState} from "react";
import {Award,Cpu,HardDriveDownload,RefreshCw,ShieldAlert,UploadCloud} from "lucide-react";
import {api} from "../api";
import {OperationModeBar} from "@/components/operation-mode";
import {useNotifications} from "@/components/notifications";
import {ResourceSelect} from "@/components/resource-controls";
import {useWorkspaceOptional} from "@/components/workspace-context";
import {useAsyncLoader,useMutation} from "../hooks";
import {downloadBlobFile,formatBytes,formatDate} from "../utils";
import {canAdmin,canPerform} from "../permissions";
import {Button,ConfirmDialog,DataTable,EmptyState,ErrorState,Field,InlineNotice,LoadingState,Section,StatusBadge} from "../components/ui";
export function ArtifactsPage(){
 const[filters,setFilters]=useState({run_id:"",artifact_type:"",page:1});
 const[downloadError,setDownloadError]=useState("");
 const downloadArtifact=async id=>{
  try{
   setDownloadError("");
   const result=await api.downloadArtifact(id);
   downloadBlobFile(result.blob,result.filename||"netregress-artifact");
  }catch(error){setDownloadError(error?.message||"Artifact download failed.");}
 };
 const loader=useAsyncLoader(()=>api.artifacts({run_id:filters.run_id,artifact_type:filters.artifact_type,page:filters.page,limit:50}),[filters.run_id,filters.artifact_type,filters.page]);
 if(loader.loading&&!loader.data)return<LoadingState variant="table" label="Loading artifacts…"/>;
 if(loader.error&&!loader.data)return<ErrorState error={loader.error} onRetry={loader.reload}/>;
 const data=loader.data;
 return<div className="page-stack">
  <div className="page-actions-row"><span className="context-caption">Registered, integrity-verified evidence only</span></div>
  {downloadError?<InlineNotice tone="danger">{downloadError}</InlineNotice>:null}
  <Section title="Filters"><div className="filter-grid"><Field label="Run ID"><input value={filters.run_id} onChange={e=>setFilters({...filters,run_id:e.target.value,page:1})}/></Field><Field label="Artifact type"><select value={filters.artifact_type} onChange={e=>setFilters({...filters,artifact_type:e.target.value,page:1})}><option value="">All</option><option>PCAP</option><option>TELEMETRY</option><option>LAB_HEALTH_SNAPSHOT</option><option>PROTOCOL_EVIDENCE</option><option>COMMAND_OUTPUT</option><option>DIAGNOSTIC_BUNDLE</option></select></Field></div></Section>
  <Section title="Registered evidence" subtitle={(data?.total||0)+" artifact(s)"}><DataTable rows={data?.items||[]} rowKey={row=>row.artifact_id} columns={[
   {key:"display_name",label:"Name",render:row=><><strong>{row.display_name}</strong><div className="muted mono">{row.artifact_id}</div></>},{key:"artifact_type",label:"Type"},{key:"run_id",label:"Run"},{key:"size_bytes",label:"Size",render:row=>formatBytes(row.size_bytes)},{key:"sha256",label:"SHA-256",render:row=><code className="hash">{row.sha256}</code>},{key:"evidence_state",label:"Evidence",render:row=><StatusBadge value={row.evidence_state}/>},{key:"sensitivity_class",label:"Sensitivity",render:row=><StatusBadge value={row.sensitivity_class}/>},{key:"created_at",label:"Created",render:row=>formatDate(row.created_at)},{key:"downloadable",label:"Action",render:row=>row.downloadable?<button className="text-link" type="button" onClick={()=>downloadArtifact(row.artifact_id)}>Download</button>:"Unavailable"}
  ]} emptyTitle="No artifacts" emptyMessage="No registered evidence matches the current filters."/>
  {data?.pages>1?<div className="pagination"><Button variant="secondary" disabled={data.page<=1} onClick={()=>setFilters({...filters,page:data.page-1})}>Previous</Button><span>Page {data.page} of {data.pages}</span><Button variant="secondary" disabled={data.page>=data.pages} onClick={()=>setFilters({...filters,page:data.page+1})}>Next</Button></div>:null}
  </Section>
 </div>;
}
export function LabHealthPage(){
 const workspace=useWorkspaceOptional();
 const[selector,setSelector]=useState(""),[mode,setMode]=useState("run"),[submitted,setSubmitted]=useState("");
 const loader=useAsyncLoader(()=>mode==="run"?api.healthForRun(submitted):api.labHealth(submitted),[submitted,mode],{enabled:Boolean(submitted)});
 const items=mode==="run"?(loader.data?.items||[]):(loader.data?.item?[loader.data.item]:[]);
 const labOptions=(workspace?.labs||[]).filter(item=>item.status==="ACTIVE");
 return<div className="page-stack">
  <div className="page-actions-row"><span className="context-caption">Read-only environment evidence · no repair actions from this view</span></div>
  <Section title="Inspect health"><div className="filter-grid">
   {mode==="lab"&&labOptions.length?<ResourceSelect label="Selector" value={selector} onChange={setSelector} items={labOptions} getValue={item=>item.lab_id} getLabel={item=>`${item.name} · ${item.provider_id||"lab"}`} placeholder="Select active Lab" allowManualFallback manualPlaceholder="Lab ID"/>:<Field label="Selector"><input value={selector} onChange={e=>setSelector(e.target.value)} placeholder={mode==="run"?"Run ID":"Lab ID"}/></Field>}
   <Field label="Mode"><select value={mode} onChange={e=>{setMode(e.target.value);setSelector("");setSubmitted("");}}><option value="run">Run</option><option value="lab">Lab</option></select></Field><div className="filter-actions"><Button onClick={()=>setSubmitted(selector.trim())} disabled={!selector.trim()}>Load</Button></div></div></Section>
  {loader.loading?<LoadingState label="Loading health evidence…"/>:null}{loader.error?<InlineNotice tone="danger">{loader.error.message}</InlineNotice>:null}
  {items.length?items.map((item,index)=>{const snapshot=item.snapshot||{};return<Section key={index} title={snapshot.phase||"Latest health"} subtitle={formatDate(snapshot.completed_at)} actions={<StatusBadge value={snapshot.overall_status}/>}><DataTable rows={snapshot.observations||[]} rowKey={(row,i)=>(row.component||"component")+"-"+i} columns={[
   {key:"component",label:"Component"},{key:"status",label:"Status",render:row=><StatusBadge value={row.status}/>},{key:"required",label:"Required",render:row=>row.required?"Yes":"No"},{key:"summary",label:"Summary"},{key:"observed_at",label:"Observed",render:row=>formatDate(row.observed_at)}
  ]} emptyTitle="No observations" emptyMessage="No component observations were persisted."/></Section>;}):submitted&&!loader.loading?<EmptyState title="No health snapshots" message="No integrity-verified Lab Health evidence was found."/>:null}
 </div>;
}
export function ReadinessPage(){
 const loader=useAsyncLoader(()=>api.readiness(),[],{refreshMs:30000});
 const workersLoader=useAsyncLoader(()=>typeof api.workers==="function"?api.workers():Promise.resolve({items:[],summary:{total:0,active:0,stale:0,degraded:0}}),[],{refreshMs:30000});
 if(loader.loading&&!loader.data)return<LoadingState variant="table" label="Checking Runner readiness…"/>;
 if(loader.error&&!loader.data)return<ErrorState error={loader.error} onRetry={loader.reload}/>;
 const data=loader.data;
 const workersData=workersLoader.data||{items:[],summary:{total:0,active:0,stale:0,degraded:0}};
 return<div className="page-stack">
  <div className="page-actions-row"><span className="context-caption">Runtime readiness is not REAL_LAB certification</span><StatusBadge value={data?.status}/></div>
  <InlineNotice tone={data?.status==="ready"?"success":"warning"}>{data?.summary}</InlineNotice>
  <Section title="Readiness checks"><DataTable rows={data?.checks||[]} rowKey={row=>row.check_id} columns={[{key:"check_id",label:"Check"},{key:"status",label:"Status",render:row=><StatusBadge value={row.status}/>},{key:"message",label:"Message"}]} emptyTitle="No readiness checks" emptyMessage="The Runner returned no structured readiness checks."/></Section>
  <Section title="Worker & Poller Health" subtitle={`${workersData.summary?.active||0} active · ${workersData.summary?.stale||0} stale · ${workersData.summary?.degraded||0} degraded`} actions={<Button size="sm" variant="outline" onClick={workersLoader.reload}><RefreshCw size={13}/>Refresh</Button>}>
   <DataTable rows={workersData.items||[]} rowKey={row=>row.worker_id} columns={[
    {key:"worker_id",label:"Worker ID",render:row=><span className="mono">{row.worker_id}</span>},
    {key:"worker_type",label:"Type"},
    {key:"effective_status",label:"Status",render:row=><StatusBadge value={row.effective_status||row.status}/>},
    {key:"processed_steps_total",label:"Steps"},
    {key:"processed_outbox_total",label:"Outbox"},
    {key:"reconciled_drifts_total",label:"Drifts reconciled"},
    {key:"last_heartbeat_at",label:"Last heartbeat",render:row=>formatDate(row.last_heartbeat_at)},
   ]} emptyTitle="No persistent worker heartbeats" emptyMessage="Start scripts/netregress_pipeline_worker.py to enable continuous pipeline, outbox, and drift polling."/>
  </Section>
 </div>;
}
export function BaselinesPage({user}={}){
 const workspace=useWorkspaceOptional();
 const {notify}=useNotifications();
 const activeProjectId=workspace?.activeProjectId||"";
 const canPromote=!user||canPerform(user,"baselines.manage",activeProjectId||null);
 const loader=useAsyncLoader(()=>api.baselines(),[]),mutation=useMutation();
 const runsLoader=useAsyncLoader(()=>typeof api.runs==="function"&&canPromote?api.runs({...(activeProjectId?{project_id:activeProjectId}:{}),status:"COMPLETED",limit:30}):Promise.resolve({items:[]}),[activeProjectId,canPromote],{enabled:canPromote});
 const[baselineMode,setBaselineMode]=useState("active");
 const[confirm,setConfirm]=useState(false);
 const[form,setForm]=useState({run_id:"",name:"Golden",device_scope:"",firmware_major_scope:"",test_suite_version:"",lab_class:""});
 const completedRuns=runsLoader.data?.items||[];
 const onSelectRun=runId=>{
  const matched=completedRuns.find(item=>item.run_id===runId);
  setForm(current=>({
   ...current,
   run_id:runId,
   device_scope:current.device_scope||(matched?.device_id||""),
   firmware_major_scope:current.firmware_major_scope||(matched?.firmware_version?String(matched.firmware_version).split(".")[0]:""),
   lab_class:current.lab_class||(matched?.lab_id||""),
  }));
 };
 const promote=event=>{event.preventDefault();if(!canPromote)return;setConfirm(true);};
 const executePromote=async()=>{
  try{
   await mutation.run(()=>api.promoteBaseline(form));
   setConfirm(false);
   notify({title:"Baseline promoted",description:`Promoted '${form.name}' from Run ${form.run_id}.`,tone:"success",category:"RUN",route:"/baselines"});
   await loader.reload();
  }
  catch{setConfirm(false);}
 };
 if(loader.loading&&!loader.data)return<LoadingState variant="table" label="Loading baselines…"/>;
 if(loader.error&&!loader.data)return<ErrorState error={loader.error} onRetry={loader.reload}/>;
 return<div className="page-stack"><div className="page-actions-row"><span className="context-caption">Owner/Admin permission required · API authorization remains authoritative</span></div>
  {mutation.error?<InlineNotice tone="danger">{mutation.error.message}</InlineNotice>:mutation.success?<InlineNotice tone="success">Baseline promoted successfully.</InlineNotice>:null}
  <OperationModeBar
   label="Baseline operation mode"
   activeMode={baselineMode}
   onModeChange={setBaselineMode}
   modes={[
    {id:"active",label:"Active Baselines",description:"Current baseline references per scope",icon:Award,badge:(loader.data?.items||[]).length},
    {id:"promote",label:"Promote Run",description:"Promote a verified Run to golden baseline",icon:UploadCloud,disabled:!canPromote},
   ]}
  />
  {baselineMode==="promote"&&canPromote?<Section title="Promote a Run"><form className="filter-grid" onSubmit={promote}>
   <ResourceSelect label="Run ID" value={form.run_id} onChange={onSelectRun} items={completedRuns} getValue={item=>item.run_id} getLabel={item=>`${item.display_id||item.run_id} · ${item.firmware_version||"fw"} · ${item.lab_id||"lab"}`} placeholder="Select completed Run" required allowManualFallback manualPlaceholder="Completed Run ID"/>
   {Object.entries({name:"Name",device_scope:"Device scope",firmware_major_scope:"Firmware major scope",test_suite_version:"Test suite version",lab_class:"Lab class"}).map(([key,label])=><Field label={label} key={key}><input value={form[key]} onChange={e=>setForm({...form,[key]:e.target.value})} required={key==="name"}/></Field>)}<div className="filter-actions"><Button type="submit" loading={mutation.loading}>Promote baseline</Button></div>
  </form></Section>:null}
  {baselineMode==="active"?<Section title="Active baselines"><DataTable rows={loader.data?.items||[]} rowKey={row=>row.baseline_id} columns={[
   {key:"name",label:"Name"},{key:"baseline_id",label:"Baseline ID",render:row=><span className="mono">{row.baseline_id}</span>},{key:"baseline_run_id",label:"Run"},{key:"status",label:"Status",render:row=><StatusBadge value={row.status}/>},{key:"device_scope",label:"Device scope"},{key:"firmware_major_scope",label:"Firmware scope"},{key:"test_suite_version",label:"Suite"},{key:"lab_class",label:"Lab class"}
  ]} emptyTitle="No active baselines" emptyMessage="No baseline has been promoted yet."/></Section>:null}
  <ConfirmDialog open={confirm} title="Promote this Run as a baseline?" message="Baseline promotion changes the reference used by future regression and release comparisons. Verify the Run ID, scope and test-suite context before proceeding." confirmLabel="Promote baseline" loading={mutation.loading} onCancel={()=>setConfirm(false)} onConfirm={executePromote}/>
 </div>;
}
export function OperationsPage({user}){
 const workspace=useWorkspaceOptional();
 const activeProjectId=workspace?.activeProjectId||"";
 const {notify}=useNotifications();
 const mutation=useMutation(),[opsMode,setOpsMode]=useState("firmware"),[confirm,setConfirm]=useState(null),[flagPrompt,setFlagPrompt]=useState(null),[firmware,setFirmware]=useState({run_id:"",device_id:"",image_path:"",version:"",reason:"",compatible_models:"",expected_sha256:"",signature_path:""}),[rollback,setRollback]=useState({device_id:"",run_id:"",expected_version:"",reason:""}),[waiver,setWaiver]=useState({scope:"RELEASE",target_id:"",issue_code:"",reason:"",expires_at:""});
 const[epForm,setEpForm]=useState({connector_type:"SERVICENOW",name:"",base_url:"",allowed_host:"",allow_private_egress:false});
 const administrator=canAdmin(user,activeProjectId||null);
 const canSystem=canPerform(user,"system.manage")||administrator;
 const canIntegrations=canPerform(user,"integrations.manage",activeProjectId||null);
 const canFirmware=canPerform(user,"firmware.manage",activeProjectId||null);
 const devicesLoader=useAsyncLoader(()=>activeProjectId&&typeof api.devices==="function"?api.devices(activeProjectId,undefined,"ACTIVE"):Promise.resolve({items:[]}),[activeProjectId],{enabled:Boolean(activeProjectId&&canFirmware)});
 const runsLoader=useAsyncLoader(()=>activeProjectId&&typeof api.runs==="function"?api.runs({project_id:activeProjectId,limit:30}):Promise.resolve({items:[]}),[activeProjectId],{enabled:Boolean(activeProjectId&&canFirmware)});
 const flagsLoader=useAsyncLoader(()=>typeof api.featureFlags==="function"&&canSystem?api.featureFlags(activeProjectId):Promise.resolve({items:[]}),[activeProjectId,canSystem],{enabled:Boolean(canSystem)});
 const endpointsLoader=useAsyncLoader(()=>typeof api.integrationEndpoints==="function"&&canSystem?api.integrationEndpoints(activeProjectId):Promise.resolve({items:[]}),[activeProjectId,canSystem],{enabled:Boolean(canSystem&&opsMode==="integrations")});
 const outboxLoader=useAsyncLoader(()=>typeof api.integrationOutbox==="function"&&canSystem?api.integrationOutbox(activeProjectId):Promise.resolve({items:[]}),[activeProjectId,canSystem],{enabled:Boolean(canSystem&&opsMode==="integrations")});
 const deviceRows=devicesLoader.data?.items||[];
 const runRows=runsLoader.data?.items||[];
 const waiverLoader=useAsyncLoader(()=>administrator?api.waivers():Promise.resolve({items:[]}),[administrator],{enabled:administrator});
 const syncQueueLoader=useAsyncLoader(()=>administrator?api.syncQueue(50):Promise.resolve({summary:{},items:[]}),[administrator],{enabled:administrator,refreshMs:30000});
 const update=(setter,state,key,value)=>setter({...state,[key]:value});
 const flash=event=>{event.preventDefault();setConfirm("flash");};
 const rollbackRun=event=>{event.preventDefault();setConfirm("rollback");};
 const createWaiver=event=>{event.preventDefault();setConfirm("waiver");};
 const createEndpoint=async event=>{
  event.preventDefault();
  try{
   await mutation.run(()=>api.createIntegrationEndpoint({...epForm,project_id:activeProjectId||undefined}));
   setEpForm({connector_type:"SERVICENOW",name:"",base_url:"",allowed_host:"",allow_private_egress:false});
   await endpointsLoader.reload();
   notify({title:"Integration endpoint registered",description:"Allowlisted outbound enterprise connector created cleanly.",tone:"success",category:"SECURITY"});
  }catch{}
 };
 const toggleFeatureFlag=async()=>{
  if(!flagPrompt)return;
  try{
   const next=!flagPrompt.enabled;
   await mutation.run(()=>api.updateFeatureFlag(flagPrompt.flag_key,{enabled:next,project_id:flagPrompt.scope_type==="PROJECT"?flagPrompt.scope_id:undefined}));
   setFlagPrompt(null);
   await flagsLoader.reload();
   notify({title:"Feature flag updated",description:`${flagPrompt.flag_key} is now ${next?"ENABLED":"DISABLED"}.`,tone:next?"info":"warning",category:"SECURITY"});
  }catch{setFlagPrompt(null);}
 };
 const executeConfirmed=async()=>{
  try{
   if(confirm==="flash"){
    await mutation.run(()=>api.firmwareOperation({...firmware,compatible_models:firmware.compatible_models.split(",").map(value=>value.trim()).filter(Boolean)}));
    notify({title:"Firmware operation queued",description:`Image ${firmware.version} dispatched to ${firmware.device_id}.`,tone:"success",category:"SYSTEM"});
   }
   if(confirm==="rollback"){
    await mutation.run(()=>api.firmwareRollback(rollback.device_id,{run_id:rollback.run_id,expected_version:rollback.expected_version,reason:rollback.reason}));
    notify({title:"Firmware rollback initiated",description:`Target version ${rollback.expected_version} on ${rollback.device_id}.`,tone:"warning",category:"SYSTEM"});
   }
   if(confirm==="waiver"){
    await mutation.run(()=>api.createWaiver({...waiver,expires_at:waiver.expires_at?new Date(waiver.expires_at).toISOString():null}));
    await waiverLoader.reload();
    notify({title:"Release waiver recorded",description:`${waiver.issue_code} waived for ${waiver.target_id}.`,tone:"info",category:"SECURITY"});
   }
   setConfirm(null);
  }catch{setConfirm(null);}
 };
 return<div className="page-stack"><div className="page-actions-row"><span className="context-caption">State-changing controls · API-enforced authorization and audit</span>{user?.role?<span className="role-chip">{user.role}</span>:null}</div>
  {mutation.error?<InlineNotice tone="danger">{mutation.error.message}</InlineNotice>:mutation.success?<InlineNotice tone="success">The requested operation was accepted by the Runner.</InlineNotice>:null}
  <OperationModeBar
   label="Operations control mode"
   activeMode={opsMode}
   onModeChange={setOpsMode}
   modes={[
    {id:"firmware",label:"Firmware & Rollback",description:"Validated image flash & explicit rollback",icon:Cpu},
    {id:"flags",label:"Feature Flags",description:"Runtime regression, firmware & drift policy gates",icon:ShieldAlert,badge:canSystem?(flagsLoader.data?.items||[]).length:null,disabled:!canSystem},
    {id:"integrations",label:"ITSM / SIEM Outbox",description:"ServiceNow, Splunk HEC, Catalyst & webhook queue",icon:RefreshCw,badge:canSystem?(endpointsLoader.data?.items||[]).length:null,disabled:!canSystem},
    {id:"waivers",label:"Release Waivers",description:"Scoped, time-limited release governance overrides",icon:ShieldAlert,badge:administrator?(waiverLoader.data?.items||[]).length:null,disabled:!administrator},
    {id:"sync",label:"Offline Sync Queue",description:"Outbound Runner sync envelopes",icon:RefreshCw,badge:administrator?(syncQueueLoader.data?.items||[]).length:null,disabled:!administrator},
   ]}
  />
  {opsMode==="firmware"?<>
  <Section title="Firmware operation" subtitle="Firmware images are confined and validated by the backend before flashing.">
   {canFirmware?<form className="form-grid" onSubmit={flash}>
    <ResourceSelect label="Run ID" value={firmware.run_id} onChange={value=>update(setFirmware,firmware,"run_id",value)} items={runRows} getValue={item=>item.run_id} getLabel={item=>`${item.display_id||item.run_id} · ${item.firmware_version||"fw"}`} placeholder="Select Run" required allowManualFallback manualPlaceholder="Run ID"/>
    <ResourceSelect label="Device ID" value={firmware.device_id} onChange={value=>update(setFirmware,firmware,"device_id",value)} items={deviceRows} getValue={item=>item.device_id} getLabel={item=>`${item.name} · ${item.vendor||item.device_type} · ${item.host||item.device_key}`} placeholder="Select Device" required allowManualFallback manualPlaceholder="Device ID"/>
    {Object.entries({image_path:"Image path",version:"Version",compatible_models:"Compatible models",expected_sha256:"Expected SHA-256",signature_path:"Signature path",reason:"Authorization reason"}).map(([key,label])=><Field label={label} key={key}><input value={firmware[key]} onChange={e=>update(setFirmware,firmware,key,e.target.value)} required={["image_path","version","reason"].includes(key)} /></Field>)}<div className="form-actions"><Button type="submit" loading={mutation.loading}>Start firmware operation</Button></div>
   </form>:<InlineNotice tone="info">Firmware operations require firmware.manage permission.</InlineNotice>}
  </Section>
  <Section title="Firmware rollback" subtitle="Rollback is explicit. It is never automatically triggered by this UI.">
   {canFirmware?<form className="form-grid compact" onSubmit={rollbackRun}>
    <ResourceSelect label="Device ID" value={rollback.device_id} onChange={value=>update(setRollback,rollback,"device_id",value)} items={deviceRows} getValue={item=>item.device_id} getLabel={item=>`${item.name} · ${item.vendor||item.device_type} · ${item.host||item.device_key}`} placeholder="Select Device" required allowManualFallback manualPlaceholder="Device ID"/>
    <ResourceSelect label="Run ID" value={rollback.run_id} onChange={value=>update(setRollback,rollback,"run_id",value)} items={runRows} getValue={item=>item.run_id} getLabel={item=>`${item.display_id||item.run_id} · ${item.firmware_version||"fw"}`} placeholder="Select Run" required allowManualFallback manualPlaceholder="Run ID"/>
    <Field label="Expected restored firmware version"><input value={rollback.expected_version} onChange={e=>update(setRollback,rollback,"expected_version",e.target.value)} required placeholder="e.g. v1.0.0"/></Field><Field label="Authorization reason" required><textarea value={rollback.reason} onChange={e=>update(setRollback,rollback,"reason",e.target.value)} required minLength={8}/></Field><div className="form-actions"><Button type="submit" variant="danger" loading={mutation.loading}>Execute rollback</Button></div>
   </form>:<InlineNotice tone="info">Firmware rollback requires firmware.manage permission.</InlineNotice>}
  </Section>
  </>:null}
  {canSystem&&opsMode==="flags"?<Section title="Governance feature flags" subtitle="Toggle high-risk enforcement gates with immediate audit trail recording.">
   <DataTable caption="Feature flags" rows={flagsLoader.data?.items||[]} rowKey={f=>`${f.flag_key}:${f.scope_type}:${f.scope_id}`} columns={[
    {key:"flag_key",label:"Flag Key",render:f=><code>{f.flag_key}</code>},
    {key:"scope_type",label:"Scope",render:f=>`${f.scope_type}${f.scope_id&&f.scope_id!=="*"?" · "+f.scope_id:""}`},
    {key:"enabled",label:"State",render:f=><div className="flex flex-wrap gap-1"><StatusBadge value={f.enabled?"ENABLED":"DISABLED"}/>{f.locked_by_policy?<StatusBadge value="CONTROLLED"/>:null}</div>},
    {key:"description",label:"Impact"},
    {key:"updated_by",label:"Changed by",render:f=>f.updated_by||"default"},
    {key:"action",label:"Control",render:f=><Button size="sm" variant={f.enabled?"outline":"default"} disabled={Boolean(f.locked_by_policy&&f.enabled)} title={f.locked_by_policy?"Locked enabled by CONTROLLED project governance":"Toggle feature flag"} onClick={()=>setFlagPrompt(f)}>{f.locked_by_policy?"Locked by Policy":f.enabled?"Disable":"Enable"}</Button>},
   ]} emptyTitle="No feature flags" emptyMessage="Feature flags unavailable."/>
  </Section>:null}
  {canSystem&&opsMode==="integrations"?<>
   <Section title="Register enterprise integration endpoint" subtitle="Strict HTTPS & host-allowlisted ServiceNow, Splunk HEC, Catalyst Center, PagerDuty, and Slack connectors.">
    {canIntegrations?<form className="form-grid" onSubmit={createEndpoint}>
     <Field label="Connector"><select value={epForm.connector_type} onChange={e=>setEpForm({...epForm,connector_type:e.target.value})}>{["SERVICENOW","SPLUNK_HEC","CATALYST_CENTER","PAGERDUTY","SLACK"].map(t=><option key={t}>{t}</option>)}</select></Field>
     <Field label="Name" required><input value={epForm.name} onChange={e=>setEpForm({...epForm,name:e.target.value})} required placeholder="e.g. Acme ServiceNow Prod"/></Field>
     <Field label="Base URL" required><input value={epForm.base_url} onChange={e=>setEpForm({...epForm,base_url:e.target.value})} required placeholder="https://acme.service-now.com"/></Field>
     <Field label="Allowed Host" required><input value={epForm.allowed_host} onChange={e=>setEpForm({...epForm,allowed_host:e.target.value})} required placeholder="acme.service-now.com"/></Field>
     <div className="form-actions form-grid-span-all"><Button type="submit" loading={mutation.loading}>Register endpoint</Button></div>
    </form>:<InlineNotice tone="info">Endpoint registration requires integrations.manage permission.</InlineNotice>}
   </Section>
   <Section title="Configured endpoints & transactional outbox" actions={canIntegrations?<Button size="sm" variant="outline" loading={mutation.loading} onClick={async()=>{await mutation.run(()=>api.processIntegrationOutbox({project_id:activeProjectId||undefined}));await outboxLoader.reload();}}>Flush Outbox Now</Button>:null}>
    <DataTable caption="Integration endpoints" rows={endpointsLoader.data?.items||[]} rowKey={e=>e.endpoint_id} columns={[
     {key:"name",label:"Endpoint"},{key:"connector_type",label:"Type",render:e=><StatusBadge value={e.connector_type}/>},{key:"allowed_host",label:"Allowlisted Host"},{key:"enabled",label:"Status",render:e=><StatusBadge value={e.enabled?"ACTIVE":"DISABLED"}/>},
    ]} emptyTitle="No external connectors" emptyMessage="Register ServiceNow, Splunk HEC, Catalyst Center, or Webhook endpoints above."/>
    <div className="mt-4"><DataTable caption="Integration outbox" rows={outboxLoader.data?.items||[]} rowKey={o=>o.outbox_id} columns={[
     {key:"event_type",label:"Event"},{key:"entity_id",label:"Entity"},{key:"status",label:"Status",render:o=><StatusBadge value={o.status}/>},{key:"attempt_count",label:"Attempts"},{key:"last_error",label:"Error",render:o=>o.last_error||"—"},
     {key:"act",label:"Action",render:o=>["RETRYING","DEAD_LETTER"].includes(o.status)&&canIntegrations?<Button size="sm" variant="outline" onClick={async()=>{await api.retryIntegrationOutbox(o.outbox_id);await outboxLoader.reload();}}>Retry</Button>:"—"},
    ]} emptyTitle="Outbox empty" emptyMessage="All enterprise domain events have been delivered cleanly."/></div>
   </Section>
  </>:null}
  {administrator&&opsMode==="waivers"?<>
  <Section title="Release waiver" subtitle="Owner/Admin only. Waivers should be narrowly scoped, justified and time-limited."><form className="form-grid" onSubmit={createWaiver}><Field label="Scope"><select value={waiver.scope} onChange={e=>update(setWaiver,waiver,"scope",e.target.value)}><option>TEST</option><option>RUN</option><option>REGRESSION</option><option>RELEASE</option></select></Field><Field label="Target ID"><input value={waiver.target_id} onChange={e=>update(setWaiver,waiver,"target_id",e.target.value)} required/></Field><Field label="Issue code"><input value={waiver.issue_code} onChange={e=>update(setWaiver,waiver,"issue_code",e.target.value)} required/></Field><Field label="Expires at"><input type="datetime-local" value={waiver.expires_at} onChange={e=>update(setWaiver,waiver,"expires_at",e.target.value)}/></Field><Field label="Reason"><textarea value={waiver.reason} onChange={e=>update(setWaiver,waiver,"reason",e.target.value)} required/></Field><div className="form-actions"><Button type="submit" loading={mutation.loading}>Create waiver</Button></div></form></Section>
  <Section title="Active release waivers" subtitle="Only active, non-expired waiver records are listed."><DataTable caption="Active release waivers" rows={waiverLoader.data?.items||[]} rowKey={item=>item.waiver_id} columns={[{key:"scope",label:"Scope"},{key:"target_id",label:"Target"},{key:"issue_code",label:"Issue"},{key:"reason",label:"Reason"},{key:"created_by",label:"Created by"},{key:"expires_at",label:"Expires",render:item=>formatDate(item.expires_at)}]} emptyTitle="No active waivers" emptyMessage="No active waiver records are available."/></Section>
  </>:null}
  {administrator&&opsMode==="sync"?<Section title="Offline synchronization queue" subtitle="Read-only Runner-local queue status. Local Runs remain authoritative until an outbound HTTPS acknowledgement is persisted."><div className="metric-summary-strip">{Object.entries(syncQueueLoader.data?.summary||{}).map(([state,count])=><span key={state}>{state.replaceAll("_"," ")}: <strong>{count}</strong></span>)}</div>{syncQueueLoader.loading?<InlineNotice>Loading local queue…</InlineNotice>:null}{syncQueueLoader.error?<InlineNotice tone="danger">{syncQueueLoader.error.message}</InlineNotice>:null}<DataTable caption="Recent offline sync envelopes" rows={syncQueueLoader.data?.items||[]} rowKey={item=>item.envelope_id} columns={[{key:"state",label:"State",render:item=><StatusBadge value={item.state}/>},{key:"run_id",label:"Run"},{key:"attempt_count",label:"Attempts"},{key:"next_attempt_at",label:"Next retry",render:item=>formatDate(item.next_attempt_at)},{key:"updated_at",label:"Updated",render:item=>formatDate(item.updated_at)},{key:"last_error",label:"Last error",render:item=>item.last_error||"—"}]} emptyTitle="No offline envelopes" emptyMessage="No terminal Run snapshots are queued for synchronization."/><InlineNotice tone="warning">Synchronization is operator-triggered and outbound-only. Configure NETREGRESS_SYNC_URL and NETREGRESS_SYNC_TOKEN, then run <code>python scripts/netregress_sync.py</code>. This view does not mutate Run results or upload raw evidence.</InlineNotice></Section>:null}
  <InlineNotice tone="warning">Firmware flash, rollback, feature flags and release waivers change device state or release posture. The UI requires confirmation; the API independently enforces role, CSRF and idempotency controls.</InlineNotice>
  <ConfirmDialog open={Boolean(flagPrompt)} title={`${flagPrompt?.enabled?"Disable":"Enable"} ${flagPrompt?.flag_key}?`} message={flagPrompt?.description||"Toggle governance policy enforcement flag."} impact={flagPrompt?.flag_key==="regression_gate_enforce"&&flagPrompt?.enabled?"Disabling REGRESSION_GATE allows deployments without a passing covering regression Run.":"Changes take effect immediately across all API mutations and are written to immutable audit_events."} danger={Boolean(flagPrompt?.enabled)} confirmLabel={flagPrompt?.enabled?"Disable flag":"Enable flag"} loading={mutation.loading} onCancel={()=>setFlagPrompt(null)} onConfirm={toggleFeatureFlag}/>
  <ConfirmDialog open={Boolean(confirm)} title={confirm==="flash"?"Confirm firmware operation":confirm==="rollback"?"Confirm firmware rollback":"Confirm release waiver"} message={confirm==="flash"?"The Runner will validate the image path, digest, signature policy and device compatibility before the firmware operation. Proceed only with explicit authorization.":confirm==="rollback"?"Rollback changes the target device firmware. Confirm the device, Run and authorization reason before proceeding.":"This waiver changes release-governance state. Verify scope, issue code, expiry and justification."} confirmLabel={confirm==="flash"?"Start firmware operation":confirm==="rollback"?"Execute rollback":"Create waiver"} danger={confirm!=="waiver"} loading={mutation.loading} onCancel={()=>setConfirm(null)} onConfirm={executeConfirmed}/>
 </div>;
}