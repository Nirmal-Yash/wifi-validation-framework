import React from "react";
import {CheckCircle2,FileCode2,GitCommit,Server,Terminal,Upload} from "lucide-react";
import {canPerform} from "@/permissions";
import {Button,DataTable,EmptyState,ErrorState,Field,InlineNotice,LoadingState,Section,StatusBadge} from "@/components/ui";
import {ResourceSelect} from "@/components/resource-controls";
import {Dialog,DialogContent,DialogDescription,DialogHeader,DialogTitle} from "@/components/ui/dialog";
import {Sheet,SheetContent,SheetDescription,SheetHeader,SheetTitle} from "@/components/ui/sheet";
import {Tabs,TabsContent,TabsList,TabsTrigger} from "@/components/ui/tabs";

/**
 * Pop-out dialogs and slide-over drawers for Topology Studio secondary workflows:
 * Scope/Profile manager, Native Import/Export/Conversion, Revisions/Presentation, and Provider Console.
 */
export default function TopologyPopoutDrawers({
 activePopout,
 setActivePopout,
 user,
 canManage,
 canPublish,
 canManageProvider,
 canOperateProvider,
 canApplyTopology,
 projectId,
 projectRows,
 workspace,
 profileId,
 profileRows,
 selectedProfile,
 toggleProfileStatus,
 revisionId,
 revisionRows,
 selectedRevision,
 selectProjectAndReset,
 selectProfileAndReset,
 showProfileForm,
 setShowProfileForm,
 profileForm,
 setProfileForm,
 scope,
 setScope,
 createProfile,
 mutation,
 profiles,
 revisions,
 chooseRevision,
 loadDemoTopology,
 // Import/Export
 nativeName,setNativeName,nativeScope,setNativeScope,nativeLabId,setNativeLabId,setNativeFile,nativeFile,nativeBusy,importNativeProject,nativeImportResult,nativePreview,nativePreviewBusy,previewNativeProject,
 packetTracerName,setPacketTracerName,packetTracerScope,setPacketTracerScope,packetTracerLabId,setPacketTracerLabId,setPacketTracerFile,packetTracerFile,packetTracerBusy,importPacketTracer,packetTracerResult,exportPacketTracer,
 conversionSourceFile,setConversionSourceFile,conversionTemplateFile,setConversionTemplateFile,conversionMapping,setConversionMapping,conversionBusy,convertNativeProject,conversionReport,
 nativeSources,nativeArtifactRows,nativeArtifacts,exportNativeProject,
 // Revisions & Presentation
 nodes,links,validation,validationLoading,validateDraft,saveRevision,publishRevision,
 presentationRevisions,presentationRevisionRows,savePresentationSnapshot,publishPresentationSnapshot,restorePresentationViewport,presentationDirty,activePresentationRevision,definitionRef,
 nativeReconciliations,nativeReconciliationSourceRows,nativeReconciliationSource,setNativeReconciliationSourceId,nativeReconciliationPresentation,createNativeReconciliation,nativeReconciliationBusy,nativeReconciliationRows,selectedNativeReconciliation,setSelectedNativeReconciliationId,nativeOperations,nativeOperationRows,
 // Provider & Console
 activeLabId,providerBinding,binding,bindingForm,setBindingForm,saveProviderBinding,providerBusy,providerCredentials,credentialRows,deviceRows,providerError,loadProviderCatalog,providerCatalog,makeApplyPlan,refreshReconciliation,providerPlan,confirmApply,setConfirmApply,applyPublishedTopology,reconciliation,selectedProviderNodeId,inspectSelectedProviderInterfaces,providerInterfaces,operateNode,lastApply,applyHistory,sessionLogs,api,runProvider,driftRows=[],
}){
 const close=()=>setActivePopout("");

 return <>
  {/* 1. Scope & Profiles Dialog */}
  <Dialog open={activePopout==="scope"} onOpenChange={open=>!open&&close()}>
   <DialogContent className="max-w-2xl max-h-[86vh] overflow-y-auto">
    <DialogHeader>
     <DialogTitle>Workspace Scope & Topology Profiles</DialogTitle>
     <DialogDescription>Select a Project and Topology Profile or create a new logical topology profile.</DialogDescription>
    </DialogHeader>
    <div className="space-y-4">
     <div className="form-grid">
      <Field label="Project">
       <select value={projectId} onChange={event=>selectProjectAndReset(event.target.value)} disabled={false}>
        <option value="">Select Project</option>
        {projectRows.map(item=><option key={item.project_id} value={item.project_id}>{item.name} · {item.slug}</option>)}
       </select>
      </Field>
      <Field label="Profile">
       <select value={profileId} onChange={event=>selectProfileAndReset(event.target.value)} disabled={!projectId}>
        <option value="">Select topology profile</option>
        {profileRows.map(item=><option key={item.profile_id} value={item.profile_id}>{item.name} · {item.scope_type}{item.status&&item.status!=="ACTIVE"?" · "+item.status:""}</option>)}
       </select>
      </Field>
     </div>
     {selectedProfile?<div className="operations-detail-row"><span>Profile lifecycle · <strong>{selectedProfile.name}</strong></span><div className="button-row"><StatusBadge value={selectedProfile.status||"ACTIVE"}/>{canManage&&typeof toggleProfileStatus==="function"?(selectedProfile.status==="ARCHIVED"?<Button type="button" size="sm" variant="outline" loading={mutation.loading} onClick={()=>toggleProfileStatus("ACTIVE")}>Reactivate profile</Button>:<Button type="button" size="sm" variant="ghost" loading={mutation.loading} onClick={()=>toggleProfileStatus("ARCHIVED")}>Archive profile</Button>):null}</div></div>:null}
     {profiles.error?<InlineNotice tone="danger">{profiles.error.message}</InlineNotice>:null}
     {canManage?<div className="button-row">
      <Button type="button" variant="outline" onClick={()=>setShowProfileForm(value=>!value)} disabled={!projectId}>{showProfileForm?"Hide new profile form":"New profile"}</Button>
      {profileId?<Button type="button" variant="ghost" onClick={()=>{loadDemoTopology();close();}}>Load 5-node sample into draft</Button>:null}
     </div>:null}
     {showProfileForm&&canManage?<form className="form-grid" onSubmit={createProfile}>
      <Field label="Profile name" required><input value={profileForm.name} onChange={event=>setProfileForm({...profileForm,name:event.target.value})} maxLength={120} required/></Field>
      <Field label="Scope"><select value={scope.scope_type} onChange={event=>setScope({...scope,scope_type:event.target.value,scope_id:""})}><option value="PROJECT">Project</option><option value="LAB">Lab</option></select></Field>
      {scope.scope_type==="LAB"?<ResourceSelect label="Lab ID" required value={scope.scope_id} onChange={value=>setScope({...scope,scope_id:value})} items={(workspace?.labs||[]).filter(item=>item.status==="ACTIVE")} getValue={item=>item.lab_id} getLabel={item=>`${item.name} · ${item.provider_id||"lab"}`} placeholder="Select active Lab" allowManualFallback manualPlaceholder="Lab ID" ariaLabel="Lab ID"/>:null}
      <Field label="Description"><input value={profileForm.description} onChange={event=>setProfileForm({...profileForm,description:event.target.value})}/></Field>
      <div className="form-actions"><Button type="submit" loading={mutation.loading} disabled={!projectId||!profileForm.name.trim()||(scope.scope_type==="LAB"&&!scope.scope_id.trim())}>Create profile</Button></div>
     </form>:null}
    </div>
   </DialogContent>
  </Dialog>

  {/* 2. Import, Export & Cross-Vendor Interop Dialog */}
  <Dialog open={activePopout==="import"} onOpenChange={open=>!open&&close()}>
   <DialogContent className="max-w-4xl max-h-[88vh] overflow-y-auto">
    <DialogHeader>
     <DialogTitle className="flex items-center gap-2"><Upload size={17}/>Import, Export & Cross-Vendor Interop</DialogTitle>
     <DialogDescription>Import GNS3, CML, EVE-NG, or Packet Tracer projects with immutable SHA-256 provenance, or convert/export published revisions.</DialogDescription>
    </DialogHeader>
    <Tabs defaultValue="native" className="mt-2">
     <TabsList>
      <TabsTrigger value="native">Unified Native Import</TabsTrigger>
      <TabsTrigger value="pkt">Packet Tracer (.pkt)</TabsTrigger>
      <TabsTrigger value="convert">Cross-Vendor Convert</TabsTrigger>
      <TabsTrigger value="artifacts">Artifacts & Export</TabsTrigger>
     </TabsList>
     <TabsContent value="native" className="space-y-3">
      {canManage?<form className="form-grid" onSubmit={importNativeProject}>
       <Field label="New topology profile name" required><input aria-label="Native topology profile name" value={nativeName} onChange={event=>setNativeName(event.target.value)} maxLength={120} required/></Field>
       <Field label="Import scope"><select aria-label="Native topology import scope" value={nativeScope} onChange={event=>setNativeScope(event.target.value)}><option value="PROJECT">Project</option><option value="LAB">Lab</option></select></Field>
       {nativeScope==="LAB"?<ResourceSelect label="Lab ID" required value={nativeLabId} onChange={setNativeLabId} items={(workspace?.labs||[]).filter(item=>item.status==="ACTIVE")} getValue={item=>item.lab_id} getLabel={item=>`${item.name} · ${item.provider_id||"lab"}`} placeholder="Select active Lab" allowManualFallback manualPlaceholder="Lab ID" ariaLabel="Native topology Lab ID"/>:null}
       <Field label="Native project file" required><input aria-label="GNS3 CML EVE-NG or Packet Tracer project file" type="file" accept=".gns3,.yaml,.yml,.virl,.unl,.pkt,application/json,application/yaml,application/xml,text/xml,application/octet-stream" onChange={event=>{const f=event.target.files?.[0]||null;setNativeFile(f);if(f&&typeof previewNativeProject==="function")previewNativeProject(f);}} required/></Field>
       <div className="form-actions">
        {typeof previewNativeProject==="function"?<Button type="button" variant="outline" loading={nativePreviewBusy} disabled={!projectId||!nativeFile} onClick={()=>previewNativeProject(nativeFile)}>Preview compatibility</Button>:null}
        <Button type="submit" loading={nativeBusy} disabled={!projectId||!nativeFile||!nativeName.trim()||(nativeScope==="LAB"&&!nativeLabId.trim())}>Import native project</Button>
       </div>
      </form>:<p className="muted">Native project import requires topology.manage permission.</p>}
      {nativePreview?.report?<div className="topology-observed-panel space-y-1.5" role="status">
       <strong>Pre-import compatibility preview · {nativePreview.report.format_id} ({nativePreview.report.format_version})</strong>
       <p className="text-xs">{nativePreview.report.counts?.nodes||0} nodes · {nativePreview.report.counts?.links||0} links · {nativePreview.report.counts?.drawings||0} drawings · Scope: <code>{nativePreview.report.export_scope}</code></p>
       {nativePreview.report.editable_in_canvas?.length?<p className="text-xs muted">Editable in canvas: {nativePreview.report.editable_in_canvas.join(", ")}</p>:null}
       {nativePreview.report.unsupported_for_export?.length?<p className="text-xs muted">Read-only/external-only: {nativePreview.report.unsupported_for_export.join(", ")}</p>:null}
       {nativePreview.report.warnings?.length?<InlineNotice tone="warning">{nativePreview.report.warnings.join(" · ")}</InlineNotice>:null}
      </div>:null}
      {nativeImportResult?.report?<div className="topology-observed-panel">
       <strong>Native import compatibility report</strong>
       <p>{nativeImportResult.report.format_id} · {nativeImportResult.report.format_version} · {nativeImportResult.report.counts?.nodes||0} nodes · {nativeImportResult.report.counts?.links||0} links</p>
       <p className="muted">Source SHA-256 · {nativeImportResult.source?.sha256}</p>
      </div>:null}
     </TabsContent>
     <TabsContent value="pkt" className="space-y-3">
      {canManage?<form className="form-grid" onSubmit={importPacketTracer}>
       <Field label="New topology profile name" required><input aria-label="Packet Tracer profile name" value={packetTracerName} onChange={event=>setPacketTracerName(event.target.value)} maxLength={120} required/></Field>
       <Field label="Import scope"><select aria-label="Packet Tracer import scope" value={packetTracerScope} onChange={event=>setPacketTracerScope(event.target.value)}><option value="PROJECT">Project</option><option value="LAB">Lab</option></select></Field>
       {packetTracerScope==="LAB"?<ResourceSelect label="Lab ID" required value={packetTracerLabId} onChange={setPacketTracerLabId} items={(workspace?.labs||[]).filter(item=>item.status==="ACTIVE")} getValue={item=>item.lab_id} getLabel={item=>`${item.name} · ${item.provider_id||"lab"}`} placeholder="Select active Lab" allowManualFallback manualPlaceholder="Lab ID" ariaLabel="Packet Tracer Lab ID"/>:null}
       <Field label="Native .pkt file" required><input aria-label="Packet Tracer .pkt file" type="file" accept=".pkt,application/octet-stream" onChange={event=>setPacketTracerFile(event.target.files?.[0]||null)} required/></Field>
       <div className="form-actions"><Button type="submit" loading={packetTracerBusy} disabled={!projectId||!packetTracerFile||!packetTracerName.trim()||(packetTracerScope==="LAB"&&!packetTracerLabId.trim())}>Import Packet Tracer project</Button></div>
      </form>:<p className="muted">Packet Tracer import requires topology.manage permission.</p>}
      {packetTracerResult?.report?<div className="topology-observed-panel">
       <strong>Import compatibility report</strong>
       <p>{packetTracerResult.report.counts?.nodes||0} nodes · {packetTracerResult.report.counts?.links||0} links</p>
      </div>:null}
     </TabsContent>
     <TabsContent value="convert" className="space-y-3">
      {canManage?<form className="form-grid" onSubmit={convertNativeProject}>
       <Field label="Source native project" required><input aria-label="Conversion source native project" type="file" accept=".gns3,.yaml,.yml,.virl,.unl,.pkt" onChange={event=>setConversionSourceFile(event.target.files?.[0]||null)} required/></Field>
       <Field label="Destination native template" required><input aria-label="Conversion destination native template" type="file" accept=".gns3,.yaml,.yml,.virl,.unl,.pkt" onChange={event=>setConversionTemplateFile(event.target.files?.[0]||null)} required/></Field>
       <Field label="Optional explicit object mapping JSON"><textarea aria-label="Conversion object mapping JSON" rows={3} value={conversionMapping} onChange={event=>setConversionMapping(event.target.value)} placeholder='{"nodes":{"source-node":"target-node"}}'/></Field>
       <div className="form-actions"><Button type="submit" loading={conversionBusy} disabled={!projectId||!conversionSourceFile||!conversionTemplateFile}>Convert native project</Button></div>
      </form>:<p className="muted">Cross-vendor conversion requires topology.manage permission.</p>}
      {conversionReport?<div className="topology-observed-panel"><strong>Conversion report</strong><p>{conversionReport.source?.format_id} → {conversionReport.output?.format_id} · {conversionReport.counts?.nodes_mapped||0} nodes · {conversionReport.counts?.links_mapped||0} links</p></div>:null}
     </TabsContent>
     <TabsContent value="artifacts" className="space-y-4">
      {profileId?<>
       <DataTable caption="Unified native topology source artifacts" rows={nativeArtifactRows} rowKey={item=>item.source_id} columns={[
        {key:"filename",label:"Source file",render:item=><strong>{item.filename}</strong>},
        {key:"format_id",label:"Format"},{key:"format_version",label:"Version"},
        {key:"sha256",label:"SHA-256",render:item=><code>{item.sha256.slice(0,12)}…</code>},
        {key:"actions",label:"Action",render:item=><Button type="button" size="sm" variant="outline" onClick={()=>exportNativeProject(item.source_id)} loading={nativeBusy} disabled={!canManage||selectedRevision?.revision_id!==item.topology_revision_id||selectedRevision?.status!=="PUBLISHED"||!presentationRevisionRowsRefSafe(presentationRevisions,item.source_id)}>Export</Button>},
       ]} emptyTitle="No native source artifacts" emptyMessage="Import a supported native project to retain its original file provenance."/>
       <DataTable caption="Imported Packet Tracer native sources" rows={nativeSources.data?.items||[]} rowKey={item=>item.source_id} columns={[
        {key:"filename",label:"Source file",render:item=><strong>{item.filename}</strong>},
        {key:"format_version",label:"Version"},
        {key:"sha256",label:"SHA-256",render:item=><code>{item.sha256.slice(0,12)}…</code>},
        {key:"actions",label:"Action",render:item=><Button type="button" size="sm" variant="outline" onClick={()=>exportPacketTracer(item.source_id)} loading={packetTracerBusy} disabled={!canManage||!selectedRevision}>Export .pkt</Button>},
       ]} emptyTitle="No Packet Tracer sources" emptyMessage="Import a .pkt file to retain its source bytes and provenance."/>
      </>:<EmptyState title="Select a profile first" message="Choose or import a topology profile to inspect its native source artifacts."/>}
     </TabsContent>
    </Tabs>
   </DialogContent>
  </Dialog>

  {/* 3. Revisions, Validation & Presentation Dialog */}
  <Dialog open={activePopout==="revisions"} onOpenChange={open=>!open&&close()}>
   <DialogContent className="max-w-4xl max-h-[88vh] overflow-y-auto">
    <DialogHeader>
     <DialogTitle className="flex items-center gap-2"><GitCommit size={17}/>Validation, Revisions & Presentation</DialogTitle>
     <DialogDescription>Validate the working draft, save immutable topology/presentation revisions, and publish approved designs.</DialogDescription>
    </DialogHeader>
    <Tabs defaultValue="lifecycle" className="mt-2">
     <TabsList>
      <TabsTrigger value="lifecycle"><CheckCircle2 size={13}/>Validate & Publish</TabsTrigger>
      <TabsTrigger value="presentation">Canvas Presentation</TabsTrigger>
      <TabsTrigger value="reconcile">Native Reconciliation</TabsTrigger>
     </TabsList>
     <TabsContent value="lifecycle" className="space-y-4">
      <div className="operations-detail-row"><span>Current working draft</span><strong>{nodes.length} nodes · {links.length} links</strong></div>
      {selectedProfile?.status==="ARCHIVED"?<InlineNotice tone="warning">This topology profile is ARCHIVED. Reactivate it in Workspace Scope &amp; Profiles before creating or publishing revisions.</InlineNotice>:null}
      {validation?<div className="provider-plan"><p><StatusBadge value={validation.valid?"VALID":"INVALID"}/> {validation.valid?validation.node_count+" nodes · "+validation.link_count+" links · SHA-256 "+validation.content_sha256:validation.error}</p></div>:null}
      {canManage||canPublish?<div className="button-row">
       {canManage?<><Button type="button" variant="outline" onClick={validateDraft} loading={validationLoading} disabled={!profileId||revisions.loading||mutation.loading}>Validate current draft</Button>
       <Button type="button" onClick={saveRevision} loading={mutation.loading} disabled={!profileId||selectedProfile?.status==="ARCHIVED"||revisions.loading||validationLoading}>Validate and save new draft revision</Button></>:null}
       {canPublish?<Button type="button" variant="outline" onClick={publishRevision} disabled={!revisionId||selectedProfile?.status==="ARCHIVED"||selectedRevision?.status!=="DRAFT"||mutation.loading}>Publish selected revision</Button>:null}
      </div>:null}
      <Field label="Active revision">
       <select value={revisionId} onChange={event=>chooseRevision(event.target.value)}>
        <option value="">Unsaved draft</option>
        {revisionRows.map(item=><option key={item.revision_id} value={item.revision_id}>r{item.revision_number} · {item.status} · {item.content_sha256.slice(0,10)}</option>)}
       </select>
      </Field>
      <DataTable caption="Topology revision history" rows={revisionRows} rowKey={item=>item.revision_id} columns={[
       {key:"revision_number",label:"Revision"},
       {key:"content_sha256",label:"SHA-256",render:item=><code>{item.content_sha256.slice(0,14)}…</code>},
       {key:"status",label:"Status",render:item=><StatusBadge value={item.status}/>},
       {key:"created_at",label:"Created"},{key:"published_at",label:"Published"},
      ]} emptyTitle="No topology revisions" emptyMessage="Validate and save the first immutable draft revision."/>
     </TabsContent>
     <TabsContent value="presentation" className="space-y-3">
      <div className="form-actions">
       <Button type="button" variant="outline" onClick={savePresentationSnapshot} loading={mutation.loading} disabled={!canManage||!selectedRevision||JSON.stringify(definitionRef.current)!==JSON.stringify(selectedRevision.definition)||(!presentationDirty&&Boolean(activePresentationRevision))}>Save presentation revision</Button>
       {presentationRevisions.data?.items?.[0]?.presentation?.viewport?<Button type="button" variant="ghost" onClick={()=>restorePresentationViewport(presentationRevisions.data.items[0])}>Restore latest saved viewport</Button>:null}
      </div>
      <DataTable caption="Topology presentation revision history" rows={presentationRevisions.data?.items||[]} rowKey={item=>item.presentation_id} columns={[
       {key:"revision_number",label:"Revision"},
       {key:"presentation",label:"Layout",render:item=>item.presentation?.layout_origin||"NETREGRESS"},
       {key:"presentation_sha256",label:"SHA-256",render:item=><code>{item.presentation_sha256.slice(0,14)}…</code>},
       {key:"status",label:"Status",render:item=><StatusBadge value={item.status}/>},
       {key:"actions",label:"Action",render:item=>item.status==="DRAFT"&&selectedRevision?.status==="PUBLISHED"&&canPublish?<Button type="button" size="sm" variant="outline" onClick={()=>publishPresentationSnapshot(item.presentation_id)} loading={mutation.loading}>Publish</Button>:item.presentation?.viewport?<Button type="button" size="sm" variant="ghost" onClick={()=>restorePresentationViewport(item)}>Restore view</Button>:null},
      ]} emptyTitle="No presentation snapshots" emptyMessage="Capture a snapshot to persist viewport and layout independently."/>
     </TabsContent>
     <TabsContent value="reconcile" className="space-y-4">
      <div className="form-grid">
       <Field label="Published native source">
        <select aria-label="Native source for reconciliation" value={nativeReconciliationSource?.source_id||""} onChange={event=>setNativeReconciliationSourceId(event.target.value)} disabled={!nativeReconciliationSourceRows.length}>
         <option value="">Select native source</option>
         {nativeReconciliationSourceRows.map(item=><option key={item.source_id} value={item.source_id}>{item.filename} · {item.format_id}</option>)}
        </select>
       </Field>
       {canManage?<div className="form-actions"><Button type="button" onClick={createNativeReconciliation} loading={nativeReconciliationBusy} disabled={!selectedRevision||selectedRevision.status!=="PUBLISHED"||!nativeReconciliationSource||!nativeReconciliationPresentation}>Save reconciliation snapshot</Button></div>:null}
      </div>
      <DataTable caption="Immutable native topology reconciliation history" rows={nativeReconciliationRows} rowKey={item=>item.reconciliation_id} columns={[
       {key:"status",label:"Status",render:item=><StatusBadge value={item.status}/>},
       {key:"created_at",label:"Captured",render:item=>new Date(item.created_at).toLocaleString()},
       {key:"reconciliation_sha256",label:"Evidence SHA-256",render:item=><code>{item.reconciliation_sha256.slice(0,12)}…</code>},
       {key:"actions",label:"Evidence",render:item=><Button type="button" size="sm" variant="outline" onClick={()=>setSelectedNativeReconciliationId(item.reconciliation_id)}>Inspect</Button>},
      ]} emptyTitle="No reconciliation snapshots" emptyMessage="Select a published native revision and presentation, then capture a snapshot."/>
      {selectedNativeReconciliation?<div className="topology-observed-panel">
       <div className="topology-inspector-heading"><strong>Reconciliation · {selectedNativeReconciliation.reconciliation_id}</strong><StatusBadge value={selectedNativeReconciliation.status}/></div>
       <div className="operations-detail-row"><span>Native source integrity</span><StatusBadge value={selectedNativeReconciliation.details?.native_source?.integrity||"UNKNOWN"}/></div>
       <div className="operations-detail-row"><span>Provider live read-back</span><StatusBadge value={selectedNativeReconciliation.details?.operations?.topology_readback?.verified?"VERIFIED":"NOT VERIFIED"}/></div>
      </div>:null}
      <DataTable caption="Native operation audit history" rows={nativeOperationRows} rowKey={item=>item.resource_id} columns={[
       {key:"action",label:"Operation",render:item=><strong>{item.details?.operation_type||item.action||item.resource_type}</strong>},
       {key:"occurred_at",label:"Recorded",render:item=>new Date(item.occurred_at).toLocaleString()},
       {key:"resource_id",label:"ID",render:item=><code>{item.resource_id}</code>},
      ]} emptyTitle="No native operation records" emptyMessage="Imports, exports and conversions are recorded here."/>
     </TabsContent>
    </Tabs>
   </DialogContent>
  </Dialog>

  {/* 4. Provider Operations & Operational Console Slide-over Sheet */}
  <Sheet open={activePopout==="console"} onOpenChange={open=>!open&&close()}>
   <SheetContent side="right" size="wide" aria-label="Provider operations and console">
    <SheetHeader>
     <SheetTitle className="flex items-center gap-2"><Terminal size={17}/>Provider Operations & Operational Console</SheetTitle>
     <SheetDescription>Inspect provider bindings, run dry-run plans, apply published topologies, and review session logs or warnings.</SheetDescription>
    </SheetHeader>
    <Tabs defaultValue="provider" className="mt-3">
     <TabsList>
      <TabsTrigger value="provider"><Server size={13}/>Provider Operations</TabsTrigger>
      <TabsTrigger value="apply-history">Apply History</TabsTrigger>
      <TabsTrigger value="reconciliation">Reconciliation</TabsTrigger>
      <TabsTrigger value="logs">Session Logs</TabsTrigger>
      <TabsTrigger value="warnings">Warnings</TabsTrigger>
     </TabsList>
     <TabsContent value="provider" className="space-y-4">
      <div className="operations-detail-row"><span>Saved binding</span><StatusBadge value={!activeLabId?"NOT APPLICABLE":providerBinding.loading&&!providerBinding.data?"UNKNOWN":providerBinding.error?"UNKNOWN":binding?"CONFIGURED":"NOT CONFIGURED"}/></div>
      {activeLabId?<>
       {canManageProvider?<form className="form-grid" onSubmit={saveProviderBinding}>
        <Field label="Provider" required><select aria-label="Provider" value={bindingForm.provider_id||"gns3"} onChange={event=>setBindingForm({...bindingForm,provider_id:event.target.value,provider_workspace_id:"",gns3_project_id:""})}><option value="gns3">GNS3</option><option value="cml">Cisco Modeling Labs</option><option value="eve-ng">EVE-NG</option></select></Field>
        <Field label="Private controller URL" required><input value={bindingForm.endpoint_url} onChange={event=>setBindingForm({...bindingForm,endpoint_url:event.target.value})} required/></Field>
        <Field label="Provider workspace" required><input aria-label="Provider workspace ID" value={bindingForm.provider_workspace_id||""} onChange={event=>setBindingForm({...bindingForm,provider_workspace_id:event.target.value,gns3_project_id:event.target.value})} maxLength={512} required/></Field>
        <Field label="Registered controller device" required><select aria-label="Registered controller device" value={bindingForm.controller_device_id} onChange={event=>setBindingForm({...bindingForm,controller_device_id:event.target.value,credential_id:""})} required><option value="">Select device</option>{deviceRows.map(item=><option key={item.device_id} value={item.device_id}>{item.name} · {item.host}</option>)}</select></Field>
        <Field label="OS-vault API credential" required><select aria-label="OS-vault API credential" value={bindingForm.credential_id} onChange={event=>setBindingForm({...bindingForm,credential_id:event.target.value})} required><option value="">Select active API credential</option>{credentialRows.map(item=><option key={item.credential_id} value={item.credential_id}>{item.label} · {item.credential_id}</option>)}</select></Field>
        <div className="form-actions"><Button type="submit" loading={providerBusy} disabled={!activeLabId||!bindingForm.provider_id||!bindingForm.endpoint_url.trim()||!(bindingForm.provider_workspace_id||"").trim()||!bindingForm.controller_device_id||!bindingForm.credential_id}>Verify and bind provider</Button></div>
       </form>:null}
       {providerError?<InlineNotice tone="danger">{providerError}</InlineNotice>:null}
       {binding?<div className="button-row">
        <Button variant="outline" onClick={loadProviderCatalog} loading={providerBusy}>Inspect provider catalogue</Button>
        {selectedRevision?.status==="PUBLISHED"?<>
         <Button variant="outline" onClick={makeApplyPlan} loading={providerBusy}>Build dry-run plan</Button>
         <Button variant="outline" onClick={refreshReconciliation} loading={providerBusy}>Reconcile observed state</Button>
        </>:null}
        {canManageProvider?<Button variant="ghost" onClick={()=>runProvider(()=>api.archiveTopologyProvider(activeLabId).then(async res=>{await providerBinding.reload();return res;}),"Provider binding archived.")} loading={providerBusy}>Archive binding</Button>:null}
       </div>:null}
       {providerPlan?.plan?<div className="provider-plan">
        <h4>Dry-run plan · revision {providerPlan.plan.revision_id}</h4>
        <p><StatusBadge value={providerPlan.plan.can_apply?"READY":"BLOCKED"}/> {providerPlan.plan.nodes_to_create.length} nodes to create · {providerPlan.plan.links_to_create.length} links · {providerPlan.plan.conflicts.length} conflicts</p>
        {canApplyTopology&&providerPlan.plan.can_apply?<label className="confirm-operation"><input type="checkbox" checked={confirmApply} onChange={event=>setConfirmApply(event.target.checked)}/>I authorize these explicit provider node/link changes for this Lab.</label>:null}
        {canApplyTopology?<Button onClick={applyPublishedTopology} loading={providerBusy} disabled={!providerPlan.plan.can_apply||!confirmApply}>Confirm and apply topology</Button>:null}
       </div>:null}
       {lastApply?<div className="provider-plan"><h4>Latest apply · {lastApply.apply_id}</h4><StatusBadge value={lastApply.status}/></div>:null}
      </>:<InlineNotice tone="info">Bind a Lab-scoped topology profile to configure live provider orchestration.</InlineNotice>}
     </TabsContent>
     <TabsContent value="apply-history">
      {activeLabId?<DataTable caption="Topology apply history" rows={applyHistory.data?.items||[]} rowKey={item=>item.apply_id} columns={[
       {key:"apply_id",label:"Apply record",render:item=><code>{item.apply_id}</code>},
       {key:"status",label:"Status",render:item=><StatusBadge value={item.status}/>},
       {key:"revision_id",label:"Revision"},
       {key:"created_at",label:"Started",render:item=>new Date(item.created_at).toLocaleString()},
      ]} emptyTitle="No topology applies" emptyMessage="Confirmed provider applies appear here."/>:<p className="muted">Apply history requires a Lab-scoped topology profile.</p>}
     </TabsContent>
     <TabsContent value="reconciliation" className="space-y-3">
      {reconciliation?<>
       <div className="operations-detail-row"><span>Observed reconciliation</span><StatusBadge value={reconciliation.status}/></div>
       <div className="operations-detail-row"><span>Managed nodes observed</span><strong>{reconciliation.observed_managed_node_count} / {reconciliation.desired_node_count}</strong></div>
       <div className="operations-detail-row"><span>Missing nodes</span><strong>{reconciliation.missing_nodes.join(", ")||"None"}</strong></div>
       <div className="operations-detail-row"><span>Missing links</span><strong>{reconciliation.missing_links.join(", ")||"None"}</strong></div>
       {selectedProviderNodeId?<Button type="button" variant="outline" onClick={inspectSelectedProviderInterfaces} loading={providerBusy}>Inspect selected node interfaces</Button>:null}
      </>:<p className="muted">No reconciliation result has been retrieved for this revision.</p>}
      <div className="border-t border-border pt-3 space-y-2">
       <div className="operations-detail-row"><span>Health &amp; Drift ({driftRows.length} open)</span><StatusBadge value={driftRows.length?"DRIFTED":"HEALTHY"} kind="status"/></div>
       {driftRows.length?<DataTable caption="Open Lab Drift Records" rows={driftRows} rowKey={d=>d.drift_id} columns={[
        {key:"device_id",label:"Device",render:d=><code>{d.device_id}</code>},
        {key:"severity",label:"Severity",render:d=><StatusBadge value={d.severity} kind="drift"/>},
        {key:"fields",label:"Fields",render:d=>(d.drift_fields||[]).map(f=>f.field).join(", ")||"—"},
        {key:"status",label:"Status",render:d=><StatusBadge value={d.status}/>},
       ]} emptyTitle="No open drift" emptyMessage="All observed devices match baselines."/>:<EmptyState title="All synced nodes healthy" message="Zero open drift records in this Lab scope."/>}
      </div>
     </TabsContent>
     <TabsContent value="logs" className="space-y-2">
      {sessionLogs.length?sessionLogs.map(entry=><div className="topology-console-log" key={entry.id}><time>{new Date(entry.at).toLocaleTimeString()}</time><StatusBadge value={entry.level}/><span>{entry.message}</span></div>):<EmptyState title="No session activity" message="Editor actions appear here during this session."/>}
     </TabsContent>
     <TabsContent value="warnings" className="space-y-2">
      {nodes.filter(node=>!node.template_id).map(node=><div className="topology-warning-row" key={"template-"+node.id}><StatusBadge value="UNMAPPED"/> {node.name} has no provider template mapping.</div>)}
      {!nodes.some(node=>!node.template_id)?<p className="muted">No local topology warnings.</p>:null}
     </TabsContent>
    </Tabs>
   </SheetContent>
  </Sheet>
 </>;
}

function presentationRevisionRowsRefSafe(presentationRevisions,sourceId){
 return (presentationRevisions?.data?.items||[]).some(view=>view.source_artifact_id===sourceId&&view.status==="PUBLISHED");
}
