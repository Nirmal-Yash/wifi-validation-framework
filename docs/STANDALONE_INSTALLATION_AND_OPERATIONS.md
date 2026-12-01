# NetRegress Standalone Installation and Operations

This guide describes the current standalone Runner behavior. SQLite remains the local persistence authority. Alembic owns schema changes. The local dashboard and Runner can operate without a Cloud/SaaS service.

## 1. Supported runtime and prerequisites

- **Python 3.11 or newer (`3.11`, `3.12`, `3.13`, and `3.14`):** `RunnerDoctor` verifies `sys.version_info >= (3, 11)`. Hosted backend CI tests on Python `3.12`; local setups on **Python 3.14** are supported (`python3.14 -m venv wifi-venv` and `PYTHON=python3.14`, with OS C-build headers such as `python3.14-dev` / `build-essential` present if any locked source package compiles an extension wheel). Optional P10 Ansible runtime specifically requires Python `3.12–3.14`.
- Node.js version permitted by `frontend/package.json` (`^22.22.2 || ^24.15.0 || >=26.0.0`) and `npm` for the React/Vite dashboard.
- Git for source-bound release manifest operations.
- The packaged desktop qualification matrix currently covers Ubuntu 22.04 and Ubuntu 24.04. Protected GNS3/`mac80211_hwsim` lab operations remain Linux-oriented. Other distributions and desktop environments are not yet certified by the hosted package matrix.
- Direct Python dependencies are declared in `requirements.txt` and the fully resolved, SHA-256 hash-locked graph is in the tracked `requirements.lock`.

Optional protected-lab programs include `ip`, `iw`, `tcpdump`, `ssh`, `iperf3` and `tshark` (plus `sshpass` for legacy password SSH). They are checked only when the doctor or installer is invoked with `--include-lab-tools`; a workstation-only Runner does not pretend those checks were performed.

**Dependency reproducibility contract:** normal Python installation requires the tracked SHA-256 hash lock `requirements.lock`; normal frontend installation requires the tracked `frontend/package-lock.json` and uses `npm ci`. The release manifest checks both lockfiles against their direct dependency manifests and reports reproducibility as complete only when both tracked locks are valid. No unlocked fallback is permitted.

## 2. Clean installation

From the repository root (example using Python `3.14`; any Python `>= 3.11` interpreter works):

~~~bash
python3.14 -m venv wifi-venv   # or python3 -m venv wifi-venv
source wifi-venv/bin/activate
python -m pip install --require-hashes -r requirements.lock
python scripts/netregress_install.py
~~~

Available `scripts/netregress_install.py` options:
- `--check-only`: non-mutating preflight verifying repository paths, database state, and directory readiness.
- `--skip-database`: prepare `results/*` and `.local/` directories without creating or upgrading SQLite.
- `--database /abs/path/runner.sqlite`: target an explicit SQLite file instead of the default resolver (`NETREGRESS_DATABASE_PATH` / `results/test_results.db`).
- `--local-dir /abs/path/.local`: override private auth/log state directory (`NETREGRESS_LOCAL_DIR`).
- `--check-dashboard`: also verify the running local Flask API and Vite frontend endpoints.
- `--include-lab-tools`: require `ip`, `iw`, `tcpdump`, `ssh`, `iperf3`, and `tshark` on `PATH`.

Install the frontend toolchain after Node/npm have been installed:

~~~bash
cd frontend
npm ci --no-audit --no-fund
cd ..
~~~

The tracked npm lockfile is mandatory. The dashboard launcher verifies that it is a regular tracked file, includes it in the dependency fingerprint, and uses only `npm ci` when frontend dependencies are missing or stale. Missing or untracked locks cause a clear failure; unlocked installation is disabled.

## 3. Configuration and first-time authentication

Copy .env.example to .env only when you are ready to configure the deployment. Populate secrets through a protected operator channel; never commit .env, session secrets, router passwords, firmware credentials or authentication hashes. Restrict .env to owner-only access.

The standard dashboard launcher reads NETREGRESS_LOCAL_DIR and the backend/frontend port settings from a private .env when the corresponding process environment variables are not set. The process environment takes precedence. The Python database resolver loads the same protected .env with override disabled, so database selection is consistent across the dashboard, installer and database CLI. The launcher rejects .env symlinks and files accessible by group/other users.

The standard dashboard launcher uses the same persistent IdentityStore as the packaged desktop application:

~~~bash
./scripts/start_dashboard.sh
~~~

On a new database, open the local dashboard and complete the one-time Owner setup form. The username, scrypt password hash, Global Owner role and bootstrap audit event are committed to SQLite. The login form then signs in through the same /api/v1/auth/login endpoint used for every later session. The API issues an HttpOnly session cookie and CSRF token; protected requests are revalidated against persisted session state and database-backed RBAC. No default password or shell-created Owner account is used.

Existing source-checkout installs that still have .local/netregress-auth.json or NETREGRESS_AUTH_USERS_JSON are imported into IdentityStore during API startup. The database remains authoritative: an existing account's password, status, roles and memberships are never overwritten by a legacy hash. A local legacy file is archived after successful startup. Keep the private .local/ directory and database backups protected.

To reset an existing Global Owner password:

~~~bash
./scripts/start_dashboard.sh --reset-owner
~~~

This command securely prompts for the password, updates the active Global Owner in SQLite, records an audit event and revokes that account's persisted sessions. It does not rotate the signing secret or edit a separate credential file. Do not pass passwords as command-line arguments or through shell history.

The dashboard defaults to Flask on 127.0.0.1:5050 and Vite on 127.0.0.1:5173. The launcher validates distinct, non-privileged ports, starts both processes, checks the API health endpoint and frontend/API proxy, and stops both on Ctrl+C. Do not bind this local development launcher to a public interface or expose it through an unreviewed reverse proxy.

## 4. Health diagnostics

Read-only environment and database diagnostics:

~~~bash
python scripts/netregress_doctor.py
~~~

Check the running local dashboard:

~~~bash
python scripts/netregress_doctor.py --check-dashboard
~~~

Check prerequisites for the protected lab:

~~~bash
python scripts/netregress_doctor.py --include-lab-tools
~~~

Or use the corresponding python scripts/netregress_release.py doctor options.

Every check is reported as one of:

- PASS: the condition was executed and verified.
- WARNING: a non-blocking limitation or optional capability is absent.
- FAIL: a required condition is not satisfied.
- NOT_CHECKED: the operator did not request the check or the condition cannot be established from this invocation.

The doctor is read-only. It does not create runtime directories, initialize a database, migrate schema, repair permissions, start the dashboard, or repair the lab. It does not print credential contents. A zero exit code means no required check failed; it does not mean all optional or unrequested checks passed.

## 5. Database status, upgrade and recovery

Alembic is the only schema migration authority. Do not alter schema tables manually or stamp an unknown revision.

Inspect migration and physical schema status:

~~~bash
python scripts/netregress_db.py status
python scripts/netregress_db.py check
~~~

Apply pending revisions:

~~~bash
python scripts/netregress_db.py upgrade
~~~

The migration manager takes a consistent online SQLite backup before upgrading an existing database, verifies the migrated schema against the contract, and restores the backup when an upgrade fails. Retain the backup until application-level checks pass.

## 6. Backup and restore

Create a verified backup:

~~~bash
python scripts/netregress_db.py backup --output results/backups/manual.sqlite
~~~

The result includes source/destination, SQLite integrity result, byte size and SHA-256. The destination must not already exist.

Before restoring, stop all Runner, pytest and dashboard processes that can access the database. Then explicitly confirm the restore:

~~~bash
python scripts/netregress_db.py restore --backup results/backups/manual.sqlite --confirm
~~~

Restore verifies the backup's SQLite integrity and supported Alembic revision before replacing the configured database. It also creates a pre-restore backup of the current database when one exists. After restore, run:

~~~bash
python scripts/netregress_db.py check
python scripts/netregress_doctor.py
~~~

A successful file copy is not recovery acceptance. Confirm schema state, application initialization and the expected Run/evidence records. Preserve the pre-restore backup until this verification completes.

## 7. Upgrade procedure

For an existing source checkout, inspect local changes before pulling. Preserve or reconcile work you need; do not discard it or reset the branch:

~~~bash
git status --short
git branch --show-current
git fetch --prune origin
git pull --ff-only origin main
git rev-parse HEAD
~~~

The expected branch is `main`. A fresh checkout starts with `git clone https://github.com/Nirmal-Yash/wifi-validation-framework.git`, followed by `git pull --ff-only origin main`.

With the supported virtual environment active, update the declared dependencies:

~~~bash
python -m pip install --require-hashes -r requirements.lock
(cd frontend && npm ci --no-audit --no-fund)
~~~

Review the release notes and current environment before upgrading a production or protected-lab operator. Stop the dashboard launcher, active Runner workers and pytest processes before schema maintenance; the migration lock serializes migrations but does not quiesce active product Runs. Create an explicit backup:

~~~bash
python scripts/netregress_db.py backup --output results/backups/pre-upgrade.sqlite
~~~

Then initialize/upgrade and verify:

~~~bash
python scripts/netregress_install.py
python scripts/netregress_db.py check
python scripts/netregress_doctor.py
~~~

The migration manager's automatic pre-migration backup is an additional safeguard, not a replacement for an operator-retained backup. If the migration fails, stop and inspect the JSON recovery result; do not bypass Alembic or manually repair revision metadata.

## 8. Release manifest and source readiness

Run the source release gate and emit the manifest:

~~~bash
python scripts/netregress_release.py verify
python scripts/netregress_release.py manifest
~~~

Verify the generated manifest against the current source checkout:

~~~bash
python scripts/netregress_release.py verify-manifest --manifest results/release-manifest.json
~~~

The manifest is source-bound: it includes the Git branch/commit/tree, clean-tree state, runtime and build dependency-lock status, application version from `src-tauri/tauri.conf.json`, runtime compatibility, Alembic revision inventory, required source paths, forbidden tracked runtime items and SHA-256 digests for tracked files. It omits wall-clock generation time so an unchanged checkout produces deterministic manifest content.

The Python runtime, frontend, PyInstaller desktop-build and Rust/Cargo dependency locks are tracked and validated. Python lockfiles contain SHA-256 hashes and are installed with pip hash enforcement; the Cargo build uses `--locked` and Rust 1.100.0. The release manifest requires all four dependency graphs to validate and reports `production_reproducible=true` only when the source tree is clean and every lock matches its manifest. A successful package build by itself is not a substitute for this verification.

A source manifest is not a signed release artifact and does not prove that dependencies were installed, the dashboard was deployed, the protected lab ran, or physical firmware was certified. P34 adds SBOM generation and signed GitHub build attestations for the package artifacts, but release acceptance remains gated by the external execution evidence described below.

## 9. Standalone 11-scenario certification

Generate the certification matrix:

~~~bash
python scripts/netregress_certification.py
~~~

The emitted matrix documents each scenario's objective, preconditions, execution method, expected behavior, required controls, evidence types, verification criteria and required execution class.

Evidence is supplied as a scenario-keyed JSON object. Each scenario record includes:

~~~json
{
  "status": "PASS",
  "lifecycle": "COMPLETED",
  "outcome": "VALIDATED",
  "controls": ["required_tests", "required_evidence"],
  "executions": [
    {
      "execution_id": "unique-execution-id",
      "execution_class": "HARDWARE_FREE",
      "status": "PASS",
      "executed_at": "2026-11-09T12:00:00+00:00",
      "source_commit": "full-40-character-git-commit",
      "environment_fingerprint": "64-character-sha256",
      "command": "exact command that was executed",
      "evidence": [
        {
          "type": "RUN_SNAPSHOT",
          "path": "results/certification-evidence/run.json",
          "sha256": "64-character-sha256-of-the-file"
        }
      ]
    }
  ]
}
~~~

Every required execution class must have a passing execution bound to the current Git commit, timezone-aware execution timestamp, environment fingerprint, command and at least one file whose SHA-256 is verified beneath results/. REAL_LAB and PROTECTED_TARGET records additionally require operator and approval-reference attestations. Evidence types required by each scenario must all be present.

Evaluate the complete matrix:

~~~bash
python scripts/netregress_certification.py --evidence results/certification-evidence.json
~~~

The command exits non-zero when evidence is missing, stale, malformed, outside results/, hash-invalid, or from the wrong execution class. The JSON evidence remains an operator/Runner attestation; it is not cryptographically signed by this CLI. Protect the evidence source and review attestations before accepting certification.

The real_lab_baseline scenario requires the REAL_LAB execution class. Hardware-free tests, synthetic PCAPs, fake adapters, source compilation and hosted CI cannot satisfy it. The firmware scenario separately requires a PROTECTED_TARGET execution. Do not claim the matrix is complete unless the evaluator passes against the intended release commit and every external acceptance record is valid.

## 10. Offline operation and shutdown

Offline sync remains operator-triggered and outbound-only. Inspect the local queue without a Cloud URL, token, network request or database migration:

~~~bash
python scripts/netregress_sync.py --status
~~~

The status command reports aggregate QUEUED, IN_FLIGHT, ACKED, FAILED and BLOCKED counts. It does not expose snapshot contents or stored error text. A missing database is reported as NOT_INITIALIZED; a database without the sync schema is reported as SCHEMA_UNAVAILABLE and is not silently migrated.

When an approved receiver is available, synchronize explicitly:

~~~bash
python scripts/netregress_sync.py --url "$NETREGRESS_SYNC_URL"
~~~

No Cloud endpoint is required for local Runner operation. A sync failure must not alter local Run/TestResult outcomes. Keep the endpoint configured only when an approved remote service exists and its HTTPS destination passes the Runner's security validation.

For a graceful dashboard stop, press Ctrl+C in the launcher terminal. Confirm the API and frontend ports are released before restarting. Do not kill arbitrary processes by port/PID without first verifying process ownership.

## 11. Protected Wi-Fi lab and physical firmware boundary

The existing GNS3/mac80211_hwsim topology, management path, Wi-Fi validation path, DHCP capture on br0, monitor-interface ownership, Paramiko foreground tcpdump/SFTP workflow, pytest node IDs and provisioning CLI are protected compatibility boundaries.

- Run the canonical real-lab suite only on the approved protected host.
- Do not automatically change the normal 12-hour DHCP lease to accelerate T1/T2 tests.
- A shortened DHCP lease requires a separately approved isolated test window and restoration of the normal configuration.
- Virtual hwsim telemetry is virtual evidence, not physical RF certification.
- Fake firmware adapters validate code contracts only. Physical flashing, reboot, version verification and rollback require the approved target hardware and operator authorization.
- Do not replace live capture or hardware evidence with generated/synthetic artifacts.

## 12. Phase N completion status

Source implementation and hosted CI are distinct from operational certification. The following remain separate acceptance items until actual evidence exists:

- Hash-locked desktop build dependencies (`requirements-desktop-build.lock` and `src-tauri/Cargo.lock`), followed by clean-machine build verification.
- A clean-machine install/upgrade/backup/restore rehearsal.
- Authenticated browser/reverse-proxy deployment verification using production secrets and trusted proxy configuration.
- Protected GNS3/mac80211_hwsim 11-scenario REAL_LAB evidence.
- Physical firmware target flash/reboot/rollback evidence where that scenario applies.
- Production deployment, independent dependency scanning and threat-model acceptance.

Phase O Cloud/SaaS remains deferred until the standalone Runner is operationally certified. Phase P remains the final repository-wide organization and cleanup phase.


## 13. Repository compatibility entry points

The root run_all.sh name remains supported. It creates/activates the project virtual environment, installs Python dependencies from requirements.lock with hash enforcement, invokes the canonical standalone installer, runs the full pytest suite, and then starts the authenticated dashboard launcher. Set RUN_DASHBOARD=0 to stop after the test suite:

~~~bash
RUN_DASHBOARD=0 ./run_all.sh
~~~

verify_system.py remains a compatibility name for the canonical release verification and its internal CI contract tests:

~~~bash
python verify_system.py
~~~

New operational scripts and APIs should be called directly; do not reintroduce separate database, dashboard, or report-generation implementations behind these legacy names.

## 14. Comprehensive CLI & Environment Options Matrix

### 14.1 Core Environment Variables
- `PYTHON` / `NETREGRESS_VENV_DIR`: override interpreter in `scripts/start_dashboard.sh` (`PYTHON=python3.14`) or venv directory in `run_all.sh` (`NETREGRESS_VENV_DIR`).
- `NETREGRESS_DATABASE_PATH` (legacy alias `TEST_DB_PATH`): canonical SQLite DB path (default `results/test_results.db`).
- `NETREGRESS_LOCAL_DIR`: owner-only (`0700`) runtime state/log directory (default `.local`).
- `NETREGRESS_PORT` / `NETREGRESS_FRONTEND_PORT` / `NETREGRESS_API_TARGET`: loopback Flask (`5050`) and Vite (`5173`) ports (`1024–65535`, must differ).
- `NETREGRESS_AUTH_REQUIRED` / `NETREGRESS_SESSION_SECRET` / `NETREGRESS_SESSION_COOKIE_SECURE` / `NETREGRESS_DISABLE_LEGACY_UI`: authentication & hardening (`NETREGRESS_DISABLE_LEGACY_UI=1` disables legacy Jinja routes with `410 Gone`; `start_dashboard.sh` rejects `SESSION_COOKIE_SECURE=1` or `SameSite=None` on plain HTTP loopback).
- `FIRMWARE_VERSION` / `NETREGRESS_FIRMWARE_ROOT` / `NETREGRESS_REQUIRE_FIRMWARE_SIGNATURE`: target firmware label (`v1.0`), image root (`firmware`), and GPG requirement (`0`/`1`).
- `RUN_DASHBOARD`: set `0` with `./run_all.sh` to execute tests and exit without starting the dashboard.

### 14.2 Execution, Worker, Provisioning & Maintenance CLIs

| Script | Major Options & Flags | Purpose |
|---|---|---|
| `scripts/start_dashboard.sh` | `[--reset-owner]` | Verify Python/Node locks, start Flask API + Vite proxy on loopback, or reset Global Owner password cleanly. |
| `scripts/netregress_install.py` | `--database`, `--local-dir`, `--skip-database`, `--check-only`, `--check-dashboard`, `--include-lab-tools` | Prepare `results/` + `.local/` directories and upgrade SQLite to Alembic head (`20261130_26` / `v36`). |
| `scripts/netregress_doctor.py` | `--database`, `--check-dashboard`, `--include-lab-tools` | Read-only environment, dependency, DB schema, and optional lab-tool / dashboard health check. |
| `scripts/netregress_db.py` | `--database`, subcommands `status`, `check`, `upgrade`, `backup --output`, `restore --backup --confirm` | Inspect Alembic head/drift, upgrade with auto-backup, and create/restore verified backups. |
| `scripts/netregress_owner.py` | `--username` | Interactive password reset and session revocation for an active Global Owner. |
| `scripts/netregress_pipeline_worker.py` | `--database`, `--worker-id`, `--poll-interval`, `--once` | Execute leased DAG pipeline steps via `PipelineRuntime`. |
| `scripts/netregress_lab_setup.py` | `--lab-id` (required), `--database`, `--actor`, `--action {plan,apply}`, `--ssid`, `--confirm` | Deterministic Wi-Fi lab provisioning through `WiFiLabProvisioningService`. |
| `scripts/netregress_migrate_legacy.py` | `--source`, `--target`, `--source-identity` | Idempotently import legacy `test_runs`/`baselines` into canonical SQLite repositories. |
| `scripts/netregress_reproduce.py` | `<run_id>`, `--database`, `--output` | Export reproducible Run bundle under `results/reproduction`. |
| `scripts/netregress_sync.py` | `--db`, `--url`, `--runner-id`, `--token`, `--limit`, `--status` | Inspect local sync queue (`--status`) or flush envelopes to an approved HTTPS endpoint. |
| `scripts/netregress_release.py` | `{verify,manifest,doctor,verify-manifest}`, `--manifest`, `--database`, `--core-tests`, `--check-dashboard`, `--include-lab-tools` | Run release gates and generate/verify SHA-256 release manifests. |
| `scripts/netregress_certification.py` | `--output`, `--evidence` | Generate or evaluate the 11-scenario certification matrix. |
| `scripts/netregress_security_audit.py` | `--strict` | Execute `netregress-security-audit.v3` AST/XSS/API-authz gate (`181` routes + `47` UI files). |
| `scripts/seed_demo_showcase.py` | `--api-base`, `--username`, `--skip-native-import` | Seed showcase workspace/topology fixtures via the authenticated loopback API. |
| `scripts/netregress_ansible_setup.sh` | Env `NETREGRESS_ANSIBLE_PYTHON` (`3.12–3.14`) | Install optional pinned Ansible Core 2.21.6 and vendor collections cleanly. |
| `scripts/generate_dependency_locks.sh` | Active project venv + `uv` (`>=0.8,<1`) | Refresh `requirements.lock`, `requirements-desktop-build.lock`, and `frontend/package-lock.json`. |
| `wifi_lab_reprovision_robust.sh` | `--setup-only`, `--run-ci-tests`, `--run-real-lab-tests`, `--run-full-suite`, `--repro-test`, `--force-normalize-config` | Reprovision GNS3/`mac80211_hwsim` Ubuntu lab and optionally invoke scoped `pytest` suites. |
