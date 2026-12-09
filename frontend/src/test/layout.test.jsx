import React from "react";
import {cleanup,fireEvent,render,screen,waitFor} from "@testing-library/react";
import {QueryClient,QueryClientProvider} from "@tanstack/react-query";
import {afterEach,beforeEach,describe,expect,it,vi} from "vitest";
import {api} from "@/api";
import AppShell from "@/components/layout";

vi.mock("@/api",()=>({api:{
 workspaceOrganizations:vi.fn(),
 workspaceProjects:vi.fn(),
 workspaceLabs:vi.fn(),
 topologyProviderBinding:vi.fn(),
}}));

describe("shared application shell",()=>{
 let queryClient;
 const renderShell=element=>render(<QueryClientProvider client={queryClient}>{element}</QueryClientProvider>);
 beforeEach(()=>{
  queryClient=new QueryClient({defaultOptions:{queries:{retry:false,gcTime:0}}});
  vi.clearAllMocks();
  globalThis.sessionStorage.clear();
  for(const username of ["owner","viewer"]){
   globalThis.sessionStorage.setItem("netregress.workspace."+username,JSON.stringify({
    organizationId:"org-a",projectId:"project-a",labId:"lab-a"
   }));
  }
  api.workspaceOrganizations.mockResolvedValue({items:[{organization_id:"org-a",name:"Organization A"}]});
  api.workspaceProjects.mockResolvedValue({items:[{project_id:"project-a",name:"Project A"}]});
  api.workspaceLabs.mockResolvedValue({items:[{lab_id:"lab-a",name:"Lab A",provider_id:"gns3"}]});
  api.topologyProviderBinding.mockResolvedValue({binding:{binding_id:"binding-a",lab_id:"lab-a",status:"ACTIVE"}});
 });
 afterEach(()=>{cleanup();queryClient?.clear();});

 it("exposes labelled navigation, active route and current workspace selectors",async()=>{
  renderShell(<AppShell user={{username:"owner",role:"OWNER",permissions:["workspace.read","topology.read"]}} routeName="dashboard" onLogout={vi.fn()}>
   <h2>Page content</h2>
  </AppShell>);
  expect(screen.getByRole("navigation",{name:"Primary navigation"})).toBeTruthy();
  expect(screen.getByRole("link",{name:"Overview"}).getAttribute("aria-current")).toBe("page");
  expect(screen.getByLabelText("Active organization")).toBeTruthy();
  expect(screen.getByLabelText("Active project")).toBeTruthy();
  expect(screen.getByLabelText("Active lab")).toBeTruthy();
  expect(await screen.findByRole("option",{name:"Lab A"})).toBeTruthy();
  const summary=screen.getByRole("group",{name:"Current workspace"});
  await waitFor(()=>expect(summary.textContent).toContain("Project A"));
  expect(summary.textContent).toContain("Organization A");
  expect(await screen.findByText("GNS3 · bound · health unknown")).toBeTruthy();
  expect(screen.getByRole("button",{name:"Search pages, evidence, and entities"})).toBeTruthy();
 });
 it("updates Project and Lab choices when Organization changes",async()=>{
  api.workspaceOrganizations.mockResolvedValue({items:[
   {organization_id:"org-a",name:"Organization A"},{organization_id:"org-b",name:"Organization B"}
  ]});
  api.workspaceProjects.mockImplementation(async({organization_id})=>({items:[
   {project_id:"project-"+organization_id,name:"Project "+organization_id}
  ]}));
  api.workspaceLabs.mockImplementation(async projectId=>({items:[{lab_id:"lab-"+projectId,name:"Lab "+projectId}]}));
  renderShell(<AppShell user={{username:"owner",role:"OWNER",permissions:["workspace.read"]}} routeName="dashboard" onLogout={vi.fn()}>
   <h2>Page content</h2>
  </AppShell>);
  expect(await screen.findByRole("option",{name:"Lab project-org-a"})).toBeTruthy();
  fireEvent.change(screen.getByLabelText("Active organization"),{target:{value:"org-b"}});
  expect(await screen.findByRole("option",{name:"Project org-b"})).toBeTruthy();
  expect(await screen.findByRole("option",{name:"Lab project-org-b"})).toBeTruthy();
  await waitFor(()=>expect(screen.getByLabelText("Active project").value).toBe("project-org-b"));
 });

 it("searches only visible modules and active workspace entries",async()=>{
  renderShell(<AppShell user={{username:"viewer",role:"VIEWER",permissions:["workspace.read","topology.read"]}} routeName="dashboard" onLogout={vi.fn()}>
   <h2>Page content</h2>
  </AppShell>);
  fireEvent.click(screen.getByRole("button",{name:"Search pages, evidence, and entities"}));
  const input=screen.getByRole("searchbox",{name:"Search NetRegress"});
  fireEvent.change(input,{target:{value:"topology"}});
  expect(await screen.findByRole("option",{name:/Topology studio/})).toBeTruthy();
  fireEvent.keyDown(input,{key:"ArrowDown"});
  expect(screen.getByRole("option",{name:/Topology studio/}).getAttribute("aria-selected")).toBe("true");
  expect(screen.queryByRole("option",{name:/Administration/})).toBeNull();
  fireEvent.keyDown(input,{key:"Enter"});
  await waitFor(()=>expect(window.location.pathname).toBe("/topologies"));
 });

 it("opens global search with Ctrl or Cmd+K and closes with Escape",async()=>{
  renderShell(<AppShell user={{username:"owner",role:"OWNER",permissions:["workspace.read"]}} routeName="dashboard" onLogout={vi.fn()}>
   <h2>Page content</h2>
  </AppShell>);
  fireEvent.keyDown(window,{key:"k",ctrlKey:true});
  expect(await screen.findByRole("dialog",{name:"Search NetRegress"})).toBeTruthy();
  fireEvent.keyDown(screen.getByRole("searchbox",{name:"Search NetRegress"}),{key:"Escape"});
  await waitFor(()=>expect(screen.queryByRole("dialog")).toBeNull());
 });

 it("does not claim a provider is connected when only binding metadata exists",async()=>{
  api.topologyProviderBinding.mockResolvedValue({binding:{binding_id:"binding-a",lab_id:"lab-a",status:"ACTIVE"}});
  renderShell(<AppShell user={{username:"viewer",role:"VIEWER",permissions:["workspace.read","topology.read"]}} routeName="dashboard" onLogout={vi.fn()}>
   <h2>Page content</h2>
  </AppShell>);
  expect(await screen.findByRole("status",{name:"GNS3 · bound · health unknown"})).toBeTruthy();
  expect(screen.queryByText(/connected/i)).toBeNull();
 });

 it("renders distinct desktop and mobile sidebar toggle triggers with full organization copy in workspace card",async()=>{
  renderShell(<AppShell user={{username:"owner",role:"OWNER",permissions:["workspace.read"]}} routeName="topologies" onLogout={vi.fn()}>
   <h2>Studio content</h2>
  </AppShell>);
  const toggles=screen.getAllByRole("button",{name:"Collapse sidebar"});
  expect(toggles).toHaveLength(2);
  expect(toggles.filter(btn=>btn.className.includes("sidebar-trigger--desktop"))).toHaveLength(1);
  expect(toggles.filter(btn=>btn.className.includes("sidebar-trigger--mobile"))).toHaveLength(1);
  await waitFor(()=>expect(document.querySelector(".workspace-card")?.textContent).toContain("Organization A"));
  expect(document.querySelector(".content-body--studio")).toBeTruthy();
 });

 it("switches light/dark theme quietly without emitting notifications",async()=>{
  try{localStorage.removeItem("netregress-theme");}catch{}
  renderShell(<AppShell user={{username:"owner",role:"OWNER",permissions:["workspace.read"]}} routeName="dashboard" onLogout={vi.fn()}>
   <h2>Dashboard content</h2>
  </AppShell>);
  expect(await screen.findByRole("option",{name:"Lab A"})).toBeTruthy();
  const toggleBtn=await screen.findByRole("button",{name:"Switch to dark theme"});
  fireEvent.click(toggleBtn);
  expect(document.documentElement.dataset.theme).toBe("dark");
  expect(screen.queryByText(/Theme updated/i)).toBeNull();
  expect(screen.queryByRole("button",{name:/Activity notifications \(\d+ unread\)/})).toBeNull();
 });

 it("removes redundant topbar breadcrumbs/local-runtime pill, uses transparent logo, and traverses sidebar routes",async()=>{
  window.history.replaceState({},"","/");
  renderShell(<AppShell user={{username:"owner",role:"OWNER",permissions:["workspace.read","topology.read","devices.read","runs.read"]}} routeName="dashboard" onLogout={vi.fn()}>
   <h2>Dashboard content</h2>
  </AppShell>);
  expect(document.querySelector(".topbar .breadcrumbs")).toBeNull();
  expect(document.querySelector(".topbar .local-pill")).toBeNull();
  expect(document.querySelector(".nr-logo rect[fill='#FFFFFF']")).toBeNull();
  const workspaceCard=screen.getByRole("group",{name:"Current workspace"});
  expect(await screen.findByRole("status",{name:"GNS3 · bound · health unknown"})).toBeTruthy();
  expect(workspaceCard.contains(screen.getByRole("status",{name:"GNS3 · bound · health unknown"}))).toBe(true);
  fireEvent.click(screen.getByRole("link",{name:"Device inventory"}));
  expect(window.location.pathname).toBe("/devices");
  fireEvent.click(screen.getByRole("link",{name:"Validation runs"}));
  expect(window.location.pathname).toBe("/runs");
 });
});
