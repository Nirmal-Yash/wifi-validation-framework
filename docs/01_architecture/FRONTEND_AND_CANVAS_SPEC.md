# Frontend & Interactive Canvas Specification

> **Reconciliation Note:** This specification supersedes the historical Flask/Jinja guidance in [FRONTEND_DESIGN.md](../FRONTEND_DESIGN.md). The canonical runtime UI is **React 19 + Vite 8 + Tailwind CSS v4 + Radix UI + TanStack Query**, rendered standalone or inside **Tauri v2**.

## 1. Frontend Architecture & Bundle Optimization

- **Routing & Code Splitting (`frontend/src/App.jsx`):** All 14 post-authentication routed page bundles load asynchronously via `React.lazy` inside a `<Suspense>` boundary, keeping initial sign-in and shell paint lean.
- **Chunk Strategy (`frontend/vite.config.js`):** Rolldown `manualChunks` isolates `react-vendor`, `icons-vendor` (`lucide-react`), and shared third-party dependencies for cache-friendly builds (`npm run build`).
- **Styling Layering (`frontend/src/styles/`):** Design tokens (`tokens.css`), Tailwind v4 utility classes (`styles.css`), and domain shell primitives (`product-shell.css`) avoid external CDN fonts or unescaped CSS injections.

## 2. Topology Studio Canvas (`pages/topologies.jsx` & `components/topology/`)

The Topology Studio uses a high-precision SVG viewport (`0..10000` logical space, `1000x620` default view) backed by pure functional layout/presentation helpers (`topology-editor.js`, `topology-presentation.js`):

- **Vector Device Glyphs (`components/topology/DeviceNodeGlyph.jsx`):** Distinguishes `ROUTER`, `SWITCH`, `AP`/`WIRELESS`, `FIREWALL`, `CLOUD`, `CLIENT`/`LINUX`, and `CONTROLLER` nodes with vector iconography inside each node card.
- **Interactive Minimap (`components/topology/TopologyMinimap.jsx`):** Live scaled overview showing links, nodes, active selection state, and the dashed viewport rectangle with click-to-recenter support.
- **Snap-to-Grid (`25px`):** Toggleable (`Snap grid` button) quantization during node drags along `presentationModel.grid.size`.
- **Marquee Box Selection (`Shift+Drag` or `Box select`):** Rectangular selection across empty canvas space selects multiple nodes for group dragging, copy/paste (`Ctrl/Cmd+C`/`V`), or deletion (`Delete`).
- **Zoom Percentage & Fit Controls:** Toolbar displays live zoom level (`%`), wheel pointer-anchored zoom, and deterministic `Fit to nodes`.
- **P14 Live Observation Overlay (`Live observations`):** Opt-in read-only badge overlay rendering actual P14 `GET /api/v1/labs/{lab_id}/provider-observations` node status indicators without synthesizing inferred telemetry.

## 3. Pipeline DAG Canvas (`components/pipeline-graph-editor.jsx`)

- Interactive directed acyclic graph authoring with cycle rejection (`findPipelineCycle`), dependency edge condition selectors (`SUCCESS`, `FAILURE`, `COMPLETED`), viewport zoom/fit controls, and a `readOnly` execution DAG overlay in `pages/pipelines.jsx`.
