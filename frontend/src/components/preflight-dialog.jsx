import React, { useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, GitCompareArrows, Layers, RefreshCw, ShieldAlert, ShieldCheck } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button, InlineNotice, LoadingState, StatusBadge } from "@/components/ui";

const CHECK_ICON = {
  PASS: CheckCircle2,
  WARN: AlertTriangle,
  BLOCK: ShieldAlert,
};

export function PreflightConfirmDialog({
  open,
  onOpenChange,
  title = "Pre-flight Readiness Check",
  subtitle = "Review cross-domain dependency checks and downstream impact before executing.",
  confirmLabel = "Proceed",
  cancelLabel = "Cancel",
  report = null,
  loading = false,
  submitting = false,
  error = null,
  allowProceedOnBlocked = false,
  danger = false,
  onConfirm,
  onRetry = null,
}) {
  const [warningAck, setWarningAck] = useState(false);
  const prevStateRef = useRef({ open: false, report: null });
  if (prevStateRef.current.open !== open || prevStateRef.current.report !== report) {
    prevStateRef.current = { open, report };
    if (warningAck) setWarningAck(false);
  }

  const hasError = Boolean(error);
  const needsWarningAck = report?.status === "WARNING" && !allowProceedOnBlocked;
  const isBlocked = hasError || !report || report?.ready === false || (report?.status === "BLOCKED" && !allowProceedOnBlocked);
  const confirmDisabled = loading || submitting || isBlocked || (needsWarningAck && !warningAck);
  const checks = Array.isArray(report?.checks) ? report.checks : [];
  const impact = report?.impact || null;
  const advisories = report?.advisories || null;
  const diff = impact?.diff || null;

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!submitting) onOpenChange(next); }}>
      <DialogContent className="max-w-2xl max-h-[86vh] overflow-y-auto">
        <DialogHeader>
          <div className="flex items-center justify-between gap-3 pr-8">
            <DialogTitle>{title}</DialogTitle>
            {report?.status ? <StatusBadge value={report.status} /> : null}
          </div>
          <DialogDescription>{subtitle}</DialogDescription>
        </DialogHeader>

        {loading ? <LoadingState label="Running deterministic pre-flight and blast-radius checks..." /> : null}
        {error ? (
          <InlineNotice tone="danger">
            <strong>Pre-flight check failed:</strong> {error.message || String(error)}. This action cannot proceed until readiness verification succeeds.
          </InlineNotice>
        ) : null}

        {!loading && report ? (
          <div className="nr-preflight-stack">
            {impact?.summary ? (
              <div className="nr-preflight-summary">
                <ShieldCheck size={16} aria-hidden="true" />
                <span>{impact.summary}</span>
              </div>
            ) : null}

            <div className="nr-preflight-checks" role="list" aria-label="Pre-flight checks">
              {checks.map((item) => {
                const Icon = CHECK_ICON[item.status] || CheckCircle2;
                return (
                  <div key={item.code + ":" + item.title} role="listitem" className={`nr-preflight-item is-${String(item.status || "PASS").toLowerCase()}`}>
                    <span className="nr-preflight-item-icon" aria-hidden="true"><Icon size={16} /></span>
                    <div className="nr-preflight-item-body">
                      <div className="nr-preflight-item-head">
                        <strong>{item.title}</strong>
                        <span className="nr-preflight-code">{item.category} · {item.code}</span>
                      </div>
                      <p>{item.detail}</p>
                      {item.remediation ? <div className="nr-preflight-remedy">Remediation: {item.remediation}</div> : null}
                    </div>
                  </div>
                );
              })}
            </div>

            {impact && (
              impact.affected_devices?.length > 0 ||
              impact.affected_labs?.length > 0 ||
              impact.affected_pipelines?.length > 0 ||
              impact.affected_ansible_plans?.length > 0 ||
              impact.active_locks?.length > 0
            ) ? (
              <div className="nr-preflight-section">
                <h4><Layers size={14} aria-hidden="true" /> Downstream Blast Radius</h4>
                <div className="nr-preflight-counts">
                  <span>Labs: <strong>{impact.affected_labs?.length || 0}</strong></span>
                  <span>Devices: <strong>{impact.affected_devices?.length || 0}</strong></span>
                  <span>Pipelines: <strong>{impact.affected_pipelines?.length || 0}</strong></span>
                  <span>Ansible plans: <strong>{impact.affected_ansible_plans?.length || 0}</strong></span>
                  <span>Active locks/runs: <strong>{impact.active_locks?.length || 0}</strong></span>
                </div>
                {impact.affected_devices?.length > 0 ? (
                  <div className="nr-preflight-chips">
                    {impact.affected_devices.slice(0, 8).map((d) => (
                      <span key={d.device_id || d.name} className="nr-preflight-chip">
                        {d.name || d.device_id}{d.device_type ? ` (${d.device_type})` : ""}
                      </span>
                    ))}
                  </div>
                ) : null}
              </div>
            ) : null}

            {diff && (diff.added_count > 0 || diff.changed_count > 0 || diff.removed_count > 0) ? (
              <div className="nr-preflight-section">
                <h4>
                  <GitCompareArrows size={14} aria-hidden="true" /> Field Diff Preview
                  <small>+{diff.added_count} added · ~{diff.changed_count} modified · -{diff.removed_count} removed</small>
                </h4>
                <div className="nr-preflight-diff-list">
                  {(diff.changes || []).slice(0, 12).map((entry) => (
                    <div key={`${entry.change}:${entry.path}`} className="nr-preflight-diff-row">
                      <span className={`nr-diff-badge is-${entry.change.toLowerCase()}`}>{entry.change}</span>
                      <code>{entry.path}</code>
                      <span className="nr-diff-vals">
                        {entry.before !== null && entry.before !== undefined ? `${entry.before} -> ` : ""}
                        {entry.after !== null && entry.after !== undefined ? String(entry.after) : "removed"}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}

            {advisories && (advisories.flaky_tests?.length > 0 || advisories.expiring_waivers?.length > 0) ? (
              <div className="nr-preflight-section">
                <h4><AlertTriangle size={14} aria-hidden="true" /> Stability &amp; Waiver Advisories</h4>
                <div className="nr-preflight-advisories">
                  {(advisories.flaky_tests || []).map((f) => (
                    <div key={f.test_id} className="nr-preflight-adv-row">
                      <code>{f.test_id}</code>
                      <span>Flaky history ({f.pass_count} PASS / {f.fail_count} FAIL across {f.sample_size} runs)</span>
                    </div>
                  ))}
                  {(advisories.expiring_waivers || []).map((w) => (
                    <div key={w.waiver_id} className="nr-preflight-adv-row">
                      <code>{w.audit_reference}</code>
                      <span>{w.issue_code} on {w.target_id} expires in {w.hours_remaining}h</span>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}
            {needsWarningAck ? (
              <label className="nr-preflight-ack">
                <input
                  type="checkbox"
                  checked={warningAck}
                  onChange={(event) => setWarningAck(event.target.checked)}
                />
                <span>I acknowledge these pre-flight warnings and accept proceeding with execution.</span>
              </label>
            ) : null}
          </div>
        ) : null}

        <DialogFooter>
          {hasError && typeof onRetry === "function" ? (
            <Button variant="outline" onClick={onRetry} disabled={loading || submitting}>
              <RefreshCw size={14} aria-hidden="true" /> Retry pre-flight
            </Button>
          ) : null}
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={submitting}>
            {cancelLabel}
          </Button>
          <Button
            variant={danger || isBlocked ? "danger" : "default"}
            onClick={onConfirm}
            loading={submitting}
            disabled={confirmDisabled}
          >
            {hasError ? "Pre-flight unavailable" : isBlocked ? "Blocked by pre-flight" : confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
