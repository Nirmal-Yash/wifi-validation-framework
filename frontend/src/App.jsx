import React,{Suspense,lazy,useEffect,useState} from "react";
import {ArrowLeft,ShieldAlert} from "lucide-react";
import {navigate,routeFor} from "@/router";
import {useRoute} from "@/hooks";
import AppShell from "@/components/layout";
import { NetRegressLogo } from "@/components/brand-logo";
import LoginPage from "@/pages/auth";
import {Button,LoadingState,Section} from "@/components/ui";
import {useSession} from "@/auth/session-provider";
import {api} from "@/api";
import {canAccessRoute} from "@/permissions";

const AccountAccessPage=lazy(()=>import("@/pages/admin").then((m)=>({default:m.AccountAccessPage})));

const DashboardPage=lazy(()=>import("@/pages/dashboard"));
const RunsPage=lazy(()=>import("@/pages/runs"));
const RunDetailPage=lazy(()=>import("@/pages/run"));
const TestDetailPage=lazy(()=>import("@/pages/test"));
const RegressionPage=lazy(()=>import("@/pages/quality").then((m)=>({default:m.RegressionPage})));
const PerformancePage=lazy(()=>import("@/pages/quality").then((m)=>({default:m.PerformancePage})));
const TelemetryPage=lazy(()=>import("@/pages/quality").then((m)=>({default:m.TelemetryPage})));
const ArtifactsPage=lazy(()=>import("@/pages/system").then((m)=>({default:m.ArtifactsPage})));
const LabHealthPage=lazy(()=>import("@/pages/system").then((m)=>({default:m.LabHealthPage})));
const ReadinessPage=lazy(()=>import("@/pages/system").then((m)=>({default:m.ReadinessPage})));
const BaselinesPage=lazy(()=>import("@/pages/system").then((m)=>({default:m.BaselinesPage})));
const OperationsPage=lazy(()=>import("@/pages/system").then((m)=>({default:m.OperationsPage})));
const WorkspacePage=lazy(()=>import("@/pages/admin").then((m)=>({default:m.WorkspacePage})));
const AdministrationPage=lazy(()=>import("@/pages/admin").then((m)=>({default:m.AdministrationPage})));
const ChangesPage=lazy(()=>import("@/pages/changes"));
const ChangeDetailPage=lazy(()=>import("@/pages/change"));
const DriftPage=lazy(()=>import("@/pages/drift"));
const DriftDetailPage=lazy(()=>import("@/pages/drift-detail"));
const KnowledgePage=lazy(()=>import("@/pages/knowledge"));
const KnowledgeDocPage=lazy(()=>import("@/pages/knowledge-doc"));
const AuditPage=lazy(()=>import("@/pages/audit"));
const CredentialsPage=lazy(()=>import("@/pages/configuration").then((m)=>({default:m.CredentialsPage})));
const ConfigurationPage=lazy(()=>import("@/pages/configuration").then((m)=>({default:m.ConfigurationPage})));
const DevicesPage=lazy(()=>import("@/pages/devices"));
const TopologyStudioPage=lazy(()=>import("@/pages/topologies"));
const NetworkIntentPage=lazy(()=>import("@/pages/network-intent"));
const PipelinesPage=lazy(()=>import("@/pages/pipelines"));
const InfrastructurePage=lazy(()=>import("@/pages/infrastructure"));
const GettingStartedPage=lazy(()=>import("@/pages/getting-started"));
const DocsPage=lazy(()=>import("@/pages/docs"));

function NotFound(){
 return <Section title="Page not found" subtitle="This route is not part of the NetRegress Runner UI.">
  <Button variant="outline" onClick={()=>navigate("/")}><ArrowLeft size={15}/>Return to overview</Button>
 </Section>;
}
function Forbidden(){
 return <Section title="Access restricted" subtitle="Your current role does not have permission to access this operation.">
  <div className="permission-state"><ShieldAlert size={23}/><div><strong>Insufficient permissions</strong><p>Ask an Owner or Admin to review your assigned role. The Runner API independently enforces every permission.</p></div></div>
  <Button variant="outline" onClick={()=>navigate("/")}>Return to overview</Button>
 </Section>;
}
function RunnerUnavailable({message}){
 return <div className="connection-shell"><section className="connection-panel" role="alert" aria-labelledby="connection-heading">
  <div className="brand"><NetRegressLogo size={34}/><span className="brand-wordmark"><strong>NetRegress</strong><small>VALIDATION RUNNER</small></span></div>
  <h1 id="connection-heading">Runner connection unavailable</h1>
  <p>{message||"The UI cannot reach the Runner API."}</p>
  <p>Start the backend and frontend together from the repository root:</p>
  <p><code>./scripts/start_dashboard.sh</code></p>
  <Button onClick={()=>window.location.reload()}>Retry connection</Button>
 </section></div>;
}

export default function App(){
 const routeState=useRoute();
 const route=routeFor(routeState.value);
 const{status,user,login,logout,sessionNotice,clearNotice}=useSession();
 const[setupRequired,setSetupRequired]=useState(false);
 const[setupChecked,setSetupChecked]=useState(false);
 useEffect(()=>{
  let active=true;
  if(status==="anonymous"){
   setSetupChecked(false);
   api.setupStatus().then(result=>{
    if(active)setSetupRequired(Boolean(result?.first_run_required));
   }).catch(()=>{if(active)setSetupRequired(false);}).finally(()=>{if(active)setSetupChecked(true);});
  }else if(status==="authenticated"){
   setSetupRequired(false);
   setSetupChecked(true);
  }
  return()=>{active=false;};
 },[status]);
 const bootstrapOwner=async(username,password)=>{
  await api.bootstrapOwner({username,password});
  setSetupRequired(false);
  await login(username,password);
 };
 if(route.name==="account-access")return <Suspense fallback={<div className="boot-screen"><LoadingState variant="detail" label="Loading account setup…"/></div>}><AccountAccessPage mode={route.mode}/></Suspense>;
 if(status==="checking")return <div className="boot-screen"><LoadingState variant="inline" label="Restoring secure Runner session…"/></div>;
 if(status==="anonymous"||status==="authenticating"){
  const unavailable=sessionNotice?.includes("API is unavailable");
  if(!setupChecked&&!unavailable)return <div className="boot-screen"><LoadingState variant="inline" label="Preparing local workspace…"/></div>;
  return unavailable?<RunnerUnavailable message={sessionNotice}/>:<LoginPage onLogin={login} onBootstrap={bootstrapOwner} setupRequired={setupRequired} notice={sessionNotice} onDismissNotice={clearNotice}/>;
 }
 if(route.name!=="not-found"&&!canAccessRoute(user,route.name)){
  return <AppShell user={user} routeName="dashboard" onLogout={logout}><Forbidden/></AppShell>;
 }
 let page;
 switch(route.name){
  case"dashboard":page=<DashboardPage user={user}/>;break;
  case"runs":page=<RunsPage key={routeState.key} user={user}/>;break;
  case"run":page=<RunDetailPage runId={route.runId} user={user}/>;break;
  case"test":page=<TestDetailPage runId={route.runId} testResultId={route.testResultId}/>;break;
  case"regressions":page=<RegressionPage/>;break;
  case"performance":page=<PerformancePage user={user}/>;break;
  case"telemetry":page=<TelemetryPage user={user}/>;break;
  case"lab-health":page=<LabHealthPage/>;break;
  case"artifacts":page=<ArtifactsPage/>;break;
  case"baselines":page=<BaselinesPage user={user}/>;break;
  case"operations":page=<OperationsPage user={user}/>;break;
  case"readiness":page=<ReadinessPage/>;break;
  case"workspace":page=<WorkspacePage user={user}/>;break;
  case"credentials":page=<CredentialsPage user={user}/>;break;
  case"configuration":page=<ConfigurationPage user={user}/>;break;
  case"devices":page=<DevicesPage user={user}/>;break;
  case"topologies":page=<TopologyStudioPage user={user}/>;break;
  case"network-intent":page=<NetworkIntentPage user={user}/>;break;
  case"pipelines":page=<PipelinesPage user={user}/>;break;
  case"infrastructure":page=<InfrastructurePage user={user}/>;break;
  case"administration":page=<AdministrationPage user={user}/>;break;
  case"changes":page=<ChangesPage user={user}/>;break;
  case"change":page=<ChangeDetailPage changeId={route.changeId} user={user}/>;break;
  case"drift":page=<DriftPage user={user}/>;break;
  case"drift-detail":page=<DriftDetailPage driftId={route.driftId} user={user}/>;break;
  case"knowledge":page=<KnowledgePage user={user}/>;break;
  case"knowledge-doc":page=<KnowledgeDocPage docId={route.docId} user={user}/>;break;
  case"audit":page=<AuditPage user={user}/>;break;
  case"getting-started":page=<GettingStartedPage user={user}/>;break;
  case"docs":page=<DocsPage user={user}/>;break;
  default:page=<NotFound/>;break;
 }
 return <AppShell user={user} routeName={route.name} onLogout={logout}><Suspense fallback={<LoadingState variant="detail" label="Loading workspace module…"/>}>{page}</Suspense></AppShell>;
}
