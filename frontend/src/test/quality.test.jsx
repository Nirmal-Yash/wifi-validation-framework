import React from "react";
import {QueryClient,QueryClientProvider} from "@tanstack/react-query";
import {cleanup,fireEvent,render,screen,waitFor} from "@testing-library/react";
import {afterEach,beforeEach,describe,expect,it,vi} from "vitest";
import {api} from "@/api";
import {PerformancePage,RegressionPage,TelemetryPage} from "@/pages/quality";

vi.mock("@/api",()=>({api:{
 regressions:vi.fn(),
 workspaceProjects:vi.fn(),
 workspaceLabs:vi.fn(),
 performancePolicies:vi.fn(),
 performanceAssignments:vi.fn(),
 performanceRevisions:vi.fn(),
 createPerformancePolicy:vi.fn(),
 createPerformanceRevision:vi.fn(),
 publishPerformanceRevision:vi.fn(),
 assignPerformanceRevision:vi.fn(),
 metricsHistory:vi.fn(),
 telemetry:vi.fn(),
 runNetworkObservability:vi.fn(),
 providerObservations:vi.fn(),
 captureProviderObservation:vi.fn(),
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

describe("Regression, Performance and Telemetry quality pages",()=>{
 let queryClient;
 const fullUser={
  username:"operator",
  role:"ADMIN",
  permissions:["workspace.read","performance.read","performance.manage","performance.publish","topology.read"],
 };
 const restrictedUser={
  username:"guest",
  role:"VIEWER",
  permissions:["workspace.read"],
 };

 beforeEach(()=>{
  vi.clearAllMocks();
  queryClient=new QueryClient({defaultOptions:{queries:{retry:false,gcTime:0}}});
  api.regressions.mockResolvedValue({
   comparability:"COMPARABLE",
   reason:"Same Lab, firmware family and profile.",
   current_run_id:"run-2",
   assessments:[
    {test_id:"wifi.latency.threshold",baseline_status:"PASS",current_status:"FAIL",classification:"REGRESSION",dimensions:["latency"],reason:"Mean latency rose above failure threshold",current_test_result_id:"tr-1"},
    {test_id:"wifi.ping.success",baseline_status:"FAIL",current_status:"PASS",classification:"FIXED",dimensions:["connectivity"],reason:"Ping recovered",current_test_result_id:"tr-2"},
   ],
  });
  api.workspaceProjects.mockResolvedValue({items:[
   {project_id:"project-demo",organization_id:"org-demo",name:"Demo Project",slug:"demo-project"},
  ]});
  api.workspaceLabs.mockResolvedValue({items:[
   {lab_id:"lab-demo",name:"Bench Lab",provider_id:"gns3",status:"ACTIVE"},
  ]});
  api.performancePolicies.mockResolvedValue({items:[
   {policy_profile_id:"pol-1",name:"Wi-Fi Latency SLA",description:"Latency limit",scope_type:"LAB",scope_id:"lab-demo",status:"ACTIVE"},
  ]});
  api.performanceAssignments.mockResolvedValue({items:[]});
  api.performanceRevisions.mockResolvedValue({items:[
   {revision_id:"rev-1",revision_number:1,status:"DRAFT",policy_hash:"hash1234567890",created_at:"2026-11-30T10:00:00Z",created_by:"operator",definition:{metrics:[]}},
  ]});
  api.createPerformanceRevision.mockResolvedValue({revision_id:"rev-2"});
  api.publishPerformanceRevision.mockResolvedValue({revision_id:"rev-1",status:"PUBLISHED"});
  api.metricsHistory.mockResolvedValue({items:[]});
  api.providerObservations.mockResolvedValue({items:[
   {observation_id:"obs-1",provider_id:"gns3",observed_at:"2026-11-30T10:00:00Z",payload_sha256:"sha-obs-1",snapshot:{status:"HEALTHY",version:{version:"2.2.49"},resources:{computes:[]},metrics:[],capture_support:{supported:true,scope:"LINK"}}},
  ]});
  api.captureProviderObservation.mockResolvedValue({snapshot:{status:"HEALTHY"}});
  api.telemetry.mockResolvedValue({items:[]});
  api.runNetworkObservability.mockResolvedValue({
   performance:{access:"AVAILABLE",items:[{test_id:"wifi.latency",metrics:[{name:"rtt_ms",unit:"ms",samples:[{value:12.4}]}]}]},
   packet_captures:{access:"AVAILABLE",items:[{artifact_id:"pcap-1",display_name:"wlan0.pcap",size_bytes:1024,created_at:"2026-11-30T10:00:00Z",integrity_status:"VERIFIED",sha256:"sha-pcap"}]},
   protocol_evidence:{access:"RESTRICTED",items:[]},
   telemetry:{access:"AVAILABLE",items:[]},
  });
 });

 afterEach(()=>{cleanup();queryClient?.clear();});

 function renderWithQuery(node){
  return render(<QueryClientProvider client={queryClient}>{node}</QueryClientProvider>);
 }

 it("compares explicit Runs and filters regression assessments",async()=>{
  renderWithQuery(<RegressionPage/>);
  fireEvent.change(screen.getByLabelText("Baseline Run ID"),{target:{value:"run-1"}});
  fireEvent.change(screen.getByLabelText("Current Run ID"),{target:{value:"run-2"}});
  fireEvent.click(screen.getByRole("button",{name:"Compare Runs"}));

  expect(await screen.findByText("Same Lab, firmware family and profile.")).toBeTruthy();
  fireEvent.click(screen.getByRole("tab",{name:"Assessment Matrix"}));
  expect(await screen.findByText("wifi.latency.threshold")).toBeTruthy();
  expect(screen.getByText("wifi.ping.success")).toBeTruthy();

  fireEvent.change(screen.getByLabelText("Classification"),{target:{value:"REGRESSION"}});
  expect(screen.getByText("wifi.latency.threshold")).toBeTruthy();
  expect(screen.queryByText("wifi.ping.success")).toBeNull();
 });

 it("prevents comparing the exact same Run ID against itself",async()=>{
  renderWithQuery(<RegressionPage/>);
  fireEvent.change(screen.getByLabelText("Baseline Run ID"),{target:{value:"run-1"}});
  fireEvent.change(screen.getByLabelText("Current Run ID"),{target:{value:"run-1"}});
  fireEvent.click(screen.getByRole("button",{name:"Compare Runs"}));
  expect(await screen.findByText(/must reference different Runs/)).toBeTruthy();
  expect(api.regressions).not.toHaveBeenCalled();
 });

 it("blocks performance policy API calls without performance.read and validates JSON drafts",async()=>{
  const {unmount}=renderWithQuery(<PerformancePage user={restrictedUser}/>);
  expect(screen.getByText(/Your account does not have permission to read performance policies/)).toBeTruthy();
  expect(api.performancePolicies).not.toHaveBeenCalled();
  expect(api.performanceAssignments).not.toHaveBeenCalled();
  unmount();

  renderWithQuery(<PerformancePage user={fullUser}/>);
  expect(await screen.findByText("Versioned performance policy")).toBeTruthy();
  await waitFor(()=>expect(api.performanceRevisions).toHaveBeenCalledWith("pol-1"));

  fireEvent.change(screen.getByLabelText("Metric thresholds (JSON)"),{target:{value:"{"}});
  fireEvent.click(screen.getByRole("button",{name:"Create draft revision"}));
  expect(await screen.findByText("Policy definition must be valid JSON.")).toBeTruthy();
  expect(api.createPerformanceRevision).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole("tab",{name:"Metric history"}));
  await waitFor(()=>expect(api.metricsHistory).toHaveBeenCalledWith("wifi.latency.threshold"));
 });

 it("captures read-only provider observations and displays unified Run observability",async()=>{
  renderWithQuery(<TelemetryPage user={fullUser}/>);
  fireEvent.click(screen.getByRole("tab",{name:"Lab Provider Observations"}));
  expect(await screen.findByText("Lab provider observations")).toBeTruthy();
  fireEvent.click(screen.getByRole("button",{name:"Capture provider observation"}));
  await waitFor(()=>expect(api.captureProviderObservation).toHaveBeenCalledWith("lab-demo"));
  expect(await screen.findByText("Provider observation recorded: HEALTHY.")).toBeTruthy();

  fireEvent.click(screen.getByRole("tab",{name:"Run Evidence & Telemetry"}));
  fireEvent.change(await screen.findByLabelText("Run ID"),{target:{value:"run-obs-1"}});
  fireEvent.click(screen.getByRole("button",{name:"Load network evidence"}));
  await waitFor(()=>expect(api.runNetworkObservability).toHaveBeenCalledWith("run-obs-1"));
  expect(await screen.findByText("wlan0.pcap")).toBeTruthy();
  expect(screen.getByText("rtt_ms")).toBeTruthy();
 });
});
