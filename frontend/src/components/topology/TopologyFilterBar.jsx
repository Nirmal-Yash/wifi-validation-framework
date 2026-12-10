import React from "react";
import { Search } from "lucide-react";
import { StatusBadge } from "../ui";

export function TopologyFilterBar({
  nodes,
  linksCount = 0,
  renderNodes,
  deviceRows,
  nodeSearch,
  setNodeSearch,
  roleFilter,
  setRoleFilter,
  zoneFilter,
  setZoneFilter,
  healthFilter,
  setHealthFilter,
  resetFilters,
  activeLabId,
  providerBinding,
  binding,
}) {
  const matchCount = nodes.filter((node) => {
    const q = nodeSearch.trim().toLowerCase();
    if (!q) return true;
    return [node.name, node.id, node.node_type, node.template_id, node.vendor].some((value) =>
      String(value || "").toLowerCase().includes(q)
    );
  }).length;

  const zones = [
    ...new Set(
      renderNodes
        .map((n) => {
          const d = deviceRows.find((dev) => dev.logical_node_id === n.id || dev.device_key === n.id);
          return d?.location || d?.zone || n.properties?.zone || "";
        })
        .filter(Boolean)
    ),
  ];

  const hasFilter = roleFilter !== "ALL" || zoneFilter !== "ALL" || healthFilter !== "ALL";

  return (
    <div className="topology-canvas-hud-top">
      <label className="topology-canvas-search-pill">
        <Search size={13} aria-hidden="true" />
        <input
          aria-label="Search topology nodes"
          value={nodeSearch}
          onChange={(event) => setNodeSearch(event.target.value)}
          placeholder="Find node…"
        />
        <span className="muted" role="status">{matchCount}/{nodes.length}</span>
      </label>
      <div className="topology-hud-pill" style={{ display: "flex", gap: 6, alignItems: "center", minHeight: "36px" }}>
        <select aria-label="Filter by role" value={roleFilter} onChange={(e) => setRoleFilter(e.target.value)} style={{ fontSize: "12px", background: "transparent" }}>
          <option value="ALL">All roles</option>
          <option value="ROUTER">Routers</option>
          <option value="SWITCH">Switches</option>
          <option value="ACCESS_POINT">APs</option>
          <option value="CLIENT">Clients</option>
          <option value="OTHER">Servers/FW</option>
        </select>
        <select aria-label="Filter by zone" value={zoneFilter} onChange={(e) => setZoneFilter(e.target.value)} style={{ fontSize: "12px", background: "transparent" }}>
          <option value="ALL">All zones</option>
          {zones.map((z) => <option key={z} value={z}>{z}</option>)}
        </select>
        <select aria-label="Filter by health" value={healthFilter} onChange={(e) => setHealthFilter(e.target.value)} style={{ fontSize: "12px", background: "transparent" }}>
          <option value="ALL">All health</option>
          <option value="HEALTHY">Healthy</option>
          <option value="DRIFTED">Drifted</option>
          <option value="UNREACHABLE">Unreachable</option>
          <option value="UNCOVERED">Uncovered</option>
        </select>
        {hasFilter || nodeSearch.trim() ? (
          <button
            type="button"
            className="text-link text-xs"
            onClick={resetFilters}
          >
            Reset
          </button>
        ) : null}
      </div>
      <div className="topology-hud-pill" role="status">
        <span>{nodes.length} logical nodes · {linksCount} links</span>
        <StatusBadge
          value={
            !activeLabId
              ? "NOT CONFIGURED"
              : providerBinding?.error || (providerBinding?.loading && !providerBinding?.data)
              ? "UNKNOWN"
              : binding
              ? "CONFIGURED"
              : "NOT CONFIGURED"
          }
        />
      </div>
    </div>
  );
}
