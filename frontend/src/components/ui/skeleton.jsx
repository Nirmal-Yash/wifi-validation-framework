import React from "react";
import {cn} from "@/lib/utils";

/**
 * Shadcn-compatible Skeleton placeholder primitive for buffering states.
 */
export function Skeleton({className,...props}){
 return <div className={cn("nr-skeleton animate-pulse rounded-md bg-muted/80",className)} aria-hidden="true" {...props}/>;
}

export function StatGridSkeleton({count=4}){
 return <div className="stat-grid" aria-hidden="true">
  {Array.from({length:count}).map((_,index)=>(
   <div key={index} className="rounded-xl border border-border bg-card p-3.5 shadow-card">
    <div className="flex items-center justify-between gap-2">
     <Skeleton className="h-3.5 w-24"/>
     <Skeleton className="h-7 w-7 rounded-lg"/>
    </div>
    <Skeleton className="mt-3 h-7 w-16"/>
    <Skeleton className="mt-2.5 h-3 w-36"/>
   </div>
  ))}
 </div>;
}

export function TableSkeleton({rows=4,columns=4}){
 return <div className="rounded-xl border border-border bg-card p-4 shadow-card" aria-hidden="true">
  <div className="grid gap-3">
   <div className="grid gap-3 border-b border-border pb-3" style={{gridTemplateColumns:`repeat(${columns}, minmax(0, 1fr))`}}>
    {Array.from({length:columns}).map((_,col)=><Skeleton key={col} className="h-3.5 w-20"/>)}
   </div>
   {Array.from({length:rows}).map((_,row)=>(
    <div key={row} className="grid items-center gap-3 py-1" style={{gridTemplateColumns:`repeat(${columns}, minmax(0, 1fr))`}}>
     {Array.from({length:columns}).map((_,col)=><Skeleton key={col} className={col===0?"h-4 w-3/4":"h-4 w-1/2"}/>)}
    </div>
   ))}
  </div>
 </div>;
}

export function PanelSkeleton({lines=4}){
 return <div className="rounded-xl border border-border bg-card p-4 shadow-card" aria-hidden="true">
  <div className="flex items-center justify-between gap-3 pb-3">
   <div className="grid gap-1.5">
    <Skeleton className="h-4 w-40"/>
    <Skeleton className="h-3 w-56"/>
   </div>
   <Skeleton className="h-7 w-20 rounded-md"/>
  </div>
  <div className="grid gap-2.5 pt-2">
   {Array.from({length:lines}).map((_,index)=><Skeleton key={index} className={index%2===0?"h-9 w-full rounded-lg":"h-9 w-11/12 rounded-lg"}/>)}
  </div>
 </div>;
}

export function DetailPageSkeleton(){
 return <div className="page-stack" aria-hidden="true">
  <div className="flex items-center justify-between gap-3">
   <Skeleton className="h-4 w-48"/>
   <Skeleton className="h-8 w-28 rounded-lg"/>
  </div>
  <StatGridSkeleton count={4}/>
  <PanelSkeleton lines={5}/>
 </div>;
}
