# NetRegress System Definition & Engineering Goals

## 1. System Definition

**NetRegress** is a **standalone, offline-first Wi-Fi Firmware Validation Runner, Topology Studio, and Multi-Vendor Network Automation Platform** shipped as:
- A local Python control-plane backend (`dashboard/`, `lib/`) backed by Alembic-governed SQLite (`alembic/`).
- A React 19 + Vite 8 + Tailwind CSS v4 + Radix UI web and desktop UI (`frontend/`).
- A Tauri v2 Linux desktop application packaging the UI and loopback Python sidecar (`src-tauri/`).

## 2. Core Capabilities & Domain Boundaries

| Domain | Canonical Backend Owner | UI Module | Contract Boundary |
|---|---|---|---|
| **Validation Runs & Release Gates** | `lib/services/run_process.py`, `dashboard/query.py` | `pages/runs.jsx`, `pages/run.jsx`, `pages/quality.jsx` | Immutable evidence, deterministic baseline comparison, release waivers |
| **Visual Topology Studio & Native Interop** | `lib/services/topology_studio.py`, `lib/native_topology/` | `pages/topologies.jsx`, `components/topology/` | Provider-independent logical intent vs. GNS3/CML/EVE-NG/PKT presentation & source codecs |
| **Network Intent & Multi-Vendor Compilation** | `lib/services/network_intent.py`, `network_intent_compiler.py` | `pages/network-intent.jsx` | Intent profiles compiled cleanly to vendor adapters + immutable config snapshots |
| **Pipeline DAG Orchestration** | `lib/services/pipeline_service.py`, `dashboard/routes/pipelines.py` | `pages/pipelines.jsx`, `components/pipeline-graph-editor.jsx` | Backward-compatible DAG scheduling, cycle rejection, lease recovery |
| **Infrastructure Lifecycle (OpenTofu)** | `lib/services/infrastructure_automation.py`, `dashboard/routes/infrastructure.py` | `pages/infrastructure.jsx` | Explicitly approved plan/apply/reconcile/recover workflows |
| **Identity, RBAC, Credential Vault & Posture** | `lib/services/identity.py`, `credential_vault.py`, `security_posture.py` | `pages/admin.jsx`, `pages/configuration.jsx` | DB-enforced RBAC, OS-backed Credential Vault, immutable audit checkpoints |

## 3. Explicit Non-Goals & Scope Guardrails

To preserve reliability, auditability, and air-gapped Linux runner determinism:
1. **No AI / LLM / Agent Runtime Bloat:** Network intent, validation verdicts, and release gates must remain 100% deterministic and cryptographically auditable.
2. **No Speculative Multi-Tenant Cloud Control Plane:** Organization/Project/Lab scoping is enforced locally in SQLite for standalone engineering labs without external SaaS runtime dependencies.
3. **No Implicit Destructive State Changes:** Every firmware flash, OpenTofu apply/destroy, pipeline recovery, or audit seal requires explicit user confirmation, RBAC authorization, and `Idempotency-Key` replay protection.
