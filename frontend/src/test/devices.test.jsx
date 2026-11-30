import React from "react";
import {QueryClient,QueryClientProvider} from "@tanstack/react-query";
import {cleanup,fireEvent,render,screen,waitFor} from "@testing-library/react";
import {afterEach,beforeEach,describe,expect,it,vi} from "vitest";
import {api} from "@/api";
import DevicesPage from "@/pages/devices";

vi.mock("@/api",()=>({api:{
 workspaceProjects:vi.fn(),
 workspaceLabs:vi.fn(),
 devices:vi.fn(),
 deviceObservations:vi.fn(),
 createDevice:vi.fn(),
 updateDevice:vi.fn(),
 captureDeviceObservation:vi.fn(),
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

describe("Managed Devices workspace",()=>{
 let queryClient;
 const fullUser={
  username:"operator",
  role:"ADMIN",
  permissions:["workspace.read","devices.read","devices.manage","devices.operate"],
 };
 const readOnlyUser={
  username:"viewer",
  role:"VIEWER",
  permissions:["workspace.read","devices.read"],
 };
 const sampleDevice={
  device_id:"dev-ap-01",
  project_id:"project-demo",
  lab_id:"lab-demo",
  device_key:"ap-01",
  name:"Bench AP 01",
  device_type:"ACCESS_POINT",
  host:"192.168.10.20",
  port:22,
  vendor:"OpenWrt",
  model:"One",
  credential_id:"cred-ssh-01",
  capabilities:{supports_ssh:true},
 };
 const unlinkedDevice={
  device_id:"dev-sta-02",
  project_id:"project-demo",
  lab_id:"lab-demo",
  device_key:"sta-02",
  name:"Linux Station 02",
  device_type:"CLIENT",
  host:"192.168.10.30",
  port:22,
  vendor:"Ubuntu",
  model:"24.04",
  credential_id:"",
  capabilities:{supports_ssh:true},
 };

 beforeEach(()=>{
  vi.clearAllMocks();
  queryClient=new QueryClient({defaultOptions:{queries:{retry:false,gcTime:0}}});
  api.workspaceProjects.mockResolvedValue({items:[
   {project_id:"project-demo",organization_id:"org-demo",name:"Demo Project",slug:"demo-project"},
  ]});
  api.workspaceLabs.mockResolvedValue({items:[
   {lab_id:"lab-demo",project_id:"project-demo",name:"Bench Lab",status:"ACTIVE"},
  ]});
  api.devices.mockResolvedValue({items:[sampleDevice,unlinkedDevice]});
  api.deviceObservations.mockResolvedValue({items:[]});
  api.createDevice.mockResolvedValue({device_id:"dev-new-03"});
  api.updateDevice.mockResolvedValue(sampleDevice);
  api.captureDeviceObservation.mockResolvedValue({
   device_id:"dev-ap-01",
   captured_at:"2026-11-30T12:00:00Z",
   payload_sha256:"abc123def456",
  });
 });

 afterEach(()=>{cleanup();queryClient?.clear();});

 function renderPage(user=fullUser){
  return render(
   <QueryClientProvider client={queryClient}>
    <DevicesPage user={user}/>
   </QueryClientProvider>
  );
 }

 it("renders scoped device inventory and opaque vault references without secrets",async()=>{
  renderPage();
  expect(await screen.findByText("Managed device inventory")).toBeTruthy();
  expect(await screen.findByText("Bench AP 01")).toBeTruthy();
  expect(screen.getByText("cred-ssh-01")).toBeTruthy();
  expect(screen.getByText("Not linked")).toBeTruthy();
  expect(api.devices).toHaveBeenCalledWith("project-demo","lab-demo","ACTIVE");
 });

 it("hides management and operation actions for read-only users",async()=>{
  renderPage(readOnlyUser);
  expect(await screen.findByText("Bench AP 01")).toBeTruthy();
  expect(screen.queryByRole("button",{name:"Register device"})).toBeNull();
  expect(screen.queryByRole("button",{name:"Observe"})).toBeNull();
  expect(screen.queryByRole("button",{name:"Archive"})).toBeNull();
  expect(screen.queryByText("Link an OS-vault credential")).toBeNull();
  expect(screen.getAllByRole("button",{name:"History"}).length).toBe(2);
 });

 it("validates JSON fields before creating a device and submits valid payloads",async()=>{
  renderPage();
  expect(await screen.findByText("Bench AP 01")).toBeTruthy();
  fireEvent.click(screen.getByRole("button",{name:"Register device"}));
  fireEvent.change(screen.getByLabelText("Lab"),{target:{value:"lab-demo"}});
  fireEvent.change(screen.getByLabelText("Capabilities JSON"),{target:{value:"{"}});
  fireEvent.change(screen.getByLabelText("Device key"),{target:{value:"ap-03"}});
  fireEvent.change(screen.getByLabelText("Display name"),{target:{value:"Bench AP 03"}});
  fireEvent.change(screen.getByLabelText("Host / IP address"),{target:{value:"192.168.10.25"}});
  fireEvent.click(screen.getByRole("button",{name:"Save inventory record"}));
  expect(await screen.findByText("Capabilities and metadata must be valid JSON objects.")).toBeTruthy();
  expect(api.createDevice).not.toHaveBeenCalled();

  fireEvent.change(screen.getByLabelText("Capabilities JSON"),{target:{value:"{\"supports_ssh\":true}"}});
  fireEvent.click(screen.getByRole("button",{name:"Save inventory record"}));
  await waitFor(()=>expect(api.createDevice).toHaveBeenCalledTimes(1));
  expect(api.createDevice.mock.calls[0][0]).toMatchObject({
   project_id:"project-demo",
   lab_id:"lab-demo",
   device_key:"ap-03",
   name:"Bench AP 03",
   host:"192.168.10.25",
  });
  expect(await screen.findByText("Device inventory record created. No connection or network operation was started.")).toBeTruthy();
 });

 it("disables Observe without a credential and records read-only observations when linked",async()=>{
  renderPage();
  expect(await screen.findByText("Bench AP 01")).toBeTruthy();
  const observeButtons=screen.getAllByRole("button",{name:"Observe"});
  expect(observeButtons[0].disabled).toBe(false);
  expect(observeButtons[1].disabled).toBe(true);

  fireEvent.click(observeButtons[0]);
  await waitFor(()=>expect(api.captureDeviceObservation).toHaveBeenCalledWith("dev-ap-01"));
  expect(await screen.findByText("Read-only interface counters captured from Bench AP 01. No device configuration was changed.")).toBeTruthy();
  expect(screen.getByText("abc123def456")).toBeTruthy();
 });

 it("shows a recoverable ErrorState if device listing fails",async()=>{
  api.devices.mockRejectedValue(new Error("Device inventory database unreachable"));
  renderPage();
  expect(await screen.findByText("Device inventory database unreachable")).toBeTruthy();
  expect(screen.getByText("Managed device inventory")).toBeTruthy();
 });
});
