import React from "react";
import {QueryClient,QueryClientProvider} from "@tanstack/react-query";
import {cleanup,fireEvent,render,screen,waitFor} from "@testing-library/react";
import {afterEach,beforeEach,describe,expect,it,vi} from "vitest";
import {api} from "@/api";
import TopologyStudioPage from "@/pages/topologies";

vi.mock("@/api",()=>({api:{
 workspaceProjects:vi.fn(),
 topologies:vi.fn(),
 topologyRevisions:vi.fn(),
 topologyPresentationRevisions:vi.fn(),
 topologyNativeSources:vi.fn(),
 topologyNativeArtifacts:vi.fn(),
 nativeConfigurationSnapshots:vi.fn(),
 nativeTopologyOperations:vi.fn(),
 nativeTopologyReconciliations:vi.fn(),
 importPacketTracerTopology:vi.fn(),
 exportPacketTracerRevision:vi.fn(),
 validateTopology:vi.fn(),
 createTopologyRevision:vi.fn(),
 publishTopologyRevision:vi.fn(),
 createTopology:vi.fn(),
 importNativeTopology:vi.fn(),
 topologyProviderBinding:vi.fn(),
 providerObservations:vi.fn(),
 devices:vi.fn(),
 credentials:vi.fn(),
}}));
vi.mock("@/components/workspace-context",()=>({
 useWorkspace:()=>({activeOrganizationId:"org-1",activeProjectId:"project-1",selectProject:()=>{}}),
}));

const definition={
 nodes:[
  {id:"router-a",name:"Router A",node_type:"ROUTER",template_id:"tpl-router",x:120,y:180,properties:{}},
  {id:"switch-a",name:"Switch A",node_type:"SWITCH",template_id:"tpl-switch",x:420,y:180,properties:{}},
 ],
 links:[{id:"link-a",source_node_id:"router-a",source_adapter:0,source_port:0,target_node_id:"switch-a",target_adapter:0,target_port:1}],
};
const profile={profile_id:"profile-a",project_id:"project-1",name:"Lab fabric",scope_type:"PROJECT",scope_id:"project-1",status:"ACTIVE"};
const revision={revision_id:"revision-a",profile_id:"profile-a",revision_number:1,status:"DRAFT",content_sha256:"a".repeat(64),definition};

describe("visual topology studio editing workflow",()=>{
 let client;
 beforeEach(()=>{
  vi.clearAllMocks();
  api.workspaceProjects.mockResolvedValue({items:[{project_id:"project-1",name:"Project One",slug:"project-one"}]});
  api.topologies.mockResolvedValue({items:[profile]});
  api.topologyRevisions.mockImplementation(async profileId=>({
   items:[{...revision,profile_id:profileId,revision_id:profileId==="profile-a"?"revision-a":"revision-"+profileId}],
  }));
  api.topologyPresentationRevisions.mockResolvedValue({items:[]});
  api.topologyNativeSources.mockResolvedValue({items:[]});
  api.topologyNativeArtifacts.mockResolvedValue({items:[]});
  api.nativeConfigurationSnapshots.mockResolvedValue({items:[]});
  api.nativeTopologyOperations.mockResolvedValue({items:[]});
  api.nativeTopologyReconciliations.mockResolvedValue({items:[]});
  api.importPacketTracerTopology.mockResolvedValue({profile:{...profile,profile_id:"profile-pkt",name:"Imported PT"},revision:{...revision,revision_id:"revision-pkt",profile_id:"profile-pkt"},source:{source_id:"source-pkt",filename:"lab.pkt",sha256:"c".repeat(64)},report:{counts:{nodes:2,links:1},warnings:["Provider mapping is required"],unsupported_objects:[]}});
  api.validateTopology.mockResolvedValue({valid:true,node_count:2,link_count:1,content_sha256:"b".repeat(64)});
  api.createTopologyRevision.mockResolvedValue({...revision,revision_id:"revision-b",revision_number:2});
  api.publishTopologyRevision.mockResolvedValue({...revision,status:"PUBLISHED"});
  api.createTopology.mockResolvedValue({profile_id:"profile-demo",project_id:"project-1",name:"Topology Studio Demo"});
  api.importNativeTopology.mockResolvedValue({profile:{...profile,profile_id:"profile-native",name:"Imported GNS3"},revision:{...revision,revision_id:"revision-native",profile_id:"profile-native"},source:{source_id:"source-native",filename:"branch.gns3",sha256:"d".repeat(64)},report:{format_id:"GNS3_PROJECT",format_version:"2.2",counts:{nodes:2,links:1},warnings:[]}});
  api.createTopology.mockResolvedValue({profile_id:"profile-demo",project_id:"project-1",name:"Topology Studio Demo"});
  api.importNativeTopology.mockResolvedValue({profile:{...profile,profile_id:"profile-native",name:"Imported GNS3"},revision:{...revision,revision_id:"revision-native",profile_id:"profile-native"},source:{source_id:"source-native",filename:"branch.gns3",sha256:"d".repeat(64)},report:{format_id:"GNS3_PROJECT",format_version:"2.2",counts:{nodes:2,links:1},warnings:[]}});
  api.topologyProviderBinding.mockResolvedValue({binding:null});
  api.providerObservations.mockResolvedValue({items:[]});
  api.devices.mockResolvedValue({items:[]});
  api.credentials.mockResolvedValue({items:[]});
  client=new QueryClient({defaultOptions:{queries:{retry:false,gcTime:0}}});
 });
 afterEach(()=>{cleanup();client?.clear();});

 function renderPage(user={username:"owner",role:"OWNER",permissions:[
  "topology.read","topology.manage","topology.publish","topology.apply",
  "topology.provider.manage","topology.provider.operate",
 ]}){
  return render(<QueryClientProvider client={client}>
   <TopologyStudioPage user={user}/>
  </QueryClientProvider>);
 }

 async function findInitialTopologyNode(){
  // The page selects a profile and revision through dependent async queries.
  // Give slower Linux desktop runners a bounded window for the initial canvas.
  return screen.findByRole("button",{name:"Select node Router A"},{timeout:5000});
 }

 it("shows a canvas preview and imports a native file before any topology profile exists",async()=>{
  api.topologies.mockResolvedValue({items:[]});
  renderPage();
  expect(await screen.findByText("Your topology canvas is ready to start")).toBeTruthy();
  expect(screen.getByRole("img",{name:/Illustrative branch office topology/})).toBeTruthy();
  const file=new File(["valid-fixture"],"branch.gns3",{type:"application/json"});
  const input=screen.getByLabelText("GNS3 CML EVE-NG or Packet Tracer project file");
  Object.defineProperty(input,"files",{value:[file],configurable:true});
  fireEvent.change(input);
  fireEvent.change(screen.getByLabelText("Native topology profile name"),{target:{value:"Branch office native import"}});
  fireEvent.submit(input.closest("form"));
  await waitFor(()=>expect(api.importNativeTopology).toHaveBeenCalledTimes(1));
  const payload=api.importNativeTopology.mock.calls[0][0];
  expect(payload.get("project_id")).toBe("project-1");
  expect(payload.get("name")).toBe("Branch office native import");
  expect(payload.get("file").name).toBe("branch.gns3");
  expect(await screen.findByRole("button",{name:"Select node Router A"})).toBeTruthy();
 });

 it("creates an unsaved five-node demo draft from the empty first-run canvas",async()=>{
  api.topologies.mockResolvedValue({items:[]});
  api.topologyRevisions.mockResolvedValue({items:[]});
  renderPage();
  await screen.findByText("Your topology canvas is ready to start");
  fireEvent.click(screen.getByRole("button",{name:"Create sample profile and open canvas"}));
  await waitFor(()=>expect(api.createTopology).toHaveBeenCalledTimes(1));
  const payload=api.createTopology.mock.calls[0][0];
  expect(payload.project_id).toBe("project-1");
  expect(payload.scope_type).toBe("PROJECT");
  await waitFor(()=>expect(screen.getAllByRole("button",{name:/Select node/})).toHaveLength(5));
  expect(screen.getByText("5 logical nodes · 4 links")).toBeTruthy();
  expect(api.createTopologyRevision).not.toHaveBeenCalled();
 });

 function activateTab(tab){
 fireEvent.mouseDown(tab,{button:0,ctrlKey:false});
 fireEvent.click(tab);
}

 it("imports a Packet Tracer project through the Import popout and opens its canonical draft",async()=>{
  renderPage();
  await findInitialTopologyNode();
  fireEvent.click(screen.getByRole("button",{name:"Workspace scope and profiles"}));
  await waitFor(()=>expect(screen.getByLabelText("Project").disabled).toBe(false));
  expect(screen.getByLabelText("Project").value).toBe("project-1");
  fireEvent.keyDown(document.body,{key:"Escape"});

  fireEvent.click(screen.getByRole("button",{name:"Import"}));
  activateTab(await screen.findByRole("tab",{name:"Packet Tracer (.pkt)"}));
  fireEvent.change(await screen.findByLabelText("Packet Tracer profile name"),{target:{value:"Imported PT lab"}});
  const file=new File(["native-pkt"],"lab.pkt",{type:"application/octet-stream"});
  const fileInput=screen.getByLabelText("Packet Tracer .pkt file");
  Object.defineProperty(fileInput,"files",{value:[file],configurable:true});
  fireEvent.change(fileInput);
  expect(fileInput.files[0].name).toBe("lab.pkt");
  const importButton=screen.getByRole("button",{name:"Import Packet Tracer project"});
  await waitFor(()=>expect(importButton.disabled).toBe(false));
  fireEvent.submit(fileInput.closest("form"));
  await waitFor(()=>expect(api.importPacketTracerTopology).toHaveBeenCalledTimes(1));
  const form=api.importPacketTracerTopology.mock.calls[0][0];
  expect(form.get("project_id")).toBe("project-1");
  expect(form.get("name")).toBe("Imported PT lab");
  expect(form.get("scope_type")).toBe("PROJECT");
  expect(form.get("file").name).toBe("lab.pkt");
  expect(await screen.findByText(/new immutable native source and a DRAFT topology revision/)).toBeTruthy();
 });

 it("exposes accessible icon canvas controls, hover details and keyboard guidance",async()=>{
  renderPage();
  const router=await findInitialTopologyNode();
  expect(screen.getByRole("button",{name:"Undo"})).toBeTruthy();
  expect(screen.getByRole("button",{name:"Redo"})).toBeTruthy();
  expect(screen.getByRole("button",{name:"Copy"})).toBeTruthy();
  expect(screen.getByRole("button",{name:"Paste"})).toBeTruthy();
  expect(screen.getByLabelText("Topology canvas keyboard shortcuts").textContent).toContain("Ctrl/Cmd+Z");

  // Canvas nodes display only name pill and show essential details on hover
  fireEvent.pointerEnter(router);
  const hovercard=await screen.findByRole("tooltip");
  expect(hovercard.textContent).toContain("Router A");
  expect(hovercard.textContent).toMatch(/Router/i);
  expect(hovercard.textContent).toContain("Click device to open Packet Tracer configuration");
  fireEvent.pointerLeave(router);
 });

 it("supports multi-selection, Escape deselect, copy/paste and undo/redo keyboard commands",async()=>{
  renderPage();
  await findInitialTopologyNode();
  await waitFor(()=>expect(screen.getByRole("button",{name:"Select all"}).disabled).toBe(false));
  fireEvent.keyDown(window,{key:"a",ctrlKey:true});
  await waitFor(()=>{
   expect(screen.getByRole("button",{name:"Select node Router A"}).getAttribute("aria-pressed")).toBe("true");
   expect(screen.getByRole("button",{name:"Select node Switch A"}).getAttribute("aria-pressed")).toBe("true");
  });

  // Esc clears all active node selections
  fireEvent.keyDown(window,{key:"Escape"});
  await waitFor(()=>{
   expect(screen.getByRole("button",{name:"Select node Router A"}).getAttribute("aria-pressed")).toBe("false");
   expect(screen.getByRole("button",{name:"Select node Switch A"}).getAttribute("aria-pressed")).toBe("false");
  });

  fireEvent.keyDown(window,{key:"a",ctrlKey:true});
  fireEvent.keyDown(window,{key:"c",ctrlKey:true});
  fireEvent.keyDown(window,{key:"v",ctrlKey:true});
  await waitFor(()=>expect(screen.getAllByRole("button",{name:/Select node/})).toHaveLength(4));
  expect(screen.getByRole("button",{name:"Select node Router A copy"})).toBeTruthy();
  fireEvent.keyDown(window,{key:"z",ctrlKey:true});
  await waitFor(()=>expect(screen.getAllByRole("button",{name:/Select node/})).toHaveLength(2));
  fireEvent.keyDown(window,{key:"z",ctrlKey:true,shiftKey:true});
  await waitFor(()=>expect(screen.getAllByRole("button",{name:/Select node/})).toHaveLength(4));
 });

 it("selects and edits a visual link in Link Inspector without editing topology JSON",async()=>{
  renderPage();
  const link=await screen.findByRole("button",{name:/Select link link-a/});
  fireEvent.click(link);
  expect(await screen.findByText("Link Inspector")).toBeTruthy();
  fireEvent.change(screen.getByLabelText("Target port"),{target:{value:"7"}});
  fireEvent.click(screen.getByRole("button",{name:"Save link endpoint changes"}));
  expect(screen.getByLabelText("Target port").value).toBe("7");
 });

 it("runs canonical backend validation from the Revisions popout dialog",async()=>{
  renderPage();
  await findInitialTopologyNode();
  fireEvent.click(screen.getByRole("button",{name:"Revisions"}));
  await screen.findByRole("button",{name:"Validate current draft"});
  fireEvent.click(screen.getByRole("button",{name:"Validate current draft"}));
  await waitFor(()=>expect(api.validateTopology).toHaveBeenCalledWith({
   project_id:"project-1",profile_id:"profile-a",definition,
  }));
  expect(await screen.findByText(/2 nodes · 1 links · SHA-256/)).toBeTruthy();
 });

 it("validates before saving a new immutable revision via Revisions popout",async()=>{
  renderPage();
  await findInitialTopologyNode();
  fireEvent.click(screen.getByRole("button",{name:"Revisions"}));
  fireEvent.click(await screen.findByRole("button",{name:"Validate and save new draft revision"}));
  await waitFor(()=>expect(api.validateTopology).toHaveBeenCalledTimes(1));
  await waitFor(()=>expect(api.createTopologyRevision).toHaveBeenCalledWith("profile-a",{definition}));
 });


 it("keeps a Project-scoped topology viewer read-only on the canvas",async()=>{
  renderPage({username:"viewer",role:"VIEWER",permissions:["topology.read"]});
  expect(await findInitialTopologyNode()).toBeTruthy();
  fireEvent.keyDown(window,{key:"a",ctrlKey:true});
  fireEvent.keyDown(window,{key:"v",ctrlKey:true});
  fireEvent.keyDown(window,{key:"Delete"});
  expect(screen.getAllByRole("button",{name:/Select node/})).toHaveLength(2);
  expect(screen.getByRole("button",{name:"Paste"}).disabled).toBe(true);
  expect(screen.getByRole("button",{name:"Delete selected"}).disabled).toBe(true);
  fireEvent.click(screen.getByRole("button",{name:"Revisions"}));
  expect(screen.queryByRole("button",{name:"Validate current draft"})).toBeNull();
  expect(screen.queryByRole("button",{name:"Validate and save new draft revision"})).toBeNull();
  expect(screen.queryByRole("button",{name:"Publish selected revision"})).toBeNull();
 });

 it("shows categorized vendor devices with monograms and opens Packet Tracer tabs on click",async()=>{
  renderPage();
  await findInitialTopologyNode();
  expect(screen.getByRole("button",{name:/Cisco IOS Router/})).toBeTruthy();
  expect(screen.getByRole("button",{name:/Arista Router/})).toBeTruthy();
  expect(screen.getByRole("button",{name:/Juniper Router/})).toBeTruthy();
  expect(screen.getByRole("button",{name:/GNS3 Router/})).toBeTruthy();
  expect(screen.getByRole("button",{name:/OpenWrt Access Point/})).toBeTruthy();
  fireEvent.click(screen.getByRole("button",{name:/Arista Router/}));
  const added=await screen.findByRole("button",{name:"Select node Arista Router 3"});
  fireEvent.keyDown(added,{key:"Enter"});
  expect(await screen.findByRole("tablist",{name:"Cisco Packet Tracer inspector tabs"})).toBeTruthy();
  expect(screen.getByRole("tab",{name:"Physical"})).toBeTruthy();
  expect(screen.getByRole("tab",{name:"Config"})).toBeTruthy();
  expect(screen.getByRole("tab",{name:"CLI / Snapshots"})).toBeTruthy();
  expect(screen.getByRole("tab",{name:"Attributes & Provider"})).toBeTruthy();
  activateTab(screen.getByRole("tab",{name:"Config"}));
  expect((await screen.findByLabelText("Logical ID")).value).toMatch(/^node-/);
  fireEvent.click(screen.getByRole("button",{name:"Management & Bindings"}));
  expect(screen.getByLabelText("Provider Template ID").value).toBe("");
 });

 it("runs deterministic automatic layout from the canvas toolbar",async()=>{
  renderPage();
  await findInitialTopologyNode();
  fireEvent.click(screen.getByRole("button",{name:"Auto layout"}));
  expect(await screen.findByText("Automatic layered layout applied to the local draft.")).toBeTruthy();
 });

 it("adds typed interfaces and connects selected ports via Packet Tracer inspector",async()=>{
  renderPage();
  const router=await findInitialTopologyNode();
  fireEvent.keyDown(router,{key:"Enter"});
  const interfaceName=await screen.findByLabelText("Interface name");
  fireEvent.change(interfaceName,{target:{value:"GigabitEthernet0/1"}});
  fireEvent.change(screen.getByLabelText("Port"),{target:{value:"2"}});
  fireEvent.click(screen.getByRole("button",{name:"Add interface"}));
  expect(await screen.findByText("GigabitEthernet0/1")).toBeTruthy();
  fireEvent.click(await screen.findByRole("button",{name:"Connect port GigabitEthernet0/1"}));
  fireEvent.click(screen.getByRole("button",{name:"Close panel"}));

  const switchNode=await screen.findByRole("button",{name:"Select node Switch A"});
  fireEvent.keyDown(switchNode,{key:"Enter"});
  fireEvent.change(await screen.findByLabelText("Interface name"),{target:{value:"Ethernet0/2"}});
  fireEvent.change(screen.getByLabelText("Port"),{target:{value:"3"}});
  fireEvent.click(screen.getByRole("button",{name:"Add interface"}));
  expect(await screen.findByText("Ethernet0/2")).toBeTruthy();
  fireEvent.click(await screen.findByRole("button",{name:"Connect port Ethernet0/2"}));
  fireEvent.click(screen.getByRole("button",{name:"Close panel"}));
  await waitFor(()=>expect(screen.getAllByRole("button",{name:/Select link link-/})).toHaveLength(2));
 });

 it("exposes the operational console drawer tabs and keeps console actions behind permissions",async()=>{
  renderPage();
  await findInitialTopologyNode();
  fireEvent.click(screen.getByRole("button",{name:"Console"}));
  const tabs=await screen.findAllByRole("tab");
  expect(tabs.map(tab=>tab.textContent)).toEqual([
   "Provider Operations","Apply History","Reconciliation","Session Logs","Warnings",
  ]);
  activateTab(screen.getByRole("tab",{name:"Session Logs"}));
  expect(await screen.findByText(/No session activity/)).toBeTruthy();
  activateTab(screen.getByRole("tab",{name:"Warnings"}));
  expect(await screen.findByText(/No local topology warnings/)).toBeTruthy();
 });


 it("offers the CML adapter on Lab-scoped provider bindings in Console drawer",async()=>{
  const labProfile={...profile,scope_type:"LAB",scope_id:"lab-1",lab_id:"lab-1"};
  api.topologies.mockResolvedValue({items:[labProfile]});
  api.devices.mockResolvedValue({items:[{device_id:"cml-controller",name:"CML controller",host:"192.168.1.20"}]});
  api.credentials.mockResolvedValue({items:[{credential_id:"vault-cml",credential_type:"API_TOKEN",status:"ACTIVE",label:"CML API"}]});
  renderPage();
  await findInitialTopologyNode();
  fireEvent.change(screen.getByLabelText("Profile"),{target:{value:"profile-a"}});
  await waitFor(()=>expect(api.topologyProviderBinding).toHaveBeenCalledWith("lab-1"));
  fireEvent.click(screen.getByRole("button",{name:"Console"}));
  const provider=await screen.findByLabelText("Provider");
  expect(provider.querySelector('option[value="gns3"]')).toBeTruthy();
  expect(provider.querySelector('option[value="cml"]')).toBeTruthy();
  expect(provider.querySelector('option[value="eve-ng"]')).toBeTruthy();
  fireEvent.change(provider,{target:{value:"cml"}});
  expect(provider.value).toBe("cml");
  expect(screen.getByLabelText("Provider workspace ID")).toBeTruthy();
 });

 it("supports palette drag-and-drop onto the canvas",async()=>{
  renderPage();
  await findInitialTopologyNode();
  const paletteItem=screen.getByRole("button",{name:/Linux Client/});
  const data={values:{},setData(type,value){this.values[type]=value;},getData(type){return this.values[type]||"";}};
  fireEvent.dragStart(paletteItem,{dataTransfer:data});
  const canvas=screen.getByRole("application",{name:/Interactive topology canvas/});
  fireEvent.drop(canvas,{dataTransfer:data,clientX:250,clientY:240});
  expect(await screen.findByRole("button",{name:"Select node Linux Client 3"})).toBeTruthy();
 });

 it("renders zoom percentage, minimap, device glyphs, snap-grid, box-select and live observation toggles",async()=>{
  const labProfile={...profile,scope_type:"LAB",scope_id:"lab-1",lab_id:"lab-1"};
  api.topologies.mockResolvedValue({items:[labProfile]});
  api.providerObservations.mockResolvedValue({
   items:[{observation_id:"obs-1",provider_id:"gns3",snapshot:{node_states:{"router-a":{status:"STARTED"}}}}],
  });
  renderPage();
  await findInitialTopologyNode();
  await waitFor(()=>expect(api.topologyPresentationRevisions).toHaveBeenCalled());
  const zoomPill=screen.getByRole("status",{name:"Canvas zoom level"});
  const initialZoom=Number.parseInt(zoomPill.textContent||"0",10);
  expect(initialZoom).toBeGreaterThan(0);
  fireEvent.click(screen.getByRole("button",{name:"Zoom in"}));
  await waitFor(()=>{
   const zoomedIn=Number.parseInt(screen.getByRole("status",{name:"Canvas zoom level"}).textContent||"0",10);
   expect(zoomedIn).toBeGreaterThan(initialZoom);
  });
  expect(screen.getByRole("img",{name:"Topology minimap viewport radar"})).toBeTruthy();
  expect(document.querySelectorAll(".topology-node-glyph").length).toBeGreaterThanOrEqual(2);

  const snapBtn=screen.getByRole("button",{name:"Snap grid"});
  expect(snapBtn.getAttribute("aria-pressed")).toBe("true");
  fireEvent.click(snapBtn);
  expect(snapBtn.getAttribute("aria-pressed")).toBe("false");

  const boxBtn=screen.getByRole("button",{name:"Box select"});
  expect(boxBtn.getAttribute("aria-pressed")).toBe("false");
  fireEvent.click(boxBtn);
  expect(boxBtn.getAttribute("aria-pressed")).toBe("true");

  const liveBtn=screen.getByRole("button",{name:"Live observations"});
  fireEvent.click(liveBtn);
  await waitFor(()=>expect(api.providerObservations).toHaveBeenCalledWith("lab-1",1));
  await waitFor(()=>expect(document.querySelectorAll(".topology-live-badge")).toHaveLength(1));
 });

 it("edits native Presentation X without ReferenceError inside PacketTracerInspector",async()=>{
  api.topologyPresentationRevisions.mockResolvedValue({
   items:[{
    presentation_id:"pres-1",
    topology_revision_id:"revision-a",
    revision_number:1,
    status:"PUBLISHED",
    presentation:{
     schema_version:"1.0",
     layout_origin:"NATIVE",
     viewport:{x:0,y:0,width:1000,height:620},
     grid:{enabled:true,size:25},
     layers:[{id:"default",name:"Default",visible:true,locked:false}],
     nodes:[{node_id:"router-a",x:150,y:220,layer_id:"default"}],
     links:[],
     drawings:[],
    },
   }],
  });
  renderPage();
  const nodeButton=await findInitialTopologyNode();
  await waitFor(()=>expect(api.topologyPresentationRevisions).toHaveBeenCalled());
  fireEvent.keyDown(nodeButton,{key:"Enter"});
  activateTab(await screen.findByRole("tab",{name:"Config"}));
  const presX=await screen.findByLabelText("Presentation X");
  fireEvent.change(presX,{target:{value:"260"}});
  expect(presX.value).toBe("260");
 });

 it("supports immediate Delete parity for palette-plotted and inspected devices plus background deselect",async()=>{
  renderPage();
  await findInitialTopologyNode();
  const addArista=screen.getByRole("button",{name:/Arista Router/});
  fireEvent.click(addArista);
  const added=await screen.findByRole("button",{name:"Select node Arista Router 3"});
  expect(added.getAttribute("aria-pressed")).toBe("true");
  // Pressing Delete even while focus remains on the palette button deletes the plotted node
  fireEvent.keyDown(addArista,{key:"Delete"});
  await waitFor(()=>expect(screen.queryByRole("button",{name:"Select node Arista Router 3"})).toBeNull());

  // Clicking a node opens PacketTracerInspector with a direct header Delete button and Delete key parity
  const router=await findInitialTopologyNode();
  fireEvent.pointerDown(router,{button:0,clientX:100,clientY:100});
  fireEvent.pointerUp(router,{button:0,clientX:100,clientY:100});
  const deleteHeaderBtn=await screen.findByRole("button",{name:"Delete selected node"});
  fireEvent.click(deleteHeaderBtn);
  await waitFor(()=>expect(screen.queryByRole("button",{name:"Select node Router A"})).toBeNull());
 });
});
