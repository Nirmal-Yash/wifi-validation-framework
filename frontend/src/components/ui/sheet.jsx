import React from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import {X} from "lucide-react";
import {cn} from "@/lib/utils";

export const Sheet=DialogPrimitive.Root;
export const SheetTrigger=DialogPrimitive.Trigger;
export const SheetClose=DialogPrimitive.Close;
export const SheetPortal=DialogPrimitive.Portal;

export const SheetOverlay=React.forwardRef(function SheetOverlay({className,...props},ref){
 return <DialogPrimitive.Overlay ref={ref} className={cn("nr-sheet-overlay fixed inset-0 z-50 bg-black/55 backdrop-blur-[3px]",className)} {...props}/>;
});

const sideClasses={
 right:"inset-y-0 right-0 h-full w-[min(92vw,720px)] border-l nr-sheet-right",
 left:"inset-y-0 left-0 h-full w-[min(92vw,520px)] border-r nr-sheet-left",
 bottom:"inset-x-0 bottom-0 max-h-[85vh] w-full border-t nr-sheet-bottom",
};

export const SheetContent=React.forwardRef(function SheetContent({side="right",size="default",className,children,showClose=true,...props},ref){
 const widthClass=size==="wide"?"w-[min(95vw,980px)]":size==="narrow"?"w-[min(90vw,460px)]":"";
 return <SheetPortal>
  <SheetOverlay/>
  <DialogPrimitive.Content ref={ref} className={cn("nr-sheet-content fixed z-50 flex flex-col gap-4 border-border bg-popover p-6 text-popover-foreground shadow-2xl outline-none",sideClasses[side]||sideClasses.right,widthClass,className)} {...props}>
   <div className="nr-sheet-scroll min-h-0 flex-1 overflow-y-auto pr-1">{children}</div>
   {showClose?<DialogPrimitive.Close className="absolute right-4 top-4 inline-flex size-8 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-label="Close panel"><X size={16}/><span className="sr-only">Close</span></DialogPrimitive.Close>:null}
  </DialogPrimitive.Content>
 </SheetPortal>;
});

export function SheetHeader({className,...props}){return <div className={cn("flex flex-col gap-1 border-b border-border pb-3 pr-10 text-left",className)} {...props}/>;}
export function SheetFooter({className,...props}){return <div className={cn("mt-auto flex flex-wrap items-center justify-end gap-2 border-t border-border pt-3",className)} {...props}/>;}
export const SheetTitle=React.forwardRef(function SheetTitle({className,...props},ref){return <DialogPrimitive.Title ref={ref} className={cn("text-base font-semibold tracking-tight",className)} {...props}/>;});
export const SheetDescription=React.forwardRef(function SheetDescription({className,...props},ref){return <DialogPrimitive.Description ref={ref} className={cn("text-xs leading-5 text-muted-foreground",className)} {...props}/>;});
