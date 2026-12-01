# NetRegress Validation Engine

NetRegress is an evidence-driven WiFi/network validation and regression engine. This repository is the Runner/Core layer that executes real validation against the GNS3/mac80211_hwsim lab today and is designed to control physical devices through adapters later.

## Protected behavioral baseline

~~~text
commit: 436026eba597b2c6ae2e291a9cd8054b70ebbf7c
historical result: 11 / 11 real-lab tests PASS
~~~

That is the historical network-behavior baseline. The current test suite is much larger because it now includes hardware-free Runner, persistence, security, evidence, recovery, API and release-contract tests.

Use these scopes explicitly:

~~~bash
# Full repository verification suite
pytest tests/ -v --firmware-version=v1.0

# Protected GNS3/mac80211_hwsim tests only
pytest -m real_lab tests/ -v --firmware-version=v1.0

# See the current REAL_LAB test count without executing
pytest -m real_lab tests/ --collect-only -q
~~~

The historical 11/11 result must not be interpreted as the expected collection count of the current full suite.

## Current capabilities

- real WPA2 state validation;
- DHCP lease and timing validation;
- DNS resolution;
- ping, loss and latency;
- iperf3 throughput;
- real DHCP PCAP capture;
- fault injection and recovery;
- SQLite persistence;
- firmware-version comparison;
- Flask dashboard and production React/Vite UI;
- automated GNS3 laboratory provisioning;
- native Cisco Packet Tracer `.pkt` import with immutable source provenance and a constrained, codec-verified export subset.

## Canonical documentation

Start with the structured engineering portal at `docs/README.md`:

1. `docs/01_architecture/SYSTEM_DEFINITION_AND_GOALS.md` — canonical system definition, domain ownership map, and scope guardrails
2. `docs/01_architecture/FRONTEND_AND_CANVAS_SPEC.md` — React 19 / Vite 8 / Tauri UI and Topology Studio canvas specification
3. `docs/02_security/SECURITY_ARCHITECTURE.md` & `docs/02_security/HARDENING_AND_COMPLIANCE_GUIDE.md` — runtime security controls, cryptographic audit checkpoints, and `netregress_security_audit.py --strict`
4. `docs/STANDALONE_INSTALLATION_AND_OPERATIONS.md` — standalone installation, maintenance, recovery, and certification operations
5. `docs/UPGRADE_AND_FIRST_RUN_GUIDE.md` — upgrade an existing checkout, pull current main, migrate SQLite via Alembic, and operate the Runner
6. `docs/03_operations/RUNBOOK_AND_CI_QUALITY_GATES.md` — CI quality matrix, `ruff.toml`, `eslint.config.js`, and DB upgrade workflow
7. `docs/04_governance/DEVELOPMENT_STANDARDS.md` & `docs/09_REQUIREMENT_TRACEABILITY.md` — coding standards and live requirement traceability

Deep architecture & operations references:
- `docs/01_DEVELOPMENT_PLAN_AND_ROADMAP.md`
- `docs/02_SYSTEM_ARCHITECTURE_DATA_API.md`
- `docs/03_TRACEABILITY_AND_SYSTEM_READINESS.md`
- `docs/04_WIFI_LAB_REPRODUCTION_TESTING_OPERATIONS.md`
- `docs/05_ARCHITECTURE_DECISIONS_AND_BUSINESS_LOGIC.md`
- `docs/06_PRODUCT_REQUIREMENTS_AND_SCOPE.md`
- `docs/10_IMPLEMENTATION_DECISIONS.md`
- `docs/EXECUTION_AND_ADAPTERS.md`
- `docs/P33_P37_PRODUCTION_READINESS.md`
- `docs/SECURITY_AND_SAAS.md`
- `docs/AGENT_CONTEXT.md`

## Standalone installation and first startup

Supported Python runtime: **3.11 or newer** (`3.11`, `3.12`, `3.13`, and **`3.14`**; hosted CI runs `3.12`, and optional P10 Ansible requires `3.12–3.14`). Python packages install from the tracked SHA-256 hash lock (`requirements.lock`); the dashboard frontend requires a Node.js release matching `frontend/package.json` (`22.22.2+`, `24.15+`, or `26+`).

~~~bash
python3.14 -m venv wifi-venv   # or python3 -m venv wifi-venv (Python 3.11+)
source wifi-venv/bin/activate
python -m pip install --require-hashes -r requirements.lock

# Install the exact frontend dependency graph.
(cd frontend && npm ci --no-audit --no-fund)

# Prepare runtime directories and upgrade the canonical SQLite schema.
python scripts/netregress_install.py

# Read-only environment and database diagnostics.
python scripts/netregress_doctor.py

# Start the authenticated local dashboard (first run creates the Global Owner in the browser).
./scripts/start_dashboard.sh
~~~

Common launcher & runtime options:
- `./scripts/start_dashboard.sh --reset-owner` — reset Global Owner password in SQLite and revoke persisted sessions.
- `PYTHON=/path/to/python3.14 NETREGRESS_PORT=5051 NETREGRESS_FRONTEND_PORT=5174 ./scripts/start_dashboard.sh` — override interpreter or loopback ports (`NETREGRESS_DISABLE_LEGACY_UI=1` disables legacy Jinja routes with `410 Gone`).
- `RUN_DASHBOARD=0 FIRMWARE_VERSION=v1.0 ./run_all.sh` — run install + full `pytest` suite without launching the dashboard (`NETREGRESS_VENV_DIR` overrides venv path).
- `python scripts/netregress_pipeline_worker.py --once` — execute queued DAG pipeline steps (`--poll-interval`, `--worker-id`, `--database`).
- `python scripts/netregress_lab_setup.py --lab-id <LAB_ID> --action plan|apply --confirm` — deterministic Wi-Fi lab provisioning (`--ssid`, `--actor`, `--database`).
- `python scripts/netregress_security_audit.py --strict` — run `netregress-security-audit.v3` AST/XSS/route-authz gate (`181` routes).

Open the local Vite URL printed by the launcher (default http://127.0.0.1:5173). Press Ctrl+C to stop both frontend and API processes. See docs/STANDALONE_INSTALLATION_AND_OPERATIONS.md for upgrades, backup/restore, release metadata, certification evidence and recovery procedures.

For a ready-to-import sample workspace, see [examples/demo-showcase/README.md](examples/demo-showcase/README.md). It includes GNS3, CML and EVE-NG fixtures, a local Packet Tracer .pkt generator, read-only Ansible examples, non-secret Configuration Profiles examples, and a loopback-only demo seeder.

After pulling updates, refresh the source-bound release manifest before running the full doctor. The manifest is a local generated artifact and is not committed:

```bash
python scripts/netregress_release.py manifest
python scripts/netregress_doctor.py
```

The manifest command may return non-zero when the source audit reports that the checkout is not release-ready, even though it has written the refreshed manifest. Inspect its readiness fields; do not bypass the doctor check. Run `python scripts/netregress_doctor.py --include-lab-tools --check-dashboard` while the dashboard is running to opt into protected-lab prerequisites and runtime checks.

Preflight without creating directories or changing the database:

~~~bash
python scripts/netregress_install.py --check-only
~~~


## Test execution

Run the full repository test suite from the activated virtual environment:

~~~bash
python -m pytest tests/ -v --firmware-version=v1.0
~~~

Run the protected GNS3/mac80211_hwsim suite only on the approved lab host:

~~~bash
python -m pytest -m real_lab tests/ -v --firmware-version=v1.0
~~~

Collect protected tests without executing them:

~~~bash
python -m pytest -m real_lab tests/ --collect-only -q
~~~

Hardware-free CI, fake-adapter tests and synthetic PCAP fixtures do not replace the protected real-lab execution.

## Database path configuration

The Runner uses one SQLite database path across the dashboard, pytest session orchestration, health checks and operational CLI tools. Resolution order is:

1. An explicit path passed to `SQLiteDatabase(path)` or a CLI `--db` / `--database` option.
2. `NETREGRESS_DATABASE_PATH`.
3. The backward-compatible `TEST_DB_PATH` alias.
4. A SQLite `DATABASE_URL` (`sqlite:///` or `sqlite+pysqlite:///`).
5. The repository default `results/test_results.db`.

When both `NETREGRESS_DATABASE_PATH` and `TEST_DB_PATH` are set, they must resolve to the same file or startup fails closed. Non-SQLite `DATABASE_URL` values are not enabled by the standalone Runner. Use `NETREGRESS_DATABASE_PATH` for new deployments; retain `TEST_DB_PATH` only while migrating existing environments.

~~~bash
export NETREGRESS_DATABASE_PATH="$PWD/results/test_results.db"
python scripts/netregress_sync.py --url "$NETREGRESS_SYNC_URL"
python scripts/netregress_reproduce.py <RUN_ID>
~~~

## Legacy database migration

The legacy lib.db_helper API remains available as a facade over canonical Run/Attempt/TestResult repositories. It no longer writes the historical test_runs or baselines tables. Compatibility records are explicitly unvalidated and cannot become release baselines.

Import legacy tables already present in the configured database:

~~~bash
python scripts/netregress_migrate_legacy.py
~~~

Or import from a separate read-only historical database:

~~~bash
python scripts/netregress_migrate_legacy.py --source /path/to/historical-results.db --target results/test_results.db --source-identity wifi-lab-archive-2024
~~~

Review the JSON summary and reconcile imported, skipped, invalid, failed and unavailable-artifact counts before retiring the source backup. The command is idempotent; failed rows remain retryable. Legacy baseline snapshots remain imported comparison history only. Promote trusted baselines through python regression/baseline_runner.py --version v1.0, which requires a native validated Run and healthy lab state.

## Schema migrations and database recovery

Alembic is the schema migration authority. Application initialization upgrades the configured SQLite database to the single repository head and refuses to run if the physical schema drifts from the required contract. An existing database is backed up before upgrade; failed upgrades restore that backup.

Inspect the database without changing it:

~~~bash
python scripts/netregress_db.py status
python scripts/netregress_db.py check
~~~

Apply pending revisions and verify the result:

~~~bash
python scripts/netregress_db.py upgrade
~~~

Create and restore an explicit backup:

~~~bash
python scripts/netregress_db.py backup --output results/backups/manual.sqlite
~~~

Stop every Runner, pytest and dashboard process before restoring:

~~~bash
python scripts/netregress_db.py restore --backup results/backups/manual.sqlite --confirm
~~~

A restore creates a verified pre-restore copy of the current database. Schema downgrades do not drop data; use a verified backup to roll back. Keep automatic pre-migration backups until the upgraded database passes the operator's integrity and application checks.

## Lab provisioning

Run as the normal Ubuntu user, not with sudo. The default provisions and validates the lab but does not start pytest. Select one test mode explicitly:

~~~bash
./wifi_lab_reprovision_robust.sh
./wifi_lab_reprovision_robust.sh --run-ci-tests
./wifi_lab_reprovision_robust.sh --run-real-lab-tests
./wifi_lab_reprovision_robust.sh --run-full-suite
~~~

--repro-test is a separate destructive recovery operation: it stops GNS3 nodes, resets runtime Wi-Fi state and runs the complete suite. Use it only with explicit lab-maintenance approval.

## Engineering rules

- develop directly on main;
- no feature branches;
- one architectural slice per commit;
- preserve existing pytest node IDs;
- never weaken assertions to make a test pass;
- never use synthetic traffic in real validation;
- never convert lab failure into product failure;
- never return PASS when required evidence failed;
- keep runtime results gitignored.

## Release verification

~~~bash
python scripts/netregress_release.py verify
python scripts/netregress_release.py doctor
python scripts/netregress_release.py manifest
~~~

The release manifest and GitHub Actions gates are source/CI readiness evidence. They do not substitute for protected GNS3/mac80211_hwsim execution or authenticated browser/runtime certification.

## Standalone release and certification

The standalone Runner remains locally authoritative; Cloud/SaaS is not required for local execution. Use the release tools to inspect source readiness and generate a source-bound manifest:

~~~bash
python scripts/netregress_release.py doctor
python scripts/netregress_release.py verify
python scripts/netregress_release.py manifest
python scripts/netregress_release.py verify-manifest --manifest results/release-manifest.json
python scripts/netregress_certification.py
~~~

The manifest is deterministic for an unchanged Git checkout and records the tracked-file inventory and SHA-256 digests. The Python runtime and frontend dependency lockfiles are tracked and validated. Full desktop build reproducibility remains false until the hash-locked PyInstaller build requirements (`requirements-desktop-build.lock`) and Rust dependency graph (`src-tauri/Cargo.lock`) are committed and validated. The release manifest reports the missing build locks explicitly; a passing package build does not override that status.

The 11-scenario certification matrix is an execution/evidence gate. Generate the matrix with python scripts/netregress_certification.py; evaluate a scenario-keyed evidence JSON with --evidence. Each required execution must identify the current source commit, a 64-character environment fingerprint, a timezone-aware timestamp, its command, and SHA-256-verified evidence files below results/. REAL_LAB and PROTECTED_TARGET records additionally require operator and approval-reference attestations. A matrix listing or passing hardware-free CI does not certify the protected lab or physical firmware.


## Offline synchronization status

Inspect local delivery state without configuring or contacting a remote endpoint:

~~~bash
python scripts/netregress_sync.py --status
~~~

This read-only command reports QUEUED, IN_FLIGHT, ACKED, FAILED and BLOCKED counts. It does not initialize/migrate the database, transmit data, or expose payloads or stored error text. Synchronize only after an approved HTTPS endpoint and credential have been configured:

~~~bash
python scripts/netregress_sync.py --url "$NETREGRESS_SYNC_URL"
~~~

The historical root entry points remain available as compatibility wrappers: run_all.sh uses the canonical installer, test suite and authenticated dashboard launcher; verify_system.py delegates to the canonical release gate.


The platform includes canonical vendor-neutral Network Intent v1.0, all five P09 compiler adapters (Linux/FRR, Cisco IOS/IOS-XE, Arista EOS, Juniper Junos, Palo Alto PAN-OS), and an approval-controlled P10 Ansible workflow. Live Ansible execution supports Linux/FRR, IOS/IOS-XE, EOS, and pinned `juniper.device` (`READ_ONLY` and compiler-produced Junos lines); PAN-OS remains compile-only pending its separate API credential lifecycle.


## Optional Ansible runtime (EXP-P10)

Ansible is optional and is not installed or launched by default. Use the same activated Python environment as the NetRegress Runner, on Python 3.12–3.14:

~~~bash
source .venv/bin/activate
./scripts/netregress_ansible_setup.sh
ansible-playbook --version
ansible-galaxy collection list
~~~

P10 pins Ansible Core 2.21.6, `ansible.netcommon` 8.7.1, `cisco.ios` 11.6.0 and `arista.eos` 12.3.0. On Ubuntu, install `sshpass` if using password-based SSH (for example, `sudo apt install sshpass`); key-based SSH does not need that helper. Before a target's first run, verify its SSH host-key fingerprint through the organization's trusted procedure and place the key in the active user's `known_hosts`. Linux/FRR non-root accounts need non-interactive sudo privileges. NetRegress never disables host-key checking.

Create a P10 plan from an immutable PUBLISHED Network Intent revision, review the generated playbook/static inventory and SHA-256, then ask a different authorized ADMIN/OWNER to approve that exact hash. Execution may modify live devices. A failure can leave partial configuration changes; inspect immutable execution evidence and reconcile targets before creating a new plan. Do not treat a passing mock-runner CI test as live device certification.
