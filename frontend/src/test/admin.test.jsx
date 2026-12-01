import React from "react";
import {QueryClient,QueryClientProvider} from "@tanstack/react-query";
import {cleanup,fireEvent,render,screen,waitFor} from "@testing-library/react";
import {afterEach,beforeEach,describe,expect,it,vi} from "vitest";
import {api} from "@/api";
import {AccountAccessPage,AdministrationPage,WorkspacePage} from "@/pages/admin";

vi.mock("@/api",()=>({api:{
 workspaceOrganizations:vi.fn(),
 workspaceProjects:vi.fn(),
 workspaceLabs:vi.fn(),
 workspaceMembers:vi.fn(),
 identityUsers:vi.fn(),
 identityRoles:vi.fn(),
 identityPermissions:vi.fn(),
 identityAudit:vi.fn(),
 securityPosture:vi.fn(),
 createSecurityAuditCheckpoint:vi.fn(),
 createOrganization:vi.fn(),
 createProject:vi.fn(),
 createWorkspaceLab:vi.fn(),
 addWorkspaceMember:vi.fn(),
 removeWorkspaceMember:vi.fn(),
 assignProjectRole:vi.fn(),
 inviteIdentityUser:vi.fn(),
 assignGlobalRole:vi.fn(),
 updateIdentityUser:vi.fn(),
 resetIdentityPassword:vi.fn(),
 revokeIdentitySessions:vi.fn(),
 createIdentityRole:vi.fn(),
 setRolePermissions:vi.fn(),
 deleteIdentityRole:vi.fn(),
 acceptInvitation:vi.fn(),
 completePasswordReset:vi.fn(),
}}));

describe("Workspace, Administration and Account Access pages",()=>{
 let queryClient;
 const ownerUser={
  username:"owner",
  role:"OWNER",
  permissions:[
   "workspace.read","organizations.manage","projects.manage","labs.manage","members.manage",
   "users.read","users.manage","roles.read","permissions.read","roles.manage","audit.read",
  ],
 };
 const basicWorkspaceUser={
  username:"lab-tech",
  role:"OPERATOR",
  permissions:["workspace.read","labs.manage"],
 };

 beforeEach(()=>{
  vi.clearAllMocks();
  vi.stubGlobal("confirm",vi.fn(()=>true));
  queryClient=new QueryClient({defaultOptions:{queries:{retry:false,gcTime:0}}});
  api.workspaceOrganizations.mockResolvedValue({items:[
   {organization_id:"org-1",name:"Core Org",slug:"core-org",status:"ACTIVE"},
  ]});
  api.workspaceProjects.mockResolvedValue({items:[
   {project_id:"proj-1",organization_id:"org-1",name:"Wi-Fi 7",slug:"wifi-7",status:"ACTIVE"},
  ]});
  api.workspaceLabs.mockResolvedValue({items:[
   {lab_id:"lab-1",name:"Bench Lab",provider_id:"gns3",topology_version:1,status:"ACTIVE"},
  ]});
  api.workspaceMembers.mockResolvedValue({items:[
   {username:"alice",role:"OPERATOR",role_id:"project_operator",created_by:"owner",created_at:"2026-11-30T10:00:00Z"},
  ]});
  api.identityUsers.mockResolvedValue({items:[
   {username:"alice",display_name:"Alice",email:"alice@example.org",global_role:"OPERATOR",global_role_id:"global_operator",status:"ACTIVE",created_at:"2026-11-30T10:00:00Z"},
  ]});
  api.identityRoles.mockResolvedValue({items:[
   {role_id:"global_viewer",name:"Global Viewer",scope_type:"GLOBAL",is_system:true,permissions:["workspace.read"]},
   {role_id:"project_custom",name:"Lab Reviewer",scope_type:"PROJECT",is_system:false,permissions:["workspace.read"]},
  ]});
  api.identityPermissions.mockResolvedValue({items:[
   {resource:"workspace",action:"read",code:"workspace.read",description:"Read workspace"},
   {resource:"runs",action:"read",code:"runs.read",description:"Read runs"},
  ]});
  api.identityAudit.mockResolvedValue({items:[
   {audit_id:"aud-1",occurred_at:"2026-11-30T11:00:00Z",actor_username:"owner",action:"USER_INVITED",resource_type:"USER",resource_id:"alice",details:{}},
  ]});
  api.securityPosture.mockResolvedValue({
   overall_status:"PASS",
   checks:[{check_id:"audit_chain_integrity",status:"PASS",summary:"Verified 1 checkpoint."}],
  });
  api.createSecurityAuditCheckpoint.mockResolvedValue({checkpoint_id:"chk_abc123",verified:true});
  api.createWorkspaceLab.mockResolvedValue({lab_id:"lab-2"});
  api.inviteIdentityUser.mockResolvedValue({user:{username:"bob"},invitation_token:"invite-once-token"});
  api.createIdentityRole.mockResolvedValue({role_id:"role-new"});
  api.setRolePermissions.mockResolvedValue({ok:true});
  api.deleteIdentityRole.mockResolvedValue({deleted:true});
  api.acceptInvitation.mockResolvedValue({active:true});
 });

 afterEach(()=>{cleanup();vi.unstubAllGlobals();queryClient?.clear();});

 function renderWithQuery(node){
  return render(<QueryClientProvider client={queryClient}>{node}</QueryClientProvider>);
 }

 it("manages Project Labs without firing identity calls when member/role permissions are absent",async()=>{
  renderWithQuery(<WorkspacePage user={basicWorkspaceUser}/>);
  expect(await screen.findByText("Organizations")).toBeTruthy();
  expect(api.identityUsers).not.toHaveBeenCalled();
  expect(api.identityRoles).not.toHaveBeenCalled();

  fireEvent.change(screen.getByLabelText("Organization"),{target:{value:"org-1"}});
  await waitFor(()=>expect(api.workspaceProjects).toHaveBeenCalledWith({organization_id:"org-1"}));
  fireEvent.change(await screen.findByLabelText("Project"),{target:{value:"proj-1"}});
  expect(await screen.findByText("Bench Lab")).toBeTruthy();

  fireEvent.change(screen.getByLabelText("Lab name"),{target:{value:"RF Chamber"}});
  fireEvent.click(screen.getByRole("button",{name:"Add Lab"}));
  await waitFor(()=>expect(api.createWorkspaceLab).toHaveBeenCalledWith("proj-1",{name:"RF Chamber",provider_id:"gns3"}));
 });

 it("invites users with one-time tokens and manages custom role permissions and deletion",async()=>{
  renderWithQuery(<AdministrationPage user={ownerUser}/>);
  expect(await screen.findByText("Invite a user")).toBeTruthy();

  fireEvent.change(screen.getByLabelText("Username"),{target:{value:"bob"}});
  fireEvent.change(screen.getByLabelText("Display name"),{target:{value:"Bob Builder"}});
  fireEvent.click(screen.getByRole("button",{name:"Create invitation"}));
  expect(await screen.findByText("Invitation token for bob")).toBeTruthy();
  expect(screen.getByText("invite-once-token")).toBeTruthy();

  fireEvent.click(screen.getByRole("tab",{name:"RBAC & Permissions"}));
  fireEvent.change(await screen.findByLabelText("Role"),{target:{value:"project_custom"}});
  fireEvent.click(await screen.findByRole("button",{name:"Save permissions"}));
  await waitFor(()=>expect(api.setRolePermissions).toHaveBeenCalledWith("project_custom",{permissions:["workspace.read"]}));

  fireEvent.click(screen.getByRole("button",{name:"Delete role"}));
  expect(await screen.findByText(/Delete custom role Lab Reviewer/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button",{name:"Cancel"}));
  expect(api.deleteIdentityRole).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole("button",{name:"Delete role"}));
  const deleteButtons=await screen.findAllByRole("button",{name:"Delete role"});
  fireEvent.click(deleteButtons[deleteButtons.length-1]);
  await waitFor(()=>expect(api.deleteIdentityRole).toHaveBeenCalledWith("project_custom"));

  fireEvent.click(screen.getByRole("tab",{name:"Posture & Audit"}));
  expect(await screen.findByText("Security posture and audit integrity")).toBeTruthy();
  expect(await screen.findByText("audit_chain_integrity")).toBeTruthy();
  fireEvent.click(screen.getByRole("button",{name:"Seal audit checkpoint"}));
  await waitFor(()=>expect(api.createSecurityAuditCheckpoint).toHaveBeenCalledTimes(1));
 });

 it("locks self-modification on the current account and on any role assigned to self",async()=>{
  api.identityUsers.mockResolvedValue({items:[
   {username:"owner",display_name:"Workspace Owner",email:"owner@example.org",global_role:"OWNER",global_role_id:"global_custom_self",status:"ACTIVE",created_at:"2026-11-30T10:00:00Z"},
   {username:"alice",display_name:"Alice",email:"alice@example.org",global_role:"OPERATOR",global_role_id:"global_operator",status:"ACTIVE",created_at:"2026-11-30T10:00:00Z"},
  ]});
  api.identityRoles.mockResolvedValue({items:[
   {role_id:"global_custom_self",name:"Owner Custom",scope_type:"GLOBAL",is_system:false,permissions:["workspace.read","runs.read"]},
  ]});
  renderWithQuery(<AdministrationPage user={ownerUser}/>);
  expect(await screen.findByText("Current account · self-edit locked")).toBeTruthy();

  fireEvent.click(screen.getByRole("tab",{name:"RBAC & Permissions"}));
  fireEvent.change(await screen.findByLabelText("Role"),{target:{value:"global_custom_self"}});
  expect(await screen.findByText("Assigned to self · locked")).toBeTruthy();
  expect(screen.getByText("You cannot modify permissions on a role assigned to your own account.")).toBeTruthy();
  expect(screen.queryByRole("button",{name:"Save permissions"})).toBeNull();
 });

 it("validates password confirmation before accepting an invitation",async()=>{
  renderWithQuery(<AccountAccessPage mode="activate"/>);
  fireEvent.change(screen.getByLabelText("Invitation token"),{target:{value:"tok-123"}});
  fireEvent.change(screen.getByLabelText("New password"),{target:{value:"long-passphrase-1"}});
  fireEvent.change(screen.getByLabelText("Confirm password"),{target:{value:"long-passphrase-2"}});
  expect(await screen.findByText("The passwords do not match.")).toBeTruthy();
  expect(screen.getByRole("button",{name:"Activate account"}).disabled).toBe(true);

  fireEvent.change(screen.getByLabelText("Confirm password"),{target:{value:"long-passphrase-1"}});
  fireEvent.click(screen.getByRole("button",{name:"Activate account"}));
  await waitFor(()=>expect(api.acceptInvitation).toHaveBeenCalledWith({token:"tok-123",password:"long-passphrase-1"}));
  expect(await screen.findByText("Your account is active. You can now sign in with your new password.")).toBeTruthy();
 });
});
