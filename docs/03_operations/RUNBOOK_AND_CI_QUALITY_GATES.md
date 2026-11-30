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

Always inspect migration status before/after upgrades (current Alembic head: `20261130_26`, SQLite `schema_meta.version = '36'`):

```bash
python scripts/netregress_db.py --database <path> status
python scripts/netregress_db.py --database <path> backup --output <backup-path>
python scripts/netregress_db.py --database <path> upgrade
python scripts/netregress_db.py --database <path> check
```

## 3. Developer Linting Baselines

- **Python (`ruff.toml`):** Targets Python 3.12 with `E`, `F`, `B`, `S`, and `W` rule sets aligned with `netregress_security_audit.py`.
- **Frontend (`frontend/eslint.config.js`):** Flat ESLint configuration banning `eval`, implied-eval, `new Function`, and `javascript:` URLs across React 19 JSX/ESM sources.
