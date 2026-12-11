import React,{useEffect,useMemo,useState} from "react";
import {KeyRound,Lock,MoreHorizontal,ShieldCheck,UserPlus,Users} from "lucide-react";
import {api} from "@/api";
import {useAsyncLoader,useMutation} from "@/hooks";
import {useWorkspaceOptional} from "@/components/workspace-context";
import {formatDate} from "@/utils";
import {canPerform} from "@/permissions";
import {nonSelectableChromeProps,restrictedClipboardProps} from "@/lib/clipboard-guard";
import {HierarchicalSteps,OperationModeBar} from "@/components/operation-mode";
import {useNotifications} from "@/components/notifications";
import {Button,ConfirmDialog,DataTable,EmptyState,ErrorState,Field,InlineNotice,LoadingState,Section,StatusBadge} from "@/components/ui";
import { NetRegressLogo } from "@/components/brand-logo";
import {DropdownMenu,DropdownMenuContent,DropdownMenuItem,DropdownMenuLabel,DropdownMenuSeparator,DropdownMenuTrigger} from "@/components/ui/dropdown-menu";

function TokenNotice({title,token,onDismiss}){
 if(!token)return null;
 return <InlineNotice tone="warning"><div className="token-notice">
  <strong>{title}</strong>
  <p>This token is displayed once. Copy it and deliver it through an approved secure channel. It is not emailed automatically.</p>
  <code className="token-value">{token}</code>
  <div className="button-row"><Button size="sm" variant="outline" onClick={()=>navigator.clipboard?.writeText(token)}>Copy token</Button><Button size="sm" variant="ghost" onClick={onDismiss}>Dismiss</Button></div>
 </div></InlineNotice>;
}

 export function WorkspacePage({user}){
 const workspace=useWorkspaceOptional();
 const canCreateOrg=canPerform(user,"organizations.manage");
 const canCreateProject=canPerform(user,"projects.manage");
 const currentUsername=String(user?.username||"").trim().toLowerCase();
 const organizations=useAsyncLoader(()=>api.workspaceOrganizations(),[],{queryKey:"workspace-organizations"});
 const [organizationId,setOrganizationId]=useState("");
 const projects=useAsyncLoader(()=>api.workspaceProjects({organization_id:organizationId}),[organizationId],{enabled:Boolean(organizationId),queryKey:"workspace-projects"});
 const [projectId,setProjectId]=useState("");
 const canManageLabs=canPerform(user,"labs.manage",projectId||null);
 const canManageMembers=canPerform(user,"members.manage",projectId||null);
 const [workspaceMode,setWorkspaceMode]=useState("labs");
 const [showOrgForm,setShowOrgForm]=useState(false);
 const [showProjectForm,setShowProjectForm]=useState(false);
 const [organizationForm,setOrganizationForm]=useState({slug:"",name:""});
 const [projectForm,setProjectForm]=useState({slug:"",name:""});
 const [labForm,setLabForm]=useState({name:"",provider_id:"gns3"});
 const [memberForm,setMemberForm]=useState({username:"",role_id:"project_viewer"});
 const [archivePrompt,setArchivePrompt]=useState(null);
 const [cascadeArchive,setCascadeArchive]=useState(false);
 const [provisionPrompt,setProvisionPrompt]=useState(null);
 const [provisionConfirmed,setProvisionConfirmed]=useState(false);
 const mutation=useMutation();
 const {notify}=useNotifications();
 const users=useAsyncLoader(()=>api.identityUsers(),[],{queryKey:"identity-users",enabled:canManageMembers});
 const projectRoles=useAsyncLoader(()=>api.identityRoles("PROJECT"),[],{queryKey:"project-roles",enabled:canManageMembers||canPerform(user,"roles.read")});
 const providerRegistry=useAsyncLoader(()=>typeof api.providerRegistry==="function"?api.providerRegistry():Promise.resolve({items:[]}),[],{queryKey:"workspace-provider-registry",staleTime:60000});
 const providerOptions=useMemo(()=>{
  const items=(providerRegistry.data?.items||[]).map(item=>item.provider_id).filter(Boolean);
  return items.length?items:["gns3","cml","eve-ng","packet_tracer","linux_wifi","mock"];
 },[providerRegistry.data]);
 const selectedOrg=(organizations.data?.items||[]).find(item=>item.organization_id===organizationId)||null;
 const selectedProject=(projects.data?.items||[]).find(item=>item.project_id===projectId)||null;
 const orgActive=Boolean(selectedOrg&&selectedOrg.status==="ACTIVE");
 const projectActive=Boolean(orgActive&&selectedProject&&selectedProject.status==="ACTIVE");
 const members=useAsyncLoader(()=>projectId?api.workspaceMembers(projectId):Promise.resolve({items:[]}),[projectId],{enabled:Boolean(projectId),queryKey:"project-members"});
 const labs=useAsyncLoader(()=>projectId?api.workspaceLabs(projectId):Promise.resolve({items:[]}),[projectId],{enabled:Boolean(projectId),queryKey:"project-labs"});

 const createOrganization=async event=>{
  event.preventDefault();
  try{const item=await mutation.run(()=>api.createOrganization(organizationForm));setOrganizationId(item.organization_id);setOrganizationForm({slug:"",name:""});setShowOrgForm(false);await organizations.reload();workspace?.retry?.();notify({title:"Organization created",description:`Created organization ${item.name||item.slug}.`,tone:"success",category:"WORKSPACE"});}
  catch{}
 };
 const createProject=async event=>{
  event.preventDefault();
  if(!organizationId)return;
  try{const item=await mutation.run(()=>api.createProject({...projectForm,organization_id:organizationId}));setProjectId(item.project_id);setProjectForm({slug:"",name:""});setShowProjectForm(false);await projects.reload();workspace?.retry?.();notify({title:"Project created",description:`Created project ${item.name||item.slug}.`,tone:"success",category:"WORKSPACE"});}
  catch{}
 };
 const createLab=async event=>{
  event.preventDefault();
  try{await mutation.run(()=>api.createWorkspaceLab(projectId,labForm));setLabForm({name:"",provider_id:"gns3"});await labs.reload();workspace?.retry?.();notify({title:"Lab record created",description:`Added Lab (${labForm.provider_id}). Run Discover & Verify to initialize runtime.`,tone:"success",category:"WORKSPACE"});}
  catch{}
 };
 const toggleProjectGovernance=async(proj,nextMode)=>{
  try{await mutation.run(()=>api.updateProjectGovernancePolicy(proj.project_id,{governance_mode:nextMode}));await projects.reload();workspace?.retry?.();notify({title:"Project governance updated",description:`${proj.name} is now ${nextMode}.`,tone:"success",category:"SECURITY"});}
  catch{}
 };
 const discoverLabRuntime=async item=>{
  try{const res=await mutation.run(()=>api.discoverLab(item.lab_id));await labs.reload();workspace?.retry?.();notify({title:res?.discovered?"Lab runtime verified":"Lab requires configuration",description:`${item.name} is now ${res?.lifecycle?.runtime_state||"CONFIGURING"}.`,tone:res?.discovered?"success":"warning",category:"WORKSPACE"});}
  catch{}
 };
 const openProvisionPlan=async item=>{
  if(typeof api.labProvisioningPlan!=="function")return;
  setProvisionConfirmed(false);
  setProvisionPrompt({item,loading:true,plan:null,error:""});
  try{
   const plan=await api.labProvisioningPlan(item.lab_id);
   setProvisionPrompt({item,loading:false,plan,error:""});
  }catch(exc){
   setProvisionPrompt({item,loading:false,plan:null,error:exc?.message||"Unable to build lab provisioning plan."});
  }
 };
 const confirmProvisionLab=async()=>{
  if(!provisionPrompt?.item||!provisionConfirmed||typeof api.provisionLab!=="function")return;
  try{
   await mutation.run(()=>api.provisionLab(provisionPrompt.item.lab_id,{confirmed:true}));
   await labs.reload();
   workspace?.retry?.();
   notify({title:"Lab provisioned",description:`Provisioned ${provisionPrompt.item.name} against provider.`,tone:"success",category:"WORKSPACE"});
   setProvisionPrompt(null);
  }catch(exc){
   setProvisionPrompt(cur=>cur?{...cur,error:exc?.message||"Lab provisioning failed."}:null);
  }
 };
 const addMember=async event=>{
  event.preventDefault();
  try{await mutation.run(()=>api.addWorkspaceMember(projectId,{username:memberForm.username,role_id:memberForm.role_id}));setMemberForm({username:"",role_id:"project_viewer"});await members.reload();notify({title:"Member role assigned",description:"Updated project membership.",tone:"success",category:"SECURITY"});}
  catch{}
 };
 const setMemberRole=async(item,roleId)=>{
  try{await mutation.run(()=>api.assignProjectRole(projectId,item.username,{role_id:roleId}));await members.reload();notify({title:"Project role updated",description:`Updated ${item.username} in selected Project.`,tone:"success",category:"SECURITY"});}
  catch{}
 };
 const removeMember=async username=>{
  try{await mutation.run(()=>api.removeWorkspaceMember(projectId,username));await members.reload();notify({title:"Member removed",description:`Revoked ${username} membership from Project.`,tone:"warning",category:"SECURITY"});}
  catch{}
 };
 const toggleOrganizationStatus=async(org,nextStatus,cascade=false)=>{
  try{await mutation.run(()=>api.updateOrganization(org.organization_id,{status:nextStatus,cascade}));await organizations.reload();if(organizationId===org.organization_id)await projects.reload();workspace?.retry?.();setArchivePrompt(null);notify({title:`Organization ${nextStatus==="ARCHIVED"?"archived":"reactivated"}`,description:`${org.name} is now ${nextStatus}.`,tone:nextStatus==="ARCHIVED"?"warning":"success",category:"WORKSPACE"});}
  catch{}
 };
 const toggleProjectStatus=async(proj,nextStatus,cascade=false)=>{
  try{await mutation.run(()=>api.updateProject(proj.project_id,{status:nextStatus,cascade}));await projects.reload();if(projectId===proj.project_id)await labs.reload();workspace?.retry?.();setArchivePrompt(null);notify({title:`Project ${nextStatus==="ARCHIVED"?"archived":"reactivated"}`,description:`${proj.name} is now ${nextStatus}.`,tone:nextStatus==="ARCHIVED"?"warning":"success",category:"WORKSPACE"});}
  catch{}
 };
 const toggleLabStatus=async(lab,nextStatus,cascade=false)=>{
  try{await mutation.run(()=>api.updateWorkspaceLab(lab.lab_id,{status:nextStatus,cascade}));await labs.reload();workspace?.retry?.();setArchivePrompt(null);notify({title:`Lab ${nextStatus==="ARCHIVED"?"archived":"reactivated"}`,description:`${lab.name} is now ${nextStatus}.`,tone:nextStatus==="ARCHIVED"?"warning":"success",category:"WORKSPACE"});}
  catch{}
 };
 const confirmArchiveAction=async()=>{
  if(!archivePrompt)return;
  if(archivePrompt.kind==="organization")await toggleOrganizationStatus(archivePrompt.item,"ARCHIVED",cascadeArchive);
  else if(archivePrompt.kind==="project")await toggleProjectStatus(archivePrompt.item,"ARCHIVED",cascadeArchive);
  else if(archivePrompt.kind==="lab")await toggleLabStatus(archivePrompt.item,"ARCHIVED",cascadeArchive);
 };

 if(organizations.loading&&!organizations.data)return <LoadingState variant="cards" label="Loading workspace administration…"/>;
 if(organizations.error&&!organizations.data)return <ErrorState error={organizations.error} onRetry={organizations.reload}/>;
 return <div className="page-stack">
  <div className="page-actions-row"><span className="context-caption">Hierarchical workspace ownership: Organization → Project → Labs & Access</span><span className="role-chip">{user?.role}</span></div>
  <HierarchicalSteps
   activeStep={!organizationId?"org":!projectId?"proj":"scope"}
   steps={[
    {id:"org",label:"Organization",detail:selectedOrg?`${selectedOrg.name} (${selectedOrg.status})`:"Select or create",complete:Boolean(organizationId)},
    {id:"proj",label:"Project",detail:selectedProject?`${selectedProject.name} (${selectedProject.status})`:"Select or create",complete:Boolean(projectId)},
    {id:"scope",label:"Labs & Access",detail:selectedProject?((labs.data?.items||[]).length+" labs · "+(members.data?.items||[]).length+" members"):"Awaiting Project",complete:Boolean(selectedProject)},
   ]}
  />
  {mutation.error?<InlineNotice tone="danger">{mutation.error.message}</InlineNotice>:mutation.success?<InlineNotice tone="success">Workspace changes saved.</InlineNotice>:null}
  <div className="two-column">
   <Section title="Organizations" subtitle="Top-level tenant boundary for Projects and Labs." actions={<div className="button-row">{selectedOrg&&canCreateOrg?(selectedOrg.status==="ACTIVE"?<Button size="sm" variant="ghost" disabled={mutation.loading} onClick={()=>{setCascadeArchive(false);setArchivePrompt({kind:"organization",item:selectedOrg});}}>Archive</Button>:<Button size="sm" variant="outline" disabled={mutation.loading} onClick={()=>toggleOrganizationStatus(selectedOrg,"ACTIVE")}>Reactivate</Button>):null}{canCreateOrg?<Button size="sm" variant="outline" onClick={()=>setShowOrgForm(value=>!value)}>{showOrgForm?"Cancel":"New organization"}</Button>:null}</div>}>
    <Field label="Organization"><select value={organizationId} onChange={event=>{setOrganizationId(event.target.value);setProjectId("");}}><option value="">Select organization</option>{(organizations.data?.items||[]).map(item=><option value={item.organization_id} key={item.organization_id}>{item.name} · {item.slug} · {item.status}</option>)}</select></Field>
    {selectedOrg?<div className="mt-3"><InlineNotice tone={selectedOrg.status==="ACTIVE"?"info":"warning"}>Selected: <strong>{selectedOrg.name}</strong> · <StatusBadge value={selectedOrg.status}/></InlineNotice></div>:null}
    {showOrgForm?<form className="form-grid compact mt-3" onSubmit={createOrganization}><Field label="Name" required><input value={organizationForm.name} onChange={event=>setOrganizationForm({...organizationForm,name:event.target.value})} required maxLength={120}/></Field><Field label="Slug" required><input value={organizationForm.slug} onChange={event=>setOrganizationForm({...organizationForm,slug:event.target.value})} pattern="[a-z0-9][a-z0-9-]*" required maxLength={64}/></Field><div className="form-actions"><Button type="submit" loading={mutation.loading}>Create organization</Button></div></form>:null}
    {!organizations.data?.items?.length?<EmptyState title="No organizations in scope" message="An Owner can create an organization or assign you to a Project."/>:null}
   </Section>
   <Section title="Projects" subtitle="Project membership controls access to Runs, Labs, topologies and evidence." actions={<div className="button-row">{selectedProject&&canCreateProject?(selectedProject.status==="ACTIVE"?<Button size="sm" variant="ghost" disabled={mutation.loading} onClick={()=>{setCascadeArchive(false);setArchivePrompt({kind:"project",item:selectedProject});}}>Archive</Button>:<Button size="sm" variant="outline" disabled={mutation.loading||!orgActive} title={!orgActive?"Reactivate parent Organization first":"Reactivate Project"} onClick={()=>toggleProjectStatus(selectedProject,"ACTIVE")}>Reactivate</Button>):null}{canCreateProject?<Button size="sm" variant="outline" disabled={!organizationId||!orgActive} title={!orgActive?"Select an active Organization first":"Create Project"} onClick={()=>setShowProjectForm(value=>!value)}>{showProjectForm?"Cancel":"New project"}</Button>:null}</div>}>
    <Field label="Project"><select value={projectId} onChange={event=>setProjectId(event.target.value)} disabled={!organizationId}><option value="">Select project</option>{(projects.data?.items||[]).map(item=><option value={item.project_id} key={item.project_id}>{item.name} · {item.slug} · {item.status}</option>)}</select></Field>
    {showProjectForm?<form className="form-grid compact mt-3" onSubmit={createProject}><Field label="Name" required><input value={projectForm.name} onChange={event=>setProjectForm({...projectForm,name:event.target.value})} required maxLength={120}/></Field><Field label="Slug" required><input value={projectForm.slug} onChange={event=>setProjectForm({...projectForm,slug:event.target.value})} pattern="[a-z0-9][a-z0-9-]*" required maxLength={64}/></Field><div className="form-actions"><Button type="submit" loading={mutation.loading}>Create project</Button></div></form>:null}
    {selectedProject?<div className="mt-3"><InlineNotice tone={projectActive?"info":"warning"}><div className="flex flex-wrap items-center justify-between gap-2"><span>Selected: <strong>{selectedProject.name}</strong> · {selectedProject.project_id} · <StatusBadge value={selectedProject.status}/> · Policy: <StatusBadge value={selectedProject.governance_mode||"STANDARD"}/></span>{canCreateProject?<Button size="sm" variant="outline" disabled={mutation.loading} onClick={()=>toggleProjectGovernance(selectedProject,(selectedProject.governance_mode||"STANDARD")==="CONTROLLED"?"STANDARD":"CONTROLLED")}>{(selectedProject.governance_mode||"STANDARD")==="CONTROLLED"?"Set STANDARD":"Enforce CONTROLLED"}</Button>:null}</div></InlineNotice></div>:null}
   </Section>
  </div>
  {selectedProject?<>
   {!projectActive?<InlineNotice tone="warning">This Project or its parent Organization is archived. New Labs, member assignments, topologies, and devices are blocked until reactivated.</InlineNotice>:null}
   <OperationModeBar
    activeMode={workspaceMode}
    onModeChange={setWorkspaceMode}
    label="Project workspace views"
    modes={[
     {id:"labs",label:"Labs & Providers",description:"Registered target labs",badge:(labs.data?.items||[]).length},
     {id:"members",label:"Project Membership",description:"Scoped roles & access",badge:(members.data?.items||[]).length},
    ]}
   />
   {workspaceMode==="labs"?<Section title="Labs" subtitle="Lab records identify provider targets. Saving a Lab here does not provision or mutate a GNS3 project.">
    {canManageLabs&&projectActive?<form className="filter-grid mb-3" onSubmit={createLab}><Field label="Lab name" required><input value={labForm.name} onChange={event=>setLabForm({...labForm,name:event.target.value})} required/></Field><Field label="Provider ID" required><select value={labForm.provider_id} onChange={event=>setLabForm({...labForm,provider_id:event.target.value})}>{providerOptions.map(providerId=><option key={providerId} value={providerId}>{providerId}</option>)}</select></Field><div className="filter-actions"><Button type="submit" loading={mutation.loading}>Add Lab</Button></div></form>:null}
    <DataTable rows={labs.data?.items||[]} rowKey={item=>item.lab_id} columns={[
     {key:"name",label:"Lab"},
     {key:"lab_id",label:"Lab ID",render:item=><span className="mono">{item.lab_id}</span>},
     {key:"provider_id",label:"Provider"},
     {key:"runtime_state",label:"Runtime",render:item=><div className="flex flex-col gap-0.5"><StatusBadge value={item.runtime_state||"DRAFT"}/>{item.controller_version?<span className="muted text-[11px]">v{item.controller_version}</span>:null}</div>},
     {key:"topology_version",label:"Topology revision"},
     {key:"status",label:"Status",render:item=><StatusBadge value={item.status}/>},
     ...(canManageLabs?[{key:"actions",label:"Lifecycle",render:item=><div className="flex flex-wrap gap-1.5">{item.status==="ACTIVE"?<><Button size="sm" variant="outline" disabled={mutation.loading} onClick={()=>discoverLabRuntime(item)}>Discover &amp; Verify</Button>{typeof api.labProvisioningPlan==="function"?<Button size="sm" variant="outline" disabled={mutation.loading} onClick={()=>openProvisionPlan(item)}>Provision Lab</Button>:null}<Button size="sm" variant="ghost" disabled={mutation.loading} onClick={()=>{setCascadeArchive(false);setArchivePrompt({kind:"lab",item});}}>Archive</Button></>:<Button size="sm" variant="outline" disabled={mutation.loading||!projectActive} title={!projectActive?"Parent Project and Organization must be active":"Reactivate Lab"} onClick={()=>toggleLabStatus(item,"ACTIVE")}>Reactivate</Button>}</div>}]:[]),
    ]} emptyTitle="No Labs" emptyMessage="Create a Lab record for this Project or request Lab administration access."/>
   </Section>:null}
   {workspaceMode==="members"?<Section title="Project membership" subtitle="Membership and custom Project roles are re-evaluated on every request. Users cannot modify their own role.">
    {canManageMembers&&projectActive?<form className="filter-grid mb-3" onSubmit={addMember}><Field label="Account" required><select value={memberForm.username} onChange={event=>setMemberForm({...memberForm,username:event.target.value})} required><option value="">Select account</option>{(users.data?.items||[]).filter(item=>["ACTIVE","INVITED"].includes(item.status)&&String(item.username||"").trim().toLowerCase()!==currentUsername).map(item=><option key={item.username} value={item.username}>{item.display_name||item.username} · {item.status}</option>)}</select></Field><Field label="Project role" required><select value={memberForm.role_id} onChange={event=>setMemberForm({...memberForm,role_id:event.target.value})}>{(projectRoles.data?.items||[]).map(item=><option key={item.role_id} value={item.role_id}>{item.name}{item.is_system?" · built-in":""}</option>)}</select></Field><div className="filter-actions"><Button type="submit" loading={mutation.loading}>Add member</Button></div></form>:null}
    <DataTable rows={members.data?.items||[]} rowKey={item=>item.username} columns={[
     {key:"username",label:"Account",render:item=><div className="flex items-center gap-2"><strong>{item.username}</strong>{String(item.username||"").trim().toLowerCase()===currentUsername?<span className="rbac-self-badge"><Lock size={10}/>Self · protected</span>:null}</div>},
     {key:"role",label:"Base role",render:item=><StatusBadge value={item.role}/>},
     {key:"role_id",label:"Effective Project role",render:item=>{
      const isSelf=String(item.username||"").trim().toLowerCase()===currentUsername;
      return canManageMembers?<select aria-label={"Role for "+item.username} value={item.role_id||"project_viewer"} disabled={isSelf||mutation.loading||!projectActive} title={isSelf?"Users cannot modify their own Project role":"Change Project role"} onChange={event=>setMemberRole(item,event.target.value)}>{(projectRoles.data?.items||[]).map(role=><option key={role.role_id} value={role.role_id}>{role.name}</option>)}</select>:(item.role_id||item.role);
     }},
     {key:"created_by",label:"Assigned by"},
     {key:"created_at",label:"Assigned at",render:item=>formatDate(item.created_at)},
     {key:"actions",label:"Actions",render:item=>{
      const isSelf=String(item.username||"").trim().toLowerCase()===currentUsername;
      return canManageMembers?<Button size="sm" variant="ghost" disabled={mutation.loading||isSelf} title={isSelf?"Users cannot revoke their own membership":"Revoke membership"} onClick={()=>removeMember(item.username)}>Revoke</Button>:"—";
     }},
    ]} emptyTitle="No members" emptyMessage="No users are assigned to this Project."/>
   </Section>:null}
  </>:null}
  <ConfirmDialog open={Boolean(archivePrompt)} danger title={"Archive "+(archivePrompt?.kind||"resource")+" "+(archivePrompt?.item?.name||"")+"?"} message={<div className="stack"><span>Archiving stops new operations in this scope while preserving audit history.</span><label className="confirm-operation"><input type="checkbox" checked={cascadeArchive} onChange={event=>setCascadeArchive(event.target.checked)}/><span>Also archive active child resources cleanly in one atomic transaction (cascade).</span></label></div>} confirmLabel="Archive" loading={mutation.loading} onCancel={()=>setArchivePrompt(null)} onConfirm={confirmArchiveAction}/>
  <ConfirmDialog
   open={Boolean(provisionPrompt)}
   title={"Provision Lab · "+(provisionPrompt?.item?.name||"")}
   confirmLabel="Confirm & Provision"
   loading={mutation.loading}
   onCancel={()=>setProvisionPrompt(null)}
   onConfirm={()=>{if(provisionConfirmed)confirmProvisionLab();}}
   message={
    <div className="stack">
     {provisionPrompt?.loading?<LoadingState label="Inspecting provider provisioning plan…"/>:null}
     {provisionPrompt?.error?<InlineNotice tone="danger">{provisionPrompt.error}</InlineNotice>:null}
     {provisionPrompt?.plan?<>
      <InlineNotice tone={provisionPrompt.plan.ready?"success":"info"}>
       Provider: <strong>{provisionPrompt.plan.provider_id||provisionPrompt.item?.provider_id}</strong> · Ready: <strong>{provisionPrompt.plan.ready?"Yes":"Actions required"}</strong>
      </InlineNotice>
      {(provisionPrompt.plan.missing_nodes||[]).length?<p className="text-xs muted">Missing/staged nodes: {provisionPrompt.plan.missing_nodes.join(", ")}</p>:null}
      <pre className="nr-code-block">{JSON.stringify(provisionPrompt.plan.actions||provisionPrompt.plan.nodes||provisionPrompt.plan,null,2)}</pre>
      <label className="confirm-operation"><input type="checkbox" checked={provisionConfirmed} onChange={event=>setProvisionConfirmed(event.target.checked)}/><span>I have reviewed the read-only provisioning plan and authorize creating missing provider resources.</span></label>
     </>:null}
    </div>
   }
  />
 </div>;
}

function UserActions({item,roles,isSelf,onAssign,onStatus,onReset,onRevoke,loading}){
 const [roleId,setRoleId]=useState(item.global_role_id||"global_viewer");
 useEffect(()=>{setRoleId(item.global_role_id||"global_viewer");},[item.global_role_id]);
 if(isSelf){
  return <span className="rbac-self-badge" title="Signed-in account cannot modify its own role or status"><Lock size={11}/>Current account · self-edit locked</span>;
 }
 return <div className="admin-row-actions">
  <select aria-label={"Global role for "+item.username} value={roleId} onChange={event=>setRoleId(event.target.value)}>{roles.map(role=><option value={role.role_id} key={role.role_id}>{role.name}</option>)}</select>
  <Button size="sm" variant="outline" disabled={loading||roleId===item.global_role_id} onClick={()=>onAssign(item.username,roleId)}>Apply role</Button>
  <DropdownMenu>
   <DropdownMenuTrigger asChild>
    <Button size="sm" variant="ghost" aria-label={"More actions for "+item.username} disabled={loading}><MoreHorizontal size={15}/></Button>
   </DropdownMenuTrigger>
   <DropdownMenuContent align="end">
    <DropdownMenuLabel>{item.username}</DropdownMenuLabel>
    <DropdownMenuSeparator/>
    {item.status==="ACTIVE"?<DropdownMenuItem onSelect={()=>onReset(item.username)}><KeyRound size={14}/>Reset password</DropdownMenuItem>:null}
    <DropdownMenuItem onSelect={()=>onRevoke(item.username)}><ShieldCheck size={14}/>Revoke sessions</DropdownMenuItem>
    {item.status==="ACTIVE"?<DropdownMenuItem variant="destructive" onSelect={()=>onStatus(item.username,"SUSPENDED")}>Suspend account</DropdownMenuItem>:item.status==="SUSPENDED"?<DropdownMenuItem onSelect={()=>onStatus(item.username,"ACTIVE")}>Reactivate account</DropdownMenuItem>:null}
   </DropdownMenuContent>
  </DropdownMenu>
 </div>;
}

export function AdministrationPage({user}){
 const canReadUsers=canPerform(user,"users.read");
 const canManageUsers=canPerform(user,"users.manage");
 const canReadRoles=canPerform(user,"roles.read")&&canPerform(user,"permissions.read");
 const canManageRoles=canPerform(user,"roles.manage");
 const canReadAudit=canPerform(user,"audit.read");
 const currentUsername=String(user?.username||"").trim().toLowerCase();
 const {notify}=useNotifications();
 const actorPermissions=useMemo(()=>new Set(Array.isArray(user?.permissions)?user.permissions:[]),[user?.permissions]);
 const users=useAsyncLoader(()=>canReadUsers?api.identityUsers():Promise.resolve({items:[]}),[canReadUsers],{enabled:canReadUsers,queryKey:"admin-users"});
 const roles=useAsyncLoader(()=>canReadRoles?api.identityRoles():Promise.resolve({items:[]}),[canReadRoles],{enabled:canReadRoles,queryKey:"admin-roles"});
 const permissions=useAsyncLoader(()=>canReadRoles?api.identityPermissions():Promise.resolve({items:[]}),[canReadRoles],{enabled:canReadRoles,queryKey:"admin-permissions"});
 const audit=useAsyncLoader(()=>canReadAudit?api.identityAudit({limit:100}):Promise.resolve({items:[]}),[canReadAudit],{enabled:canReadAudit,queryKey:"admin-audit"});
 const securityPosture=useAsyncLoader(()=>canReadAudit?api.securityPosture():Promise.resolve(null),[canReadAudit],{enabled:canReadAudit,queryKey:"admin-security-posture"});
 const mutation=useMutation();
 const [mode,setMode]=useState(canReadUsers?"accounts":canReadRoles?"rbac":"posture");
 const [invite,setInvite]=useState({username:"",email:"",display_name:"",global_role_id:"global_viewer"});
 const [newRole,setNewRole]=useState({name:"",scope_type:"PROJECT",description:""});
 const [roleId,setRoleId]=useState("");
 const [permissionCodes,setPermissionCodes]=useState([]);
 const [permFilter,setPermFilter]=useState("");
 const [accountStatusFilter,setAccountStatusFilter]=useState("ALL");
 const [confirmDeleteRole,setConfirmDeleteRole]=useState(false);
 const [issuedToken,setIssuedToken]=useState(null);
 const [lastAction,setLastAction]=useState("");
 const globalRoles=useMemo(()=>(roles.data?.items||[]).filter(item=>item.scope_type==="GLOBAL"),[roles.data]);
 const selectedRole=(roles.data?.items||[]).find(item=>item.role_id===roleId)||null;
 const currentUserRecord=(users.data?.items||[]).find(item=>String(item.username||"").trim().toLowerCase()===currentUsername)||null;
 const isEditingSelfRole=Boolean(selectedRole&&currentUserRecord&&currentUserRecord.global_role_id===selectedRole.role_id);
 useEffect(()=>{setPermissionCodes(selectedRole?.permissions||[]);},[roleId,roles.data]);

 const permissionsByResource=useMemo(()=>{
  const term=permFilter.trim().toLowerCase();
  const grouped={};
  for(const item of permissions.data?.items||[]){
   if(term&&![item.code,item.resource,item.description].some(v=>String(v||"").toLowerCase().includes(term)))continue;
   const key=item.resource||"general";
   if(!grouped[key])grouped[key]=[];
   grouped[key].push(item);
  }
  return Object.entries(grouped).sort((a,b)=>a[0].localeCompare(b[0]));
 },[permissions.data,permFilter]);

 const inviteUser=async event=>{
  event.preventDefault();
  try{const result=await mutation.run(()=>api.inviteIdentityUser(invite));setIssuedToken({title:"Invitation token for "+result.user.username,token:result.invitation_token});setInvite({username:"",email:"",display_name:"",global_role_id:"global_viewer"});notify({title:"User invitation issued",description:`Invitation created for ${result.user.username}.`,tone:"success",category:"SECURITY"});await users.reload();await audit.reload();}
  catch{}
 };
 const assignRole=async(username,id)=>{
  try{await mutation.run(()=>api.assignGlobalRole(username,{role_id:id}));setLastAction("Global role updated for "+username);notify({title:"Global role updated",description:`Updated global role for ${username}.`,tone:"success",category:"SECURITY"});await users.reload();await audit.reload();}
  catch{}
 };
 const changeStatus=async(username,status)=>{
  try{await mutation.run(()=>api.updateIdentityUser(username,{status}));setLastAction("Account "+username+" is now "+status+".");notify({title:"Account status updated",description:`Account ${username} is now ${status}.`,tone:status==="SUSPENDED"?"warning":"success",category:"SECURITY"});await users.reload();await audit.reload();}
  catch{}
 };
 const resetPassword=async username=>{
  try{const result=await mutation.run(()=>api.resetIdentityPassword(username));setIssuedToken({title:"Password reset token for "+username,token:result.reset_token});notify({title:"Password reset issued",description:`One-time reset token generated for ${username}.`,tone:"warning",category:"SECURITY"});await audit.reload();}
  catch{}
 };
 const revokeSessions=async username=>{
  try{const result=await mutation.run(()=>api.revokeIdentitySessions(username));setLastAction(result.revoked_sessions+" session(s) revoked for "+username+".");notify({title:"Sessions revoked",description:`${result.revoked_sessions} session(s) revoked for ${username}.`,tone:"warning",category:"SECURITY"});await audit.reload();}
  catch{}
 };
 const createRole=async event=>{
  event.preventDefault();
  try{const result=await mutation.run(()=>api.createIdentityRole(newRole));setRoleId(result.role_id);setNewRole({name:"",scope_type:"PROJECT",description:""});notify({title:"Custom role created",description:`Created role ${result.name||result.role_id}.`,tone:"success",category:"SECURITY"});await roles.reload();await audit.reload();}
  catch{}
 };
 const savePermissions=async()=>{
  if(!selectedRole)return;
  try{await mutation.run(()=>api.setRolePermissions(selectedRole.role_id,{permissions:permissionCodes}));setLastAction("Permissions updated for "+selectedRole.name+".");notify({title:"Role permissions updated",description:`Saved permissions for ${selectedRole.name}.`,tone:"success",category:"SECURITY"});await roles.reload();await audit.reload();}
  catch{}
 };
 const executeDeleteRole=async()=>{
  if(!selectedRole||selectedRole.is_system)return;
  try{await mutation.run(()=>api.deleteIdentityRole(selectedRole.role_id));setConfirmDeleteRole(false);setRoleId("");setLastAction("Role deleted.");notify({title:"Role deleted",description:`Removed custom role ${selectedRole.name}.`,tone:"warning",category:"SECURITY"});await roles.reload();await audit.reload();}
  catch{setConfirmDeleteRole(false);}
 };
 const recordAuditCheckpoint=async()=>{
  try{const checkpoint=await mutation.run(()=>api.createSecurityAuditCheckpoint());setLastAction("Cryptographic audit checkpoint recorded: "+checkpoint.checkpoint_id);notify({title:"Audit checkpoint recorded",description:`Sealed ledger checkpoint ${checkpoint.checkpoint_id}.`,tone:"success",category:"SECURITY"});await securityPosture.reload();}
  catch{}
 };
 if(canReadUsers&&users.loading&&!users.data)return <LoadingState variant="cards" label="Loading account administration…"/>;
 const modes=[
  ...(canReadUsers?[{id:"accounts",label:"Accounts & Invitations",description:"Directory & lifecycle",icon:Users,badge:(users.data?.items||[]).length}]:[]),
  ...(canReadRoles?[{id:"rbac",label:"RBAC & Permissions",description:"Scoped role matrix",icon:KeyRound,badge:(roles.data?.items||[]).length}]:[]),
  ...(canReadAudit?[{id:"posture",label:"Posture & Audit",description:"Checkpoints & ledger",icon:ShieldCheck,badge:(audit.data?.items||[]).length}]:[]),
 ];
 return <div className="page-stack">
  <div className="page-actions-row"><span className="context-caption">Persistent accounts · scoped roles · self-modification protected</span><span className="role-chip">{user?.role}</span></div>
  <OperationModeBar activeMode={mode} onModeChange={setMode} label="Administration modes" modes={modes}/>
  {!modes.length?<InlineNotice tone="info">Additional permission grants (`users.read`, `roles.read` + `permissions.read`, or `audit.read`) are required to inspect administration panels.</InlineNotice>:null}
  {mutation.error?<InlineNotice tone="danger">{mutation.error.message}</InlineNotice>:lastAction?<InlineNotice tone="success">{lastAction}</InlineNotice>:mutation.success?<InlineNotice tone="success">Administrative change saved.</InlineNotice>:null}
  <TokenNotice {...(issuedToken||{})} onDismiss={()=>setIssuedToken(null)}/>

  {mode==="accounts"&&canReadUsers?<>
   {canManageUsers?<Section title="Invite a user" subtitle="Invitation tokens expire after 24 hours and are returned once for secure manual delivery.">
    <form className="form-grid" onSubmit={inviteUser}>
     <Field label="Username" required><input value={invite.username} onChange={event=>setInvite({...invite,username:event.target.value})} minLength={2} maxLength={64} pattern="[A-Za-z0-9][A-Za-z0-9._-]+" required/></Field>
     <Field label="Display name" required><input value={invite.display_name} onChange={event=>setInvite({...invite,display_name:event.target.value})} maxLength={120} required/></Field>
     <Field label="Email"><input type="email" value={invite.email} onChange={event=>setInvite({...invite,email:event.target.value})}/></Field>
     <Field label="Global role" required><select value={invite.global_role_id} onChange={event=>setInvite({...invite,global_role_id:event.target.value})}>{globalRoles.map(role=><option key={role.role_id} value={role.role_id}>{role.name}</option>)}</select></Field>
     <div className="form-actions"><Button type="submit" loading={mutation.loading}><UserPlus size={14}/>Create invitation</Button></div>
    </form>
   </Section>:null}
   <Section title="Accounts" subtitle={(users.data?.items||[]).length+" persisted account(s) · password hashes and token hashes are never returned"} actions={<div className="topology-palette-pills" role="group" aria-label="Account status filter">{["ALL","ACTIVE","INVITED","SUSPENDED","DEACTIVATED"].map(status=><button key={status} type="button" className={"topology-palette-pill"+(accountStatusFilter===status?" is-active":"")} aria-pressed={accountStatusFilter===status} onClick={()=>setAccountStatusFilter(status)}>{status==="ALL"?"All":status}</button>)}</div>}>
    <DataTable rows={(users.data?.items||[]).filter(item=>accountStatusFilter==="ALL"||item.status===accountStatusFilter)} rowKey={item=>item.username} columns={[
     {key:"username",label:"Account",render:item=><><strong>{item.display_name||item.username}</strong><div className="muted mono">{item.username}</div></>},
     {key:"email",label:"Email"},
     {key:"global_role",label:"Global role",render:item=><StatusBadge value={item.global_role||"UNASSIGNED"}/>},
     {key:"status",label:"Status",render:item=><StatusBadge value={item.status}/>},
     {key:"created_at",label:"Created",render:item=>formatDate(item.created_at)},
     {key:"actions",label:"Administration",render:item=>canManageUsers?<UserActions item={item} roles={globalRoles} isSelf={String(item.username||"").trim().toLowerCase()===currentUsername} loading={mutation.loading} onAssign={assignRole} onStatus={changeStatus} onReset={resetPassword} onRevoke={revokeSessions}/>:item.status},
    ]} emptyTitle="No persistent accounts" emptyMessage="Invite a user to create a database-backed identity."/>
   </Section>
  </>:null}

  {mode==="rbac"&&canReadRoles?<Section title="Roles and permission registry" subtitle="Built-in roles are read-only. Create a custom Global or Project role, then grant only permissions within your own authority.">
   <div className="filter-grid">
    <Field label="Role"><select value={roleId} onChange={event=>setRoleId(event.target.value)}><option value="">Select role</option>{(roles.data?.items||[]).map(role=><option key={role.role_id} value={role.role_id}>{role.scope_type} · {role.name}{role.is_system?" · built-in":""}</option>)}</select></Field>
    <Field label="Filter permissions"><input value={permFilter} onChange={event=>setPermFilter(event.target.value)} placeholder="Search resource or permission code…"/></Field>
   </div>
   {canManageRoles?<form className="form-grid compact mt-3" onSubmit={createRole}>
    <Field label="New role name" required><input value={newRole.name} onChange={event=>setNewRole({...newRole,name:event.target.value})} minLength={2} maxLength={48} required/></Field>
    <Field label="Scope"><select value={newRole.scope_type} onChange={event=>setNewRole({...newRole,scope_type:event.target.value})}><option>PROJECT</option><option>GLOBAL</option></select></Field>
    <Field label="Description"><input value={newRole.description} onChange={event=>setNewRole({...newRole,description:event.target.value})} maxLength={240}/></Field>
    <div className="form-actions"><Button type="submit" variant="outline" loading={mutation.loading}>Create custom role</Button></div>
   </form>:null}
   {selectedRole?<div className="role-editor">
    <div className="role-editor-heading"><div><strong>{selectedRole.name}</strong><p>{selectedRole.description||"No description"} · {selectedRole.scope_type} scope</p></div><div className="button-row">{isEditingSelfRole?<span className="rbac-self-badge"><Lock size={10}/>Assigned to self · locked</span>:null}<StatusBadge value={selectedRole.is_system?"BUILT_IN":"CUSTOM"}/></div></div>
    <div className="rbac-resource-groups">
     {permissionsByResource.map(([resource,items])=><div className="rbac-resource-group" key={resource}>
      <div className="rbac-resource-header">
       <strong>{resource}</strong>
       <span className="muted">{items.filter(p=>permissionCodes.includes(p.code)).length} / {items.length} granted</span>
      </div>
      <div className="permission-grid">
       {items.map(item=>{
        const withinAuthority=Array.isArray(user?.permissions)?actorPermissions.has(item.code):canPerform(user,item.code);
        const disabled=!canManageRoles||selectedRole.is_system||isEditingSelfRole||!withinAuthority;
        return <label className="permission-option" key={item.code} title={!withinAuthority?"Exceeds your Global authority":""}>
         <input type="checkbox" checked={permissionCodes.includes(item.code)} disabled={disabled} onChange={event=>setPermissionCodes(current=>event.target.checked?[...current,item.code]:current.filter(code=>code!==item.code))}/>
         <span><strong>{item.code}</strong><small>{item.description}</small></span>
        </label>;
       })}
      </div>
     </div>)}
    </div>
    {canManageRoles&&!selectedRole.is_system&&!isEditingSelfRole?<div className="button-row"><Button loading={mutation.loading} onClick={savePermissions}>Save permissions</Button><Button variant="danger" loading={mutation.loading} onClick={()=>setConfirmDeleteRole(true)}>Delete role</Button></div>:<InlineNotice>{isEditingSelfRole?"You cannot modify permissions on a role assigned to your own account.":"Built-in permission sets are immutable. Create a custom role to change grants."}</InlineNotice>}
   </div>:<EmptyState title="Select a role" message="Choose an existing role or create a custom role to inspect its grouped permission matrix."/>}
   <ConfirmDialog open={confirmDeleteRole} danger title={"Delete custom role "+(selectedRole?.name||"")+"?"} message="This role must have zero active user or project assignments before deletion." confirmLabel="Delete role" loading={mutation.loading} onCancel={()=>setConfirmDeleteRole(false)} onConfirm={executeDeleteRole}/>
  </Section>:null}

  {mode==="posture"&&canReadAudit?<>
   <Section title="Security posture and audit integrity" subtitle="Live security headers, session policy, Vault status, persistent rate limiting and cryptographic audit-chain verification." actions={canManageUsers?<Button size="sm" variant="outline" loading={mutation.loading} onClick={recordAuditCheckpoint}>Seal audit checkpoint</Button>:null} {...nonSelectableChromeProps}>
    {securityPosture.loading&&!securityPosture.data?<LoadingState label="Checking runtime security posture…"/>:null}
    {securityPosture.error?<InlineNotice tone="danger">{securityPosture.error.message}</InlineNotice>:null}
    {securityPosture.data?<>
     <div className="row-between"><strong>Overall security posture</strong><StatusBadge value={securityPosture.data.overall_status}/></div>
     <DataTable caption="Security posture checks" rows={securityPosture.data.checks||[]} rowKey={item=>item.check_id} columns={[
      {key:"check_id",label:"Control",render:item=><span className="mono">{item.check_id}</span>},
      {key:"status",label:"Status",render:item=><StatusBadge value={item.status}/>},
      {key:"summary",label:"Details"},
     ]} emptyTitle="No checks" emptyMessage="Security posture checks are unavailable."/>
    </>:null}
   </Section>
   <Section title="Audit history" subtitle="Recent append-only identity and workspace administration events.">
    <DataTable rows={audit.data?.items||[]} rowKey={item=>item.audit_id} columns={[
     {key:"occurred_at",label:"When",render:item=>formatDate(item.occurred_at)},
     {key:"actor_username",label:"Actor"},
     {key:"action",label:"Action",render:item=><StatusBadge value={item.action}/>},
     {key:"resource_type",label:"Resource"},
     {key:"resource_id",label:"Resource ID",render:item=><span className="mono">{item.resource_id}</span>},
     {key:"details",label:"Details",render:item=><code className="audit-details">{JSON.stringify(item.details||{})}</code>},
    ]} emptyTitle="No audit events" emptyMessage="Identity and workspace changes will appear here."/>
   </Section>
  </>:null}
 </div>;
}

export function AccountAccessPage({mode="activate"}){
 const [token,setToken]=useState("");
 const [password,setPassword]=useState("");
 const [confirmPassword,setConfirmPassword]=useState("");
 const [complete,setComplete]=useState(false);
 const mutation=useMutation();
 const isReset=mode==="reset";
 const submit=async event=>{
  event.preventDefault();
  if(password!==confirmPassword)return;
  try{
   if(isReset)await mutation.run(()=>api.completePasswordReset({token,password}));
   else await mutation.run(()=>api.acceptInvitation({token,password}));
   setComplete(true);
  }catch{}
 };
 return <div className="connection-shell"><section className="connection-panel" aria-labelledby="account-access-heading">
  <div className="brand"><NetRegressLogo size={34}/><span className="brand-wordmark"><strong>NetRegress</strong><small>LOCAL ACCOUNT SECURITY</small></span></div>
  <h1 id="account-access-heading">{isReset?"Set a new password":"Activate your account"}</h1>
  <p>{isReset?"Use the one-time password-reset token supplied by your workspace Owner.":"Use the invitation token supplied by your workspace Owner to activate this local account."}</p>
  {mutation.error?<InlineNotice tone="danger">{mutation.error.message}</InlineNotice>:null}
  {complete?<InlineNotice tone="success">Your account is active. You can now sign in with your new password.</InlineNotice>:<form className="form-grid" onSubmit={submit}>
   <Field label={isReset?"Password reset token":"Invitation token"} required><input value={token} onChange={event=>setToken(event.target.value.trim())} autoComplete="off" required/></Field>
   <Field label="New password" hint="Use at least 12 characters." required><input type="password" value={password} onChange={event=>setPassword(event.target.value)} autoComplete="new-password" minLength={12} maxLength={1024} required {...restrictedClipboardProps()}/></Field>
   <Field label="Confirm password" required><input type="password" value={confirmPassword} onChange={event=>setConfirmPassword(event.target.value)} autoComplete="new-password" minLength={12} maxLength={1024} required {...restrictedClipboardProps({allowPaste:false})}/></Field>
   {password&&confirmPassword&&password!==confirmPassword?<InlineNotice tone="danger">The passwords do not match.</InlineNotice>:null}
   <div className="form-actions"><Button type="submit" loading={mutation.loading} disabled={!token||password.length<12||password!==confirmPassword}>{isReset?"Reset password":"Activate account"}</Button><a className="text-link" href="/">Back to sign in</a></div>
  </form>}
 </section></div>;
}
