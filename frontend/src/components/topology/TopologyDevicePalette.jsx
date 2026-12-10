import React from "react";
import { Crosshair, PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { Button } from "../ui/button";
import DeviceNodeGlyph from "./DeviceNodeGlyph";

export function TopologyDevicePalette({
  paletteOpen,
  setPaletteOpen,
  paletteSearch,
  setPaletteSearch,
  paletteGroups,
  paletteCategory,
  setPaletteCategory,
  filteredPalette,
  stampItem,
  setStampItem,
  canManage,
  startPaletteDrag,
  addNodeFromPalette,
}) {
  return (
    <aside className="topology-palette-rail" aria-label="Device palette">
      <div className="topology-palette-rail-header">
        {paletteOpen ? <strong>Device Palette</strong> : null}
        <Button
          type="button"
          size="icon-sm"
          variant="ghost"
          aria-label={paletteOpen ? "Collapse device palette" : "Expand device palette"}
          onClick={() => setPaletteOpen((v) => !v)}
        >
          {paletteOpen ? <PanelLeftClose size={15} /> : <PanelLeftOpen size={15} />}
        </Button>
      </div>
      {paletteOpen ? (
        <div className="topology-palette-rail-body">
          <input
            className="topology-palette-filter"
            aria-label="Filter palette devices"
            value={paletteSearch}
            onChange={(event) => setPaletteSearch(event.target.value)}
            placeholder="Search Cisco, Arista, GNS3…"
          />
          <div className="topology-palette-pills">
            {["All", ...paletteGroups].map((group) => (
              <button
                key={group}
                type="button"
                className={"topology-palette-pill" + (paletteCategory === group ? " is-active" : "")}
                onClick={() => setPaletteCategory(group)}
              >
                {group}
              </button>
            ))}
          </div>
          <div className="topology-palette-items">
            {filteredPalette.map((item) => {
              const armed = stampItem?.label === item.label;
              return (
                <div
                  key={item.label}
                  className={"topology-palette-card" + (armed ? " is-armed" : "")}
                  draggable={canManage}
                  onDragStart={(event) => startPaletteDrag(event, item)}
                >
                  <button
                    type="button"
                    className="flex flex-1 min-w-0 items-center gap-2 bg-transparent border-0 p-0 text-left text-inherit"
                    disabled={!canManage}
                    onClick={() => addNodeFromPalette(item)}
                    title={"Click to add " + item.label + " or drag onto canvas"}
                  >
                    <svg width="34" height="34" viewBox="-26 -26 52 52" className="flex-shrink-0" aria-hidden="true">
                      <DeviceNodeGlyph
                        nodeType={item.node_type}
                        vendor={item.vendor}
                        operatingSystem={item.operating_system}
                        image={item.image}
                        name={item.label}
                        scale={0.78}
                      />
                    </svg>
                    <span className="topology-palette-card-copy">
                      <strong>{item.label}</strong>
                      <small>{item.vendor} · {item.operating_system}</small>
                    </span>
                  </button>
                  <div className="topology-palette-card-actions">
                    <Button
                      type="button"
                      size="icon-sm"
                      variant={armed ? "primary" : "ghost"}
                      disabled={!canManage}
                      aria-label={armed ? "Cancel stamp placement" : "Arm stamp placement"}
                      aria-pressed={armed}
                      title={"Click-to-place mode (" + item.label + ")"}
                      onClick={() => setStampItem((current) => (current?.label === item.label ? null : item))}
                    >
                      <Crosshair size={13} />
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ) : null}
    </aside>
  );
}
