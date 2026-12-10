# Operations Runbook & CI Quality Gates

## 1. Hosted CI Matrix

NetRegress enforces exact-commit quality on `main` across two GitHub Actions workflows:

- **`NetRegress quality gates` (`.github/workflows/netregress-quality.yml`):**
  1. **Frontend tests & production build (`Node 22.22.2`):** `npm ci` -> `npm test` (Vitest) -> `npm run build` (Vite + Rolldown chunking).
  2. **Backend session, RBAC, Run & evidence contracts (`Python 3.12`):** Hash-verified `requirements.lock` -> `pip check` -> shell entry-point syntax checks -> `scripts/netregress_security_audit.py --strict` -> `tests/test_api_security.py` -> full correctness suite (`tests/` + `ci_tests/test_release_gate.py`) -> repeated concurrency/reliability gate (`scripts/ci_reliability_gate.py`).
  3. **Dashboard startup, proxy & session smoke:** Launches full backend + Vite proxy and verifies live authentication, CSRF, and session lifecycle (`scripts/test_dashboard_startup.sh`).
- **`NetRegress Linux desktop packages` (`.github/workflows/desktop-linux.yml`):**
  - Builds signed `.deb` and `AppImage` installers on both **Ubuntu 22.04** and **Ubuntu 24.04**, verifying backend bundling (`PyInstaller`) and desktop smoke execution.

## 2. Database Upgrades & Backup Verification

Always inspect migration status before/after upgrades (current Alembic head: `20261210_33`, SQLite `schema_meta.version = '43'`):

```bash
python scripts/netregress_db.py --database <path> status
python scripts/netregress_db.py --database <path> backup --output <backup-path>
python scripts/netregress_db.py --database <path> upgrade
python scripts/netregress_db.py --database <path> check
```

## 3. Developer Runtime & Linting Baselines

- **Python (`3.11–3.14`, `ruff.toml`):** Local setups run cleanly on Python `3.11` through **`3.14`** (`RunnerDoctor` enforces `sys.version_info >= (3, 11)`; optional P10 Ansible requires `3.12–3.14`). Hosted backend CI executes on `Python 3.12`, so [ruff.toml](../../ruff.toml) pins `target-version = "py312"` (`E`, `F`, `B`, `S`, `W` aligned with `netregress_security_audit.py`) to avoid introducing syntax unavailable in `3.12`.
- **Frontend (`frontend/eslint.config.js`):** Flat ESLint configuration banning `eval`, implied-eval, `new Function`, and `javascript:` URLs across React 19 JSX/ESM sources; CI enforces `Node 22.22.2` (`package.json` supports `22.22.2+`, `24.15+`, or `26+`).

## 4. Major Execution & Setup Options

- **Dashboard & Auth Lifecycle (`scripts/start_dashboard.sh`):** Supports `PYTHON=/path/to/python3.14`, `NETREGRESS_PORT` (`5050`), `NETREGRESS_FRONTEND_PORT` (`5173`), `NETREGRESS_LOCAL_DIR` (`.local`), `NETREGRESS_DISABLE_LEGACY_UI=1` (`410 Gone` on legacy Jinja routes), and `--reset-owner`.
- **Installer & Doctor (`scripts/netregress_install.py`, `scripts/netregress_doctor.py`):** Support `--database`, `--local-dir`, `--skip-database`, `--check-only`, `--check-dashboard`, and `--include-lab-tools`.
- **Pipeline DAG Worker (`scripts/netregress_pipeline_worker.py`):** Supports `--database`, `--worker-id`, `--poll-interval`, and `--once`.
- **Lab Provisioning (`scripts/netregress_lab_setup.py`, `wifi_lab_reprovision_robust.sh`):** Support `--lab-id`, `--action plan|apply --confirm`, `--ssid`, and scoped pytest modes (`--run-ci-tests`, `--run-real-lab-tests`, `--run-full-suite`, `--repro-test`).
- **Complete CLI & Env Reference:** See Section 14 of [STANDALONE_INSTALLATION_AND_OPERATIONS.md](../STANDALONE_INSTALLATION_AND_OPERATIONS.md#14-comprehensive-cli--environment-options-matrix).
