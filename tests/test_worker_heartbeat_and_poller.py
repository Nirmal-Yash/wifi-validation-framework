"""Tests for P3 Worker Heartbeat Monitoring & Scheduled Poller."""
from __future__ import annotations

import json
import subprocess
import sys
from datetime import datetime, timedelta, timezone

from dashboard.app import create_app
from lib.repositories import SQLiteDatabase
from lib.services.worker_monitor import WorkerMonitorService


def test_worker_heartbeat_and_staleness_detection(tmp_path):
    db = SQLiteDatabase(tmp_path / "workers.sqlite")
    db.initialize()
    svc = WorkerMonitorService(db)

    hb = svc.record_heartbeat(
        "worker-alpha",
        status="RUNNING",
        poll_interval_seconds=5.0,
        processed_steps=2,
        processed_outbox=3,
        reconciled_drifts=1,
    )
    assert hb["worker_id"] == "worker-alpha"
    assert hb["processed_steps_total"] == 2
    assert hb["processed_outbox_total"] == 3
    assert hb["reconciled_drifts_total"] == 1

    # Accumulates counters on subsequent heartbeat
    svc.record_heartbeat("worker-alpha", status="IDLE", processed_steps=1, reconciled_drifts=2)
    listing = svc.list_workers(stale_after_seconds=90.0)
    assert listing["summary"]["active"] == 1
    assert listing["items"][0]["processed_steps_total"] == 3
    assert listing["items"][0]["reconciled_drifts_total"] == 3
    assert listing["items"][0]["effective_status"] == "IDLE"

    # Age the heartbeat past threshold and verify STALE detection
    old_ts = (datetime.now(timezone.utc) - timedelta(minutes=10)).isoformat()
    with db.transaction(immediate=True) as conn:
        conn.execute("UPDATE worker_heartbeats SET last_heartbeat_at = ? WHERE worker_id = ?", (old_ts, "worker-alpha"))
    stale_listing = svc.list_workers(stale_after_seconds=60.0)
    assert stale_listing["summary"]["stale"] == 1
    assert stale_listing["items"][0]["is_stale"] is True
    assert stale_listing["items"][0]["effective_status"] == "STALE"


def test_worker_cli_once_records_heartbeat_and_workers_api(tmp_path):
    db_path = tmp_path / "worker-cli.sqlite"
    proc = subprocess.run(
        [
            sys.executable,
            "scripts/netregress_pipeline_worker.py",
            "--database",
            str(db_path),
            "--worker-id",
            "cli-worker-01",
            "--once",
        ],
        capture_output=True,
        text=True,
        timeout=30,
        check=False,
    )
    assert proc.returncode == 0, proc.stderr
    output = json.loads(proc.stdout.strip().splitlines()[-1])
    assert output["status"] == "IDLE"
    assert "reconciled_drifts" in output

    app = create_app(database_path=db_path)
    app.config["TESTING"] = True
    res = app.test_client().get("/api/v1/workers")
    assert res.status_code == 200
    data = res.get_json()["data"]
    assert data["summary"]["total"] == 1
    assert data["items"][0]["worker_id"] == "cli-worker-01"
