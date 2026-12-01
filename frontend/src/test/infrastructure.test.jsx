import React from "react";
import {cleanup,fireEvent,render,screen,waitFor} from "@testing-library/react";
import {afterEach,beforeEach,describe,expect,it,vi} from "vitest";
import {api} from "@/api";
import InfrastructurePage from "@/pages/infrastructure";

vi.mock("@/api",()=>({api:{
 infrastructureModules:vi.fn(),
 infrastructureWorkspaces:vi.fn(),
 infrastructurePlans:vi.fn(),
 topologies:vi.fn(),
 topologyRevisions:vi.fn(),
 infrastructureResources:vi.fn(),
 infrastructureReconciliations:vi.fn(),
 createInfrastructureWorkspace:vi.fn(),
 createInfrastructurePlan:vi.fn(),
 approveInfrastructurePlan:vi.fn(),
 applyInfrastructurePlan:vi.fn(),
 createInfrastructureResourceBinding:vi.fn(),
 reconcileInfrastructure:vi.fn(),
 recoverInfrastructure:vi.fn(),
 infrastructureState:vi.fn(),
}}));

vi.mock("@/components/workspace-context",()=>({
 useWorkspace:()=>({
  activeOrganizationId:"org-demo",
  activeProjectId:"project-demo",
  activeLabId:"lab-demo",
 }),
}));

describe("Infrastructure OpenTofu automation workspace",()=>{
 const operatorUser={
  username:"alice",
  role:"ADMIN",
  permissions:[
   "workspace.read","infrastructure.read","infrastructure.manage",
   "infrastructure.approve","infrastructure.execute","infrastructure.destroy",
   "infrastructure.reconcile","topology.read",
  ],
 };
 const reviewerUser={
  username:"bob",
  role:"ADMIN",
  permissions:["workspace.read","infrastructure.read","infrastructure.approve","infrastructure.execute"],
 };
 const activeWorkspace={
  workspace_id:"ws-01",
  project_id:"project-demo",
  lab_id:"lab-demo",
  name:"Bench Lab OpenTofu",
  module_key:"wifi-bench-gns3",
  module_sha256:"0123456789abcdef0123456789abcdef",
  status:"ACTIVE",
  created_at:"2026-11-30T09:00:00Z",
 };
 const previewPlan={
  plan_id:"plan-01",
  workspace_id:"ws-01",
  kind:"APPLY",
  status:"PREVIEWED",
  plan_sha256:"deadbeef0123456789abcdef",
  created_by:"alice",
  created_at:"2026-11-30T09:10:00Z",
  summary:{resource_change_count:1,resources:[{address:"gns3_node.ap",resource_type:"gns3_node",actions:["create"]}]},
  executions:[],
 };

 beforeEach(()=>{
  vi.clearAllMocks();
  vi.stubGlobal("confirm",vi.fn(()=>true));
  api.infrastructureModules.mockResolvedValue({items:[
   {module_key:"wifi-bench-gns3",file_count:3,module_sha256:"0123456789abcdef0123456789abcdef"},
  ]});
  api.infrastructureWorkspaces.mockResolvedValue({items:[activeWorkspace]});
  api.infrastructurePlans.mockResolvedValue({items:[previewPlan]});
  api.topologies.mockResolvedValue({items:[]});
  api.topologyRevisions.mockResolvedValue({items:[]});
  api.infrastructureResources.mockResolvedValue({items:[]});
  api.infrastructureReconciliations.mockResolvedValue({items:[{
   reconciliation_id:"rec-01",
   status:"DRIFT_DETECTED",
   state_sha256:"state-sha-01",
   created_at:"2026-11-30T09:20:00Z",
   resource_count:2,
   drift_count:1,
   orphan_count:0,
   missing_count:0,
   details:{resources:[]},
  }]});
  api.createInfrastructureWorkspace.mockResolvedValue({workspace_id:"ws-new"});
  api.createInfrastructurePlan.mockResolvedValue({plan_id:"plan-new"});
  api.approveInfrastructurePlan.mockResolvedValue({...previewPlan,status:"APPROVED"});
  api.applyInfrastructurePlan.mockResolvedValue({...previewPlan,status:"APPLIED"});
  api.reconcileInfrastructure.mockResolvedValue({reconciliation_id:"rec-02"});
  api.recoverInfrastructure.mockResolvedValue({plan:{plan_id:"plan-rec"}});
  api.infrastructureState.mockResolvedValue({resource_count:1,resource_addresses:["gns3_node.ap"]});
 });

 afterEach(()=>{cleanup();vi.unstubAllGlobals();});

 it("blocks users without infrastructure.read",()=>{
  render(<InfrastructurePage user={{username:"guest",role:"VIEWER",permissions:["workspace.read"]}}/>);
  expect(screen.getByText("Infrastructure access restricted")).toBeTruthy();
  expect(api.infrastructureModules).not.toHaveBeenCalled();
 });

 it("renders approved modules, reconciliation summary and inspects state without exposing raw values",async()=>{
  render(<InfrastructurePage user={operatorUser}/>);
  expect((await screen.findAllByText("Bench Lab OpenTofu")).length).toBeGreaterThanOrEqual(1);
  fireEvent.click(screen.getByRole("button",{name:"Inspect state"}));
  await waitFor(()=>expect(api.infrastructureState).toHaveBeenCalledWith("ws-01"));
  expect(await screen.findByText(/Raw state values exposed: No/)).toBeTruthy();
  expect(screen.getAllByText("gns3_node.ap").length).toBeGreaterThanOrEqual(1);

  fireEvent.click(screen.getByRole("tab",{name:"Bindings & Drift"}));
  expect(await screen.findByText(/1 drifted/)).toBeTruthy();
 });

 it("validates variables JSON before creating an isolated OpenTofu workspace",async()=>{
  render(<InfrastructurePage user={operatorUser}/>);
  expect((await screen.findAllByText("Bench Lab OpenTofu")).length).toBeGreaterThanOrEqual(1);
  fireEvent.change(screen.getByLabelText("OpenTofu module"),{target:{value:"wifi-bench-gns3"}});
  fireEvent.change(screen.getByLabelText("Non-secret variables JSON"),{target:{value:"{"}});
  fireEvent.click(screen.getByRole("button",{name:"Create isolated Lab workspace"}));
  expect(await screen.findByText(/Variables must be valid JSON/)).toBeTruthy();
  expect(api.createInfrastructureWorkspace).not.toHaveBeenCalled();

  fireEvent.change(screen.getByLabelText("Non-secret variables JSON"),{target:{value:"{\"region\":\"lab-a\"}"}});
  fireEvent.click(screen.getByRole("button",{name:"Create isolated Lab workspace"}));
  await waitFor(()=>expect(api.createInfrastructureWorkspace).toHaveBeenCalledWith({
   project_id:"project-demo",
   lab_id:"lab-demo",
   name:"Lab infrastructure",
   module_key:"wifi-bench-gns3",
   variables:{region:"lab-a"},
  }));
 });

 it("enforces creator-cannot-self-approve and confirms exact plan hash for independent reviewer",async()=>{
  const {rerender}=render(<InfrastructurePage user={operatorUser}/>);
  await screen.findAllByText("Bench Lab OpenTofu");
  fireEvent.click(screen.getByRole("tab",{name:"Plans & Apply"}));
  fireEvent.click(await screen.findByRole("button",{name:"Review"}));
  expect(await screen.findByText(/The plan creator cannot approve their own change/)).toBeTruthy();
  expect(screen.queryByRole("button",{name:"Approve exact plan hash"})).toBeNull();

  rerender(<InfrastructurePage user={reviewerUser}/>);
  fireEvent.click(await screen.findByRole("button",{name:"Approve exact plan hash"}));
  fireEvent.click(await screen.findByRole("button",{name:"Approve Exact Hash"}));
  await waitFor(()=>expect(api.approveInfrastructurePlan).toHaveBeenCalledWith("plan-01",{
   plan_sha256:"deadbeef0123456789abcdef",
   confirmed:true,
  }));
 });

 it("blocks normal plans in RECOVERY_REQUIRED and enforces destroy permission on approved destroy plans",async()=>{
  const recoveryWs={...activeWorkspace,status:"RECOVERY_REQUIRED"};
  const approvedDestroy={...previewPlan,kind:"DESTROY",status:"APPROVED"};
  api.infrastructureWorkspaces.mockResolvedValue({items:[recoveryWs]});
  api.infrastructurePlans.mockResolvedValue({items:[approvedDestroy]});

  const {rerender}=render(<InfrastructurePage user={reviewerUser}/>);
  expect(await screen.findByText(/A previous apply may have partially changed infrastructure/)).toBeTruthy();
  fireEvent.click(screen.getByRole("tab",{name:"Plans & Apply"}));
  fireEvent.click(await screen.findByRole("button",{name:"Review"}));
  expect(screen.queryByRole("button",{name:"Apply approved plan"})).toBeNull();

  rerender(<InfrastructurePage user={operatorUser}/>);
  expect(screen.getByRole("button",{name:"Apply approved plan"})).toBeTruthy();
  fireEvent.click(screen.getByRole("tab",{name:"Workspaces & Modules"}));
  expect(screen.getByRole("button",{name:"Validate and create plan"}).disabled).toBe(true);
  fireEvent.click(screen.getByRole("tab",{name:"Bindings & Drift"}));
  fireEvent.click(await screen.findByRole("button",{name:"Reconcile and prepare recovery plan"}));
  fireEvent.click(await screen.findByRole("button",{name:"Generate Recovery Plan"}));
  await waitFor(()=>expect(api.recoverInfrastructure).toHaveBeenCalledWith("ws-01"));
 });
});
