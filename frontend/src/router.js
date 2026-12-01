export function routeFor(pathname=window.location.pathname){
  const path=pathname.replace(/\/+$/,"")||"/";
  if(path==="/")return{name:"dashboard"};
  if(path==="/runs")return{name:"runs"};
  if(path.startsWith("/runs/")&&path.includes("/tests/")){const parts=path.split("/").filter(Boolean);return{name:"test",runId:parts[1],testResultId:parts[3]};}
  if(path.startsWith("/runs/"))return{name:"run",runId:path.split("/").filter(Boolean)[1]};
  if(path==="/regressions")return{name:"regressions"};
  if(path==="/performance")return{name:"performance"};
  if(path==="/telemetry")return{name:"telemetry"};
  if(path==="/lab-health")return{name:"lab-health"};
  if(path==="/artifacts")return{name:"artifacts"};
  if(path==="/baselines")return{name:"baselines"};
  if(path==="/operations")return{name:"operations"};
  if(path==="/readiness")return{name:"readiness"};
  if(path==="/workspace")return{name:"workspace"};
  if(path==="/credentials")return{name:"credentials"};
  if(path==="/configuration")return{name:"configuration"};
  if(path==="/devices")return{name:"devices"};
  if(path==="/topologies")return{name:"topologies"};
  if(path==="/network-intent")return{name:"network-intent"};
  if(path==="/pipelines")return{name:"pipelines"};
  if(path==="/infrastructure")return{name:"infrastructure"};
  if(path==="/administration")return{name:"administration"};
  if(path==="/getting-started")return{name:"getting-started"};
  if(path==="/docs")return{name:"docs"};
  if(path==="/activate")return{name:"account-access",mode:"activate"};
  if(path==="/reset-password")return{name:"account-access",mode:"reset"};
  return{name:"not-found"};
}
export function navigate(to){window.history.pushState({},"",to);window.dispatchEvent(new PopStateEvent("popstate"));}
