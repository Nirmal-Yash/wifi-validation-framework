import React from "react";

/**
 * Interactive SVG minimap showing full world extent, nodes, links and current pan/zoom viewport.
 */
export default function TopologyMinimap({
  nodes = [],
  links = [],
  nodeById = {},
  viewport = { x: 0, y: 0, width: 1000, height: 620 },
  selectedNodes = [],
  onJumpViewport,
}) {
  if (!nodes.length) return null;

  const xs = nodes.map((item) => Number(item.canvasX ?? item.x) || 0);
  const ys = nodes.map((item) => Number(item.canvasY ?? item.y) || 0);
  const minX = Math.min(0, viewport.x, ...xs.map((v) => v - 120));
  const minY = Math.min(0, viewport.y, ...ys.map((v) => v - 120));
  const maxX = Math.max(1000, viewport.x + viewport.width, ...xs.map((v) => v + 120));
  const maxY = Math.max(620, viewport.y + viewport.height, ...ys.map((v) => v + 120));
  const worldW = Math.max(100, maxX - minX);
  const worldH = Math.max(62, maxY - minY);

  function handlePointerDown(event) {
    event.stopPropagation();
    if (!onJumpViewport) return;
    const rect = event.currentTarget.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const worldX = minX + ((event.clientX - rect.left) / rect.width) * worldW;
    const worldY = minY + ((event.clientY - rect.top) / rect.height) * worldH;
    onJumpViewport(worldX, worldY);
  }

  return (
    <div
      className="topology-minimap"
      onPointerDown={(event) => event.stopPropagation()}
      aria-label="Topology canvas minimap"
    >
      <svg
        viewBox={`${minX} ${minY} ${worldW} ${worldH}`}
        preserveAspectRatio="xMidYMid meet"
        onPointerDown={handlePointerDown}
        role="img"
        aria-label="Topology minimap viewport radar"
      >
        <rect x={minX} y={minY} width={worldW} height={worldH} fill="var(--card)" fillOpacity="0.92" />
        {links.map((link) => {
          const src = nodeById[link.source_node_id];
          const dst = nodeById[link.target_node_id];
          if (!src || !dst) return null;
          return (
            <line
              key={link.id}
              x1={src.canvasX}
              y1={src.canvasY}
              x2={dst.canvasX}
              y2={dst.canvasY}
              stroke="var(--border)"
              strokeWidth={Math.max(2, worldW * 0.004)}
            />
          );
        })}
        {nodes.map((node) => {
          const isSelected = selectedNodes.includes(node.id);
          return (
            <circle
              key={node.id}
              cx={node.canvasX}
              cy={node.canvasY}
              r={Math.max(10, worldW * 0.012)}
              fill={isSelected ? "var(--primary)" : "var(--foreground)"}
              fillOpacity={isSelected ? 1 : 0.65}
            />
          );
        })}
        <rect
          x={viewport.x}
          y={viewport.y}
          width={viewport.width}
          height={viewport.height}
          fill="var(--primary)"
          fillOpacity="0.1"
          stroke="var(--primary)"
          strokeWidth={Math.max(4, worldW * 0.006)}
          strokeDasharray={`${Math.max(12, worldW * 0.02)} ${Math.max(8, worldW * 0.014)}`}
        />
      </svg>
    </div>
  );
}
