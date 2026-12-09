import React,{useEffect,useMemo,useRef,useState} from "react";
import {ArrowRight,Building2,FileSearch,FolderKanban,FlaskConical,Layers,Search} from "lucide-react";
import {api} from "@/api";
import {Dialog,DialogContent,DialogDescription,DialogTitle} from "@/components/ui/dialog";
import {navigate} from "@/router";

export function GlobalSearch({navigationItems,workspace}){
 const [open,setOpen]=useState(false);
 const [query,setQuery]=useState("");
 const [tab,setTab]=useState("pages");
 const [activeIndex,setActiveIndex]=useState(0);
 const [evidenceHits,setEvidenceHits]=useState([]);
 const [entityHits,setEntityHits]=useState([]);
 const inputRef=useRef(null);
 const triggerRef=useRef(null);

 const pageEntries=useMemo(()=>[
  ...navigationItems.map(item=>({
   id:"page-"+item.key,type:"page",label:item.label,
   description:item.group+" · Open module",keywords:item.key+" "+item.group,
   href:item.href,
  })),
  ...(workspace.organizations||[]).map(item=>({
   id:"organization-"+item.organization_id,type:"organization",label:item.name,
   description:"Organization · Switch workspace",keywords:"organization "+(item.slug||""),
   value:item.organization_id,
  })),
  ...(workspace.projects||[]).map(item=>({
   id:"project-"+item.project_id,type:"project",label:item.name,
   description:"Project · Current Organization",keywords:"project "+(item.slug||""),
   value:item.project_id,
  })),
  ...(workspace.labs||[]).map(item=>({
   id:"lab-"+item.lab_id,type:"lab",label:item.name,
   description:"Lab · Current Project",keywords:"lab "+(item.provider_id||""),
   value:item.lab_id,
  })),
 ],[navigationItems,workspace.organizations,workspace.projects,workspace.labs]);

 useEffect(()=>{
  let active=true;
  const pid=workspace.activeProjectId;
  const q=query.trim();
  if(!open||!pid||q.length<2){setEvidenceHits([]);setEntityHits([]);return undefined;}
  const timer=setTimeout(()=>{
   if(typeof api.searchEvidence==="function"){
    api.searchEvidence(pid,q,10).then(res=>{if(active)setEvidenceHits(res?.items||[]);}).catch(()=>{if(active)setEvidenceHits([]);});
   }
   Promise.all([
    typeof api.changeRequests==="function"?api.changeRequests(pid).catch(()=>({items:[]})):Promise.resolve({items:[]}),
    typeof api.driftRecords==="function"?api.driftRecords(pid).catch(()=>({items:[]})):Promise.resolve({items:[]}),
    typeof api.devices==="function"?api.devices(pid).catch(()=>({items:[]})):Promise.resolve({items:[]}),
   ]).then(([crs,drifts,devs])=>{
    if(!active)return;
    const list=[
     ...(crs?.items||[]).map(c=>({id:`cr-${c.change_id}`,type:"entity",label:c.title,description:`ChangeRequest · ${c.status} · ${c.change_id}`,keywords:`${c.change_id} ${c.title} ${c.status}`,href:`/changes/${encodeURIComponent(c.change_id)}`})),
     ...(drifts?.items||[]).map(d=>({id:`drf-${d.drift_id}`,type:"entity",label:`${d.severity} Drift on ${d.device_id}`,description:`Drift · ${d.status} · ${d.drift_id}`,keywords:`${d.drift_id} ${d.device_id} ${d.severity}`,href:`/drift/${encodeURIComponent(d.drift_id)}`})),
     ...(devs?.items||[]).map(dev=>({id:`dev-${dev.device_id}`,type:"entity",label:dev.name,description:`Device · ${dev.device_type} · ${dev.hardware_model||dev.model||""}`,keywords:`${dev.device_id} ${dev.name} ${dev.device_key}`,href:"/devices"})),
    ];
    setEntityHits(list);
   }).catch(()=>{if(active)setEntityHits([]);});
  },180);
  return()=>{active=false;clearTimeout(timer);};
 },[open,query,workspace.activeProjectId]);

 const evidenceEntries=useMemo(()=>evidenceHits.map(item=>({
  id:`ev-${item.entity_type}-${item.entity_id}`,
  type:"evidence",
  label:item.title,
  description:`${item.entity_type} · ${item.snippet||item.entity_id}`,
  keywords:`${item.entity_type} ${item.snippet||""}`,
  href:item.entity_type==="RUN"&&item.run_id?`/runs/${encodeURIComponent(item.run_id)}`:item.entity_type==="KNOWLEDGE_DOC"?`/knowledge/${encodeURIComponent(item.entity_id)}`:item.entity_type==="DRIFT_RECORD"?`/drift/${encodeURIComponent(item.entity_id)}`:"/audit",
 })),[evidenceHits]);

 const results=useMemo(()=>{
  const needle=query.trim().toLowerCase();
  const filter=arr=>arr.filter(item=>!needle||[item.label,item.description,item.keywords].join(" ").toLowerCase().includes(needle));
  if(tab==="evidence")return filter(evidenceEntries).slice(0,14);
  if(tab==="entities")return filter(entityHits).slice(0,14);
  return filter([...pageEntries,...evidenceEntries]).slice(0,14);
 },[tab,pageEntries,evidenceEntries,entityHits,query]);

 useEffect(()=>{
  const handleShortcut=event=>{
   if((event.metaKey||event.ctrlKey)&&String(event.key).toLowerCase()==="k"){
    event.preventDefault();
    setQuery("");
    setActiveIndex(0);
    setOpen(true);
   }
  };
  window.addEventListener("keydown",handleShortcut);
  return()=>window.removeEventListener("keydown",handleShortcut);
 },[]);
 useEffect(()=>setActiveIndex(0),[query,tab]);

 const selectResult=item=>{
  setOpen(false);
  setQuery("");
  if(item.type==="organization"){
   workspace.selectOrganization(item.value);
   navigate("/workspace");
  }else if(item.type==="project"){
   workspace.selectProject(item.value);
   navigate("/");
  }else if(item.type==="lab"){
   workspace.selectLab(item.value);
   navigate("/");
  }else{
   navigate(item.href);
  }
 };
 const onInputKeyDown=event=>{
  if(event.key==="ArrowDown"){
   event.preventDefault();
   setActiveIndex(index=>Math.min(index+1,Math.max(0,results.length-1)));
  }else if(event.key==="ArrowUp"){
   event.preventDefault();
   setActiveIndex(index=>Math.max(0,index-1));
  }else if(event.key==="Enter"&&results[activeIndex]){
   event.preventDefault();
   selectResult(results[activeIndex]);
  }
 };
 const iconFor=item=>item.type==="organization"?<Building2 size={15}/>:item.type==="project"?<FolderKanban size={15}/>:item.type==="lab"?<FlaskConical size={15}/>:item.type==="evidence"?<FileSearch size={15}/>:item.type==="entity"?<Layers size={15}/>:<ArrowRight size={15}/>;

 return <>
  <button ref={triggerRef} type="button" className="global-search-trigger"
   aria-label="Search pages, evidence, and entities" aria-haspopup="dialog" aria-expanded={open}
   onClick={()=>{setQuery("");setActiveIndex(0);setOpen(true);}}>
   <Search size={14} aria-hidden="true"/>
   <span className="global-search-label">Search pages, evidence, entities…</span>
   <kbd className="global-search-kbd">Ctrl K</kbd>
  </button>
  <Dialog open={open} onOpenChange={next=>{
   setOpen(next);
   if(!next){setTimeout(()=>triggerRef.current?.focus(),0);}
  }}>
   <DialogContent className="global-search-dialog p-0 max-w-xl" aria-describedby="global-search-hint"
    onOpenAutoFocus={event=>{event.preventDefault();inputRef.current?.focus();}}
    onCloseAutoFocus={event=>{event.preventDefault();triggerRef.current?.focus();}}>
    <DialogTitle className="sr-only">Search NetRegress</DialogTitle>
    <DialogDescription id="global-search-hint" className="global-search-hint">
     Search modules, FTS5 indexed evidence, and ChangeRequests/Drifts/Devices in your active scope.
    </DialogDescription>
    <div className="global-search-input-wrap">
     <Search size={17} aria-hidden="true"/>
     <input ref={inputRef} type="search" aria-label="Search NetRegress"
      aria-controls="global-search-results" aria-activedescendant={results[activeIndex]?.id}
      placeholder="Search pages, evidence (FTS5), ChangeRequests, Drift, Devices…"
      value={query} onChange={event=>setQuery(event.target.value)} onKeyDown={onInputKeyDown}/>
    </div>
    <div className="flex gap-1 border-b px-3 py-1.5 text-xs" role="tablist" aria-label="Search scope tabs">
     {[["pages","Pages"],["evidence","Evidence"],["entities","Entities"]].map(([key,label])=><button key={key} type="button" role="tab" aria-selected={tab===key}
      className={`rounded px-2.5 py-1 font-medium ${tab===key?"bg-primary text-primary-foreground":"text-muted-foreground hover:bg-muted"}`}
      onClick={()=>setTab(key)}>{label}</button>)}
    </div>
    <div className="global-search-results" id="global-search-results" role="listbox" aria-label="Search results">
     {results.length?results.map((item,index)=><button key={item.id} id={item.id} type="button"
      role="option" aria-selected={activeIndex===index}
      className="global-search-result" onMouseEnter={()=>setActiveIndex(index)}
      onClick={()=>selectResult(item)}>
      <span className="global-search-result-icon">{iconFor(item)}</span>
      <span className="global-search-result-copy"><strong>{item.label}</strong><small>{item.description}</small></span>
      <ArrowRight size={14} aria-hidden="true"/>
     </button>):<p className="global-search-empty">No matching results for this search tab.</p>}
    </div>
    <div className="global-search-footer"><span>↑ ↓ Navigate</span><span>Enter Open</span><span>Esc Close</span></div>
   </DialogContent>
  </Dialog>
 </>;
}

export default GlobalSearch;
