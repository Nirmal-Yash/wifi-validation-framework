#!/usr/bin/env python3
"""Packaged NetRegress backend entry point and frozen child-process dispatcher."""
from __future__ import annotations

import os
from pathlib import Path
import runpy
import subprocess
import sys


ROOT = Path(
    getattr(sys, "_MEIPASS", Path(__file__).resolve().parents[1])
).resolve()
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))


def _dispatch_frozen_child(arguments: list[str]) -> int | None:
    """Route Runner subprocess commands through the PyInstaller executable."""
    if not getattr(sys, "frozen", False) or not arguments:
        return None
    # Runner children are launched by sys.executable from the PyInstaller
    # sidecar. Keep their cwd rooted in the embedded, read-only application
    # resources rather than inheriting a desktop/user-data working directory.
    os.chdir(ROOT)
    if len(arguments) >= 2 and arguments[0] == "-m" and arguments[1] == "pytest":
        import pytest

        sys.argv = [str(Path(sys.executable).name), *arguments[2:]]
        return int(pytest.main(arguments[2:]))
    candidate = Path(arguments[0])
    if candidate.name == "netregress_pipeline_worker.py":
        script = ROOT / "scripts" / candidate.name
        if not script.is_file():
            raise FileNotFoundError("packaged pipeline worker is missing")
        sys.argv = [str(script), *arguments[1:]]
        runpy.run_path(str(script), run_name="__main__")
        return 0
    return None


def _check_desktop_runtime() -> int:
    """Verify dynamically loaded stdlib and migration imports in the frozen app."""
    import importlib

    required_modules = (
        "logging.config",
        "alembic",
        "alembic.command",
        "alembic.config",
        "alembic.script",
        "sqlalchemy",
    )
    for module_name in required_modules:
        importlib.import_module(module_name)
    print("Packaged desktop runtime imports validated: " + ", ".join(required_modules))
    return 0


def _healthcheck_runtime() -> int:
    """Run offline pre-launch self-diagnosis before Tauri opens the main window."""
    import importlib
    import json
    import socket

    checks: list[dict[str, object]] = []
    ready = True

    required_modules = (
        "flask",
        "werkzeug",
        "cryptography",
        "alembic",
        "sqlalchemy",
        "dashboard.app",
        "lib.services.doctor",
    )
    missing_modules: list[str] = []
    for mod in required_modules:
        try:
            importlib.import_module(mod)
        except Exception as exc:
            missing_modules.append(f"{mod}: {exc}")
    if missing_modules:
        ready = False
        checks.append({"check_id": "python_modules", "status": "FAIL", "detail": "; ".join(missing_modules)})
    else:
        checks.append({"check_id": "python_modules", "status": "PASS", "detail": f"{len(required_modules)} runtime modules import cleanly"})

    try:
        sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        try:
            sock.bind(("127.0.0.1", 0))
            port = sock.getsockname()[1]
        finally:
            sock.close()
        checks.append({"check_id": "loopback_bind", "status": "PASS", "detail": f"127.0.0.1 ephemeral bind verified (port {port})"})
    except OSError as exc:
        ready = False
        checks.append({"check_id": "loopback_bind", "status": "FAIL", "detail": str(exc)})

    try:
        from lib.services.doctor import RunnerDoctor

        doc_report = RunnerDoctor(ROOT).run(check_dashboard=False, include_lab_tools=True)
        for item in doc_report.checks:
            is_core = item.check_id.startswith("python") or item.check_id.startswith("database") or item.check_id.startswith("runtime")
            is_tool = item.check_id.startswith("tool:") or item.check_id.startswith("lab:")
            if is_core or is_tool:
                status = item.status
                if is_tool and status == "FAIL":
                    status = "WARNING"
                checks.append({"check_id": f"doctor:{item.check_id}", "status": status, "detail": item.message})
                if is_core and status == "FAIL":
                    ready = False
    except Exception as exc:
        ready = False
        checks.append({"check_id": "runner_doctor", "status": "FAIL", "detail": str(exc)})

    print(json.dumps({"ready": ready, "checks": checks}, indent=2))
    return 0 if ready else 1


def main() -> int:
    if sys.argv[1:] == ["--check-desktop-runtime"]:
        return _check_desktop_runtime()
    if sys.argv[1:] == ["--healthcheck"]:
        return _healthcheck_runtime()

    child_result = _dispatch_frozen_child(sys.argv[1:])
    if child_result is not None:
        return child_result

    os.chdir(ROOT)
    from lib.platform.desktop_runtime import prepare_desktop_runtime
    from lib.repositories.database_migrations import DatabaseMigrationManager

    runtime = prepare_desktop_runtime(ROOT)
    DatabaseMigrationManager(
        runtime.paths.database_path,
        project_root=ROOT,
    ).upgrade()

    # Import only after private paths, session entropy and schema are ready.
    from dashboard.app import RUNNER_HOST, RUNNER_PORT, app

    worker_proc = None
    if os.getenv("NETREGRESS_ENABLE_WORKER", "1").strip().lower() not in {"0", "false", "no", "off"}:
        worker_script = ROOT / "scripts" / "netregress_pipeline_worker.py"
        if worker_script.is_file():
            worker_proc = subprocess.Popen(
                [
                    sys.executable,
                    str(worker_script),
                    "--database",
                    str(runtime.paths.database_path),
                    "--poll-interval",
                    os.getenv("NETREGRESS_WORKER_POLL_INTERVAL", "5"),
                    "--reconcile-interval",
                    os.getenv("NETREGRESS_WORKER_RECONCILE_INTERVAL", "60"),
                ],
                cwd=str(ROOT),
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )

    try:
        app.run(
            host=RUNNER_HOST,
            port=RUNNER_PORT,
            debug=False,
            use_reloader=False,
            threaded=True,
        )
    finally:
        if worker_proc is not None and worker_proc.poll() is None:
            worker_proc.terminate()
            try:
                worker_proc.wait(timeout=5)
            except subprocess.TimeoutExpired:
                worker_proc.kill()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
