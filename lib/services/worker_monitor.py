"""Worker Heartbeat Monitoring & Scheduled Drift Reconciliation Service."""
from __future__ import annotations

from datetime import datetime, timezone
from typing import Any


class WorkerMonitorService:
    """Tracks pipeline/outbox worker heartbeats and runs scheduled drift reconciliation."""

    def __init__(self, database: Any) -> None:
        self.database = database

    def record_heartbeat(
        self,
        worker_id: str,
        *,
        worker_type: str = "PIPELINE_AND_OUTBOX",
        status: str = "IDLE",
        poll_interval_seconds: float = 0.0,
        processed_steps: int = 0,
        processed_outbox: int = 0,
        reconciled_drifts: int = 0,
        last_error: str | None = None,
    ) -> dict[str, Any]:
        wid = str(worker_id or "").strip()[:128] or "worker-default"
        wtype = str(worker_type or "PIPELINE_AND_OUTBOX").strip().upper()
        if wtype not in ("PIPELINE_AND_OUTBOX", "DRIFT_POLLER"):
            wtype = "PIPELINE_AND_OUTBOX"
        wstatus = str(status or "IDLE").strip().upper()
        if wstatus not in ("RUNNING", "IDLE", "DEGRADED", "STOPPED"):
            wstatus = "IDLE"
        now_iso = datetime.now(timezone.utc).isoformat()
        with self.database.transaction(immediate=True) as conn:
            conn.execute(
                """INSERT INTO worker_heartbeats(
                    worker_id, worker_type, status, poll_interval_seconds,
                    last_heartbeat_at, last_cycle_at, processed_steps_total,
                    processed_outbox_total, reconciled_drifts_total, last_error, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(worker_id) DO UPDATE SET
                    worker_type = excluded.worker_type,
                    status = excluded.status,
                    poll_interval_seconds = excluded.poll_interval_seconds,
                    last_heartbeat_at = excluded.last_heartbeat_at,
                    last_cycle_at = excluded.last_cycle_at,
                    processed_steps_total = worker_heartbeats.processed_steps_total + excluded.processed_steps_total,
                    processed_outbox_total = worker_heartbeats.processed_outbox_total + excluded.processed_outbox_total,
                    reconciled_drifts_total = worker_heartbeats.reconciled_drifts_total + excluded.reconciled_drifts_total,
                    last_error = excluded.last_error,
                    updated_at = excluded.updated_at""",
                (
                    wid,
                    wtype,
                    wstatus,
                    float(poll_interval_seconds),
                    now_iso,
                    now_iso,
                    max(0, int(processed_steps)),
                    max(0, int(processed_outbox)),
                    max(0, int(reconciled_drifts)),
                    str(last_error)[:1000] if last_error else None,
                    now_iso,
                ),
            )
            row = conn.execute("SELECT * FROM worker_heartbeats WHERE worker_id = ?", (wid,)).fetchone()
        return dict(row) if row is not None else {"worker_id": wid, "status": wstatus}

    def list_workers(self, *, stale_after_seconds: float = 90.0) -> dict[str, Any]:
        now = datetime.now(timezone.utc)
        with self.database.connection() as conn:
            rows = conn.execute(
                "SELECT * FROM worker_heartbeats ORDER BY last_heartbeat_at DESC"
            ).fetchall()
        items: list[dict[str, Any]] = []
        active_count = 0
        stale_count = 0
        degraded_count = 0
        for row in rows:
            item = dict(row)
            hb_raw = item.get("last_heartbeat_at")
            poll_sec = float(item.get("poll_interval_seconds") or 0.0)
            threshold = max(float(stale_after_seconds), poll_sec * 3.0, 15.0)
            is_stale = False
            age_seconds = None
            if hb_raw:
                try:
                    hb_dt = datetime.fromisoformat(str(hb_raw).replace("Z", "+00:00"))
                    if hb_dt.tzinfo is None:
                        hb_dt = hb_dt.replace(tzinfo=timezone.utc)
                    age_seconds = round(max(0.0, (now - hb_dt).total_seconds()), 1)
                    is_stale = age_seconds > threshold and item.get("status") != "STOPPED"
                except ValueError:
                    is_stale = True
            item["age_seconds"] = age_seconds
            item["is_stale"] = is_stale
            effective = "STALE" if is_stale else str(item.get("status") or "IDLE")
            item["effective_status"] = effective
            if effective in ("RUNNING", "IDLE"):
                active_count += 1
            elif effective == "STALE":
                stale_count += 1
            elif effective == "DEGRADED":
                degraded_count += 1
            items.append(item)
        return {
            "items": items,
            "summary": {
                "total": len(items),
                "active": active_count,
                "stale": stale_count,
                "degraded": degraded_count,
            },
        }

    def run_scheduled_drift_reconciliation(self, *, limit: int = 25) -> int:
        """Evaluate recent device observations not yet reconciled into drift_records."""
        from lib.services.drift_detection import DriftDetectionService

        reconciled = 0
        with self.database.connection() as conn:
            rows = conn.execute(
                """SELECT o.observation_id
                   FROM device_observation_snapshots o
                   LEFT JOIN drift_records d ON d.observation_id = o.observation_id
                   WHERE d.drift_id IS NULL
                   ORDER BY o.captured_at DESC
                   LIMIT ?""",
                (max(1, int(limit)),),
            ).fetchall()
        if not rows:
            return 0
        drift_svc = DriftDetectionService(self.database)
        for row in rows:
            try:
                drift_svc.evaluate_observation(row["observation_id"])
                reconciled += 1
            except Exception:
                continue
        return reconciled
