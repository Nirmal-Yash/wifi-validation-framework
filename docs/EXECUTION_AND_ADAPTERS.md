# NetRegress — Execution, Device Adapter and Firmware Adapter Design

## 1. Purpose

This document defines how a Run reaches real equipment without putting device-specific logic into tests or remote API clients.

## 2. Execution chain

~~~text
CLI / API request
    ↓
RunService
    ↓
Run Orchestrator
    ↓
RunContext
    ↓
pytest session
    ↓
TestRegistry
    ↓
test implementation
    ↓
CommandRunner / DeviceAdapter / CaptureService / TrafficService
    ↓
real lab or fake adapter
    ↓
metrics + artifacts + events
~~~

## 3. Canonical pytest role

Pytest remains the canonical test execution engine.

Existing node IDs stay stable.

The Run system wraps pytest rather than replacing it.

## 4. RunContext contract

Every test should eventually receive:

- run ID;
- attempt ID;
- device identity;
- lab identity;
- resolved configuration;
- command runner;
- artifact service;
- logger;
- metric/sample collector;
- timing context.

Tests should not construct their own SSH pools, DB connections or artifact paths.

## 5. TestRegistry contract

TestRegistry exposes semantic metadata:

- test ID;
- version;
- title/description;
- categories;
- protocol;
- severity;
- criticality;
- prerequisites;
- device capabilities;
- destructive flag;
- sample policy;
- thresholds;
- required evidence;
- estimated duration;
- reproduction information.

## 6. Test selection

Selection flow:

~~~text
Validation Profile
        ↓
Project policy
        ↓
Device capabilities
        ↓
Prerequisites
        ↓
Executable test set
~~~

Unsupported tests are excluded with a recorded reason rather than failing due to impossible hardware assumptions.

## 7. DeviceAdapter

DeviceAdapter is the boundary between validation logic and target-specific implementation.

Operations:

~~~text
connect
disconnect
health
diagnostics
capabilities
version
execute
execute_shell
wifi_state
network_state
~~~

Implementations may be:

- VirtualLinuxDeviceAdapter;
- OpenWrtDeviceAdapter;
- future vendor-specific adapters.

Tests depend on behavior contracts, not vendor names.

## 8. Device capabilities

Capabilities should be machine-readable.

Examples:

~~~text
supports_wpa2
supports_wpa3
supports_2ghz
supports_5ghz
supports_6ghz
supports_reboot
supports_firmware_flash
supports_rollback
supports_rssi
supports_packet_capture
supports_ssh
supports_tftp
~~~

Capability data controls test applicability and firmware compatibility.

## 9. FirmwareAdapter

Firmware operations:

~~~text
identify
validate_image
upload
prepare
flash
reboot
wait_ready
verify_version
rollback
~~~

Firmware flashing is deliberately separate from validation tests.

## 10. Firmware image validation

Before flashing:

1. identify device;
2. read firmware metadata;
3. verify checksum;
4. verify signature where available;
5. validate compatibility;
6. obtain explicit authorization.

## 11. Flash lifecycle

~~~text
FIRMWARE_SELECTED
    ↓
VALIDATED
    ↓
UPLOADED
    ↓
PREPARED
    ↓
FLASHING
    ↓
REBOOTING
    ↓
READY
    ↓
VERSION_VERIFIED
~~~

Failure at any stage produces a typed FirmwareError and audit evidence.

## 12. Rollback

Rollback is a first-class operation.

Rollback is never automatic.

Rollback capability is declared by the DeviceAdapter.

## 13. Fake adapters

fw_simulator becomes the reference fake adapter.

It must support deterministic scenarios:

- nominal device;
- DNS regression;
- DHCP regression;
- SSID regression;
- latency regression;
- flash success/failure;
- reboot failure;
- incompatible image.

The fake adapter is used for unit/integration testing of orchestration logic without requiring the physical lab.

## 14. CommandRunner integration

DeviceAdapter translates generic operations into commands and passes execution through CommandRunner.

Tests never construct shell strings for vendor-specific operations.

## 15. CommandResult

Structured result fields:

- command ID;
- target host/device;
- command category;
- safe display command;
- exit code;
- stdout;
- stderr;
- duration;
- timeout state;
- privilege state;
- idempotency;
- redaction state.

## 16. CommandRunner implementations

The current implementation provides three transports:

- `NetmikoRunner` wraps the established `ConnectionPool` so existing SSH retry/connection behavior remains compatible.
- `ParamikoExecRunner` provides structured non-interactive SSH execution with exit-status capture and timeout metadata.
- `LocalRunner` uses argv execution by default; shell parsing is opt-in through `execute_shell()`.

All transports return `CommandResult`. The result includes command ID, target, category, safe display command, stdout/stderr, exit code when the transport exposes one, duration, connection/execution/idle timeout metadata, timeout state, idempotency, privilege context, redaction state and transport errors.

Command execution itself adds no automatic retry policy. Existing Netmiko connection establishment retries remain in `ConnectionPool`; mutating operations remain non-retryable by caller policy.

The dedicated raw Paramiko foreground channel used for AP `br0` DHCP tcpdump is intentionally not replaced by `ParamikoExecRunner`, because that capture requires long-lived channel control and a specific stop/download lifecycle.

## 17. Command security boundary

SecureCommandRunner decorates the transport runner with authorization, shell-safety, privilege normalization, redaction and command auditing. The strict policy defaults to structured argv-safe execution. A compatibility policy exists only for the current validation suite and is limited to the documented shell grammar and destructive operation prefixes. It is not a general-purpose shell interface.

Every standard pytest command is routed through this decorated runner. The raw AP br0 DHCP tcpdump Paramiko channel remains intentionally outside the decorator because it controls a long-lived foreground capture session.
## 18. Retry semantics

Connection establishment may retry.

Idempotent reads may retry.

Mutating operations are not blindly retried.

Firmware flash must never be automatically retried after uncertain state.

## 19. Device locking

Exclusive operations require DEVICE_EXCLUSIVE ownership.

Examples:

- firmware flash;
- reboot;
- configuration mutation;
- factory reset.

Compatible read-only/network operations may use NETWORK_CONCURRENT when safe.

## 20. Capture integration

CaptureService is available through RunContext.

Tests request evidence by intent, for example:

~~~text
capture DHCP transaction on selected interface
~~~

Transport selection is handled by the capture layer.

The current AP br0 Paramiko path remains a transport implementation rather than a test-specific architectural rule.

## 21. Traffic integration

TrafficService should eventually provide:

- ping;
- TCP throughput;
- UDP throughput;
- DNS;
- jitter;
- packet loss;
- directional traffic.

Results are normalized into Metric/Sample objects.

## 22. Fault injection

FaultService is implemented as the controlled execution boundary for functional recovery tests.

Each fault declares:

- target device;
- interface/service;
- apply command/action;
- verification;
- restore action;
- destructive level;
- cleanup requirement.

Fault lifecycle:

~~~text
prepare
→ inject
→ verify fault
→ execute test
→ restore
→ verify recovery
~~~

## 23. Cleanup guarantee

Run Orchestrator owns the final cleanup boundary. FaultService also provides an unconditional context restoration boundary so partial fault application cannot leave the shared lab mutated.

try/finally behavior must ensure restoration of:

- link state;
- tc state;
- DHCP/DNS rules;
- captures;
- locks;
- temporary files;
- device sessions.

## 24. Physical versus virtual adapters

Both virtual and physical adapters use the same service contracts.

Every telemetry point identifies its environment class (`VIRTUAL_WIFI` or `PHYSICAL_WIFI`).

Iteration 14 collects telemetry through the secured `CommandRunner` using read-only `wpa_cli`/`iw` observations. The service records source, interface and timestamp on every measurement and preserves unavailable fields as warnings rather than synthesizing values.

Virtual hwsim does not satisfy physical RF-certification claims.

## 25. Future vendor adapter pattern

Vendor adapter should contain:

- authentication;
- device discovery;
- command mapping;
- firmware mapping;
- capability mapping;
- telemetry mapping;
- reboot/rollback semantics.

The validation test itself should remain unchanged.

## 26. Acceptance tests for adapters

Every adapter requires:

1. capability tests;
2. health tests;
3. version tests;
4. command safety tests;
5. firmware compatibility tests;
6. flash success path;
7. flash failure path;
8. rollback path where supported;
9. timeout/disconnect behavior;
10. artifact/evidence verification.

## 27. Design invariant

Tests state what must be validated.

Adapters decide how a particular device performs the operation.

CommandRunner decides how a command is safely executed.

Run Orchestrator decides what the observed result means for the Run.


## 28. Iteration 17 adapter implementation

`lib/adapters` is now the canonical device-control boundary.

`DeviceProfile` contains device identity, SSH material, capabilities and command mappings. `SSHDeviceAdapter` owns the transport-independent device behavior. `VirtualLinuxDeviceAdapter` represents the current GNS3/Linux class. `OpenWrtDeviceAdapter` provides firmware-capable defaults for OpenWrt.

`SSHFirmwareAdapter` performs identify → validate image → upload → remote hash verify → prepare → flash → reboot → wait ready → verify version. SHA-256 is mandatory when an expected hash is supplied; detached signatures are verified when a signature is supplied.

Firmware mutations require `FirmwareAuthorization` with actor, reason, operation scope and an explicit authorization flag. The adapter uses a dedicated firmware command-security policy for `sysupgrade` and `reboot`; the general validation command policy is not widened.

`FirmwareOperationService` owns stage sequencing and Run audit events. Flash is never automatically retried after uncertain state. Rollback is a separate explicitly authorized operation.

`FakeDeviceAdapter` and `FakeFirmwareAdapter` are deterministic reference adapters for nominal, incompatible-image, flash-failure, reboot-failure and rollback scenarios.

## 29. Execution Entry Points, Runtime & CLI Options

- **Python Runtime Support:** Execution paths (`pytest`, `RunService`, `PipelineRuntime`, `WiFiLabProvisioningService`, `RunnerDoctor`) support Python `3.11+` through **`3.14`** (`P10` Ansible execution supports `3.12–3.14`; `NETREGRESS_ANSIBLE_PYTHON` overrides the setup interpreter).
- **Direct Validation Suite (`pytest`):**
  - Full suite: `python -m pytest tests/ -v --firmware-version=v1.0`
  - Protected GNS3/`mac80211_hwsim` hardware lab only: `python -m pytest -m real_lab tests/ -v --firmware-version=v1.0` (preview selection with `--collect-only -q`).
  - Wrapper: `RUN_DASHBOARD=0 FIRMWARE_VERSION=v1.0 NETREGRESS_VENV_DIR=./wifi-venv ./run_all.sh` (installs locked deps, runs `netregress_install.py`, executes `pytest` writing `results/reports/report.html`, and optionally starts `start_dashboard.sh`).
- **Pipeline DAG Worker (`scripts/netregress_pipeline_worker.py`):**
  - Run one leased step and exit: `python scripts/netregress_pipeline_worker.py --once`
  - Daemon polling: `python scripts/netregress_pipeline_worker.py --poll-interval 2.0 --worker-id runner-01 --database results/test_results.db`
- **Lab Provisioning & Diagnostics (`scripts/netregress_lab_setup.py`, `wifi_lab_reprovision_robust.sh`):**
  - Plan or apply lab topology state: `python scripts/netregress_lab_setup.py --lab-id <LAB_ID> --action plan` (add `--action apply --confirm` and optional `--ssid`, `--actor`, `--database`).
  - Reprovision Ubuntu VM / GNS3 lab: `./wifi_lab_reprovision_robust.sh` with `--setup-only`, `--run-ci-tests`, `--run-real-lab-tests`, `--run-full-suite`, `--repro-test`, or `--force-normalize-config`.
- **Reproducibility & Verification (`scripts/netregress_reproduce.py`, `scripts/netregress_certification.py`):**
  - Export Run reproduction bundle: `python scripts/netregress_reproduce.py <RUN_ID> --output results/reproduction`
  - Certification matrix evaluation: `python scripts/netregress_certification.py --evidence results/certification-evidence.json`
