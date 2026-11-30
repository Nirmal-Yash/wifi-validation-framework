# NetRegress Engineering Documentation Index

**NetRegress** is an offline-first Linux **Wi-Fi Firmware Validation Runner, Visual Topology Studio, and Multi-Vendor Network Automation Platform** shipped as a local Python API/backend, React + Vite UI, and Tauri v2 desktop package.

---

## Enterprise Documentation Pillars

### 1. System Architecture & UI/Canvas Specifications (`docs/01_architecture/`)
- [SYSTEM_DEFINITION_AND_GOALS.md](01_architecture/SYSTEM_DEFINITION_AND_GOALS.md) — Canonical system definition, domain ownership map, and explicit non-goals.
- [FRONTEND_AND_CANVAS_SPEC.md](01_architecture/FRONTEND_AND_CANVAS_SPEC.md) — React 19 / Vite 8 / Tauri UI architecture, lazy route splitting, and Topology Studio canvas controls (`DeviceNodeGlyph`, `TopologyMinimap`, `25px` snap-to-grid, marquee box selection, P14 live observations).
- [openapi.yaml](openapi.yaml) — Versioned `/api/v1` HTTP contract enforced bidirectionally (`181` route-methods) by `tests/test_openapi_contract.py`.
- Historical foundation notes: [02_SYSTEM_ARCHITECTURE_DATA_API.md](02_SYSTEM_ARCHITECTURE_DATA_API.md), [05_ARCHITECTURE_DECISIONS_AND_BUSINESS_LOGIC.md](05_ARCHITECTURE_DECISIONS_AND_BUSINESS_LOGIC.md), [07_TARGET_ARCHITECTURE.md](07_TARGET_ARCHITECTURE.md), [FRONTEND_DESIGN.md](FRONTEND_DESIGN.md).

### 2. Security Architecture & Compliance (`docs/02_security/`)
- [SECURITY_ARCHITECTURE.md](02_security/SECURITY_ARCHITECTURE.md) — Authentication, CSRF/origin boundaries, SQLite trigger RBAC, persistent login rate limiting, Credential Vault & SHA-256 cryptographic audit checkpoints.
- [HARDENING_AND_COMPLIANCE_GUIDE.md](02_security/HARDENING_AND_COMPLIANCE_GUIDE.md) — Deployment hardening checklist (`NETREGRESS_DISABLE_LEGACY_UI=1`, `NETREGRESS_SESSION_SECRET`) and `scripts/netregress_security_audit.py --strict` (`netregress-security-audit.v3`).
- Historical security reference: [SECURITY_AND_SAAS.md](SECURITY_AND_SAAS.md).

### 3. Operations, Installation & CI Runbooks (`docs/03_operations/`)
- [STANDALONE_INSTALLATION_AND_OPERATIONS.md](STANDALONE_INSTALLATION_AND_OPERATIONS.md) — Standalone Linux installation, packaging, systemd/service operation, backups, and diagnostics.
- [UPGRADE_AND_FIRST_RUN_GUIDE.md](UPGRADE_AND_FIRST_RUN_GUIDE.md) — Clean-machine first run, owner bootstrap, and Alembic-governed database upgrade workflow.
- [RUNBOOK_AND_CI_QUALITY_GATES.md](03_operations/RUNBOOK_AND_CI_QUALITY_GATES.md) — GitHub Actions CI matrix, `scripts/netregress_db.py`, `ruff.toml`, and `frontend/eslint.config.js`.
- Execution & lab notes: [04_WIFI_LAB_REPRODUCTION_TESTING_OPERATIONS.md](04_WIFI_LAB_REPRODUCTION_TESTING_OPERATIONS.md), [EXECUTION_AND_ADAPTERS.md](EXECUTION_AND_ADAPTERS.md).

### 4. Governance, Traceability & Standards (`docs/04_governance/`)
- [DEVELOPMENT_STANDARDS.md](04_governance/DEVELOPMENT_STANDARDS.md) — API modularization (`dashboard/routes/`), frontend component boundaries, and LF/security discipline.
- [09_REQUIREMENT_TRACEABILITY.md](09_REQUIREMENT_TRACEABILITY.md) — Living requirement-to-verification register (`RQ-001`–`RQ-069`).
- [AGENT_CONTEXT.md](AGENT_CONTEXT.md) — Engineering handoff timeline and verified CI checkpoints.
- Product planning references: [PRD.md](PRD.md), [06_PRODUCT_REQUIREMENTS_AND_SCOPE.md](06_PRODUCT_REQUIREMENTS_AND_SCOPE.md), [01_DEVELOPMENT_PLAN_AND_ROADMAP.md](01_DEVELOPMENT_PLAN_AND_ROADMAP.md), [03_TRACEABILITY_AND_SYSTEM_READINESS.md](03_TRACEABILITY_AND_SYSTEM_READINESS.md), [08_IMPLEMENTATION_ROADMAP.md](08_IMPLEMENTATION_ROADMAP.md), [10_IMPLEMENTATION_DECISIONS.md](10_IMPLEMENTATION_DECISIONS.md), [P33_P37_PRODUCTION_READINESS.md](P33_P37_PRODUCTION_READINESS.md), [DASHBOARD_VERIFICATION_AUDIT.md](DASHBOARD_VERIFICATION_AUDIT.md).

### 5. Historical Milestone & Implementation Archive (`docs/archive/`)
- Stage foundation records (`STAGE_A`–`STAGE_G`) and expansion audits (`EXP_P01`–`EXP_P14`) have been archived under [archive/](archive/) for traceability without cluttering active engineering docs.
