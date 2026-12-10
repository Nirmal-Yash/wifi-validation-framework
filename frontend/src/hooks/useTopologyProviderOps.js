import { useEffect } from "react";
import { api } from "@/api";

export function useTopologyProviderOps({
  projectId,
  activeLabId,
  profileId,
  revisionId,
  selectedRevision,
  nodes,
  viewport,
  providerDevices,
  resetEditorDefinition,
  setEditorDefinition,
  setSyncDevicesBusy,
  setSavingLayout,
  setUserLayoutDirty,
  setNotice,
  setError,
}) {
  useEffect(() => {
    let active = true;
    if (!revisionId || typeof api.topologyUserLayout !== "function") return undefined;
    api
      .topologyUserLayout(revisionId, projectId || "")
      .then((res) => {
        if (!active || !res?.positions || !Object.keys(res.positions).length) return;
        setEditorDefinition(
          (cur) => ({
            ...cur,
            nodes: (cur.nodes || []).map((n) =>
              res.positions[n.id] ? { ...n, x: res.positions[n.id].x, y: res.positions[n.id].y } : n
            ),
          }),
          { record: false }
        );
        setUserLayoutDirty(false);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [revisionId, projectId]);

  async function syncRevisionToDevices() {
    if (!profileId || !revisionId || !activeLabId || typeof api.syncTopologyDevices !== "function") return;
    setSyncDevicesBusy(true);
    setError("");
    try {
      const res = await api.syncTopologyDevices(profileId, revisionId, { lab_id: activeLabId });
      await providerDevices.reload().catch(() => null);
      setNotice(`Synced ${res?.created?.length || 0} new and ${res?.updated?.length || 0} existing device(s) into Inventory.`);
    } catch (exc) {
      setError(exc.message || "Device synchronization failed.");
    } finally {
      setSyncDevicesBusy(false);
    }
  }

  async function saveUserCanvasLayout() {
    if (!revisionId || typeof api.saveTopologyUserLayout !== "function") return;
    setSavingLayout(true);
    try {
      const positions = Object.fromEntries(nodes.map((n) => [n.id, { x: n.x, y: n.y }]));
      await api.saveTopologyUserLayout(revisionId, { project_id: projectId || undefined, positions, viewport });
      setUserLayoutDirty(false);
      setNotice("Personal canvas layout saved without mutating the immutable TopologyRevision.");
    } catch (exc) {
      setError(exc.message || "Failed to save canvas layout.");
    } finally {
      setSavingLayout(false);
    }
  }

  async function discardUserCanvasLayout() {
    if (revisionId && typeof api.resetTopologyUserLayout === "function") {
      await api.resetTopologyUserLayout(revisionId, projectId || "").catch(() => {});
    }
    if (selectedRevision?.definition) resetEditorDefinition(selectedRevision.definition);
    setUserLayoutDirty(false);
  }

  return {
    syncRevisionToDevices,
    saveUserCanvasLayout,
    discardUserCanvasLayout,
  };
}
