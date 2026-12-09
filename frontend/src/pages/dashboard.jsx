import React,{useState} from "react";
import {
  Activity,ArrowUpRight,BookOpen,CheckCircle2,Clock3,Database,
  FileText,Layers,Play,RefreshCw,ShieldCheck,
} from "lucide-react";
import {api} from "../api";
import {navigate} from "../router";
import {useAsyncLoader} from "../hooks";
import {formatDate,summarizeRunOutcomes} from "../utils";
import {OperationModeBar} from "../components/operation-mode";
import {Button,DataTable,EmptyState,ErrorState,InlineNotice,LoadingState,OutcomeBreakdown,Section,StatCard,StatusBadge} from "../components/ui";
import {canPerform} from "../permissions";
import {useWorkspace} from "../components/workspace-context";

export default function DashboardPage({user}){
 const workspace=useWorkspace();
 const projectId=workspace.activeProjectId;
 const labId=workspace.activeLabId;
 const [mode,setMode]=useState("summary");
 const [opsDomain,setOpsDomain]=useState("all");
 const runs=useAsyncLoader(()=>api.runs({limit:8,project_id:projectId,...(labId?{lab:labId}:{})}),[projectId,labId],{enabled:Boolean(projectId),refreshMs:10000});
 const operations=useAsyncLoader(()=>api.operationsOverview(projectId,labId||undefined),[projectId,labId],{enabled:Boolean(projectId),refreshMs:30000});
 const readiness=useAsyncLoader(()=>api.readiness(),[],{refreshMs:30000});
 const secDrifts=useAsyncLoader(()=>projectId&&typeof api.driftRecords==="function"?api.driftRecords(projectId,{severity:"SECURITY",status:"OPEN"}):Promise.resolve({items:[]}),[projectId],{enabled:Boolean(projectId)});
 const pendingChanges=useAsyncLoader(()=>projectId&&typeof api.changeRequests==="function"?api.changeRequests(projectId,{status:"READY_FOR_APPROVAL"}):Promise.resolve({items:[]}),[projectId],{enabled:Boolean(projectId)});
 const items=runs.data?.items||[];
 const summary=summarizeRunOutcomes(items);
 const total=runs.data?.total??0;
 const hasRunScope=Boolean(projectId&&runs.data);
 const totalLabel=hasRunScope?total.toLocaleString():"—";
 const displayedOutcomes=summary.validated+summary.validatedWithWarnings+summary.rejected+summary.unvalidated;
 const lastRun=items[0];

 const modeClass=mode==="summary"?"dashboard-page--summary":mode==="operations"?"dashboard-page--ops":"dashboard-page--recent";

 return <div className={"page-stack dashboard-page "+modeClass}>
  <section className="dashboard-hero dashboard-hero--compact" aria-labelledby="dashboard-title">
   <div className="dashboard-hero-copy">
    <div className="dashboard-hero-kicker"><span className="hero-tag"><Activity size={13} aria-hidden="true"/>OVERVIEW · DASHBOARD</span><span className="hero-refresh"><span className="hero-live-dot" aria-hidden="true"/>Auto-refresh 10s</span>{user?.role?<span className="role-chip">{user.role}</span>:null}</div>
    <h2 id="dashboard-title">Validation you can trust.</h2>
    <p>Track execution, inspect evidence, and verify release outcomes from one place.</p>
    <div className="hero-metadata"><span><Database size={14} aria-hidden="true"/>{hasRunScope?totalLabel+" persisted Runs":"Select a Project for Run totals"}</span><span><Clock3 size={14} aria-hidden="true"/>Last activity {lastRun?formatDate(lastRun.created_at):"not recorded"}</span><span>{operations.data?.observed_at?"Observed "+formatDate(operations.data.observed_at):"Scope not loaded"}</span></div>
   </div>
   <div className="dashboard-hero-actions">
    {canPerform(user,"runs.execute",projectId||null)?<Button size="sm" onClick={()=>navigate("/runs?launch=1")}><Play size={14} aria-hidden="true"/>Start a Run<ArrowUpRight size={13} aria-hidden="true"/></Button>:null}
    <Button size="sm" variant="outline" onClick={()=>navigate("/runs")}>Run history<ArrowUpRight size={13} aria-hidden="true"/></Button>
    <Button size="sm" variant="ghost" onClick={()=>navigate("/artifacts")}><FileText size={14} aria-hidden="true"/>Evidence</Button>
   </div>
  </section>

  <OperationModeBar activeMode={mode} onModeChange={setMode} label="Overview modes" modes={[
   {id:"summary",label:"Executive Summary",description:"KPIs, outcomes & readiness",icon:Activity},
   {id:"operations",label:"Scoped Operations",description:"Labs, devices, topologies & pipelines",icon:Layers},
   {id:"recent",label:"Latest Runs",description:"Recent persisted executions",icon:Database,badge:items.length},
  ]}/>

  {mode==="summary"?<>
  <div className="stat-grid">
   <StatCard label="Total Runs" value={totalLabel} hint="Persisted Runs in selected scope" icon={<Database size={16}/>} />
   <StatCard label="Recent Active Runs" value={hasRunScope?summary.active:"—"} hint="From latest 8 only" icon={<Activity size={16}/>} tone={summary.active?"info":"default"}/>
   <StatCard label="Validated" value={summary.validated} hint="No release-blocking findings" icon={<CheckCircle2 size={16}/>} tone="success" footnote="Latest 8 Runs"/>
   <StatCard label="Needs review" value={summary.needsReview} hint="Rejected or unvalidated outcomes" icon={<ShieldCheck size={16}/>} tone={summary.needsReview?"warning":"default"} footnote="Latest 8 Runs"/>
  </div>

  <div className="dashboard-grid">
   <Section title="Outcome distribution" subtitle={"Business outcomes for "+items.length+" recent Runs (excluding pytest-only PASS labels)."} actions={<Button variant="ghost" size="sm" onClick={()=>navigate("/runs")}>Inspect all <ArrowUpRight size={13}/></Button>}>
    {items.length?<OutcomeBreakdown items={items}/>:<EmptyState title="No outcomes yet" message="Run a validation to populate the outcome distribution."/>}
    {items.length&&displayedOutcomes<items.length?<p className="chart-disclaimer">Some recent Runs have no final business outcome yet and remain visible separately.</p>:null}
   </Section>
   <Section title="Runner readiness" subtitle="Runtime and environment checks, refreshed every 30s" actions={<Button variant="ghost" size="sm" onClick={()=>readiness.reload().catch(()=>{})}><RefreshCw size={14}/>Refresh</Button>}>
    {readiness.loading&&!readiness.data?<div className="readiness-loading"><LoadingState variant="inline" label="Checking API and runtime…"/></div>:null}
    {readiness.error&&!readiness.data?<InlineNotice tone="warning">Readiness could not be checked: {readiness.error.message}</InlineNotice>:null}
    {readiness.data?<><div className="readiness-overview"><div className={"readiness-glyph "+(readiness.data.status==="ready"?"ready":"not-ready")}>{readiness.data.status==="ready"?<CheckCircle2 size={18}/>:<ShieldCheck size={18}/>}</div><div><strong>{readiness.data.status==="ready"?"Ready to run":"Action required"}</strong><p>{readiness.data.summary}</p></div><StatusBadge value={readiness.data.status}/></div>
      <div className="readiness-check-list readiness-check-list--compact">{(readiness.data.checks||[]).map(check=><div className="readiness-check" key={check.check_id}><span className="readiness-check-title">{check.check_id.replaceAll("_"," ")}</span><StatusBadge value={check.status}/></div>)}</div>
    </>:null}
    <p className="readiness-footnote"><BookOpen size={13} aria-hidden="true"/> Readiness is not proof of a successful REAL_LAB certification run.</p>
   </Section>
  </div>
  {operations.data?.soc_metrics?<Section title="Security & compliance health" subtitle="SOC operational metrics: drift detection/resolution (MTTD/MTTR) and 7-day regression trends." actions={<Button variant="ghost" size="sm" onClick={()=>navigate("/topologies")}>Inspect health map <ArrowUpRight size={13}/></Button>}>
   <div className="stat-grid">
    <StatCard label="Open Drift" value={operations.data.soc_metrics.open_drift_count??0} hint={`Security: ${operations.data.soc_metrics.drift_by_severity?.SECURITY??0} · Functional: ${operations.data.soc_metrics.drift_by_severity?.FUNCTIONAL??0}`} icon={<ShieldCheck size={16}/>} tone={(operations.data.soc_metrics.drift_by_severity?.SECURITY??0)>0?"danger":(operations.data.soc_metrics.open_drift_count??0)>0?"warning":"success"}/>
    <StatCard label="Drift MTTR" value={operations.data.soc_metrics.mttr_seconds!=null?`${operations.data.soc_metrics.mttr_seconds}s`:"—"} hint="Mean time to resolve drift" icon={<Clock3 size={16}/>}/>
    <StatCard label="7d Pass Rate" value={operations.data.soc_metrics.regression_pass_rate_7d!=null?`${operations.data.soc_metrics.regression_pass_rate_7d}%`:"—"} hint={operations.data.soc_metrics.regression_pass_rate_prev_7d!=null?`Prior 7d: ${operations.data.soc_metrics.regression_pass_rate_prev_7d}%`:"No prior 7d window"} icon={<CheckCircle2 size={16}/>}/>
    <StatCard label="Drift MTTD" value={operations.data.soc_metrics.mttd_seconds!=null?`${operations.data.soc_metrics.mttd_seconds}s`:"—"} hint="Mean time to detect drift" icon={<Activity size={16}/>}/>
   </div>
  </Section>:null}
  {projectId&&((secDrifts.data?.items||[]).length||(pendingChanges.data?.items||[]).length)?<Section title="Attention required" subtitle="Open Security drifts and ChangeRequests awaiting approval." actions={<Button variant="ghost" size="sm" onClick={()=>navigate("/changes")}>All changes <ArrowUpRight size={13}/></Button>}>
   <div className="dashboard-grid">
    <div>
     <strong>Open Security Drifts ({(secDrifts.data?.items||[]).slice(0,5).length})</strong>
     <div className="mt-2 space-y-1.5">
      {(secDrifts.data?.items||[]).slice(0,5).map(d=><div key={d.drift_id} className="flex items-center justify-between rounded border p-2 text-xs">
       <button type="button" className="text-link font-medium" onClick={()=>navigate(`/drift/${encodeURIComponent(d.drift_id)}`)}>{d.device_id} · {d.drift_id}</button>
       <StatusBadge value={d.severity} kind="drift"/>
      </div>)}
      {!(secDrifts.data?.items||[]).length?<p className="muted text-xs">Zero open security drifts.</p>:null}
     </div>
    </div>
    <div>
     <strong>Pending Peer Approvals ({(pendingChanges.data?.items||[]).slice(0,3).length})</strong>
     <div className="mt-2 space-y-1.5">
      {(pendingChanges.data?.items||[]).slice(0,3).map(c=><div key={c.change_id} className="flex items-center justify-between rounded border p-2 text-xs">
       <button type="button" className="text-link font-medium" onClick={()=>navigate(`/changes/${encodeURIComponent(c.change_id)}`)}>{c.title}</button>
       <StatusBadge value={c.status} kind="change"/>
      </div>)}
      {!(pendingChanges.data?.items||[]).length?<p className="muted text-xs">No ChangeRequests waiting approval.</p>:null}
     </div>
    </div>
   </div>
  </Section>:null}
  </>:null}

  {mode==="operations"?<Section title="Network operations" subtitle={projectId?"Persisted Project/Lab state · source timestamps shown where available":"Select a Project to inspect scoped network operations."} actions={operations.isFetching?<span className="muted">Refreshing…</span>:null}>
   {!projectId?<EmptyState title="No Project selected" message="Choose an Organization and Project in the application header to load operational data."/>:null}
   {operations.loading&&!operations.data?<LoadingState variant="cards" label="Loading network operations…"/>:null}
   {operations.error?<ErrorState error={operations.error} onRetry={operations.reload}/>:null}
   {operations.data?<>
    <div className="operations-summary-grid">
     <StatCard label="Labs in scope" value={operations.data.labs?.in_scope??0} hint={(operations.data.labs?.by_status?.ACTIVE||0)+" active · "+(operations.data.labs?.total??0)+" total in Project"} footnote={"Source updated "+formatDate(operations.data.labs?.source_updated_at)} icon={<Database size={17}/>} />
     <StatCard label="Managed devices" value={operations.data.devices?.access==="RESTRICTED"?"Restricted":(operations.data.devices?.total??0)} hint={operations.data.devices?.access==="RESTRICTED"?"Device inventory permission required":(operations.data.devices?.active||0)+" active · "+(operations.data.devices?.archived||0)+" archived"} footnote={operations.data.devices?.access==="RESTRICTED"?undefined:"Source updated "+formatDate(operations.data.devices?.source_updated_at)} icon={<Activity size={17}/>} />
     <StatCard label="Topology profiles" value={operations.data.topology?.access==="RESTRICTED"?"Restricted":(operations.data.topology?.profiles??0)} hint={operations.data.topology?.access==="RESTRICTED"?"Topology read permission required":(operations.data.topology?.revisions||0)+" revisions"} footnote={operations.data.topology?.access==="RESTRICTED"?undefined:"Source updated "+formatDate(operations.data.topology?.source_updated_at)} icon={<BookOpen size={17}/>} />
     <StatCard label="Pipelines" value={operations.data.pipelines?.access==="RESTRICTED"?"Restricted":(operations.data.pipelines?.total??0)} hint={operations.data.pipelines?.access==="RESTRICTED"?"Pipeline read permission required":(operations.data.pipelines?.queued||0)+" queued · "+(operations.data.pipelines?.running||0)+" running · "+(operations.data.pipelines?.cancelling||0)+" cancelling"} footnote={operations.data.pipelines?.access==="RESTRICTED"?undefined:"Source updated "+formatDate(operations.data.pipelines?.source_updated_at)} icon={<Play size={17}/>} />
    </div>
    <div className="nr-ops-domain-nav" role="tablist" aria-label="Operational domains">
     {[["all","All domains",Layers],["scope","Scope & Health",ShieldCheck],["inventory","Inventory & Pipelines",Database],["evidence","Evidence & Actions",FileText]].map(([id,label,Icon])=><button key={id} type="button" role="tab" aria-selected={opsDomain===id} className={"nr-ops-domain-btn"+(opsDomain===id?" is-active":"")} onClick={()=>{setOpsDomain(id);workspace.setOpsDomainFocus?.(id==="scope"?"security":id==="inventory"?"infrastructure":id==="evidence"?"network":"all");}}><Icon size={14} aria-hidden="true"/><span>{label}</span></button>)}
    </div>
    <div className="operations-detail-grid" key={opsDomain}>
     {(opsDomain==="all"||opsDomain==="scope")?<><div className="operations-detail-panel">
      <h3>Project and Lab scope</h3>
      <div className="operations-detail-row"><span><strong>{operations.data.scope?.project?.name||"Selected Project"}</strong><small>{operations.data.scope?.project?.project_id||projectId}</small></span><StatusBadge value={operations.data.scope?.project?.status}/></div>
      <div className="operations-detail-row"><span>Organization</span><strong>{workspace.selectedOrganization?.name||operations.data.scope?.project?.organization_id||"Not recorded"}</strong></div>
      <div className="operations-detail-row"><span>Selected Lab</span><strong>{workspace.selectedLab?.name||(labId||"All Labs")}</strong></div>
      <div className="operations-detail-row"><span>Labs in Project / Scope</span><strong>{operations.data.labs?.total??0} / {operations.data.labs?.in_scope??0}</strong></div>
      {(operations.data.labs?.items||[]).slice(0,4).map(item=><div className="operations-detail-row" key={item.lab_id}><span><strong>{item.name}</strong><small>{item.provider_id} · topology v{item.topology_version}</small></span><StatusBadge value={item.status}/></div>)}
     </div>
     <div className="operations-detail-panel">
      <h3>Provider bindings &amp; Network health</h3>
      {operations.data.providers?.access==="RESTRICTED"?<p className="muted">Provider binding details require topology read permission.</p>:(operations.data.providers?.items||[]).length?operations.data.providers.items.map(item=><div className="operations-detail-row" key={item.lab_id}><span><strong>{item.provider_id||"Provider not recorded"} · {item.lab_id}</strong><small>Binding: {item.binding_status}{item.connection_health==="UNKNOWN"?" · Connection health remains unknown until checked.":""}</small></span><StatusBadge value={item.connection_health}/></div>):<p className="muted">No Lab provider bindings are recorded in this scope.</p>}
      <div className="operations-detail-row"><span>Network health</span><StatusBadge value={operations.data.network_health?.provider_health||"UNKNOWN"}/></div>
      <div className="operations-detail-row"><span>Device reachability</span><StatusBadge value={operations.data.network_health?.device_reachability?.status||"UNAVAILABLE"}/></div>
      <div className="operations-detail-row"><span>Configuration sync</span><StatusBadge value={operations.data.network_health?.configuration_sync?.status||"UNAVAILABLE"}/></div>
      <div className="operations-detail-row"><span>Infrastructure resources</span><StatusBadge value={operations.data.network_health?.infrastructure_resources?.status||"UNAVAILABLE"}/></div>
     </div></>:null}
     {(opsDomain==="all"||opsDomain==="inventory")?<><div className="operations-detail-panel">
      <h3>Device inventory</h3>
      {operations.data.devices?.access==="RESTRICTED"?<p className="muted">Device inventory counts are restricted by Project permissions.</p>:<>
       {Object.entries(operations.data.devices?.by_status||{}).map(([status,count])=><div className="operations-detail-row" key={status}><span>{status.replaceAll("_"," ")}</span><strong>{count}</strong></div>)}
       {!Object.keys(operations.data.devices?.by_status||{}).length?<p className="muted">No persisted devices are recorded in this scope.</p>:null}
      </>}
     </div>
     <div className="operations-detail-panel">
      <h3>Topology inventory</h3>
      {operations.data.topology?.access==="RESTRICTED"?<p className="muted">Topology and provider metadata require topology read permission.</p>:<>
       {Object.entries(operations.data.topology?.profiles_by_status||{}).map(([status,count])=><div className="operations-detail-row" key={"prof-"+status}><span>Profiles · {status}</span><strong>{count}</strong></div>)}
       {Object.entries(operations.data.topology?.revisions_by_status||{}).map(([status,count])=><div className="operations-detail-row" key={"rev-"+status}><span>Revisions · {status}</span><strong>{count}</strong></div>)}
       {Object.entries(operations.data.topology?.apply_by_status||{}).map(([status,count])=><div className="operations-detail-row" key={"apply-"+status}><span>Apply · {status}</span><strong>{count}</strong></div>)}
       {(operations.data.topology?.latest_published_revisions||[]).map(item=><div className="operations-detail-row" key={"published-"+item.revision_id}><span>Latest published · {item.profile_name}</span><strong>r{item.revision_number}</strong></div>)}
      </>}
     </div>
     <div className="operations-detail-panel">
      <h3>Pipeline execution state</h3>
      {operations.data.pipelines?.access==="RESTRICTED"?<p className="muted">Pipeline execution counts are restricted by Project permissions.</p>:<>
       {Object.entries(operations.data.pipelines?.executions_by_status||{}).map(([status,count])=><div className="operations-detail-row" key={"exec-"+status}><span>Executions · {status.replaceAll("_"," ")}</span><strong>{count}</strong></div>)}
       {Object.entries(operations.data.pipelines?.steps_by_status||{}).map(([status,count])=><div className="operations-detail-row" key={"step-"+status}><span>Steps · {status.replaceAll("_"," ")}</span><strong>{count}</strong></div>)}
      </>}
     </div>
     <div className="operations-detail-panel">
      <h3>Business outcomes &amp; Deployments</h3>
      {operations.data.runs?.access==="RESTRICTED"?<p className="muted">Run lifecycle and business-outcome totals require runs.read permission.</p>:<>
       <div className="operations-detail-row"><span>Active Runs</span><strong>{operations.data.runs?.active??0}</strong></div>
       <div className="operations-detail-row"><span>Business outcomes</span><span className="pill-list compact-pills">{Object.entries(operations.data.runs?.by_outcome||{}).map(([outcome,count])=><span className="pill" key={outcome}><StatusBadge value={outcome}/> <strong>{count}</strong></span>)}</span></div>
      </>}
      <h3>Configuration deployments</h3>
      {operations.data.configuration?.access==="RESTRICTED"?<p className="muted">Configuration deployment history requires configurations.read permission.</p>:<>
       <div className="operations-detail-row"><span>Total / Applied / Failed</span><strong>{operations.data.configuration?.deployments??0} / {operations.data.configuration?.applied??0} / {operations.data.configuration?.failed??0}</strong></div>
       {operations.data.configuration?.latest?<div className="operations-detail-row"><span>Latest · {operations.data.configuration.latest.deployment_id} ({operations.data.configuration.latest.device_id})</span><StatusBadge value={operations.data.configuration.latest.status}/></div>:<p className="muted">No device deployments recorded.</p>}
      </>}
     </div></>:null}
     {(opsDomain==="all"||opsDomain==="evidence")?<><div className="operations-detail-panel">
      <h3>Evidence inventory</h3>
      {operations.data.evidence?.access==="RESTRICTED"?<p className="muted">Evidence inventory requires evidence.read permission.</p>:<>
       <div className="operations-detail-row"><span>Telemetry artifacts</span><strong>{operations.data.evidence?.telemetry_artifacts??0}</strong></div>
       <div className="operations-detail-row"><span>Lab health snapshots</span><strong>{operations.data.evidence?.lab_health_snapshots??0}</strong></div>
       {(operations.data.evidence?.wifi_metrics||[]).map(item=><div className="operations-detail-row" key={item.metric+"-"+item.interface}><span><strong>{item.metric.replaceAll("_"," ")}</strong><small>Mean {item.mean_value} {item.unit} · {item.sample_count} samples · Run {item.run_id}</small></span><span className="mono">{item.interface}</span></div>)}
      </>}
      <h3>Performance observations</h3>
      {operations.data.performance?.access==="RESTRICTED"?<p className="muted">Performance observations require performance.read permission.</p>:<>
       {(operations.data.performance?.metrics||[]).map(item=><div className="operations-detail-row" key={item.name+"-"+item.run_id}><span>{item.test_id} · {item.name}</span><strong>{item.value} {item.unit}</strong></div>)}
       {!operations.data.performance?.metrics?.length?<p className="muted">No authoritative performance metrics recorded.</p>:null}
      </>}
     </div>
     <div className="operations-detail-panel">
      <h3>Action items</h3>
      <div className="operations-detail-row"><span>Topology apply failures</span><strong>{operations.data.action_items?.topology_apply_failures??0}</strong></div>
      <div className="operations-detail-row"><span>Configuration deployment failures</span><strong>{operations.data.action_items?.configuration_deployment_failures??0}</strong></div>
      <div className="operations-detail-row"><span>Pipeline recovery required</span><strong>{operations.data.action_items?.pipeline_recovery_required??0}</strong></div>
      <div className="operations-detail-row"><span>Regressions</span><StatusBadge value={operations.data.action_items?.regressions?.status||"UNAVAILABLE"}/></div>
      <div className="operations-detail-row"><span>Configuration drift</span><StatusBadge value={operations.data.action_items?.configuration_drift?.status||"UNAVAILABLE"}/></div>
      <div className="operations-detail-row"><span>Provider sync errors</span><StatusBadge value={operations.data.action_items?.provider_sync_errors?.status||"UNAVAILABLE"}/></div>
     </div></>:null}
    </div>
    <p className="readiness-footnote">Overview queried at {formatDate(operations.data.observed_at)}. Counts are persisted records, not a live provider/node health assertion.</p>
   </>:null}
  </Section>:null}

  {mode==="recent"?<Section title="Latest Runs" subtitle={projectId?(runs.loading&&!runs.data?"Loading recent Runs…":runs.error&&!runs.data?"Latest Run list unavailable":items.length+" displayed · "+total+" total persisted"):"Select a Project to inspect scoped Runs"} actions={<div className="panel-action-row"><Button variant="ghost" size="sm" disabled={!projectId} onClick={()=>runs.reload().catch(()=>{})}><RefreshCw size={14}/>Refresh</Button><Button variant="outline" size="sm" onClick={()=>navigate("/runs")}>View history<ArrowUpRight size={13}/></Button></div>}>
   {!projectId?<EmptyState title="No Project selected" message="Select a Project in the application header before viewing its persisted Runs."/>:null}
   {projectId&&runs.loading&&!runs.data?<LoadingState variant="table" label="Loading Project Runs…"/>:null}
   {projectId&&runs.error?<ErrorState error={runs.error} onRetry={runs.reload}/>:null}
   {projectId&&runs.data?<DataTable caption="Eight most recent persisted validation Runs" rows={items} rowKey={row=>row.run_id} onRowClick={row=>navigate("/runs/"+encodeURIComponent(row.run_id))} columns={[
    {key:"display_id",label:"Run",render:row=><div className="run-table-identity"><strong>{row.display_id||row.run_id}</strong><span className="muted mono">{row.run_id}</span></div>},
    {key:"firmware_version",label:"Firmware"},
    {key:"lifecycle_status",label:"Lifecycle",render:row=><StatusBadge value={row.lifecycle_status}/>},
    {key:"business_outcome",label:"Outcome",render:row=><StatusBadge value={row.business_outcome}/>},
    {key:"environment_class",label:"Environment",render:row=>row.environment_class||"Not recorded"},
    {key:"created_at",label:"Created",render:row=>formatDate(row.created_at)}
   ]} emptyTitle="No Runs yet" emptyMessage="No persisted Runs are recorded for the selected Project/Lab scope."/>:null}
  </Section>:null}
 </div>;
}
