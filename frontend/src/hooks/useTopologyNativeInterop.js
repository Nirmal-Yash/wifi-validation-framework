import { api } from "@/api";
import { downloadBlobFile } from "@/utils";
import { createDefaultPresentation, fitPresentationViewport, resolveTopologyPresentation } from "@/topology-presentation";

export function useTopologyNativeInterop({
  canManage,
  projectId,
  profileId,
  revisionId,
  selectedRevision,
  presentationRevisionRows,
  loadedRevisionProfileRef,
  emptyDefinition,
  resetEditorDefinition,
  setProfileId,
  setRevisionId,
  setPresentationDraft,
  setPresentationDirty,
  setViewport,
  setActivePopout,
  setNotice,
  setError,
  profiles,
  revisions,
  nativeSources,
  presentationRevisions,
  nativeArtifacts,
  nativeOperations,
  nativeConfigurations,
  nativeReconciliations,
  packetTracerFile,
  packetTracerName,
  packetTracerScope,
  packetTracerLabId,
  setPacketTracerFile,
  setPacketTracerBusy,
  setPacketTracerResult,
  nativeFile,
  nativeName,
  nativeScope,
  nativeLabId,
  setNativeFile,
  setNativeBusy,
  setNativeImportResult,
  setNativePreviewBusy,
  setNativePreview,
  conversionSourceFile,
  conversionTemplateFile,
  conversionMapping,
  setConversionSourceFile,
  setConversionTemplateFile,
  setConversionBusy,
  setConversionReport,
  nativeConfigFile,
  nativeConfigNode,
  nativeConfigDevice,
  nativeConfigKind,
  nativeConfigFormat,
  setNativeConfigFile,
  setNativeConfigBusy,
  nativeReconciliationSource,
  nativeReconciliationPresentation,
  setNativeReconciliationBusy,
  setSelectedNativeReconciliationId,
}) {
  async function importPacketTracer(event) {
    event.preventDefault();
    if (!canManage || !projectId || !packetTracerFile || !packetTracerName.trim()) return;
    if (packetTracerScope === "LAB" && !packetTracerLabId.trim()) {
      setError("Enter the Lab ID for a Lab-scoped Packet Tracer import.");
      return;
    }
    setPacketTracerBusy(true);
    setError("");
    setNotice("");
    setPacketTracerResult(null);
    try {
      const payload = new FormData();
      payload.set("project_id", projectId);
      payload.set("name", packetTracerName.trim());
      payload.set("scope_type", packetTracerScope);
      if (packetTracerScope === "LAB") payload.set("scope_id", packetTracerLabId.trim());
      payload.set("file", packetTracerFile);
      const result = await api.importPacketTracerTopology(payload);
      setPacketTracerResult(result);
      loadedRevisionProfileRef.current = result.profile.profile_id;
      setProfileId(result.profile.profile_id);
      setRevisionId(result.revision.revision_id);
      const importedDef = result.revision.definition || emptyDefinition();
      resetEditorDefinition(importedDef);
      const defaultPres = createDefaultPresentation(importedDef);
      setPresentationDraft(defaultPres);
      setPresentationDirty(false);
      setViewport(fitPresentationViewport(resolveTopologyPresentation(importedDef, defaultPres).nodes));
      setNotice("Packet Tracer project imported as a new immutable native source and a DRAFT topology revision. Provider templates remain unmapped until explicitly selected.");
      setPacketTracerFile(null);
      setActivePopout("");
      await Promise.allSettled([profiles.reload(), revisions.reload(), nativeSources.reload()]);
    } catch (exc) {
      setError(exc.message || "Packet Tracer import failed.");
    } finally {
      setPacketTracerBusy(false);
    }
  }

  async function exportPacketTracer(sourceId) {
    if (!canManage || !profileId || !revisionId) return;
    setPacketTracerBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await api.exportPacketTracerRevision(profileId, sourceId, revisionId);
      downloadBlobFile(result.blob, result.filename || "packet-tracer-export.pkt");
      setNotice("Packet Tracer .pkt export generated and codec-read-back verified. Reopening in the Packet Tracer desktop application has not been verified by this environment.");
    } catch (exc) {
      setError(exc.message || "Packet Tracer export failed.");
    } finally {
      setPacketTracerBusy(false);
    }
  }

  async function previewNativeProject(fileOverride) {
    const file = fileOverride || nativeFile;
    if (!projectId || !file || typeof api.previewNativeTopology !== "function") return null;
    setNativePreviewBusy?.(true);
    setError("");
    setNativePreview?.(null);
    try {
      const payload = new FormData();
      payload.set("project_id", projectId);
      payload.set("file", file);
      const res = await api.previewNativeTopology(payload);
      setNativePreview?.(res);
      return res;
    } catch (exc) {
      setError(exc.message || "Native topology compatibility preview failed.");
      return null;
    } finally {
      setNativePreviewBusy?.(false);
    }
  }

  async function importNativeProject(event) {
    event.preventDefault();
    if (!canManage || !projectId || !nativeFile || !nativeName.trim()) return;
    if (nativeScope === "LAB" && !nativeLabId.trim()) {
      setError("Enter the Lab ID for a Lab-scoped native topology import.");
      return;
    }
    setNativeBusy(true);
    setError("");
    setNotice("");
    setNativeImportResult(null);
    try {
      const payload = new FormData();
      payload.set("project_id", projectId);
      payload.set("name", nativeName.trim());
      payload.set("scope_type", nativeScope);
      if (nativeScope === "LAB") payload.set("scope_id", nativeLabId.trim());
      payload.set("file", nativeFile);
      const result = await api.importNativeTopology(payload);
      setNativeImportResult(result);
      loadedRevisionProfileRef.current = result.profile.profile_id;
      setProfileId(result.profile.profile_id);
      setRevisionId(result.revision.revision_id);
      const importedDef = result.revision.definition || emptyDefinition();
      resetEditorDefinition(importedDef);
      const importedPres = result.presentation?.presentation || createDefaultPresentation(importedDef);
      setPresentationDraft(importedPres);
      setPresentationDirty(false);
      if (importedPres.viewport?.width && importedPres.viewport?.height) {
        setViewport({
          x: importedPres.viewport.x,
          y: importedPres.viewport.y,
          width: importedPres.viewport.width,
          height: importedPres.viewport.height,
        });
      } else {
        setViewport(fitPresentationViewport(resolveTopologyPresentation(importedDef, importedPres).nodes));
      }
      setNativeFile(null);
      setActivePopout("");
      setNotice(`${result.report?.format_id} project imported into a new DRAFT topology profile. Publish the canonical and presentation revisions before export.`);
      await Promise.allSettled([profiles.reload(), revisions.reload(), presentationRevisions.reload(), nativeArtifacts.reload()]);
    } catch (exc) {
      setError(exc.message || "Native topology import failed.");
    } finally {
      setNativeBusy(false);
    }
  }

  async function convertNativeProject(event) {
    event.preventDefault();
    if (!canManage || !projectId || !conversionSourceFile || !conversionTemplateFile) return;
    setConversionBusy(true);
    setError("");
    setNotice("");
    setConversionReport(null);
    try {
      const payload = new FormData();
      payload.set("project_id", projectId);
      payload.set("source_file", conversionSourceFile);
      payload.set("target_template", conversionTemplateFile);
      if (conversionMapping.trim()) payload.set("mapping_json", conversionMapping.trim());
      const result = await api.convertNativeTopology(payload);
      downloadBlobFile(result.blob, result.filename || "native-topology-conversion");
      setConversionSourceFile(null);
      setConversionTemplateFile(null);
      setConversionReport(result.report || null);
      await nativeOperations.reload().catch(() => null);
      setNotice("Structure-preserving cross-vendor project created from the destination template. Review the conversion report; configurations, models and assets are not translated.");
    } catch (exc) {
      setError(exc.message || "Cross-vendor topology conversion failed.");
    } finally {
      setConversionBusy(false);
    }
  }

  async function saveNativeConfiguration(event) {
    event.preventDefault();
    if (!canManage || !profileId || !selectedRevision || selectedRevision.status !== "PUBLISHED" || !nativeConfigFile || !nativeConfigNode || !nativeConfigDevice) return;
    setNativeConfigBusy(true);
    setError("");
    setNotice("");
    try {
      const payload = new FormData();
      payload.set("topology_revision_id", selectedRevision.revision_id);
      payload.set("logical_node_id", nativeConfigNode);
      payload.set("device_id", nativeConfigDevice);
      payload.set("configuration_kind", nativeConfigKind);
      payload.set("format_id", nativeConfigFormat);
      payload.set("file", nativeConfigFile);
      await api.createNativeConfigurationSnapshot(profileId, payload);
      setNativeConfigFile(null);
      await nativeConfigurations.reload().catch(() => null);
      setNotice("Immutable native configuration snapshot saved with the observed platform/version and capability SHA-256.");
    } catch (exc) {
      setError(exc.message || "Native configuration snapshot could not be saved.");
    } finally {
      setNativeConfigBusy(false);
    }
  }

  async function downloadNativeConfiguration(snapshotId) {
    try {
      const result = await api.downloadNativeConfigurationSnapshot(profileId, snapshotId);
      downloadBlobFile(result.blob, result.filename || "native-configuration.txt");
    } catch (exc) {
      setError(exc.message || "Native configuration download failed.");
    }
  }

  async function createNativeReconciliation() {
    if (!canManage || !profileId || !selectedRevision || selectedRevision.status !== "PUBLISHED" || !nativeReconciliationSource || !nativeReconciliationPresentation) return;
    setNativeReconciliationBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await api.reconcileNativeTopology(profileId, {
        topology_revision_id: selectedRevision.revision_id,
        presentation_id: nativeReconciliationPresentation.presentation_id,
        source_id: nativeReconciliationSource.source_id,
      });
      setSelectedNativeReconciliationId(result.reconciliation_id);
      await Promise.all([
        nativeReconciliations.reload().catch(() => null),
        nativeOperations.reload().catch(() => null),
      ]);
      setNotice("Immutable native reconciliation snapshot saved. Review findings and any recovery-required operations before planning further changes.");
    } catch (exc) {
      setError(exc.message || "Native topology reconciliation failed.");
    } finally {
      setNativeReconciliationBusy(false);
    }
  }

  async function exportNativeProject(sourceId) {
    if (!canManage || !profileId || !selectedRevision) return;
    const presentation = presentationRevisionRows.find(
      (item) => item.status === "PUBLISHED" && item.source_artifact_id === sourceId && item.topology_revision_id === revisionId
    );
    if (selectedRevision.status !== "PUBLISHED" || !presentation) {
      setError("Publish the selected topology revision and its matching native presentation snapshot before exporting.");
      return;
    }
    setNativeBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await api.exportNativeTopologyArtifact(profileId, sourceId, revisionId, presentation.presentation_id);
      downloadBlobFile(result.blob, result.filename || "native-topology-export");
      await nativeOperations.reload().catch(() => null);
      setNotice("Native project serialized and source-integrity checked. The originating GNS3, CML or EVE-NG application reopen is still an external acceptance test.");
    } catch (exc) {
      setError(exc.message || "Native topology export failed.");
    } finally {
      setNativeBusy(false);
    }
  }

  return {
    importPacketTracer,
    exportPacketTracer,
    previewNativeProject,
    importNativeProject,
    convertNativeProject,
    saveNativeConfiguration,
    downloadNativeConfiguration,
    createNativeReconciliation,
    exportNativeProject,
  };
}
