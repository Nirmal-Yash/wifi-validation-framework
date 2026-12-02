import React from "react";
import {QueryClient,QueryClientProvider} from "@tanstack/react-query";
import {cleanup,fireEvent,render,screen,waitFor} from "@testing-library/react";
import {afterEach,beforeEach,describe,expect,it,vi} from "vitest";
import {api} from "@/api";
import RunsPage from "@/pages/runs";
import RunDetailPage from "@/pages/run";
import TestDetailPage from "@/pages/test";

vi.mock("@/api",()=>({api:{
 workspaceProjects:vi.fn(),
 workspaceLabs:vi.fn(),
 performanceAssignments:vi.fn(),
 performancePolicies:vi.fn(),
 performanceRevisions:vi.fn(),
 runs:vi.fn(),
 launch:vi.fn(),
 run:vi.fn(),
 tests:vi.fn(),
 healthForRun:vi.fn(),
 telemetry:vi.fn(),
 artifacts:vi.fn(),
 baselines:vi.fn(),
 releaseGate:vi.fn(),
 cancel:vi.fn(),
 retry:vi.fn(),
 test:vi.fn(),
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

vi.mock("@/router",()=>({navigate:vi.fn()}));

describe("Runs, Run Detail and Test Detail pages",()=>{
 let queryClient;
 const runOperator={
  username:"runner",
  role:"OPERATOR",
  permissions:["workspace.read","runs.read","runs.execute"],
 };

 beforeEach(()=>{
  vi.clearAllMocks();
  queryClient=new QueryClient({defaultOptions:{queries:{retry:false,gcTime:0}}});
  api.workspaceProjects.mockResolvedValue({items:[
   {project_id:"project-demo",organization_id:"org-demo",name:"Demo Project",slug:"demo-project",status:"ACTIVE"},
  ]});
  api.workspaceLabs.mockResolvedValue({items:[
   {lab_id:"lab-demo",name:"Bench Lab",provider_id:"gns3",status:"ACTIVE"},
  ]});
  api.performanceAssignments.mockResolvedValue({items:[]});
  api.performancePolicies.mockResolvedValue({items:[]});
  api.runs.mockResolvedValue({
   total:1,page:1,pages:1,
   items:[{
    run_id:"run-01",display_id:"RUN-2026-01",project_id:"project-demo",
    firmware_version:"v1.2.0",device_id:"ap-01",lab_id:"lab-demo",
    validation_profile:"wifi-core",lifecycle_status:"COMPLETED",business_outcome:"VALIDATED",
    created_at:"2026-11-30T10:00:00Z",
   }],
  });
  api.launch.mockResolvedValue({run_id:"run-02",status:"QUEUED"});
  api.run.mockResolvedValue({
   run_id:"run-01",display_id:"RUN-2026-01",project_id:"project-demo",
   firmware_version:"v1.2.0",device_id:"ap-01",lab_id:"lab-demo",
   validation_profile:"wifi-core",environment_class:"VIRTUAL_WIFI",
   environment_health:"HEALTHY",failure_class:"NONE",
   lifecycle_status:"FAILED",business_outcome:"REJECTED",
   created_at:"2026-11-30T10:00:00Z",started_at:"2026-11-30T10:01:00Z",completed_at:"2026-11-30T10:02:00Z",
   latest_attempt_id:"att-1",
   attempts:[{number:1,attempt_id:"att-1",started_at:"2026-11-30T10:01:00Z",completed_at:"2026-11-30T10:02:00Z"}],
   test_counts:{total:1,pass:0,blocked:0,unvalidated:0},
  });
  api.tests.mockResolvedValue({items:[
   {test_result_id:"tr-1",test_id:"wifi.latency",node_id:"ap-01",test_version:"1.0",status:"FAIL",severity:"HIGH",criticality:"BLOCKING",evidence_state:"COMPLETE",error_reason:"Threshold exceeded",completed_at:"2026-11-30T10:02:00Z"},
  ]});
  api.healthForRun.mockResolvedValue({items:[]});
  api.telemetry.mockResolvedValue({items:[]});
  api.artifacts.mockResolvedValue({items:[]});
  api.baselines.mockResolvedValue({items:[{baseline_id:"base-1",name:"Golden v1.0",baseline_run_id:"run-00"}]});
  api.releaseGate.mockResolvedValue({status:"REJECT",accepted:false,summary:"1 blocking failure",comparability_reason:"Comparable",issues:[{code:"BLOCKING_FAILURE",test_id:"wifi.latency",message:"Failed"}],waived_issues:[]});
  api.retry.mockResolvedValue({run_id:"run-02"});
  api.test.mockResolvedValue({
   test_result_id:"tr-1",test_id:"wifi.latency",test_version:"1.0",
   status:"FAIL",evidence_state:"COMPLETE",error_reason:"Latency exceeded limit",
   definition:{category:"PERFORMANCE",protocol:"ICMP",severity:"HIGH",criticality:"BLOCKING",direction:"RTT",destructive:false,node_id:"ap-01",requires:["ssh"],capabilities:["ping"]},
   metrics:[{name:"latency_ms",unit:"ms",authoritative:true,samples:[{value:92.4,status:"VALID",warmup:false}]}],
   artifacts:[],
  });
 });

 afterEach(()=>{cleanup();queryClient?.clear();});

 function renderWithQuery(node){
  return render(<QueryClientProvider client={queryClient}>{node}</QueryClientProvider>);
 }

 it("renders RunsPage and guards performance policy queries in Start Run modal when lacking performance.read",async()=>{
  renderWithQuery(<RunsPage user={runOperator}/>);
  expect(await screen.findByText("RUN-2026-01")).toBeTruthy();

  fireEvent.click(screen.getByRole("button",{name:"Start Run"}));
  expect(await screen.findByText("Start validation Run")).toBeTruthy();
  expect(api.performanceAssignments).not.toHaveBeenCalled();
  expect(api.performancePolicies).not.toHaveBeenCalled();

  fireEvent.change(screen.getByLabelText("Firmware version"),{target:{value:"v1.3.0"}});
  const submitButtons=screen.getAllByRole("button",{name:"Start Run"});
  fireEvent.click(submitButtons[submitButtons.length-1]);
  await waitFor(()=>expect(api.launch).toHaveBeenCalledWith({
   firmware_version:"v1.3.0",
   tests:[],
   project_id:"project-demo",
   lab_id:"lab-demo",
   performance_policy_revision_id:null,
   strict_preflight:true,
  }));
 });

 it("opens PreflightConfirmDialog before launching when api.preflightRun is enabled",async()=>{
  api.preflightRun=vi.fn().mockResolvedValue({
   status:"WARNING",ready:true,
   checks:[{code:"CONCURRENT_LAB_RUN",category:"LOCK",status:"WARN",title:"Active validation Run",detail:"1 run already running"}],
   impact:{affected_labs:[{lab_id:"lab-demo"}],affected_devices:[],affected_pipelines:[],affected_ansible_plans:[],active_locks:[],summary:"Targets lab-demo"},
   advisories:{flaky_tests:[{test_id:"wifi.latency",pass_count:3,fail_count:1,sample_size:4}],expiring_waivers:[]},
  });
  try{
   renderWithQuery(<RunsPage user={runOperator}/>);
   expect(await screen.findByText("RUN-2026-01")).toBeTruthy();
   fireEvent.click(screen.getByRole("button",{name:"Start Run"}));
   fireEvent.change(screen.getByLabelText("Firmware version"),{target:{value:"v1.4.0"}});
   const submitButtons=screen.getAllByRole("button",{name:"Start Run"});
   fireEvent.click(submitButtons[submitButtons.length-1]);
   expect(await screen.findByText("Pre-flight Run Readiness")).toBeTruthy();
   expect(screen.getByText("Active validation Run")).toBeTruthy();
   expect(screen.getByText("Warning")).toBeTruthy();
   const confirmBtn=screen.getByRole("button",{name:"Confirm & Start Run"});
   expect(confirmBtn.disabled).toBe(true);
   const ackBox=screen.getByRole("checkbox");
   fireEvent.click(ackBox);
   expect(ackBox.checked).toBe(true);
   await waitFor(()=>expect(screen.getByRole("button",{name:"Confirm & Start Run"}).disabled).toBe(false));
   fireEvent.click(screen.getByRole("button",{name:"Confirm & Start Run"}));
   await waitFor(()=>expect(api.launch).toHaveBeenCalledWith(expect.objectContaining({
    firmware_version:"v1.4.0",strict_preflight:true,
   })));
  }finally{
   delete api.preflightRun;
  }
 });

 it("evaluates Release Gate and requires confirmation before retrying a failed Run",async()=>{
  renderWithQuery(<RunDetailPage runId="run-01" user={runOperator}/>);
  expect(await screen.findByText("RUN-2026-01")).toBeTruthy();

  fireEvent.click(screen.getByRole("button",{name:"Retry Run"}));
  expect(await screen.findByText("Retry this Run?")).toBeTruthy();
  const confirmButtons=screen.getAllByRole("button",{name:"Retry Run"});
  fireEvent.click(confirmButtons[confirmButtons.length-1]);
  await waitFor(()=>expect(api.retry).toHaveBeenCalledWith("run-01"));
 });

 it("renders TestDetailPage execution contract, metrics and failure semantics",async()=>{
  renderWithQuery(<TestDetailPage runId="run-01" testResultId="tr-1"/>);
  expect(await screen.findByText("Latency exceeded limit")).toBeTruthy();
  expect(screen.getByText("latency_ms")).toBeTruthy();
  expect(screen.getByText("Authoritative")).toBeTruthy();
 });
});
