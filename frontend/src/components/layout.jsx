import React from "react";
import {useAsyncLoader} from "@/hooks";
import {api} from "@/api";
import {GlobalSearch} from "@/components/global-search";
import {
 Activity,BarChart3,BookOpen,ChevronDown,ClipboardList,Compass,FileArchive,Workflow,RefreshCw,
 FileCheck2,GitCompare,LayoutDashboard,LogOut,SlidersHorizontal,Wifi,ShieldCheck,Users,KeyRound,Settings2,Router,
} from "lucide-react";
import {NetRegressLogo} from "@/components/brand-logo";
import {NotificationBellDrawer} from "@/components/notifications";
import {FirstRunTourDialog,HelpDrawerButton} from "@/components/help-drawer";
import {navigate} from "@/router";
import {canAccessRoute,canExecute,canPerform} from "@/permissions";
import {DropdownMenu,DropdownMenuContent,DropdownMenuItem,DropdownMenuLabel,DropdownMenuSeparator,DropdownMenuTrigger} from "@/components/ui/dropdown-menu";
import {TooltipProvider} from "@/components/ui/tooltip";
import {
 Sidebar,SidebarContent,SidebarFooter,SidebarGroup,SidebarGroupLabel,
 SidebarHeader,SidebarInset,SidebarMenu,SidebarMenuButton,SidebarMenuItem,
 SidebarProvider,SidebarTrigger,
} from "@/components/ui/sidebar";
import {Button,ScopeChip} from "@/components/ui";
import {ThemeToggle} from "@/components/theme-toggle";
import {WorkspaceProvider,useWorkspace} from "@/components/workspace-context";

const GLOBAL_ROUTES=new Set(["administration","readiness","getting-started","docs","workspace","audit"]);
const DOMAIN_NAV_HIGHLIGHTS={
 wifi:new Set(["topologies","devices","telemetry"]),
 network:new Set(["topologies","network-intent","configuration"]),
 security:new Set(["drift","audit","operations","changes"]),
 infrastructure:new Set(["pipelines","infrastructure","lab-health"]),
};

const navGroups=[
 {title:"Operate",items:[
  ["dashboard","/","Overview",LayoutDashboard],
  ["topologies","/topologies","Topology studio",Workflow],
  ["devices","/devices","Device inventory",Router],
  ["configuration","/configuration","Configuration profiles",Settings2],
  ["credentials","/credentials","Credentials",KeyRound],
  ["workspace","/workspace","Projects & labs",LayoutDashboard],
  ["readiness","/readiness","System readiness",ShieldCheck],
 ]},
 {title:"Validate",items:[
  ["changes","/changes","Changes",FileCheck2],
  ["runs","/runs","Validation runs",ClipboardList],
  ["pipelines","/pipelines","Pipelines",Workflow],
  ["infrastructure","/infrastructure","Infrastructure",Workflow],
  ["regressions","/regressions","Regression analysis",GitCompare],
  ["performance","/performance","Performance",BarChart3],
 ]},
 {title:"Observe",items:[
  ["drift","/drift","Drift",ShieldCheck],
  ["audit","/audit","Audit log",ClipboardList],
  ["network-intent","/network-intent","Network intent",Workflow],
  ["telemetry","/telemetry","WiFi telemetry",Wifi],
  ["lab-health","/lab-health","Lab health",Activity],
  ["artifacts","/artifacts","Evidence library",FileArchive],
 ]},
 {title:"Govern",items:[
  ["knowledge","/knowledge","Knowledge vault",BookOpen],
  ["baselines","/baselines","Baselines",FileCheck2],
  ["operations","/operations","Operations & flags",SlidersHorizontal],
  ["administration","/administration","Users & roles",Users],
 ]},
 {title:"Help",items:[
  ["getting-started","/getting-started","Getting started",Compass],
  ["docs","/docs","Engineering docs",BookOpen],
 ]},
];
const pageMeta={
 dashboard:{section:"Workspace",title:"Workspace overview",description:"Inspect lab readiness, validation activity and evidence from one local workspace."},
 workspace:{section:"Workspace",title:"Projects and labs",description:"Administer organizations, Projects, target Labs and Project membership."},
 runs:{section:"Lab execution",title:"Validation runs",description:"Launch approved validation work and inspect persisted execution outcomes."},
 run:{section:"Lab execution",title:"Run detail",description:"Execution state, evidence, telemetry and effective configuration."},
 test:{section:"Lab execution",title:"Test detail",description:"Test contract, measurements and evidence semantics."},
 artifacts:{section:"Lab execution",title:"Evidence library",description:"Browse integrity-verified artifacts registered by the local Runner."},
 readiness:{section:"Lab execution",title:"System readiness",description:"Inspect local runtime and lab checks before starting validation work."},
 regressions:{section:"Quality",title:"Regression analysis",description:"Compare persisted Runs and understand the evidence behind each classification."},
 performance:{section:"Quality",title:"Performance",description:"Track valid measurements over time without mixing metrics or units."},
 telemetry:{section:"Quality",title:"WiFi telemetry",description:"Explore environment-aware network observations from persisted evidence."},
 "lab-health":{section:"Quality",title:"Lab health",description:"Inspect read-only snapshots of the execution environment."},
 administration:{section:"Administration",title:"Users and roles",description:"Administer local accounts, scoped roles, permissions and audit history."},
 credentials:{section:"Configuration",title:"Credential vault",description:"Store device credentials outside the database, verify SSH access, rotate secrets and revoke access."},
 configuration:{section:"Configuration",title:"Configuration profiles",description:"Manage typed schemas, versioned profiles, published revisions, assignments and effective configuration previews."},
 devices:{section:"Configuration",title:"Device inventory",description:"Manage Project/Lab-scoped network devices and link each device to an OS-vault credential reference."},
 topologies:{section:"Configuration",title:"Topology studio",description:"Design versioned network topologies with logical nodes, adapters, ports and links before any explicit provider apply."},
 "network-intent":{section:"Configuration",title:"Network intent",description:"Author versioned vendor-neutral network intent, validate target capabilities and publish intent bound to an immutable topology revision."},
 pipelines:{section:"Operations",title:"Pipelines",description:"Create versioned Project/Lab workflows, queue approved operations, monitor execution and review recovery."},
 infrastructure:{section:"Operations",title:"Infrastructure",description:"Provision approved Lab-scoped infrastructure with isolated OpenTofu state, reviewed plans and reconciliation."},
 baselines:{section:"Govern",title:"Baselines",description:"Promote trusted Run evidence into reusable validation baselines."},
 operations:{section:"Govern",title:"Operations & feature flags",description:"Perform authorized firmware actions, manage feature flags, and monitor external integrations."},
 changes:{section:"Validate",title:"Change requests",description:"Manage closed-loop ChangeRequests connecting topology/firmware changes, regression runs, and approvals."},
 change:{section:"Validate",title:"Change request detail",description:"Inspect traceability timeline, regression gate status, firmware compatibility, and approvals."},
 drift:{section:"Observe",title:"Drift monitoring",description:"Review configuration and observation drift classified across Cosmetic, Functional, and Security severity."},
 "drift-detail":{section:"Observe",title:"Drift detail",description:"Compare expected vs. observed fields, resolve or escalate security drift, and trace auto-resolution."},
 knowledge:{section:"Govern",title:"Knowledge vault",description:"Project-scoped Architecture Decision Records (ADRs), topology docs, and operational runbooks."},
 "knowledge-doc":{section:"Govern",title:"Knowledge document",description:"Immutable versioned documentation and ADR review history."},
 audit:{section:"Observe",title:"Audit log",description:"Query tamper-evident immutable audit events, verify SHA-256 chain integrity, and export compliance trails."},
 "getting-started":{section:"Help",title:"Getting started",description:"Interactive onboarding checklist, live workspace verification, and role playbooks."},
 docs:{section:"Help",title:"Engineering manual",description:"Production architecture specifications, deployment runbooks, native codecs, and troubleshooting."},
 "not-found":{section:"Navigation",title:"Page not found",description:"The requested URL does not match a NetRegress workspace route."},
};
function Brand(){
 return <a href="/" className="brand" onClick={event=>{event.preventDefault();navigate("/");}}>
  <NetRegressLogo size={32}/>
  <span className="brand-wordmark"><strong>NetRegress</strong><small>NETWORK LAB PLATFORM</small></span>
 </a>;
}
function UserMenu({user,onLogout}){
 const initials=String(user?.username||"owner").slice(0,2).toUpperCase();
 return <DropdownMenu>
  <DropdownMenuTrigger asChild><button className="profile-trigger" aria-label="Open account menu">
   <span className="user-avatar">{initials}</span>
   <span className="profile-copy"><strong>{user.username}</strong><small>{user.role}</small></span>
   <ChevronDown size={15} aria-hidden="true"/>
  </button></DropdownMenuTrigger>
  <DropdownMenuContent align="end" className="profile-menu">
   <DropdownMenuLabel><span className="profile-menu-label">Signed in as</span><strong>{user.username}</strong><small>{user.role} · Local workspace</small></DropdownMenuLabel>
   <DropdownMenuSeparator/>
   <DropdownMenuItem onSelect={onLogout} variant="destructive"><LogOut size={15}/>Sign out</DropdownMenuItem>
  </DropdownMenuContent>
 </DropdownMenu>;
}
function ProviderConnectivityIndicator({workspace,user}){
 const lab=workspace.selectedLab;
 const canRead=canPerform(user,"topology.read");
 const providerId=String(canRead?lab?.provider_id||"": "").trim().toLowerCase();
 const binding=useAsyncLoader(
  ()=>api.topologyProviderBinding(lab.lab_id),
  [lab?.lab_id,providerId],
  {enabled:Boolean(lab?.lab_id&&providerId==="gns3"&&canRead),queryKey:"shell-provider-binding",staleTime:30000},
 );
 let label="Provider · select Lab";
 let detail="Choose a Lab to inspect its provider binding.";
 if(lab&&!canRead){
  label="Provider · restricted";
  detail="Provider details require topology read permission.";
 }else if(lab&&!providerId){
  label="Provider · not assigned";
  detail="No provider is assigned to the selected Lab.";
 }else if(providerId==="gns3"){
  if(binding.loading&&!binding.data){label="GNS3 · loading binding";detail="Reading saved binding metadata only.";}
  else if(binding.error){label="GNS3 · binding unavailable";detail="Saved binding metadata could not be read; connectivity is not verified.";}
  else if(binding.data?.binding){label="GNS3 · bound · health unknown";detail="A saved binding is configuration metadata, not a live controller health check.";}
  else{label="GNS3 · not bound";detail="No active GNS3 binding is saved for this Lab.";}
 }else if(lab){
  label=providerId.toUpperCase()+" · health unknown";
  detail="This shell does not infer connectivity for the selected provider.";
 }
 return <span className="provider-connectivity" role="status" aria-label={label} title={detail}>
  <span className="provider-connectivity-indicator" aria-hidden="true"/>
  <span>{label}</span>
 </span>;
}

function AppShellContent({user,routeName,onLogout,children}){
 const [tourOpen,setTourOpen]=React.useState(false);
 const meta=pageMeta[routeName]||{section:"Workspace",title:"Runner",description:"NetRegress standalone validation operations."};
 const workspace=useWorkspace();
 const visibleGroups=navGroups.map(group=>({
  ...group,
  items:group.items.filter(([key])=>canAccessRoute(user,key)),
 })).filter(group=>group.items.length);
 const searchItems=visibleGroups.flatMap(group=>group.items.map(([key,href,label])=>({key,href,label,group:group.title})));
 const activeKey=routeName==="run"||routeName==="test"?"runs":routeName==="change"?"changes":routeName==="drift-detail"?"drift":routeName==="knowledge-doc"?"knowledge":routeName;
 const domainHighlightSet=DOMAIN_NAV_HIGHLIGHTS[workspace.opsDomainFocus]||null;
 const isGlobalRoute=GLOBAL_ROUTES.has(routeName);
 const scopeLabel=isGlobalRoute?"Global":workspace.selectedProject?`Scoped to: ${workspace.selectedProject.name}${workspace.selectedLab?` · ${workspace.selectedLab.name}`:""}`:"Scoped: select Project";
 const go=(event,href)=>{event.preventDefault();navigate(href);};
 return <TooltipProvider delayDuration={250}><SidebarProvider>
  <a className="skip-link" href="#main-content">Skip to main content</a>
  <Sidebar>
   <SidebarHeader><Brand/><SidebarTrigger className="sidebar-trigger--desktop"/></SidebarHeader>
   <div className="workspace-card" role="group" aria-label="Current workspace">
    <div className="workspace-card-top">
     <span className="workspace-icon"><Activity size={14}/></span>
     <span className="workspace-eyebrow">Organization</span>
     <span className="workspace-status" title="Standalone local application">LOCAL</span>
    </div>
    <div className="workspace-copy">
     <strong title={workspace.selectedOrganization?.name||"No Organization selected"}>{workspace.selectedOrganization?.name||(workspace.organizationsLoading?"Loading workspace…":"Choose Organization")}</strong>
     <small title={[workspace.selectedProject?.name,workspace.selectedLab?.name].filter(Boolean).join(" · ")}>
      {workspace.selectedProject?.name||"No Project selected"}{workspace.selectedLab?.name?" · "+workspace.selectedLab.name:""}
     </small>
    </div>
    <ProviderConnectivityIndicator workspace={workspace} user={user}/>
   </div>
   <SidebarContent role="navigation" aria-label="Primary navigation">
    {visibleGroups.map(group=><SidebarGroup key={group.title}>
     <SidebarGroupLabel>{group.title}{group.title==="Operate"&&workspace.projects?.length?` (${workspace.projects.length})`:""}</SidebarGroupLabel>
     <SidebarMenu>{group.items.map(([key,href,label,Icon])=><SidebarMenuItem key={key}>
      <SidebarMenuButton href={href} tooltip={label} isActive={activeKey===key} className={domainHighlightSet?.has(key)?"is-domain-highlight":""} onClick={event=>go(event,href)}>
       <Icon size={17} strokeWidth={1.8} aria-hidden="true"/><span>{label}</span>
      </SidebarMenuButton>
     </SidebarMenuItem>)}</SidebarMenu>
    </SidebarGroup>)}
   </SidebarContent>
   <SidebarFooter>
    <div className="sidebar-security-note"><span className="security-indicator"/><span><strong>Session protected</strong><small>{user.role} · Authenticated local session</small></span></div>
   </SidebarFooter>
  </Sidebar>
  <SidebarInset>
   <header className="topbar">
    <div className="topbar-start">
     <SidebarTrigger className="sidebar-trigger--mobile"/>
     <div className="workspace-context-controls" aria-label="Active workspace context" aria-busy={workspace.loading}>
      <label><span>Organization</span><select aria-label="Active organization" value={workspace.activeOrganizationId} onChange={event=>workspace.selectOrganization(event.target.value)} disabled={workspace.organizationsLoading||!workspace.organizations.length}>
       <option value="">{workspace.organizationsLoading?"Loading organizations…":workspace.organizations.length?"Select organization":"No organizations available"}</option>
       {workspace.organizations.map(item=><option key={item.organization_id} value={item.organization_id}>{item.name}</option>)}
      </select></label>
      <label><span>Project</span><select aria-label="Active project" value={workspace.activeProjectId} onChange={event=>workspace.selectProject(event.target.value)} disabled={!workspace.activeOrganizationId||workspace.projectsLoading||!workspace.projects.length}>
       <option value="">{!workspace.activeOrganizationId?"Select organization first":workspace.projectsLoading?"Loading projects…":workspace.projects.length?"Select project":"No projects available"}</option>
       {workspace.projects.map(item=><option key={item.project_id} value={item.project_id}>{item.name}</option>)}
      </select></label>
      <label><span>Lab</span><select aria-label="Active lab" value={workspace.activeLabId} onChange={event=>workspace.selectLab(event.target.value)} disabled={!workspace.activeProjectId||workspace.labsLoading||!workspace.labs.length}>
       <option value="">{!workspace.activeProjectId?"Select project first":workspace.labsLoading?"Loading labs…":workspace.labs.length?"No lab selected":"No labs available"}</option>
       {workspace.labs.map(item=><option key={item.lab_id} value={item.lab_id}>{item.name}</option>)}
      </select></label>
     </div>
     {workspace.error?<span className="workspace-context-error" role="status"><span>{workspace.error}</span><button type="button" onClick={workspace.retry} aria-label="Retry loading workspace context" title="Retry workspace context"><RefreshCw size={13}/>Retry</button></span>:null}
    </div>
    <div className="topbar-end">
     <GlobalSearch navigationItems={searchItems} workspace={workspace}/>
     <div className="topbar-utility-group">
      <NotificationBellDrawer/><HelpDrawerButton routeName={routeName} onOpenTour={()=>setTourOpen(true)}/><ThemeToggle/>
     </div>
     <UserMenu user={user} onLogout={onLogout}/>
    </div>
   </header>
   <main id="main-content" className={"content-body"+(routeName==="topologies"?" content-body--studio":routeName==="dashboard"?" content-body--dashboard":"")} tabIndex="-1">
    {routeName==="topologies"||routeName==="dashboard"?null:<div className="content-intro"><div><div className="eyebrow">{meta.section}</div><h1>{meta.title}</h1><p>{meta.description}</p></div><div className="content-intro-meta"><ScopeChip label={scopeLabel} scoped={!isGlobalRoute&&Boolean(workspace.selectedProject)}/><span className="role-chip">{user.role}</span></div></div>}
    <div className="page-content" key={routeName+window.location.pathname+window.location.search}>{children}</div>
   </main>
   <footer className="app-footer"><span>NetRegress · Network validation platform</span><span>Local-first · Evidence-led validation</span></footer>
   <FirstRunTourDialog open={tourOpen} onOpenChange={setTourOpen}/>
  </SidebarInset>
 </SidebarProvider></TooltipProvider>;
}

export default function AppShell(props){
 return <WorkspaceProvider key={props.user?.username||"anonymous"} user={props.user}><AppShellContent {...props}/></WorkspaceProvider>;
}
