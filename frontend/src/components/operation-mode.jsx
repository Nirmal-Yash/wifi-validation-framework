import React from "react";
import {cn} from "@/lib/utils";

/**
 * Categorized operation mode switcher for hierarchical page navigation.
 * Keeps complex engineering workflows organized instead of flat stacked forms.
 */
export function OperationModeBar({modes=[],activeMode,onModeChange,label="Operation modes",className="",rightSlot=null}){
 if(!modes.length)return null;
 return <div className={cn("nr-mode-shell",className)}>
  <div className="nr-mode-bar" role="tablist" aria-label={label}>
   {modes.map(mode=>{
    const Icon=mode.icon;
    const selected=activeMode===mode.id;
    const descId=mode.description?"nr-mode-desc-"+mode.id:undefined;
    return <button key={mode.id} type="button" role="tab" aria-label={mode.label} aria-selected={selected}
     aria-describedby={descId} disabled={mode.disabled}
     className={cn("nr-mode-tab",selected&&"is-active")} onClick={()=>onModeChange(mode.id)}>
     {Icon?<Icon size={15} className="nr-mode-icon" aria-hidden="true"/>:null}
     <span className="nr-mode-copy">
      <strong>{mode.label}</strong>
      {mode.description?<small id={descId}>{mode.description}</small>:null}
     </span>
     {mode.badge!==undefined&&mode.badge!==null&&mode.badge!==""?<span className="nr-mode-badge">{mode.badge}</span>:null}
    </button>;
   })}
  </div>
  {rightSlot?<div className="nr-mode-slot">{rightSlot}</div>:null}
 </div>;
}

/**
 * Numbered hierarchical progression indicator (e.g., 1. Organization -> 2. Project -> 3. Lab).
 */
export function HierarchicalSteps({steps=[],activeStep,onSelect,className=""}){
 if(!steps.length)return null;
 return <nav className={cn("nr-step-flow",className)} aria-label="Workflow hierarchy">
  {steps.map((step,index)=>{
   const active=step.id===activeStep;
   const complete=Boolean(step.complete);
   const handler=typeof step.onClick==="function"?step.onClick:(typeof onSelect==="function"?()=>onSelect(step.id):null);
   const selectable=Boolean(handler)&&!step.disabled;
   return <button key={step.id} type="button" className={cn("nr-step-item",active&&"is-active",complete&&"is-complete")}
    disabled={!selectable} aria-current={active?"step":undefined} onClick={()=>selectable&&handler()}>
    <span className="nr-step-num">{index+1}</span>
    <span className="nr-step-text">
     <strong>{step.label}</strong>
     {step.detail?<small>{step.detail}</small>:null}
    </span>
   </button>;
  })}
 </nav>;
}
