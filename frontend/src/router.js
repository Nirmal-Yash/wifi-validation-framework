function safeDecode(segment){
  try{return decodeURIComponent(segment);}catch{return segment;}
}
export function routeFor(pathname=window.location.pathname){
  const raw=String(pathname||"/").split("?")[0].split("#")[0];
  const path=raw.replace(/\/+/g,"/").replace(/\/+$/,"")||"/";
  const parts=path.split("/").filter(Boolean);
  if(path==="/")return{name:"dashboard"};
  if(path==="/runs")return{name:"runs"};
  if(parts[0]==="runs"){
    if(parts.length===2)return{name:"run",runId:safeDecode(parts[1])};
    if(parts.length===4&&parts[2]==="tests")return{name:"test",runId:safeDecode(parts[1]),testResultId:safeDecode(parts[3])};
    return{name:"not-found"};
  }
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
  if(path==="/changes")return{name:"changes"};
  if(parts[0]==="changes"&&parts.length===2)return{name:"change",changeId:safeDecode(parts[1])};
  if(path==="/drift")return{name:"drift"};
  if(parts[0]==="drift"&&parts.length===2)return{name:"drift-detail",driftId:safeDecode(parts[1])};
  if(path==="/knowledge")return{name:"knowledge"};
  if(parts[0]==="knowledge"&&parts.length===2)return{name:"knowledge-doc",docId:safeDecode(parts[1])};
  if(path==="/audit")return{name:"audit"};
  if(path==="/getting-started")return{name:"getting-started"};
  if(path==="/docs")return{name:"docs"};
  if(path==="/activate")return{name:"account-access",mode:"activate"};
  if(path==="/reset-password")return{name:"account-access",mode:"reset"};
  return{name:"not-found"};
}
export function navigate(to){
  const target=typeof to==="string"&&to.trim()?to.trim():"/";
  const current=window.location.pathname+window.location.search;
  if(current!==target){
    window.history.pushState({},"",target);
  }
  window.dispatchEvent(new PopStateEvent("popstate"));
  if(typeof document!=="undefined"){
    const main=document.getElementById("main-content");
    if(main&&typeof main.scrollTo==="function")main.scrollTo({top:0});
  }
}
