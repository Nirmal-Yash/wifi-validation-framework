# NetRegress System Definition & Engineering Goals

## 1. System Definition

**NetRegress** is a **closed-loop Network Digital Twin (NDT) & Security Operations Platform** for networking, Wi-Fi firmware validation, and NetOps/SecOps teams. Using the canonical Topology Digital Twin as the Single Source of Truth (SSOT), it connects **Design → Validation → Regression Gate → Change Orchestration → Firmware Compatibility → Deployment → Continuous Drift Detection → Knowledge Vault → Tamper-Evident Audit**, shipped as:
- A local Python control-plane backend (`dashboard/`, `lib/`) backed by Alembic-governed SQLite (`alembic/`, schema `v40`).
- A React 19 + Vite 8 + Tailwind CSS v4 + Radix UI web and desktop UI (`frontend/`).
- A Tauri v2 Linux desktop application packaging the UI and loopback Python sidecar (`src-tauri/`).

## 2. Core Capabilities & Bounded Contexts

| Domain / Bounded Context | Canonical Backend Owner | UI Module | Contract Boundary |
|---|---|---|---|
| **Topology Design & Device Sync** | `lib/services/topology_studio.py`, `topology_device_sync.py`, `lib/native_topology/` | `pages/topologies.jsx`, `components/topology/` | Provider-independent SSOT, lossless GNS3/CML/EVE-NG/PKT round-trip, health & drift overlays |
| **Change Requests & Orchestration** | `lib/services/change_request.py`, `change_orchestration.py`, `deploy_readiness.py` | `pages/runs.jsx`, `pages/configuration.jsx`, `pages/topologies.jsx` | Jira/GitHub-style ChangeRequest traceability, feature-flagged `409 REGRESSION_REQUIRED` gate, DeployReadiness verdict |
| **Firmware & Device Inventory** | `lib/services/device_inventory.py`, `firmware_compatibility.py`, `configuration_profile_service.py` | `pages/devices.jsx`, `pages/configuration.jsx` | Hardware/firmware support matrix (`FirmwareCompatibilityPolicy`) and adjacent-device protocol compatibility |
| **Observability, Drift & SOC Health** | `lib/services/device_observation.py`, `drift_detection.py`, `dashboard/query.py` | `pages/dashboard.jsx`, `pages/topologies.jsx` | Continuous severity-classified `DriftRecord` (`COSMETIC`/`FUNCTIONAL`/`SECURITY`), auto-AuditEvent, MTTD/MTTR SOC metrics |
| **Validation Runs & Security Pack** | `lib/services/run_process.py`, `test_registry.py`, `preflight_service.py` | `pages/runs.jsx`, `pages/run.jsx`, `pages/quality.jsx` | Immutable evidence, deterministic baseline comparison, firewall/ACL/VLAN/routing/auth posture tests |
| **Network Intent & Multi-Vendor Compilation** | `lib/services/network_intent.py`, `network_intent_compiler.py` | `pages/network-intent.jsx` | Intent profiles compiled cleanly to vendor adapters + immutable config snapshots |
| **Pipeline DAG & Infrastructure** | `lib/services/pipeline_service.py`, `infrastructure_automation.py`, `dashboard/routes/pipelines.py` | `pages/pipelines.jsx`, `pages/infrastructure.jsx` | Closed-loop DAG steps (`FIRMWARE_UPDATE`, `DEVICE_OBSERVE_SYNC`, `RELEASE_GATE_EVALUATE`, OpenTofu/Ansible) |
| **Identity, Security & Knowledge Vault** | `lib/services/identity.py`, `api_security.py`, `security_posture.py`, `project_knowledge.py`, `evidence_search.py` | `pages/admin.jsx`, `pages/docs.jsx` | Default-deny resource ACLs, write rate limiting, SHA-256 audit hash chains, entity-linked Knowledge Vault & FTS5 search |

## 3. Explicit Non-Goals & Scope Guardrails

To preserve reliability, auditability, and air-gapped Linux runner determinism:
1. **No AI / LLM / Agent Runtime Bloat:** Network intent, validation verdicts, and release gates must remain 100% deterministic and cryptographically auditable.
2. **No Speculative Multi-Tenant Cloud Control Plane:** Organization/Project/Lab scoping is enforced locally in SQLite for standalone engineering labs without external SaaS runtime dependencies.
3. **No Implicit Destructive State Changes:** Every firmware flash, OpenTofu apply/destroy, pipeline recovery, or audit seal requires explicit user confirmation, RBAC authorization, and `Idempotency-Key` replay protection.
