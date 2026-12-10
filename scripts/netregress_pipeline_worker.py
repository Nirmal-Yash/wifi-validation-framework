from __future__ import annotations

import argparse
import json
import os
import socket
import sys
import time
from pathlib import Path

_REPO_ROOT = str(Path(__file__).resolve().parent.parent)
if _REPO_ROOT not in sys.path:
    sys.path.insert(0, _REPO_ROOT)

from lib.platform import platform_adapter_for
from lib.repositories import SQLiteDatabase
from lib.services.credential_vault import CredentialVaultService
from lib.services.pipeline_runtime import build_pipeline_handlers
from lib.services.pipeline_service import PipelineService
from lib.services.worker_monitor import WorkerMonitorService


def main() -> int:
    parser = argparse.ArgumentParser(description="Run durable NetRegress pipeline steps.")
    parser.add_argument("--database", help="SQLite database path (defaults to the NetRegress database resolver)")
    parser.add_argument("--worker-id", default=f"{socket.gethostname()}:{os.getpid()}")
    parser.add_argument("--poll-interval", type=float, default=0.0, help="Poll interval in seconds; zero runs one step and exits")
    parser.add_argument("--reconcile-interval", type=float, default=60.0, help="Scheduled drift reconciliation interval in seconds (0 disables)")
    parser.add_argument("--once", action="store_true", help="Run at most one step and exit")
    args = parser.parse_args()
    if args.poll_interval < 0 or args.poll_interval > 300:
        parser.error("--poll-interval must be between 0 and 300 seconds")
    if args.reconcile_interval < 0 or args.reconcile_interval > 3600:
        parser.error("--reconcile-interval must be between 0 and 3600 seconds")

    database = SQLiteDatabase(args.database) if args.database else SQLiteDatabase()
    database.initialize()
    adapter = platform_adapter_for()
    vault = CredentialVaultService(
        database, adapter.create_secret_store(),
        secret_provider=adapter.descriptor.family.value,
    )
    service = PipelineService(database)
    handlers = build_pipeline_handlers(database, vault)
    monitor = WorkerMonitorService(database)
    from lib.services.integration_outbox import IntegrationOutboxService

    outbox = IntegrationOutboxService(database, credential_vault=vault)
    last_reconcile = 0.0

    while True:
        last_error = None
        reconciled = 0
        try:
            result = service.run_once(args.worker_id, handlers)
            outbox_res = outbox.process_batch(limit=20)
            now_mono = time.monotonic()
            if args.reconcile_interval > 0 and (last_reconcile == 0.0 or (now_mono - last_reconcile) >= args.reconcile_interval):
                reconciled = monitor.run_scheduled_drift_reconciliation()
                last_reconcile = now_mono
            payload = dict(result) if isinstance(result, dict) else {"status": "IDLE"}
            payload["outbox"] = outbox_res
            payload["reconciled_drifts"] = reconciled
            hb_status = "IDLE" if payload.get("status") == "IDLE" else "RUNNING"
            processed_steps = 0 if payload.get("status") == "IDLE" else 1
            processed_outbox = int(outbox_res.get("delivered", 0) or 0) if isinstance(outbox_res, dict) else 0
            monitor.record_heartbeat(
                args.worker_id,
                worker_type="PIPELINE_AND_OUTBOX",
                status=hb_status,
                poll_interval_seconds=args.poll_interval,
                processed_steps=processed_steps,
                processed_outbox=processed_outbox,
                reconciled_drifts=reconciled,
            )
            print(json.dumps(payload, sort_keys=True, separators=(",", ":")))
        except Exception as exc:
            last_error = str(exc)
            monitor.record_heartbeat(
                args.worker_id,
                worker_type="PIPELINE_AND_OUTBOX",
                status="DEGRADED",
                poll_interval_seconds=args.poll_interval,
                last_error=last_error,
            )
            print(json.dumps({"status": "DEGRADED", "error": last_error}, sort_keys=True, separators=(",", ":")))
            if args.poll_interval == 0 or args.once:
                return 1
        if args.poll_interval == 0 or args.once:
            return 0
        time.sleep(args.poll_interval)


if __name__ == "__main__":
    raise SystemExit(main())
