import React,{useEffect,useMemo,useState} from "react";
import {Filter,Play,RotateCcw,Search} from "lucide-react";
import {api} from "../api";
import {navigate} from "../router";
import {useAsyncLoader,useMutation} from "../hooks";
import {formatDate} from "../utils";
import {Button,DataTable,ErrorState,Field,InlineNotice,LoadingState,Pagination,Section,StatusBadge} from "../components/ui";
import {OperationModeBar} from "../components/operation-mode";
import {ScopeIndicator} from "../components/resource-controls";
import {canPerform} from "../permissions";
import {useWorkspace} from "@/components/workspace-context";
import {useNotifications} from "@/components/notifications";
import {PreflightConfirmDialog} from "@/components/preflight-dialog";
import {Dialog,DialogContent,DialogDescription,DialogFooter,DialogHeader,DialogTitle} from "@/components/ui/dialog";

export default function RunsPage({user}){
 const workspace=useWorkspace();
 const[filters,setFilters]=useState({project_id:workspace.activeProjectId||"",firmware:"",lab:workspace.activeLabId||"",profile:"",status:"",outcome:"",page:1});
 const[runMode,setRunMode]=useState("history");
 const[form,setForm]=useState({firmware_version:"v1.0",tests:"",project_id:workspace.activeProjectId||"",lab_id:workspace.activeLabId||"",device_id:"",performance_policy_revision_id:""}),[showLaunch,setShowLaunch]=useState(()=>new URLSearchParams(window.location.search).get("launch")==="1");
 const canReadPerformance=canPerform(user,"performance.read",form.project_id||workspace.activeProjectId||null);
 const canReadDevices=canPerform(user,"devices.read",form.project_id||workspace.activeProjectId||null);
 const workspaceProjects=useAsyncLoader(()=>workspace.activeOrganizationId?api.workspaceProjects({organization_id:workspace.activeOrganizationId}):Promise.resolve({items:[]}),[workspace.activeOrganizationId],{enabled:Boolean(workspace.activeOrganizationId),queryKey:"run-visible-projects"});
 const workspaceLabs=useAsyncLoader(()=>form.project_id?api.workspaceLabs(form.project_id):Promise.resolve({items:[]}),[form.project_id],{enabled:showLaunch&&Boolean(form.project_id),queryKey:"run-launch-labs"});
 const workspaceDevices=useAsyncLoader(()=>form.project_id&&typeof api.devices==="function"&&canReadDevices?api.devices(form.project_id,form.lab_id||undefined):Promise.resolve({items:[]}),[form.project_id,form.lab_id,canReadDevices],{enabled:showLaunch&&Boolean(form.project_id)&&canReadDevices,queryKey:"run-launch-devices"});
 const filterLabs=useAsyncLoader(()=>filters.project_id&&typeof api.workspaceLabs==="function"?api.workspaceLabs(filters.project_id):Promise.resolve({items:[]}),[filters.project_id],{enabled:Boolean(filters.project_id),queryKey:"run-filter-labs"});
 const workspacePerformanceAssignments=useAsyncLoader(()=>form.project_id?api.performanceAssignments(form.project_id):Promise.resolve({items:[]}),[form.project_id],{enabled:showLaunch&&Boolean(form.project_id)&&canReadPerformance,queryKey:"run-launch-performance-assignments"});
 const selectedPerformanceAssignment=(workspacePerformanceAssignments.data?.items||[]).find(item=>item.lab_id===form.lab_id)||null;
 const runPolicyProfiles=useAsyncLoader(()=>form.project_id?api.performancePolicies(form.project_id):Promise.resolve({items:[]}),[form.project_id],{enabled:showLaunch&&Boolean(form.project_id)&&canReadPerformance,queryKey:"run-launch-performance-profiles"});
 const runPolicyRevisions=useAsyncLoader(()=>selectedPerformanceAssignment?api.performanceRevisions(selectedPerformanceAssignment.policy_profile_id):Promise.resolve({items:[]}),[selectedPerformanceAssignment?.policy_profile_id],{enabled:showLaunch&&Boolean(selectedPerformanceAssignment?.policy_profile_id)&&canReadPerformance,queryKey:"run-launch-performance-revisions"});
 const selectedRunPolicyRevision=(runPolicyRevisions.data?.items||[]).find(item=>item.revision_id===form.performance_policy_revision_id)||null;
 const assignedRunPolicyProfile=(runPolicyProfiles.data?.items||[]).find(item=>item.policy_profile_id===selectedPerformanceAssignment?.policy_profile_id)||null;
 useEffect(()=>{setForm(current=>({...current,performance_policy_revision_id:selectedPerformanceAssignment?.revision_id||""}));},[selectedPerformanceAssignment?.revision_id]);
 useEffect(()=>{
  if(workspace.activeProjectId&&filters.project_id!==workspace.activeProjectId) setFilters(current=>({...current,project_id:workspace.activeProjectId,page:1}));
  if(!workspace.activeProjectId&&workspace.activeOrganizationId&&filters.project_id) setFilters(current=>({...current,project_id:"",lab:"",page:1}));
  if(showLaunch&&workspace.activeProjectId&&form.project_id!==workspace.activeProjectId) setForm(current=>({...current,project_id:workspace.activeProjectId,lab_id:workspace.activeLabId||"",performance_policy_revision_id:""}));
 },[workspace.activeOrganizationId,workspace.activeProjectId,workspace.activeLabId]);
 const loader=useAsyncLoader(()=>api.runs({project_id:filters.project_id,firmware:filters.firmware,lab:filters.lab,profile:filters.profile,status:filters.status,outcome:filters.outcome,page:filters.page,limit:25}),[filters.project_id,filters.firmware,filters.lab,filters.profile,filters.status,filters.outcome,filters.page],{refreshMs:10000});
 const mutation=useMutation(),canLaunch=canPerform(user,"runs.execute",filters.project_id||workspace.activeProjectId||null);
 const {notify}=useNotifications();
 const [preflightState,setPreflightState]=useState({open:false,loading:false,report:null,error:null,payload:null,lastRequest:null});
 const statusOptions=useMemo(()=>["","QUEUED","PREPARING","LAB_HEALTH_CHECK","RUNNING","COMPLETED","FAILED","LAB_FAILED","CANCELLED","ABORTED"],[]);
 const apply=event=>{event.preventDefault();setFilters(current=>({...current,page:1}));setRunMode("history");};
 const clearFilters=()=>setFilters({project_id:workspace.activeProjectId||"",firmware:"",lab:workspace.activeLabId||"",profile:"",status:"",outcome:"",page:1});
 const activeFilterCount=[filters.project_id,filters.firmware,filters.lab,filters.profile,filters.status,filters.outcome].filter(Boolean).length;
 const executeLaunch=async(launchPayload)=>{
  try{
   const res=await mutation.run(()=>api.launch(launchPayload));
   setPreflightState({open:false,loading:false,report:null,error:null,payload:null,lastRequest:null});
   setShowLaunch(false);
   notify({title:"Validation Run started",description:`Firmware ${launchPayload.firmware_version} dispatched (${res?.run_id||"accepted"}).`,tone:"success",category:"RUN",route:res?.run_id?"/runs/"+encodeURIComponent(res.run_id):"/runs",actionLabel:"View Run"});
   await loader.reload();
  }catch{}
 };
 const runPreflightCheck=async(launchPayload)=>{
  setPreflightState({open:true,loading:true,report:null,error:null,payload:null,lastRequest:launchPayload});
  try{
   const report=await api.preflightRun(launchPayload);
   setPreflightState({open:true,loading:false,report,error:null,payload:{...launchPayload,strict_preflight:true},lastRequest:launchPayload});
  }catch(err){
   setPreflightState({open:true,loading:false,report:null,error:err,payload:null,lastRequest:launchPayload});
  }
 };
 const startRun=async event=>{
  event.preventDefault();
  const launchPayload={
   firmware_version:form.firmware_version.trim()||"v1.0",
   tests:form.tests.split(",").map(item=>item.trim()).filter(Boolean),
   project_id:form.project_id,
   lab_id:form.lab_id,
   ...(form.device_id?{device_id:form.device_id}:{}),
   performance_policy_revision_id:form.performance_policy_revision_id||null,
   strict_preflight:true,
  };
  if(typeof api.preflightRun==="function"){
   setShowLaunch(false);
   await runPreflightCheck(launchPayload);
   return;
  }
  await executeLaunch(launchPayload);
 };
 if(loader.loading&&!loader.data)return <LoadingState variant="table" label="Loading Run history…"/>;
 if(loader.error&&!loader.data)return <ErrorState error={loader.error} onRetry={loader.reload}/>;
 const data=loader.data;
 const filterProjectName=(workspaceProjects.data?.items||[]).find(p=>p.project_id===filters.project_id)?.name;
 const filterLabName=(filterLabs.data?.items||[]).find(l=>l.lab_id===filters.lab)?.name;
 return <div className="page-stack">
  <div className="page-actions-row"><ScopeIndicator globalProjectName={workspace.selectedProject?.name} globalLabName={workspace.selectedLab?.name} localProjectId={filters.project_id} localProjectName={filterProjectName} localLabId={filters.lab} localLabName={filterLabName} isOverride={filters.project_id!==(workspace.activeProjectId||"")||filters.lab!==(workspace.activeLabId||"")} onReset={clearFilters}/>{canLaunch?<Button onClick={()=>setShowLaunch(true)}><Play size={15} aria-hidden="true"/>Start Run</Button>:null}</div>
  <OperationModeBar activeMode={runMode} onModeChange={setRunMode} label="Validation run modes" modes={[
   {id:"history",label:"Execution History",description:"Persisted Runs & outcomes",icon:Search,badge:data?.total??0},
   {id:"filters",label:"Filter & Query",description:"Scope by firmware, Lab & status",icon:Filter,badge:activeFilterCount},
  ]}/>
  {mutation.error?<InlineNotice tone="danger">{mutation.error.message}</InlineNotice>:mutation.success?<InlineNotice tone="success">The Runner accepted the Run request. Refreshing persisted history.</InlineNotice>:null}
  {runMode==="filters"?<Section title="Filter history" subtitle="Filters are applied by the Runner API." actions={<span className="filter-count">{activeFilterCount} active</span>}>
   <form className="filter-grid" onSubmit={apply}>
    <Field label="Project"><select value={filters.project_id} onChange={e=>{const nextProj=e.target.value;setFilters({...filters,project_id:nextProj,lab:"",page:1});if(nextProj)workspace.selectProject(nextProj);}}><option value="">All assigned Projects</option>{(workspaceProjects.data?.items||[]).map(item=><option key={item.project_id} value={item.project_id}>{item.name} · {item.slug}</option>)}</select></Field>
    <Field label="Firmware"><input value={filters.firmware} onChange={e=>setFilters({...filters,firmware:e.target.value,page:1})} placeholder="e.g. v1.0"/></Field>
    <Field label="Lab"><select value={filters.lab} onChange={e=>setFilters({...filters,lab:e.target.value,page:1})} disabled={!filters.project_id||filterLabs.loading}><option value="">{filters.project_id?"All Labs":"Select Project for Lab filter"}</option>{(filterLabs.data?.items||[]).map(item=><option key={item.lab_id} value={item.lab_id}>{item.name} · {item.provider_id||"lab"}</option>)}</select></Field>
    <Field label="Profile"><input value={filters.profile} onChange={e=>setFilters({...filters,profile:e.target.value,page:1})} placeholder="Validation profile"/></Field>
    <Field label="Lifecycle status"><select value={filters.status} onChange={e=>setFilters({...filters,status:e.target.value,page:1})}>{statusOptions.map(value=><option key={value} value={value}>{value||"All statuses"}</option>)}</select></Field>
    <Field label="Business outcome"><select value={filters.outcome} onChange={e=>setFilters({...filters,outcome:e.target.value,page:1})}><option value="">All outcomes</option><option>VALIDATED</option><option>VALIDATED_WITH_WARNINGS</option><option>REJECTED</option><option>UNVALIDATED</option></select></Field>
    <div className="filter-actions"><Button type="submit"><Filter size={14}/>Apply filters</Button><Button type="button" variant="outline" onClick={clearFilters}><RotateCcw size={14}/>Reset</Button></div>
   </form>
  </Section>:null}
  {runMode==="history"?<Section title="Persisted Run history" subtitle={data?.total===undefined?"Results from the canonical Runner API":data.total+" total Run"+(data.total===1?"":"s")} actions={<Button variant="ghost" size="sm" onClick={()=>loader.reload().catch(()=>{})}><Search size={14}/>Refresh results</Button>}>
   <DataTable caption="Persisted Run history" rows={data?.items||[]} rowKey={row=>row.run_id} onRowClick={row=>navigate("/runs/"+encodeURIComponent(row.run_id))} columns={[
    {key:"display_id",label:"Run",width:"220px",render:row=><div className="run-table-identity"><strong>{row.display_id||row.run_id}</strong><span className="muted mono">{row.run_id}</span></div>},
    {key:"project_id",label:"Project",render:row=><span className="mono">{row.project_id||"—"}</span>},
    {key:"firmware_version",label:"Firmware"},{key:"device_id",label:"Device"},{key:"lab_id",label:"Lab"},{key:"validation_profile",label:"Profile"},
    {key:"lifecycle_status",label:"Lifecycle",render:row=><StatusBadge value={row.lifecycle_status}/>},
    {key:"business_outcome",label:"Outcome",render:row=><StatusBadge value={row.business_outcome}/>},
    {key:"created_at",label:"Created",render:row=>formatDate(row.created_at)}
   ]} emptyTitle="No matching Runs" emptyMessage={activeFilterCount?"Try clearing one or more filters.":"No Runs have been persisted yet."}/>
   <Pagination page={data?.page||1} pages={data?.pages||1} onChange={page=>setFilters({...filters,page})}/>
  </Section>:null}
  <Dialog open={showLaunch} onOpenChange={open=>{if(!mutation.loading)setShowLaunch(open);}}>
   <DialogContent className="run-launch-dialog">
    <div className="dialog-icon"><Play size={18}/></div>
    <DialogHeader><DialogTitle>Start validation Run</DialogTitle><DialogDescription>The Runner validates authorization, configuration and idempotency. This form submits the requested execution scope.</DialogDescription></DialogHeader>
    <form className="form-stack" onSubmit={startRun}>
     <Field label="Organization Project" required hint="Choose a Project where your account has Run execution permission.">
      <select value={form.project_id} onChange={event=>{const value=event.target.value;setForm(current=>({...current,project_id:value,lab_id:"",performance_policy_revision_id:""}));workspace.selectProject(value);}} required disabled={workspaceProjects.loading}>
       <option value="">Select Project</option>
       {(workspaceProjects.data?.items||[]).filter(item=>item.status==="ACTIVE").map(item=><option key={item.project_id} value={item.project_id}>{item.name} · {item.slug}</option>)}
      </select>
     </Field>
     <Field label="Lab" required hint={form.project_id?(workspaceLabs.loading?"Loading Labs…":"Choose an active Lab belonging to the selected Project."):"Select a Project first."}>
      <select value={form.lab_id} onChange={event=>{const value=event.target.value;setForm(current=>({...current,lab_id:value,device_id:"",performance_policy_revision_id:""}));workspace.selectLab(value);}} required disabled={!form.project_id||workspaceLabs.loading}>
       <option value="">Select Lab</option>
       {(workspaceLabs.data?.items||[]).filter(item=>item.status==="ACTIVE").map(item=><option key={item.lab_id} value={item.lab_id}>{item.name} · {item.provider_id}</option>)}
      </select>
     </Field>
     {(workspaceDevices.data?.items||[]).length?<Field label="Target device" hint="Optional. Resolve a managed Device record onto its Runner YAML adapter profile.">
      <select value={form.device_id} onChange={event=>setForm(current=>({...current,device_id:event.target.value}))} disabled={workspaceDevices.loading}>
       <option value="">Default Lab target</option>
       {(workspaceDevices.data?.items||[]).filter(item=>item.status==="ACTIVE").map(item=><option key={item.device_id} value={item.device_id}>{item.name} · {item.device_key} · {item.vendor||item.device_type}</option>)}
      </select>
     </Field>:null}
     <Field label="Performance policy" hint="Optional. Only the published revision assigned to this Lab can be selected for a Run.">
      <select value={form.performance_policy_revision_id} onChange={event=>setForm(current=>({...current,performance_policy_revision_id:event.target.value}))} disabled={!selectedPerformanceAssignment||runPolicyRevisions.loading}>
       <option value="">No performance policy</option>
       {selectedPerformanceAssignment&&selectedRunPolicyRevision?<option value={selectedPerformanceAssignment.revision_id}>{assignedRunPolicyProfile?.name||"Assigned policy"} · revision {selectedRunPolicyRevision.revision_number}</option>:null}
      </select>
     </Field>
     {workspacePerformanceAssignments.error?<InlineNotice tone="danger">Performance policy assignments could not be loaded: {workspacePerformanceAssignments.error.message}</InlineNotice>:null}
     {selectedPerformanceAssignment&&runPolicyRevisions.error?<InlineNotice tone="danger">Assigned policy revision could not be loaded: {runPolicyRevisions.error.message}</InlineNotice>:null}
     {form.performance_policy_revision_id&&selectedRunPolicyRevision?<Section title="Effective Run thresholds" subtitle={"Published policy revision "+selectedRunPolicyRevision.revision_number+" · SHA-256 "+selectedRunPolicyRevision.policy_hash}>
      <DataTable caption="Selected Run performance thresholds" rows={selectedRunPolicyRevision.definition?.metrics||[]} rowKey={item=>item.name} columns={[
       {key:"name",label:"Metric"},{key:"unit",label:"Unit"},{key:"direction",label:"Direction"},
       {key:"target",label:"Target",align:"right"},{key:"warning",label:"Warning",align:"right"},{key:"failure",label:"Failure",align:"right"},
       {key:"aggregate",label:"Aggregate"},{key:"minimum_samples",label:"Min samples",align:"right"}
      ]} emptyTitle="No thresholds" emptyMessage="The selected revision has no metric thresholds."/>
     </Section>:null}
     {workspaceProjects.error?<InlineNotice tone="danger">Unable to load your assigned Projects: {workspaceProjects.error.message}</InlineNotice>:null}
     {workspaceProjects.data&&!(workspaceProjects.data.items||[]).some(item=>item.status==="ACTIVE")?<InlineNotice tone="warning">No active Project is assigned to this account. Create or join a Project in Projects & labs before launching a Run.</InlineNotice>:null}
     {workspaceLabs.error?<InlineNotice tone="danger">Unable to load Labs for this Project: {workspaceLabs.error.message}</InlineNotice>:null}
     {form.project_id&&!workspaceLabs.loading&&!(workspaceLabs.data?.items||[]).some(item=>item.status==="ACTIVE")?<InlineNotice tone="warning">This Project has no active Lab. Add an active Lab in Projects & labs before launching.</InlineNotice>:null}
     <Field label="Firmware version" required><input value={form.firmware_version} onChange={e=>setForm({...form,firmware_version:e.target.value})} required/></Field>
     <Field label="Tests" hint="Optional comma-separated TestRegistry IDs. Leave blank to use the configured default selection."><input value={form.tests} onChange={e=>setForm({...form,tests:e.target.value})} placeholder="wifi.latency.threshold, …"/></Field>
     {mutation.error?<InlineNotice tone="danger">{mutation.error.message}</InlineNotice>:null}
     <DialogFooter><Button type="button" variant="outline" onClick={()=>setShowLaunch(false)} disabled={mutation.loading}>Close</Button><Button type="submit" loading={mutation.loading}><Play size={14}/>Start Run</Button></DialogFooter>
    </form>
   </DialogContent>
  </Dialog>
  <PreflightConfirmDialog
   open={preflightState.open}
   onOpenChange={open=>setPreflightState(s=>({...s,open}))}
   title="Pre-flight Run Readiness"
   subtitle="Cross-domain verification across Lab inventory, Credential Vault, active locks, and flaky test history."
   confirmLabel="Confirm & Start Run"
   report={preflightState.report}
   loading={preflightState.loading}
   submitting={mutation.loading}
   error={preflightState.error}
   onRetry={preflightState.lastRequest?()=>runPreflightCheck(preflightState.lastRequest):null}
   onConfirm={()=>{if(preflightState.payload)executeLaunch(preflightState.payload);}}
  />
 </div>;
}
