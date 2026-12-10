import React from "react";
import {
  Activity, Cable, CheckSquare, ClipboardPaste, Copy, GitCommit, Grid3X3,
  Layers, LayoutGrid, Map as MapIcon, Maximize2, Redo2, RotateCcw,
  SquareDashedMousePointer, Terminal, Trash2, Undo2, Upload, ZoomIn, ZoomOut,
} from "lucide-react";
import { Button } from "../ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "../ui/tooltip";
import { StatusBadge } from "../ui";

export function IconToolButton({ label, shortcut, onClick, disabled = false, pressed, variant = "ghost", children }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          size="icon-sm"
          variant={pressed ? "primary" : variant}
          disabled={disabled}
          aria-label={label}
          aria-pressed={pressed}
          onClick={onClick}
        >
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent>
        <span>{label}</span>
        {shortcut ? <kbd className="ml-1.5 text-[10px] opacity-70 font-mono">{shortcut}</kbd> : null}
      </TooltipContent>
    </Tooltip>
  );
}

export function TopologyToolbar({
  viewport,
  defaultWidth,
  snapToGrid,
  setSnapToGrid,
  marqueeMode,
  setMarqueeMode,
  linkMode,
  setLinkMode,
  setPortSelection,
  canManage,
  nodesCount,
  autoLayoutDraft,
  layoutAlgorithm,
  setLayoutAlgorithm,
  historyRef,
  undoTopologyEdit,
  redoTopologyEdit,
  selectedNodesCount,
  selectedLink,
  copyTopology,
  pasteTopology,
  clipboardRef,
  selectAllNodes,
  deleteSelectedTopology,
  setInspectorOpen,
  showLiveObservations,
  setShowLiveObservations,
  activeLabId,
  showMinimap,
  setShowMinimap,
  layoutMode,
  setLayoutMode,
  zoomCanvas,
  fitCanvas,
  userLayoutDirty,
  hasUnsavedEdits,
  revisionId,
  canSaveLayout,
  savingLayout,
  saveUserCanvasLayout,
  discardUserCanvasLayout,
  canManageDevices,
  syncDevicesBusy,
  syncRevisionToDevices,
  deployReadinessStatus,
  setActivePopout,
}) {
  return (
    <>
      <div className="topology-studio-toolbar" role="toolbar" aria-label="Topology canvas controls">
        <IconToolButton label="Zoom in" shortcut="+" onClick={() => zoomCanvas(0.8)}><ZoomIn size={15} /></IconToolButton>
        <IconToolButton label="Zoom out" shortcut="-" onClick={() => zoomCanvas(1.25)}><ZoomOut size={15} /></IconToolButton>
        <span className="topology-zoom-pill" role="status" aria-label="Canvas zoom level">
          {Math.round((defaultWidth / Math.max(1, viewport.width)) * 100)}%
        </span>
        <IconToolButton label="Fit to nodes" shortcut="F" onClick={fitCanvas}><Maximize2 size={15} /></IconToolButton>
        <span className="topology-toolbar-sep" role="separator" aria-orientation="vertical" />
        <IconToolButton label="Snap grid" shortcut="G" pressed={snapToGrid} onClick={() => setSnapToGrid((v) => !v)}><Grid3X3 size={15} /></IconToolButton>
        <IconToolButton label="Box select" pressed={marqueeMode} onClick={() => setMarqueeMode((v) => !v)}><SquareDashedMousePointer size={15} /></IconToolButton>
        <IconToolButton label="Connect nodes" pressed={linkMode} disabled={!canManage || nodesCount < 2} onClick={() => { setLinkMode((v) => !v); setPortSelection(null); }}><Cable size={15} /></IconToolButton>
        <select
          aria-label="Auto layout algorithm"
          value={layoutAlgorithm}
          onChange={(e) => setLayoutAlgorithm(e.target.value)}
          className="h-7 rounded border border-border bg-transparent px-1.5 text-xs"
        >
          <option value="hierarchical">Hierarchical</option>
          <option value="layered">Layered</option>
          <option value="force">Force</option>
        </select>
        <IconToolButton label="Auto layout" disabled={!canManage || !nodesCount} onClick={autoLayoutDraft}><LayoutGrid size={15} /></IconToolButton>
        <span className="topology-toolbar-sep" role="separator" aria-orientation="vertical" />
        <IconToolButton label="Undo" shortcut="Ctrl+Z" disabled={!historyRef.current.canUndo} onClick={undoTopologyEdit}><Undo2 size={15} /></IconToolButton>
        <IconToolButton label="Redo" shortcut="Ctrl+Shift+Z" disabled={!historyRef.current.canRedo} onClick={redoTopologyEdit}><Redo2 size={15} /></IconToolButton>
        <IconToolButton label="Copy" shortcut="Ctrl+C" disabled={!selectedNodesCount && !selectedLink} onClick={copyTopology}><Copy size={15} /></IconToolButton>
        <IconToolButton label="Paste" shortcut="Ctrl+V" disabled={!canManage || !clipboardRef.current} onClick={pasteTopology}><ClipboardPaste size={15} /></IconToolButton>
        <IconToolButton label="Select all" shortcut="Ctrl+A" disabled={!nodesCount} onClick={selectAllNodes}><CheckSquare size={15} /></IconToolButton>
        <IconToolButton label="Delete selected" shortcut="Del" variant="destructive" disabled={!canManage || (!selectedNodesCount && !selectedLink)} onClick={() => { deleteSelectedTopology(); setInspectorOpen(false); }}><Trash2 size={15} /></IconToolButton>
        <span className="topology-toolbar-sep" role="separator" aria-orientation="vertical" />
        <IconToolButton label="Live observations" pressed={showLiveObservations} disabled={!activeLabId} onClick={() => setShowLiveObservations((v) => !v)}><Activity size={15} /></IconToolButton>
        <IconToolButton label="Toggle minimap" pressed={showMinimap} onClick={() => setShowMinimap((v) => !v)}><MapIcon size={15} /></IconToolButton>
        <Button type="button" size="sm" variant={layoutMode === "PHYSICAL" ? "default" : "outline"} aria-pressed={layoutMode === "PHYSICAL"} onClick={() => setLayoutMode((m) => (m === "LOGICAL" ? "PHYSICAL" : "LOGICAL"))}>
          <Layers size={13} />{layoutMode === "PHYSICAL" ? "Physical" : "Logical"}
        </Button>
      </div>
      <div className="topology-studio-popouts">
        {userLayoutDirty || hasUnsavedEdits ? (
          <div className="flex items-center gap-1.5 rounded border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 text-xs">
            <span>Unsaved layout changes</span>
            {revisionId && canSaveLayout ? (
              <Button type="button" size="sm" variant="ghost" loading={savingLayout} onClick={saveUserCanvasLayout}>Save</Button>
            ) : null}
            <Button type="button" size="sm" variant="ghost" onClick={discardUserCanvasLayout}><RotateCcw size={12} />Discard</Button>
          </div>
        ) : null}
        {canManageDevices && revisionId && activeLabId ? (
          <Button type="button" size="sm" variant="outline" loading={syncDevicesBusy} onClick={syncRevisionToDevices}>Sync devices</Button>
        ) : null}
        {deployReadinessStatus ? <StatusBadge value={deployReadinessStatus} /> : null}
        <Button type="button" size="sm" variant="outline" onClick={() => setActivePopout("import")}><Upload size={14} />Import</Button>
        <Button type="button" size="sm" variant="outline" onClick={() => setActivePopout("revisions")}><GitCommit size={14} />Revisions</Button>
        <Button type="button" size="sm" variant="outline" onClick={() => setActivePopout("console")}><Terminal size={14} />Console</Button>
      </div>
    </>
  );
}
