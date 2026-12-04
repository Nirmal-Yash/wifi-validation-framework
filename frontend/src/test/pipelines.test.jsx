import React from "react";
import {QueryClient,QueryClientProvider} from "@tanstack/react-query";
import {cleanup,fireEvent,render,screen,waitFor} from "@testing-library/react";
import {afterEach,beforeEach,describe,expect,it,vi} from "vitest";
import {api} from "@/api";
import PipelinesPage from "@/pages/pipelines";

vi.mock("@/api",()=>({api:{
 workspaceProjects:vi.fn(),
 workspaceLabs:vi.fn(),
 pipelines:vi.fn(),
 pipeline:vi.fn(),
 pipelineExecutions:vi.fn(),
 pipelineExecution:vi.fn(),
 createPipeline:vi.fn(),
 createPipelineRevision:vi.fn(),
 publishPipelineRevision:vi.fn(),
 enqueuePipelineExecution:vi.fn(),
 cancelPipelineExecution:vi.fn(),
 recoverPipelineExecution:vi.fn(),
 preflightPipeline:vi.fn(),
}}));

vi.mock("@/components/workspace-context",()=>({
 useWorkspace:()=>({
  activeOrganizationId:"org-demo",
  activeProjectId:"project-demo",
  activeLabId:"lab-demo",
  selectProject:vi.fn(),
  selectLab:vi.fn(),
 }),
}));

describe("Pipelines orchestration workspace",()=>{
 let queryClient;
 const fullUser={
  username:"operator",
  role:"ADMIN",
  permissions:["workspace.read","pipelines.read","pipelines.manage","pipelines.execute"],
 };
 const readOnlyUser={
  username:"viewer",
  role:"VIEWER",
  permissions:["workspace.read","pipelines.read"],
 };
 const samplePipeline={
  pipeline_id:"pipe-01",
  project_id:"project-demo",
  lab_id:"lab-demo",
  name:"Reference Wi-Fi pipeline",
  description:"End-to-end Wi-Fi validation",
  status:"ACTIVE",
  latest_revision:{revision_id:"rev-1",revision_number:1,status:"PUBLISHED"},
 };
 const sampleRevision={
  revision_id:"rev-1",
  revision_number:1,
  status:"PUBLISHED",
  definition_sha256:"sha256-rev-1",
  created_at:"2026-11-30T10:00:00Z",
  published_at:"2026-11-30T10:05:00Z",
  definition:{steps:[{key:"provision",type:"WIFI_LAB_PROVISION",name:"Provision lab",timeout_seconds:600,max_attempts:1,input:{confirmed:true},depends_on:[]}]},
 };
 const sampleExecution={
  execution_id:"exec-01",
  pipeline_id:"pipe-01",
  revision_id:"rev-1",
  status:"QUEUED",
  attempt_count:0,
  created_at:"2026-11-30T10:10:00Z",
  started_at:"2026-11-30T10:10:01Z",
  definition_sha256:"sha256-rev-1",
  steps:[{ordinal:0,step_key:"provision",step_type:"WIFI_LAB_PROVISION",status:"QUEUED",attempt_count:0,max_attempts:1,timeout_seconds:600,definition:{depends_on:[]}}],
  attempts:[],
 };

 beforeEach(()=>{
  vi.clearAllMocks();
  vi.stubGlobal("confirm",vi.fn(()=>true));
  queryClient=new QueryClient({defaultOptions:{queries:{retry:false,gcTime:0}}});
  api.workspaceProjects.mockResolvedValue({items:[
   {project_id:"project-demo",organization_id:"org-demo",name:"Demo Project",slug:"demo-project"},
  ]});
  api.workspaceLabs.mockResolvedValue({items:[
   {lab_id:"lab-demo",project_id:"project-demo",name:"Bench Lab",status:"ACTIVE"},
  ]});
  api.pipelines.mockResolvedValue({items:[samplePipeline]});
  api.pipeline.mockResolvedValue({pipeline:samplePipeline,revisions:[sampleRevision]});
  api.pipelineExecutions.mockResolvedValue({items:[sampleExecution]});
  api.pipelineExecution.mockResolvedValue(sampleExecution);
  api.createPipeline.mockResolvedValue({pipeline:{pipeline_id:"pipe-new"},revision:{revision_id:"rev-new"}});
  api.createPipelineRevision.mockResolvedValue({revision_id:"rev-2"});
  api.publishPipelineRevision.mockResolvedValue({revision_id:"rev-2",status:"PUBLISHED"});
  api.enqueuePipelineExecution.mockResolvedValue({execution_id:"exec-02",status:"QUEUED"});
  api.cancelPipelineExecution.mockResolvedValue({execution_id:"exec-01",status:"CANCELLING"});
  api.recoverPipelineExecution.mockResolvedValue({execution_id:"exec-01",status:"QUEUED"});
  api.preflightPipeline.mockResolvedValue({status:"READY",ready:true,checks:[{code:"PIPELINE_REVISION_READY",category:"PIPELINE",status:"PASS",title:"Published revision ready",detail:"Ready."}],impact:{affected_labs:[],affected_devices:[],affected_pipelines:[],affected_ansible_plans:[],active_locks:[],summary:"Ready."}});
 });

 afterEach(()=>{cleanup();vi.unstubAllGlobals();queryClient?.clear();});

 function renderPage(user=fullUser){
  return render(
   <QueryClientProvider client={queryClient}>
    <PipelinesPage user={user}/>
   </QueryClientProvider>
  );
 }

 it("renders pipeline definitions, immutable revisions, steps and worker guidance",async()=>{
  renderPage();
  expect(await screen.findByText("Durable workflow orchestration")).toBeTruthy();
  expect(await screen.findByText("End-to-end Wi-Fi validation ·")).toBeTruthy();
  expect(await screen.findByText("r1")).toBeTruthy();
  fireEvent.click(screen.getByRole("tab",{name:"Executions & Recovery"}));
  expect(await screen.findByText("WIFI_LAB_PROVISION")).toBeTruthy();
  expect(screen.getByText(/scripts\/netregress_pipeline_worker\.py/)).toBeTruthy();
 });

 it("hides authoring, queue, cancel and recovery actions for read-only users",async()=>{
  api.pipelineExecutions.mockResolvedValue({items:[{...sampleExecution,status:"RECOVERY_REQUIRED"}]});
  api.pipelineExecution.mockResolvedValue({...sampleExecution,status:"RECOVERY_REQUIRED"});
  renderPage(readOnlyUser);
  expect(await screen.findByText("r1")).toBeTruthy();
  expect(screen.queryByRole("button",{name:"Edit / new revision"})).toBeNull();
  expect(screen.queryByRole("button",{name:"Create pipeline"})).toBeNull();
  fireEvent.click(screen.getByRole("tab",{name:"Executions & Recovery"}));
  expect(screen.queryByRole("button",{name:"Queue published revision"})).toBeNull();
  expect(screen.queryByRole("button",{name:"Request cancel"})).toBeNull();
  expect(screen.queryByRole("button",{name:"Approve recovery"})).toBeNull();
 });

 it("creates and publishes a new immutable revision from the editor",async()=>{
  renderPage();
  fireEvent.click(await screen.findByRole("button",{name:"Edit / new revision"}));
  fireEvent.click(await screen.findByRole("button",{name:"Save and publish revision"}));
  await waitFor(()=>expect(api.createPipelineRevision).toHaveBeenCalledWith("pipe-01",expect.objectContaining({definition:expect.any(Object)})));
  await waitFor(()=>expect(api.publishPipelineRevision).toHaveBeenCalledWith("pipe-01",{revision_id:"rev-2"}));
  expect(await screen.findByText("New immutable pipeline revision published.")).toBeTruthy();
 });

 it("respects confirmation prompts before queueing or cancelling an execution",async()=>{
  renderPage();
  expect(await screen.findByText("r1")).toBeTruthy();
  fireEvent.click(screen.getByRole("tab",{name:"Executions & Recovery"}));
  const queueButton=await screen.findByRole("button",{name:"Queue published revision"});
  expect(queueButton.disabled).toBe(false);
  fireEvent.click(queueButton);
  expect(await screen.findByText("Queue Pipeline Execution?")).toBeTruthy();
  fireEvent.click(screen.getByRole("button",{name:"Cancel"}));
  expect(api.enqueuePipelineExecution).not.toHaveBeenCalled();

  fireEvent.click(queueButton);
  fireEvent.click(await screen.findByRole("button",{name:"Confirm & Queue Pipeline"}));
  await waitFor(()=>expect(api.enqueuePipelineExecution).toHaveBeenCalledWith("pipe-01",{revision_id:"rev-1"}));

  fireEvent.click(await screen.findByRole("button",{name:"Request cancel"}));
  fireEvent.click(await screen.findByRole("button",{name:"Confirm Cancel"}));
  await waitFor(()=>expect(api.cancelPipelineExecution).toHaveBeenCalledWith("exec-01"));
 });

 it("surfaces recovery warning and requires confirmation before approving recovery",async()=>{
  const interrupted={...sampleExecution,status:"RECOVERY_REQUIRED",last_error:"Worker heartbeat expired"};
  api.pipelineExecutions.mockResolvedValue({items:[interrupted]});
  api.pipelineExecution.mockResolvedValue(interrupted);
  renderPage();
  await screen.findByText("r1");
  fireEvent.click(screen.getByRole("tab",{name:"Executions & Recovery"}));
  expect(await screen.findByText(/Inspect the actual provider\/device state before approving recovery/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button",{name:"Approve recovery"}));
  fireEvent.click(await screen.findByRole("button",{name:"Confirm Recovery"}));
  await waitFor(()=>expect(api.recoverPipelineExecution).toHaveBeenCalledWith("exec-01"));
  expect(await screen.findByText("Recovery approved. The local worker may now resume execution.")).toBeTruthy();
 });

 it("supports visual workflow edge connections, cycle blocking, zoom and execution DAG overlay",async()=>{
  renderPage();
  await screen.findByText("r1");
  fireEvent.click(screen.getByRole("tab",{name:"Executions & Recovery"}));
  expect(await screen.findByText("Workflow execution graph")).toBeTruthy();
  expect(screen.getByRole("region",{name:"Pipeline execution graph"})).toBeTruthy();
  expect(screen.getByText("attempts 0/1")).toBeTruthy();

  fireEvent.click(screen.getByRole("tab",{name:"Workflow Designer"}));
  fireEvent.click(await screen.findByRole("button",{name:"Edit / new revision"}));
  const authorRegion=await screen.findByRole("region",{name:"Pipeline dependency graph"});
  expect(authorRegion).toBeTruthy();

  fireEvent.click(screen.getByRole("button",{name:"Add node"}));
  expect(await screen.findByText(/2 \/ 32 nodes · 1 edge\(s\) · valid DAG/)).toBeTruthy();

  const edgeChip=screen.getByRole("button",{name:"provision to step_2 (SUCCESS)"});
  fireEvent.click(edgeChip);
  fireEvent.change(screen.getByLabelText("Selected edge condition"),{target:{value:"COMPLETED"}});
  expect(screen.getByRole("button",{name:"provision to step_2 (COMPLETED)"})).toBeTruthy();

  fireEvent.click(screen.getByRole("button",{name:"Connect edge"}));
  fireEvent.click(authorRegion.querySelectorAll(".pipeline-graph-node")[0]);
  expect(await screen.findByText("Cannot connect step_2 -> provision: that dependency would create a cycle.")).toBeTruthy();
  fireEvent.click(screen.getByRole("button",{name:"Cancel connect"}));

  fireEvent.click(screen.getByRole("button",{name:"Remove edge"}));
  expect(screen.queryByRole("button",{name:"provision to step_2 (COMPLETED)"})).toBeNull();
  expect(await screen.findByText(/2 \/ 32 nodes · 0 edge\(s\) · valid DAG/)).toBeTruthy();

  fireEvent.click(authorRegion.querySelectorAll(".pipeline-graph-node")[0]);
  fireEvent.click(screen.getByRole("button",{name:"Connect edge"}));
  fireEvent.click(authorRegion.querySelectorAll(".pipeline-graph-node")[1]);
  expect(await screen.findByRole("button",{name:"provision to step_2 (SUCCESS)"})).toBeTruthy();

  fireEvent.click(screen.getAllByRole("button",{name:"Zoom in graph"})[0]);
  expect(screen.getAllByText("115%").length).toBeGreaterThanOrEqual(1);
  fireEvent.click(screen.getAllByRole("button",{name:"100%"})[0]);

  // Direct output port handle initiates edge linking from the node card
  fireEvent.click(screen.getByRole("button",{name:"Remove edge"}));
  expect(screen.queryByRole("button",{name:"provision to step_2 (SUCCESS)"})).toBeNull();
  fireEvent.click(screen.getByRole("button",{name:"Connect from provision"}));
  fireEvent.click(authorRegion.querySelectorAll(".pipeline-graph-node")[1]);
  expect(await screen.findByRole("button",{name:"provision to step_2 (SUCCESS)"})).toBeTruthy();
 });
});
