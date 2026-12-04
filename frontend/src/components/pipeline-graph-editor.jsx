import React,{useEffect,useMemo,useState} from "react";
import {PIPELINE_OUTCOMES,layoutPipelineGraph,normalizePipelineSteps,validatePipelineGraph,wouldCreatePipelineCycle} from "@/pipeline-graph";
import {Button,Field,InlineNotice,StatusBadge} from "@/components/ui";

const STEP_TYPES=[
 "WIFI_LAB_PROVISION","TOPOLOGY_APPLY","PROVIDER_RECONCILE",
 "CONFIGURATION_DEPLOY","VALIDATION_RUN"
];
const DEFAULT_INPUTS={
 WIFI_LAB_PROVISION:{confirmed:true},
 TOPOLOGY_APPLY:{profile_id:"",revision_id:"",expected_sha256:"",confirmed:true},
 PROVIDER_RECONCILE:{profile_id:"",revision_id:""},
 CONFIGURATION_DEPLOY:{profile_id:"",revision_id:"",configuration_hash:"",device_id:"",ssh_credential_id:"",wifi_psk_credential_id:"",confirmed:true},
 VALIDATION_RUN:{tests:["wifi.latency.threshold"],firmware_version:"v1.0"}
};
const ZOOM_STEPS=[0.6,0.75,0.9,1,1.15,1.3];

function uniqueKey(steps){
 let number=steps.length+1,key="step_"+number;
 while(steps.some(item=>item.key===key)){number+=1;key="step_"+number;}
 return key;
}

function statusClassName(status){
 const normalized=String(status||"").toUpperCase();
 if(normalized==="SKIPPED")return" is-skipped";
 if(normalized==="FAILED"||normalized==="CANCELLED")return" is-failed";
 if(normalized==="RECOVERY_REQUIRED")return" is-recovery";
 if(normalized==="COMPLETED"||normalized==="SUCCEEDED")return" is-completed";
 return"";
}

export default function PipelineGraphEditor({value,onChange,readOnly=false,executionSteps=null,selectedStepKey="",onSelectStep=null}){
 const steps=useMemo(()=>normalizePipelineSteps(value?.steps||[]),[value]);
 const [selectedKey,setSelectedKey]=useState(selectedStepKey||steps[0]?.key||"");
 const [inputText,setInputText]=useState("{}");
 const [inputError,setInputError]=useState("");
 const [graphError,setGraphError]=useState("");
 const [connectMode,setConnectMode]=useState(false);
 const [connectSource,setConnectSource]=useState("");
 const [connectOutcome,setConnectOutcome]=useState("SUCCESS");
 const [selectedEdge,setSelectedEdge]=useState(null);
 const [zoom,setZoom]=useState(1);

 const selected=steps.find(item=>item.key===selectedKey)||steps[0]||null;
 const graph=useMemo(()=>layoutPipelineGraph(steps),[steps]);
 const validation=useMemo(()=>validatePipelineGraph(steps),[steps]);
 const execByKey=useMemo(()=>new Map((executionSteps||[]).map(item=>[item.step_key,item])),[executionSteps]);

 useEffect(()=>{
  if(selectedStepKey&&steps.some(item=>item.key===selectedStepKey)&&selectedStepKey!==selectedKey){
   setSelectedKey(selectedStepKey);
  }else if(selected?.key&&selected.key!==selectedKey){
   setSelectedKey(selected.key);
  }else if(!selected&&selectedKey){
   setSelectedKey("");
  }
 },[selectedStepKey,selected?.key,selectedKey,steps]);

 useEffect(()=>{
  setInputText(JSON.stringify(selected?.input||{},null,2));
  setInputError("");
 },[selected?.key,JSON.stringify(selected?.input||{})]);

 useEffect(()=>{
  if(selectedEdge&&!graph.edges.some(edge=>edge.from===selectedEdge.from&&edge.to===selectedEdge.to)){
   setSelectedEdge(null);
  }
 },[graph.edges,selectedEdge]);

 function selectNode(key){
  setSelectedKey(key);
  onSelectStep?.(key);
 }

 function update(next){
  if(readOnly||!onChange)return;
  setGraphError("");
  onChange({steps:next});
 }
 function updateStep(key,patch){
  update(steps.map(item=>item.key===key?{...item,...patch}:item));
 }
 function addStep(){
  if(readOnly||steps.length>=32)return;
  const key=uniqueKey(steps);
  const previous=steps[steps.length-1];
  const type="VALIDATION_RUN";
  const next=[...steps,{
   key,type,name:"Run validation tests",timeout_seconds:900,max_attempts:1,
   input:{...DEFAULT_INPUTS[type]},
   depends_on:previous?[{step_key:previous.key,outcome:"SUCCESS"}]:[]
  }];
  update(next);selectNode(key);setConnectMode(false);setConnectSource("");
 }
 function removeStep(){
  if(readOnly||!selected||steps.length<=1)return;
  const next=steps.filter(item=>item.key!==selected.key).map(item=>({
   ...item,depends_on:(item.depends_on||[]).filter(dep=>dep.step_key!==selected.key)
  }));
  update(next);selectNode(next[0]?.key||"");setConnectMode(false);setConnectSource("");setSelectedEdge(null);
 }
 function changeType(type){
  if(readOnly||!selected)return;
  updateStep(selected.key,{type,input:{...DEFAULT_INPUTS[type]}});
  setInputText(JSON.stringify(DEFAULT_INPUTS[type],null,2));setInputError("");
 }
 function toggleDependency(parentKey,checked){
  if(readOnly||!selected)return;
  if(checked&&wouldCreatePipelineCycle(steps,parentKey,selected.key)){
   setGraphError(`Cannot connect ${parentKey} -> ${selected.key}: that dependency would create a cycle.`);
   return;
  }
  const current=selected.depends_on||[];
  const next=checked
   ? [...current,{step_key:parentKey,outcome:"SUCCESS"}]
   : current.filter(item=>item.step_key!==parentKey);
  updateStep(selected.key,{depends_on:next});
 }
 function changeDependencyOutcome(parentKey,outcome,targetKey=selected?.key){
  if(readOnly||!targetKey)return;
  const target=steps.find(item=>item.key===targetKey);
  if(!target)return;
  updateStep(targetKey,{depends_on:(target.depends_on||[]).map(item=>item.step_key===parentKey?{...item,outcome}:item)});
 }
 function removeDependency(parentKey,targetKey){
  if(readOnly||!parentKey||!targetKey)return;
  const target=steps.find(item=>item.key===targetKey);
  if(!target)return;
  updateStep(targetKey,{depends_on:(target.depends_on||[]).filter(item=>item.step_key!==parentKey)});
  setSelectedEdge(null);
 }
 function toggleConnectMode(){
  if(readOnly)return;
  setGraphError("");
  if(connectMode){setConnectMode(false);setConnectSource("");return;}
  setConnectMode(true);
  setConnectSource(selected?.key||steps[0]?.key||"");
 }
 function handleNodeClick(key){
  if(!readOnly&&connectMode){
   if(!connectSource){setConnectSource(key);selectNode(key);return;}
   if(key===connectSource){setGraphError("Select a different target node to add a dependency.");return;}
   if(wouldCreatePipelineCycle(steps,connectSource,key)){
    setGraphError(`Cannot connect ${connectSource} -> ${key}: that dependency would create a cycle.`);
    return;
   }
   const target=steps.find(item=>item.key===key);
   const current=target?.depends_on||[];
   const next=current.some(item=>item.step_key===connectSource)
    ? current.map(item=>item.step_key===connectSource?{...item,outcome:connectOutcome}:item)
    : [...current,{step_key:connectSource,outcome:connectOutcome}];
   updateStep(key,{depends_on:next});
   setSelectedEdge({from:connectSource,to:key});
   setConnectMode(false);setConnectSource("");
   selectNode(key);
   return;
  }
  selectNode(key);
 }
 function changeInput(text){
  if(readOnly||!selected)return;
  setInputText(text);
  try{
   const parsed=JSON.parse(text);
   if(!parsed||Array.isArray(parsed)||typeof parsed!=="object")throw new Error("Step input must be a JSON object.");
   updateStep(selected.key,{input:parsed});setInputError("");
  }catch(error){setInputError(error instanceof SyntaxError?"Step input JSON is incomplete or invalid.":error.message);}
 }
 function adjustZoom(delta){
  const index=ZOOM_STEPS.findIndex(value=>value>=zoom-0.01);
  const current=index===-1?3:index;
  const next=Math.min(ZOOM_STEPS.length-1,Math.max(0,current+delta));
  setZoom(ZOOM_STEPS[next]);
 }
 function fitGraph(){
  const scale=Math.min(1,Math.max(0.55,Math.min(820/Math.max(1,graph.width),420/Math.max(1,graph.height))));
  setZoom(Number(scale.toFixed(2)));
 }
 function handleViewportKeyDown(event){
  const tag=event.target?.tagName?.toUpperCase();
  if(["INPUT","TEXTAREA","SELECT"].includes(tag))return;
  if(event.key==="Escape"){setConnectMode(false);setConnectSource("");setSelectedEdge(null);setGraphError("");return;}
  if((event.key==="Delete"||event.key==="Backspace")&&!readOnly){
   event.preventDefault();
   if(selectedEdge){removeDependency(selectedEdge.from,selectedEdge.to);}
   else if(steps.length>1){removeStep();}
   return;
  }
  if(["ArrowRight","ArrowDown","ArrowLeft","ArrowUp"].includes(event.key)&&steps.length){
   event.preventDefault();
   const index=steps.findIndex(item=>item.key===selected?.key);
   const offset=(event.key==="ArrowRight"||event.key==="ArrowDown")?1:-1;
   const nextIndex=(index===-1?0:(index+offset+steps.length)%steps.length);
   selectNode(steps[nextIndex].key);
  }
 }

 const activeEdge=selectedEdge?graph.edges.find(edge=>edge.from===selectedEdge.from&&edge.to===selectedEdge.to)||null:null;
 const selectedExecStep=selected?execByKey.get(selected.key)||null:null;

 return <div className="pipeline-graph-editor">
  <div className="pipeline-graph-toolbar">
   <div>
    <strong>{readOnly?"Workflow execution graph":"Workflow graph"}</strong>
    <span className="muted">
     {readOnly
      ? `${steps.length} step(s) · ${graph.edges.length} edge(s) · read-only persisted execution view`
      : `${steps.length} / 32 nodes · ${graph.edges.length} edge(s) · ${validation.valid?"valid DAG":"check dependency errors"}`}
    </span>
   </div>
   <div className="pipeline-graph-controls">
    <div className="pipeline-graph-zoom" role="group" aria-label="Graph zoom controls">
     <Button size="sm" variant="ghost" type="button" onClick={()=>adjustZoom(-1)} disabled={zoom<=ZOOM_STEPS[0]} aria-label="Zoom out graph">−</Button>
     <span className="pipeline-graph-zoom-value">{Math.round(zoom*100)}%</span>
     <Button size="sm" variant="ghost" type="button" onClick={()=>adjustZoom(1)} disabled={zoom>=ZOOM_STEPS[ZOOM_STEPS.length-1]} aria-label="Zoom in graph">+</Button>
     <Button size="sm" variant="ghost" type="button" onClick={fitGraph}>Fit</Button>
     <Button size="sm" variant="ghost" type="button" onClick={()=>setZoom(1)}>100%</Button>
    </div>
    {!readOnly?<div className="button-row">
     <Button size="sm" variant="outline" type="button" onClick={addStep} disabled={steps.length>=32}>Add node</Button>
     <Button size="sm" variant={connectMode?"primary":"outline"} type="button" onClick={toggleConnectMode} disabled={steps.length<2}>{connectMode?"Cancel connect":"Connect edge"}</Button>
     <Button size="sm" variant="outline" type="button" onClick={removeStep} disabled={!selected||steps.length<=1}>Remove selected</Button>
    </div>:null}
   </div>
  </div>

  {!readOnly&&connectMode?<div className="pipeline-edge-bar" role="status">
   <span>{connectSource?`Linking from ${connectSource} -> click a target node`:"Click a source node on the canvas"}</span>
   <div className="button-row">
    <select aria-label="New edge condition" value={connectOutcome} onChange={event=>setConnectOutcome(event.target.value)}>{PIPELINE_OUTCOMES.map(outcome=><option key={outcome} value={outcome}>{outcome}</option>)}</select>
    <Button size="sm" variant="ghost" type="button" onClick={()=>{setConnectMode(false);setConnectSource("");}}>Cancel</Button>
   </div>
  </div>:null}

  {graphError?<InlineNotice tone="danger">{graphError}</InlineNotice>:null}
  {!validation.valid?<InlineNotice tone="danger">{validation.errors.join(" ")}</InlineNotice>:null}

  <div className="pipeline-graph-viewport" role="region" aria-label={readOnly?"Pipeline execution graph":"Pipeline dependency graph"} tabIndex={0} onKeyDown={handleViewportKeyDown}>
   <div className="pipeline-graph-stage" style={{width:Math.round(graph.width*zoom),height:Math.round(graph.height*zoom)}}>
    <div className="pipeline-graph-canvas" style={{width:graph.width,height:graph.height,transform:`scale(${zoom})`}}>
     <svg className="pipeline-graph-edges" width={graph.width} height={graph.height} aria-hidden="true">
      <defs>
       <marker id="pipeline-arrow-success" markerWidth="9" markerHeight="9" refX="7" refY="4.5" orient="auto"><path d="M0,1 L8,4.5 L0,8 z" fill="var(--nr-positive,#059669)"/></marker>
       <marker id="pipeline-arrow-failure" markerWidth="9" markerHeight="9" refX="7" refY="4.5" orient="auto"><path d="M0,1 L8,4.5 L0,8 z" fill="var(--nr-negative,#dc2626)"/></marker>
       <marker id="pipeline-arrow-completed" markerWidth="9" markerHeight="9" refX="7" refY="4.5" orient="auto"><path d="M0,1 L8,4.5 L0,8 z" fill="var(--nr-accent)"/></marker>
       <marker id="pipeline-arrow-default" markerWidth="9" markerHeight="9" refX="7" refY="4.5" orient="auto"><path d="M0,1 L8,4.5 L0,8 z" fill="currentColor"/></marker>
      </defs>
      {graph.edges.map(edge=>{
       const from=graph.positions[edge.from],to=graph.positions[edge.to];
       const outSpread=(edge.outIndex-(edge.outCount-1)/2)*16;
       const inSpread=(edge.inIndex-(edge.inCount-1)/2)*16;
       const x1=from.x+from.width,y1=from.y+from.height/2+outSpread;
       const x2=to.x-6,y2=to.y+to.height/2+inSpread;
       const dx=Math.max(48,Math.abs(x2-x1)*0.48);
       const d="M "+x1+" "+y1+" C "+(x1+dx)+" "+y1+", "+(x2-dx)+" "+y2+", "+x2+" "+y2;
       const outcomeLower=String(edge.outcome||"completed").toLowerCase();
       const isSelectedEdge=activeEdge?.from===edge.from&&activeEdge?.to===edge.to;
       return <g key={edge.from+"-"+edge.to}>
        <path d={d} className="pipeline-edge-hit" onClick={()=>{setSelectedEdge({from:edge.from,to:edge.to});selectNode(edge.to);}}/>
        <path d={d} className={"pipeline-edge-path is-"+outcomeLower+(isSelectedEdge?" is-selected":"")} markerEnd={`url(#pipeline-arrow-${["success","failure","completed"].includes(outcomeLower)?outcomeLower:"default"})`}/>
       </g>;
      })}
     </svg>
     {graph.edges.map(edge=>{
      const from=graph.positions[edge.from],to=graph.positions[edge.to];
      const outSpread=(edge.outIndex-(edge.outCount-1)/2)*16;
      const inSpread=(edge.inIndex-(edge.inCount-1)/2)*16;
      const x1=from.x+from.width,y1=from.y+from.height/2+outSpread;
      const x2=to.x-6,y2=to.y+to.height/2+inSpread;
      const dx=Math.max(48,Math.abs(x2-x1)*0.48);
      const x=0.125*x1+0.375*(x1+dx)+0.375*(x2-dx)+0.125*x2;
      const y=0.5*(y1+y2);
      const isSelectedEdge=activeEdge?.from===edge.from&&activeEdge?.to===edge.to;
      return <button key={"chip-"+edge.from+"-"+edge.to} type="button" className={"pipeline-edge-chip is-"+edge.outcome.toLowerCase()+(isSelectedEdge?" is-selected":"")} style={{left:x,top:y}} onClick={()=>{setSelectedEdge({from:edge.from,to:edge.to});selectNode(edge.to);}} aria-label={`${edge.from} to ${edge.to} (${edge.outcome})`} aria-pressed={isSelectedEdge}>{edge.outcome}</button>;
     })}
     {steps.map(step=>{
      const pos=graph.positions[step.key];
      const execStep=execByKey.get(step.key);
      const isConnectSource=connectMode&&connectSource===step.key;
      const isSelected=selected?.key===step.key;
      return <div key={step.key} className="pipeline-node-slot" style={{left:pos.x,top:pos.y,width:pos.width,height:pos.height}}>
       <span className={"pipeline-port pipeline-port--in"+((step.depends_on||[]).length?" is-connected":"")} aria-hidden="true"/>
       <button type="button" className={"pipeline-graph-node"+(isSelected?" is-selected":"")+(isConnectSource?" is-connect-source":"")+statusClassName(execStep?.status)} onClick={()=>handleNodeClick(step.key)} aria-pressed={isSelected}>
        <span className="pipeline-node-header">
         <span className="pipeline-node-type">{step.type.replaceAll("_"," ")}</span>
         {execStep?<StatusBadge value={execStep.status}/>:null}
        </span>
        <strong>{step.name||step.key}</strong>
        <span className="pipeline-node-key">{step.key}</span>
        <span className="pipeline-node-dependencies">
         {execStep
          ? `attempts ${execStep.attempt_count}/${execStep.max_attempts}`
          : (step.depends_on||[]).length?((step.depends_on||[]).length+" prerequisite(s)"):"Start node"}
        </span>
       </button>
       {!readOnly?<button type="button" className={"pipeline-port pipeline-port--out"+(isConnectSource?" is-armed":"")} aria-label={`Connect from ${step.key}`} title={`Link edge from ${step.key}`} onClick={event=>{event.stopPropagation();setGraphError("");setConnectMode(true);setConnectSource(step.key);selectNode(step.key);}}>+</button>:null}
      </div>;
     })}
    </div>
   </div>
  </div>

  {!readOnly&&activeEdge?<div className="pipeline-edge-bar">
   <span>Selected edge: <code>{activeEdge.from}</code> → <code>{activeEdge.to}</code></span>
   <div className="button-row">
    <select aria-label="Selected edge condition" value={activeEdge.outcome} onChange={event=>changeDependencyOutcome(activeEdge.from,event.target.value,activeEdge.to)}>{PIPELINE_OUTCOMES.map(outcome=><option key={outcome} value={outcome}>{outcome}</option>)}</select>
    <Button size="sm" variant="outline" type="button" onClick={()=>removeDependency(activeEdge.from,activeEdge.to)}>Remove edge</Button>
   </div>
  </div>:null}

  {readOnly&&selectedExecStep?<div className="pipeline-edge-bar">
   <span>Selected step <code>{selectedExecStep.step_key}</code> · <StatusBadge value={selectedExecStep.status}/> · attempts {selectedExecStep.attempt_count}/{selectedExecStep.max_attempts}</span>
   <span className="muted">{selectedExecStep.last_error||"No step error recorded"}</span>
  </div>:null}

  {!readOnly&&selected?<div className="pipeline-node-inspector">
   <div className="pipeline-inspector-heading"><div><strong>Node properties</strong><span className="muted">Edit the selected operation and its dependency conditions.</span></div><span className="mono">{selected.key}</span></div>
   <div className="form-grid">
    <Field label="Step key" hint="Stable execution identity; create a new node to add a key."><input value={selected.key} readOnly aria-readonly="true"/></Field>
    <Field label="Operation type" required><select value={selected.type} onChange={event=>changeType(event.target.value)}>{STEP_TYPES.map(type=><option key={type}>{type}</option>)}</select></Field>
    <Field label="Display name" required><input value={selected.name||""} maxLength={120} onChange={event=>updateStep(selected.key,{name:event.target.value})}/></Field>
    <Field label="Timeout (seconds)"><input type="number" min="5" max="3600" value={selected.timeout_seconds||300} onChange={event=>updateStep(selected.key,{timeout_seconds:Number(event.target.value)})}/></Field>
    <Field label="Maximum attempts"><select value={selected.max_attempts||1} onChange={event=>updateStep(selected.key,{max_attempts:Number(event.target.value)})}>{[1,2,3,4,5].map(count=><option key={count} value={count}>{count}</option>)}</select></Field>
   </div>
   <div className="pipeline-dependencies">
    <strong>Run this node when prerequisites match</strong>
    <p className="muted">Multiple prerequisites use AND semantics. Choose a condition for each incoming edge.</p>
    {steps.filter(item=>item.key!==selected.key).map(parent=>{
     const dependency=(selected.depends_on||[]).find(item=>item.step_key===parent.key);
     const cycleBlocked=!dependency&&wouldCreatePipelineCycle(steps,parent.key,selected.key);
     return <div key={parent.key} className="pipeline-dependency-row">
      <label><input type="checkbox" checked={Boolean(dependency)} disabled={cycleBlocked} onChange={event=>toggleDependency(parent.key,event.target.checked)}/><span>{parent.name||parent.key}</span></label>
      {dependency?<select value={dependency.outcome} onChange={event=>changeDependencyOutcome(parent.key,event.target.value)} aria-label={"Condition for "+parent.key}>{PIPELINE_OUTCOMES.map(outcome=><option key={outcome}>{outcome}</option>)}</select>:<span className="muted">{cycleBlocked?"Would create cycle":"Not connected"}</span>}
     </div>;
    })}
    {!steps.some(item=>item.key!==selected.key)?<span className="muted">Add another node to create a dependency.</span>:null}
   </div>
   <Field label="Operation input JSON" className="full-width" hint="Only the selected operation's documented input fields are accepted. Credential material and arbitrary commands are never accepted.">
    <textarea rows={8} value={inputText} onChange={event=>changeInput(event.target.value)} spellCheck="false"/>
   </Field>
   {inputError?<InlineNotice tone="danger">{inputError}</InlineNotice>:null}
   <InlineNotice tone="info">A node without prerequisites can start independently. SUCCESS, FAILURE and COMPLETED edges control conditional branches. The backend validates cycles, references, permissions and immutable confirmation boundaries before publishing.</InlineNotice>
  </div>:null}
 </div>;
}
