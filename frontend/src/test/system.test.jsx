import React from "react";
import {QueryClient,QueryClientProvider} from "@tanstack/react-query";
import {cleanup,fireEvent,render,screen,waitFor} from "@testing-library/react";
import {afterEach,beforeEach,describe,expect,it,vi} from "vitest";
import {api} from "@/api";
import {ArtifactsPage,BaselinesPage,LabHealthPage,OperationsPage,ReadinessPage} from "@/pages/system";

vi.mock("@/api",()=>({api:{
 artifacts:vi.fn(),
 downloadArtifact:vi.fn(),
 healthForRun:vi.fn(),
 labHealth:vi.fn(),
 readiness:vi.fn(),
 baselines:vi.fn(),
 promoteBaseline:vi.fn(),
 waivers:vi.fn(),
 syncQueue:vi.fn(),
 firmwareOperation:vi.fn(),
 firmwareRollback:vi.fn(),
 createWaiver:vi.fn(),
}}));

describe("System, Artifacts, Health, Baselines and Operations pages",()=>{
 let queryClient;
 const adminUser={username:"owner",role:"OWNER",permissions:["workspace.manage","runs.execute","firmware.manage"]};
 const operatorUser={username:"operator",role:"OPERATOR",permissions:["runs.execute"]};

 beforeEach(()=>{
  vi.clearAllMocks();
  queryClient=new QueryClient({defaultOptions:{queries:{retry:false,gcTime:0}}});
  api.artifacts.mockResolvedValue({
   total:1,page:1,pages:1,
   items:[{artifact_id:"art-1",display_name:"capture.pcap",artifact_type:"PCAP",run_id:"run-1",size_bytes:2048,sha256:"sha-art-1",evidence_state:"VERIFIED",sensitivity_class:"INTERNAL",created_at:"2026-11-30T10:00:00Z",downloadable:true}],
  });
  api.downloadArtifact.mockRejectedValue(new Error("Integrity check failed"));
  api.healthForRun.mockResolvedValue({items:[
   {snapshot:{phase:"PREFLIGHT",overall_status:"PASS",completed_at:"2026-11-30T10:00:00Z",observations:[{component:"gns3",status:"PASS",required:true,summary:"Controller reachable",observed_at:"2026-11-30T10:00:00Z"}]}},
  ]});
  api.readiness.mockResolvedValue({status:"ready",summary:"All checks passed",checks:[{check_id:"db",status:"PASS",message:"Alembic head verified"}]});
  api.baselines.mockResolvedValue({items:[{baseline_id:"base-1",name:"Golden",baseline_run_id:"run-0",status:"ACTIVE"}]});
  api.promoteBaseline.mockResolvedValue({baseline_id:"base-2"});
  api.waivers.mockResolvedValue({items:[]});
  api.syncQueue.mockResolvedValue({summary:{PENDING:1},items:[{envelope_id:"env-1",state:"PENDING",run_id:"run-1",attempt_count:0,updated_at:"2026-11-30T10:00:00Z"}]});
  api.createWaiver.mockResolvedValue({waiver_id:"waiv-1"});
 });

 afterEach(()=>{cleanup();queryClient?.clear();});

 function renderWithQuery(node){
  return render(<QueryClientProvider client={queryClient}>{node}</QueryClientProvider>);
 }

 it("renders artifacts and surfaces download failures safely",async()=>{
  renderWithQuery(<ArtifactsPage/>);
  expect(await screen.findByText("capture.pcap")).toBeTruthy();
  fireEvent.click(screen.getByRole("button",{name:"Download"}));
  expect(await screen.findByText("Integrity check failed")).toBeTruthy();
 });

 it("loads LabHealth snapshots and Readiness checks",async()=>{
  const {unmount}=renderWithQuery(<LabHealthPage/>);
  fireEvent.change(screen.getByLabelText("Selector"),{target:{value:"run-1"}});
  fireEvent.click(screen.getByRole("button",{name:"Load"}));
  expect(await screen.findByText("Controller reachable")).toBeTruthy();
  unmount();

  renderWithQuery(<ReadinessPage/>);
  expect(await screen.findByText("All checks passed")).toBeTruthy();
  expect(screen.getByText("Alembic head verified")).toBeTruthy();
 });

 it("requires explicit confirmation before promoting a baseline",async()=>{
  renderWithQuery(<BaselinesPage/>);
  expect(await screen.findByText("Active baselines")).toBeTruthy();
  fireEvent.click(screen.getByRole("tab",{name:"Promote Run"}));
  fireEvent.change(await screen.findByLabelText("Run ID"),{target:{value:"run-9"}});
  fireEvent.click(screen.getByRole("button",{name:"Promote baseline"}));
  expect(await screen.findByText("Promote this Run as a baseline?")).toBeTruthy();
  expect(api.promoteBaseline).not.toHaveBeenCalled();

  const confirmButtons=screen.getAllByRole("button",{name:"Promote baseline"});
  fireEvent.click(confirmButtons[confirmButtons.length-1]);
  await waitFor(()=>expect(api.promoteBaseline).toHaveBeenCalledWith(expect.objectContaining({run_id:"run-9",name:"Golden"})));
 });

 it("disables baseline promotion tab for users without baselines.manage permission",async()=>{
  renderWithQuery(<BaselinesPage user={operatorUser}/>);
  expect(await screen.findByText("Active baselines")).toBeTruthy();
  expect(screen.getByRole("tab",{name:"Promote Run"}).disabled).toBe(true);
 });

 it("restricts waivers and sync queue to admins and confirms waiver creation",async()=>{
  const {unmount}=renderWithQuery(<OperationsPage user={operatorUser}/>);
  expect(await screen.findByText("Firmware operation")).toBeTruthy();
  expect(screen.getByRole("tab",{name:"Release Waivers"}).disabled).toBe(true);
  expect(screen.getByRole("tab",{name:"Offline Sync Queue"}).disabled).toBe(true);
  expect(screen.queryByText("Release waiver")).toBeNull();
  expect(api.waivers).not.toHaveBeenCalled();
  expect(api.syncQueue).not.toHaveBeenCalled();
  unmount();

  renderWithQuery(<OperationsPage user={adminUser}/>);
  fireEvent.click(await screen.findByRole("tab",{name:"Offline Sync Queue"}));
  expect(await screen.findByText("Offline synchronization queue")).toBeTruthy();
  expect(await screen.findByText("run-1")).toBeTruthy();

  fireEvent.click(screen.getByRole("tab",{name:"Release Waivers"}));
  fireEvent.change(await screen.findByLabelText("Target ID"),{target:{value:"run-1"}});
  fireEvent.change(screen.getByLabelText("Issue code"),{target:{value:"WARN_ONLY"}});
  fireEvent.change(screen.getByLabelText("Reason"),{target:{value:"Temporary lab waiver"}});
  fireEvent.click(screen.getByRole("button",{name:"Create waiver"}));
  expect(await screen.findByText("Confirm release waiver")).toBeTruthy();
  const confirmButtons=screen.getAllByRole("button",{name:"Create waiver"});
  fireEvent.click(confirmButtons[confirmButtons.length-1]);
  await waitFor(()=>expect(api.createWaiver).toHaveBeenCalledWith(expect.objectContaining({target_id:"run-1",issue_code:"WARN_ONLY"})));
 });
});
