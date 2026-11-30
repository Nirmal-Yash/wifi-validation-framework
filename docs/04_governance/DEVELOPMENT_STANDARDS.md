# Engineering & Maintainability Standards

## 1. Backend API Modularization (`dashboard/`)

- `dashboard/api_v1.py` exposes `create_api_blueprint(query, auth_manager)` and builds a typed `ApiContext` (`dashboard/routes/_context.py`).
- Domain route groups register onto `api` via `register_*_routes(api, ctx)` inside `dashboard/routes/` (`pipelines.py`, `infrastructure.py`, `security.py`).
- Every new API route MUST:
  1. Enforce explicit `require_permission(...)` with Project or Global scope.
  2. Use `idempotency_preflight` / `idempotency_store_response` on state-creating mutations.
  3. Declare matching path, parameters, permission requirements, and status codes in `docs/openapi.yaml` (`tests/test_openapi_contract.py` fails on any bidirectional route drift).

## 2. Frontend Component Modularity (`frontend/src/`)

- Keep page-level modules focused on data loading, permissions (`canPerform`), and composition; extract reusable interactive SVG/DOM widgets under `frontend/src/components/<domain>/` (e.g., `components/topology/DeviceNodeGlyph.jsx`, `components/topology/TopologyMinimap.jsx`).
- Gate optional read loaders on caller permissions so Viewer/Operator views never trigger avoidable `403` requests.
- Add Vitest coverage (`frontend/src/test/`) using mocked `@/api` contracts for every interactive toolbar control and permission guard.

## 3. Repository & Cross-Platform Discipline

- All tracked source, shell, markdown, and YAML files use **UTF-8 without BOM and LF (`\n`) line endings**.
- Historical milestone logs and phase audits live in `docs/archive/`; active engineering documentation resides in `docs/01_architecture/`, `docs/02_security/`, `docs/03_operations/`, and `docs/04_governance/`.
