import React,{useEffect,useState} from "react";
import {GitBranch,PlayCircle} from "lucide-react";
import {api} from "@/api";
import {OperationModeBar} from "@/components/operation-mode";
import {ScopeIndicator} from "@/components/resource-controls";
import PipelineGraphEditor from "@/components/pipeline-graph-editor";
import {validatePipelineGraph} from "@/pipeline-graph";
import {useWorkspace} from "@/components/workspace-context";
import {useNotifications} from "@/components/notifications";
import {PreflightConfirmDialog} from "@/components/preflight-dialog";
import {useAsyncLoader,useMutation} from "@/hooks";
import {canPerform} from "@/permissions";
import {Button,ConfirmDialog,DataTable,EmptyState,ErrorState,Field,InlineNotice,LoadingState,Section,StatusBadge} from "@/components/ui";

const STARTER={steps:[{
 key:"provision",type:"WIFI_LAB_PROVISION",name:"Provision the reference Wi-Fi Lab",
 timeout_seconds:600,max_attempts:1,input:{confirmed:true},depends_on:[]
}]};
const GUIDANCE=`Workflow graph authoring:
- Add operation nodes and connect them through dependency conditions.
- SUCCESS runs a child only when its prerequisite succeeded.
- FAILURE runs a child only when its prerequisite failed.
- COMPLETED runs a child after a terminal success, failure, skip or cancellation.
- Multiple incoming dependencies use AND semantics.
- A missing dependency field in older revisions remains a sequential dependency for compatibility.
- A node with depends_on: [] is an independent root. Cycles and unknown references are rejected before publication.

Allowed operation types and input fields:
- WIFI_LAB_PROVISION: { "confirmed": true }
- TOPOLOGY_APPLY: profile_id, revision_id, expected_sha256, confirmed
- PROVIDER_RECONCILE: profile_id, revision_id
- CONFIGURATION_DEPLOY: profile_id, revision_id, configuration_hash, device_id, ssh_credential_id, wifi_psk_credential_id, confirmed
- VALIDATION_RUN: tests, firmware_version, performance_policy_revision_id, configuration_profile_id, configuration_revision_id, topology_profile_id, topology_revision_id, device_id, ssh_credential_id

Mutating operations and VALIDATION_RUN are single-attempt. No arbitrary shell/command step is accepted. Never put secret values in an operation input; use opaque Credential Vault IDs only.`;
const stamp=value=>value?new Date(value).toLocaleString():"—";

export default function PipelinesPage({user}){
 const workspace=useWorkspace();
 const [projectId,setProjectId]=useState(workspace.activeProjectId||"");const [labId,setLabId]=useState(workspace.activeLabId||"");
 const [pipelineId,setPipelineId]=useState("");const [executionId,setExecutionId]=useState("");
 const [name,setName]=useState("Reference Wi-Fi pipeline");const [description,setDescription]=useState("");
 const [definition,setDefinition]=useState(STARTER);const [showEditor,setShowEditor]=useState(false);
 const [pipelineMode,setPipelineMode]=useState("designer");
 const [notice,setNotice]=useState("");const [error,setError]=useState("");
 const [queuePreflight,setQueuePreflight]=useState({open:false,loading:false,report:null,error:null});
 const [confirmOp,setConfirmOp]=useState(null);
 const {notify}=useNotifications();
 const canManage=canPerform(user,"pipelines.manage",projectId||null);const canExecute=canPerform(user,"pipelines.execute",projectId||null);
 const projects=useAsyncLoader(()=>workspace.activeOrganizationId?api.workspaceProjects({organization_id:workspace.activeOrganizationId}):Promise.resolve({items:[]}),[workspace.activeOrganizationId],{enabled:Boolean(workspace.activeOrganizationId),queryKey:"pipeline-projects"});
 const projectRows=projects.data?.items||[];
 const labs=useAsyncLoader(()=>projectId?api.workspaceLabs(projectId):Promise.resolve({items:[]}),[projectId],{enabled:Boolean(projectId),queryKey:"pipeline-labs"});
 const labRows=(labs.data?.items||[]).filter(item=>item.status==="ACTIVE");
 const pipelines=useAsyncLoader(()=>projectId?api.pipelines(projectId,labId||undefined):Promise.resolve({items:[]}),[projectId,labId],{enabled:Boolean(projectId),queryKey:"pipeline-list"});
 const pipelineRows=pipelines.data?.items||[];
 const selectedPipeline=pipelineRows.find(item=>item.pipeline_id===pipelineId)||null;
 const detail=useAsyncLoader(()=>pipelineId?api.pipeline(pipelineId):Promise.resolve(null),[pipelineId],{enabled:Boolean(pipelineId),queryKey:"pipeline-detail"});
 const revisions=detail.data?.revisions||[];
 const publishedRevision=revisions.find(item=>item.status==="PUBLISHED")||null;
 const executions=useAsyncLoader(()=>pipelineId?api.pipelineExecutions(pipelineId):Promise.resolve({items:[]}),[pipelineId],{enabled:Boolean(pipelineId),queryKey:"pipeline-executions",refreshMs:5000});
 const executionRows=executions.data?.items||[];
 const selectedExecution=executionRows.find(item=>item.execution_id===executionId)||executionRows[0]||null;
 const executionDetail=useAsyncLoader(()=>selectedExecution?.execution_id?api.pipelineExecution(selectedExecution.execution_id):Promise.resolve(null),[selectedExecution?.execution_id],{enabled:Boolean(selectedExecution?.execution_id),queryKey:"pipeline-execution-detail",refreshMs:5000});
 const mutation=useMutation();
 useEffect(()=>{
  if(workspace.activeProjectId&&projectRows.some(item=>item.project_id===workspace.activeProjectId)){
   if(projectId!==workspace.activeProjectId){
    setProjectId(workspace.activeProjectId);setLabId(workspace.activeLabId||"");setPipelineId("");setExecutionId("");
   }
  }else if(projectId&&!projectRows.some(item=>item.project_id===projectId)){
   setProjectId("");setLabId("");setPipelineId("");setExecutionId("");
  }else if(!projectId&&projectRows.length){
   const first=projectRows[0].project_id;setProjectId(first);workspace.selectProject(first);
  }
 },[projects.data,projectId,workspace.activeProjectId,workspace.activeLabId]);
 useEffect(()=>{
  if(!labs.loading&&labs.data&&labId&&!labRows.some(item=>item.lab_id===labId)){
   setLabId("");workspace.selectLab("");
  }
 },[labs.data,labs.loading,labId]);
 useEffect(()=>{if(!pipelineId&&pipelineRows.length)setPipelineId(pipelineRows[0].pipeline_id);},[pipelines.data,pipelineId]);
 useEffect(()=>{if(pipelineId&&!pipelineRows.some(item=>item.pipeline_id===pipelineId))setPipelineId("");},[pipelines.data,pipelineId]);
 useEffect(()=>{if(selectedExecution?.execution_id&&!executionId)setExecutionId(selectedExecution.execution_id);},[executionRows,executionId,selectedExecution?.execution_id]);
 useEffect(()=>{setExecutionId("");},[pipelineId]);
 useEffect(()=>{const current=detail.data?.pipeline;const latest=revisions[0];if(current){setName(current.name);setDescription(current.description||"");if(latest?.definition)setDefinition(latest.definition);}},[detail.data]);

 async function act(operation,success){
  setError("");setNotice("");
  try{
   const result=await mutation.run(operation);
   setNotice(success);
   notify({title:"Pipeline updated",description:success,tone:"success",category:"PIPELINE",route:"/pipelines"});
   return result;
  }catch(exc){
   const msg=exc.message||"Pipeline operation failed.";
   setError(msg);
   notify({title:"Pipeline action failed",description:msg,tone:"error",category:"PIPELINE"});
   return null;
  }
 }
 async function saveDefinition(event){
  event.preventDefault();
  if(!projectId||!labId){setError("Select an active Project and Lab before saving.");return;}
  if(!name.trim()){setError("Pipeline name is required.");return;}
  const graphCheck=validatePipelineGraph(definition?.steps);
  if(!graphCheck.valid){setError(graphCheck.errors.join(" "));return;}
  const result=await act(async()=>{
   if(!pipelineId){
    const created=await api.createPipeline({project_id:projectId,lab_id:labId,name:name.trim(),description:description.trim(),definition});
    await api.publishPipelineRevision(created.pipeline.pipeline_id,{revision_id:created.revision.revision_id});
    setPipelineId(created.pipeline.pipeline_id);return created;
   }
   const draft=await api.createPipelineRevision(pipelineId,{definition});
   await api.publishPipelineRevision(pipelineId,{revision_id:draft.revision_id});return draft;
  },pipelineId?"New immutable pipeline revision published.":"Pipeline created and its first revision published.");
  if(result){setShowEditor(false);await Promise.all([pipelines.reload().catch(()=>null),detail.reload().catch(()=>null)]);}
 }
 async function executeEnqueue(){
  if(!publishedRevision)return;
  setQueuePreflight(s=>({...s,open:false}));
  const result=await act(()=>api.enqueuePipelineExecution(pipelineId,{revision_id:publishedRevision.revision_id}),"Pipeline execution queued. A local worker must be running to process it.");
  if(result?.execution_id){setExecutionId(result.execution_id);await Promise.all([executions.reload().catch(()=>null),executionDetail.reload().catch(()=>null)]);}
 }
 async function enqueue(){
  if(!publishedRevision){setError("Publish a pipeline revision before execution.");return;}
  if(typeof api.preflightPipeline==="function"){
   setQueuePreflight({open:true,loading:true,report:null,error:null});
   try{
    const report=await api.preflightPipeline(pipelineId,{revision_id:publishedRevision.revision_id});
    setQueuePreflight({open:true,loading:false,report,error:null});
   }catch(exc){
    setQueuePreflight({open:true,loading:false,report:null,error:exc});
   }
   return;
  }
  setQueuePreflight({
   open:true,loading:false,error:null,
   report:{
    status:"READY",ready:true,
    checks:[{code:"PIPELINE_REVISION_READY",category:"PIPELINE",status:"PASS",title:"Published revision ready",detail:"Queue this immutable pipeline revision for execution in the selected Lab."}],
    impact:{affected_labs:[{lab_id:labId}],affected_devices:[],affected_pipelines:[{pipeline_id:pipelineId}],affected_ansible_plans:[],active_locks:[],summary:"Ready to queue immutable pipeline revision."},
   },
  });
 }
 async function executeConfirmOp(){
  const kind=confirmOp;
  setConfirmOp(null);
  if(kind==="cancel"&&selectedExecution){
   await act(()=>api.cancelPipelineExecution(selectedExecution.execution_id),"Pipeline cancellation requested.");
   await Promise.all([executions.reload().catch(()=>null),executionDetail.reload().catch(()=>null)]);
  }else if(kind==="recover"&&selectedExecution){
   await act(()=>api.recoverPipelineExecution(selectedExecution.execution_id),"Recovery approved. The local worker may now resume execution.");
   await Promise.all([executions.reload().catch(()=>null),executionDetail.reload().catch(()=>null)]);
  }
 }
 function cancel(){
  if(!selectedExecution)return;
  setConfirmOp("cancel");
 }
 function recover(){
  if(!selectedExecution)return;
  setConfirmOp("recover");
 }
 function editSelected(){
  if(!selectedPipeline)return;
  setName(selectedPipeline.name);setDescription(selectedPipeline.description||"");setShowEditor(true);setError("");setNotice("");
 }
 if(projects.loading&&!projects.data)return <LoadingState label="Loading Project and Lab scopes…"/>;
 if(projects.error&&!projects.data)return <ErrorState error={projects.error} onRetry={projects.reload}/>;
 const execution=executionDetail.data||selectedExecution;
 const stepRows=execution?.steps||[];const attemptRows=execution?.attempts||[];
 const executionGraphSteps=stepRows.map(step=>({
  key:step.step_key,
  type:step.step_type,
  name:step.definition?.name||step.step_key,
  timeout_seconds:step.timeout_seconds,
  max_attempts:step.max_attempts,
  depends_on:step.definition?.depends_on,
 }));
 const canCancel=canExecute&&execution&&["QUEUED","RUNNING","CANCELLING"].includes(execution.status);
 const canRecover=canManage&&execution?.status==="RECOVERY_REQUIRED";
 return <div className="page-stack">
  <div className="module-intro"><div className="module-intro-icon">⇢</div><div><strong>Durable workflow orchestration</strong><p>Published definitions are immutable. Executions, steps, worker attempts and recovery decisions are persisted within one Project and Lab. Provider operations run in the local worker, not in dashboard requests.</p></div></div>
  {notice?<InlineNotice tone="success">{notice}</InlineNotice>:null}{error?<InlineNotice tone="danger">{error}</InlineNotice>:null}
  <Section title="Pipeline scope" subtitle="Select the Project and Lab whose devices, credentials, topology and provider access the workflow may use." actions={<Button size="sm" variant="outline" onClick={()=>{pipelines.reload();executions.reload();executionDetail.reload();}}>Refresh</Button>}>
   <div className="form-grid">
    <Field label="Project"><select value={projectId} onChange={event=>{const value=event.target.value;setProjectId(value);workspace.selectProject(value);setLabId("");setPipelineId("");setExecutionId("");}}><option value="">Select Project</option>{projectRows.map(item=><option key={item.project_id} value={item.project_id}>{item.name} · {item.slug}</option>)}</select></Field>
    <Field label="Lab"><select value={labId} onChange={event=>{setLabId(event.target.value);workspace.selectLab(event.target.value);setPipelineId("");setExecutionId("");}} disabled={!projectId||labs.loading}><option value="">All Labs</option>{labRows.map(item=><option key={item.lab_id} value={item.lab_id}>{item.name}</option>)}</select></Field>
    <Field label="Pipeline"><select value={pipelineId} onChange={event=>{setPipelineId(event.target.value);setExecutionId("");}} disabled={!projectId||pipelines.loading}><option value="">Select pipeline</option>{pipelineRows.map(item=><option key={item.pipeline_id} value={item.pipeline_id}>{item.name} · {item.latest_revision?.status||"DRAFT"}</option>)}</select></Field>
   </div>
   <div style={{marginTop:10}}>
    <ScopeIndicator
     globalProjectName={workspace.selectedProject?.name}
     globalLabName={workspace.selectedLab?.name}
     localProjectId={projectId}
     localProjectName={projectRows.find(p=>p.project_id===projectId)?.name}
     localLabId={labId}
     localLabName={labRows.find(l=>l.lab_id===labId)?.name}
     isOverride={Boolean((workspace.activeProjectId&&projectId!==workspace.activeProjectId)||(workspace.activeLabId&&labId!==workspace.activeLabId))}
     onReset={()=>{setProjectId(workspace.activeProjectId||"");setLabId(workspace.activeLabId||"");}}
    />
   </div>
   {labs.error?<InlineNotice tone="danger">{labs.error.message}</InlineNotice>:null}{pipelines.error?<InlineNotice tone="danger">{pipelines.error.message}</InlineNotice>:null}
  </Section>
  <OperationModeBar
   label="Pipeline operation mode"
   activeMode={pipelineMode}
   onModeChange={setPipelineMode}
   modes={[
    {id:"designer",label:"Workflow Designer",description:"DAG graph authoring & immutable revisions",icon:GitBranch,badge:revisions.length||null},
    {id:"executions",label:"Executions & Recovery",description:"Queued runs, step attempts & recovery approvals",icon:PlayCircle,badge:executionRows.length||null},
   ]}
  />
  {pipelineMode==="designer"?<>
  <Section title="Definitions and revisions" subtitle="Create or publish an immutable revision. The backend validates the step allow-list and resource scope." actions={canManage?<Button size="sm" onClick={()=>{if(pipelineId)editSelected();else{setName("Reference Wi-Fi pipeline");setDescription("");setDefinition(STARTER);setShowEditor(true);}}}>{pipelineId?"Edit / new revision":"Create pipeline"}</Button>:null}>
   {detail.loading&&!detail.data?<LoadingState label="Loading pipeline revisions…"/>:null}
   {selectedPipeline?<div className="module-intro"><div><strong>{selectedPipeline.name}</strong><p>{selectedPipeline.description||"No description"} · <code>{selectedPipeline.pipeline_id}</code></p></div><div className="content-intro-meta"><StatusBadge value={selectedPipeline.status}/></div></div>:<EmptyState title="No pipeline selected" message="Create a Project/Lab-scoped pipeline to define an approved sequence of operations."/>}
   {revisions.length?<DataTable caption="Immutable pipeline revisions" rows={revisions} rowKey={item=>item.revision_id} columns={[
    {key:"revision_number",label:"Revision",render:item=>"r"+item.revision_number},
    {key:"status",label:"Status",render:item=><StatusBadge value={item.status}/>},
    {key:"definition_sha256",label:"Definition SHA-256",render:item=><code>{item.definition_sha256}</code>},
    {key:"created_at",label:"Created",render:item=>stamp(item.created_at)},
    {key:"published_at",label:"Published",render:item=>stamp(item.published_at)}
   ]}/>:null}
   {showEditor&&canManage?<form className="form-grid" onSubmit={saveDefinition}>
    <Field label="Pipeline name" required><input value={name} onChange={event=>setName(event.target.value)} maxLength={120} required/></Field>
    <Field label="Description"><input value={description} onChange={event=>setDescription(event.target.value)} maxLength={500}/></Field>
    <div className="full-width"><PipelineGraphEditor value={definition} onChange={setDefinition}/></div>
    <div className="full-width"><pre className="code-block">{GUIDANCE}</pre></div>
    <div className="form-actions"><Button type="submit" loading={mutation.loading} disabled={!projectId||!labId}>Save and publish revision</Button><Button type="button" variant="outline" onClick={()=>setShowEditor(false)}>Close</Button></div>
   </form>:null}
  </Section>
  </>:null}
  {pipelineMode==="executions"?<>
  <Section title="Execution history" subtitle={executionRows.length+" persisted execution(s) for this pipeline."} actions={pipelineId&&canExecute?<Button size="sm" onClick={enqueue} disabled={!publishedRevision||mutation.loading}>Queue published revision</Button>:null}>
   {executions.loading&&!executions.data?<LoadingState label="Loading executions…"/>:executions.error?<ErrorState error={executions.error} onRetry={executions.reload}/>:null}
   <DataTable caption="Pipeline execution history" rows={executionRows} rowKey={item=>item.execution_id} columns={[
    {key:"execution_id",label:"Execution",render:item=><button className="link-button mono" onClick={()=>setExecutionId(item.execution_id)}>{item.execution_id}</button>},
    {key:"status",label:"Status",render:item=><StatusBadge value={item.status}/>},
    {key:"revision_id",label:"Revision",render:item=><code>{item.revision_id}</code>},
    {key:"attempt_count",label:"Worker steps",render:item=>item.attempt_count},
    {key:"created_at",label:"Queued",render:item=>stamp(item.created_at)},
    {key:"linked_run_id",label:"Run",render:item=>item.linked_run_id?<code>{item.linked_run_id}</code>:"—"}
   ]} emptyTitle="No executions yet" emptyMessage="Publish a revision, then queue it. A local pipeline worker must be running to process steps."/>
  </Section>
  {execution?<Section title="Execution detail" subtitle={execution.execution_id+" · Started "+stamp(execution.started_at)} actions={<div className="button-row">{canCancel?<Button size="sm" variant="outline" disabled={mutation.loading} onClick={cancel}>Request cancel</Button>:null}{canRecover?<Button size="sm" onClick={recover} disabled={mutation.loading}>Approve recovery</Button>:null}<Button size="sm" variant="outline" onClick={()=>{executions.reload();executionDetail.reload();}}>Refresh detail</Button></div>}>
   <div className="form-grid">
    <div><span className="muted">Execution status</span><p><StatusBadge value={execution.status}/></p></div>
    <div><span className="muted">Linked Run</span><p>{execution.linked_run_id?<code>{execution.linked_run_id}</code>:"Not yet linked"}</p></div>
    <div><span className="muted">Revision hash</span><p><code>{execution.definition_sha256}</code></p></div>
    <div><span className="muted">Last error summary</span><p>{execution.last_error||"—"}</p></div>
   </div>
   {executionGraphSteps.length?<PipelineGraphEditor value={{steps:executionGraphSteps}} executionSteps={stepRows} readOnly/>:null}
   <DataTable caption="Pipeline steps" rows={stepRows} rowKey={item=>item.step_key} columns={[
    {key:"ordinal",label:"#",render:item=>item.ordinal+1},{key:"step_key",label:"Step"},{key:"step_type",label:"Type"},
    {key:"dependencies",label:"Depends on",render:item=>(item.definition?.depends_on||[]).map(dep=>dep.step_key+" · "+dep.outcome).join(", ")||"Independent"},
    {key:"status",label:"Status",render:item=><StatusBadge value={item.status}/>},
    {key:"attempt_count",label:"Attempts",render:item=>item.attempt_count+" / "+item.max_attempts},
    {key:"timeout_seconds",label:"Timeout",render:item=>item.timeout_seconds+" s"},
    {key:"result",label:"Run / policy result",render:item=>{
     const result=item.result||{};
     const policy=result.performance_policy_evaluation;
     const summary=[];
     if(result.run_id)summary.push("Run "+result.run_id);
     if(result.run_outcome)summary.push(result.run_outcome);
     if(policy?.overall)summary.push("Policy "+policy.overall);
     if(result.error_code)summary.push(result.error_code);
     return summary.length?<span className="mono">{summary.join(" · ")}</span>:"—";
    }},
    {key:"last_error",label:"Error",render:item=>item.last_error||"—"}
   ]}/>
   <DataTable caption="Worker attempt history" rows={attemptRows} rowKey={item=>item.step_attempt_id} columns={[
    {key:"step_key",label:"Step"},{key:"attempt_number",label:"Attempt"},{key:"status",label:"Status",render:item=><StatusBadge value={item.status}/>},
    {key:"worker_id",label:"Worker"},{key:"started_at",label:"Started",render:item=>stamp(item.started_at)},
    {key:"completed_at",label:"Completed",render:item=>stamp(item.completed_at)},{key:"error_summary",label:"Summary",render:item=>item.error_summary||"—"}
   ]}/>
   {execution.status==="QUEUED"?<InlineNotice tone="info">Queued. Start the local worker with <code>python scripts/netregress_pipeline_worker.py --poll-interval 5</code>.</InlineNotice>:null}
   {execution.status==="RECOVERY_REQUIRED"?<InlineNotice tone="warning">Inspect the actual provider/device state before approving recovery. The dashboard does not assume an interrupted operation failed or automatically repeat it.</InlineNotice>:null}
  </Section>:null}
  </>:null}
  <PreflightConfirmDialog
   open={queuePreflight.open}
   onOpenChange={open=>setQueuePreflight(s=>({...s,open}))}
   title="Queue Pipeline Execution?"
   subtitle="Verify published pipeline revision, step configuration references, device credentials, and Lab resource locks before enqueueing."
   confirmLabel="Confirm & Queue Pipeline"
   report={queuePreflight.report}
   loading={queuePreflight.loading}
   submitting={mutation.loading}
   error={queuePreflight.error}
   onRetry={enqueue}
   onConfirm={executeEnqueue}
  />
  <ConfirmDialog
   open={Boolean(confirmOp)}
   title={confirmOp==="cancel"?"Request pipeline cancellation?":"Approve pipeline recovery?"}
   message={confirmOp==="cancel"?"An in-flight provider operation will not be forcibly interrupted, and step states remain audited.":"Have you inspected the actual GNS3/device state and confirmed it is safe for the local worker to resume?"}
   confirmLabel={confirmOp==="cancel"?"Confirm Cancel":"Confirm Recovery"}
   danger={confirmOp==="cancel"}
   loading={mutation.loading}
   onCancel={()=>setConfirmOp(null)}
   onConfirm={executeConfirmOp}
  />
 </div>;
}
