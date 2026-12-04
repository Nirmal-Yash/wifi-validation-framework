/**
 * Clipboard and keyboard-shortcut restriction helpers for sensitive inputs and protected UI chrome.
 */

export function restrictedClipboardProps({allowPaste=true}={}){
 const block=event=>{event.preventDefault();};
 const onKeyDown=event=>{
  const mod=event.ctrlKey||event.metaKey;
  if(!mod)return;
  const key=String(event.key||"").toLowerCase();
  if(key==="c"||key==="x"||(key==="v"&&!allowPaste)){
   event.preventDefault();
  }
 };
 return {
  onCopy:block,
  onCut:block,
  onDragStart:block,
  onKeyDown,
  ...(allowPaste?{}:{onPaste:block,onDrop:block}),
 };
}

export const nonSelectableChromeProps={
 onCopy:event=>{event.preventDefault();},
 onCut:event=>{event.preventDefault();},
};

export function isEditableTarget(target){
 if(!target)return false;
 const tag=String(target.tagName||"").toLowerCase();
 if(["input","textarea","select","option"].includes(tag)||target.isContentEditable)return true;
 if(typeof target.closest==="function"){
  if(target.closest('[role="menu"],[data-radix-popper-content-wrapper]'))return true;
 }
 return false;
}

export function isEditableOrModalTarget(target){
 if(typeof document!=="undefined"&&document.querySelector?.('[role="dialog"],[role="alertdialog"]'))return true;
 if(isEditableTarget(target))return true;
 if(typeof target?.closest==="function"&&target.closest('[role="dialog"]'))return true;
 return false;
}
