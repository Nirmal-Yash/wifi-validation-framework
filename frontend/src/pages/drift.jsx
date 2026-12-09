import React, { useMemo, useState } from "react";
import { RefreshCw, ShieldAlert } from "lucide-react";
import { api } from "@/api";
import { useAsyncLoader, useMutation } from "@/hooks";
import { useWorkspace } from "@/components/workspace-context";
import { useNotifications } from "@/components/notifications";
import { canPerform } from "@/permissions";
import { formatDate } from "@/utils";
import { navigate } from "@/router";
import { FilterBar } from "@/components/filter-bar";
import { Button, ConfirmDialog, DataTable, EmptyState, ErrorState, Field, InlineNotice, LoadingState, PageHeader, ScopeChip, Section, StatCard, StatusBadge } from "@/components/ui";

export default function DriftPage({ user }) {
  const workspace = useWorkspace();
  const projectId = workspace.activeProjectId;
  const labId = workspace.activeLabId;
  const { notify } = useNotifications();
  const mutation = useMutation();

  const [severityFilter, setSeverityFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [selectedIds, setSelectedIds] = useState([]);
  const [bulkIgnoreOpen, setBulkIgnoreOpen] = useState(false);

  const canManageDrift = canPerform(user, "drift.manage", projectId || null);

  const driftLoader = useAsyncLoader(
    () => (projectId ? api.driftRecords(projectId, { ...(labId ? { lab_id: labId } : {}), ...(statusFilter ? { status: statusFilter } : {}), ...(severityFilter ? { severity: severityFilter } : {}) }) : Promise.resolve({ items: [] })),
    [projectId, labId, statusFilter, severityFilter],
    { enabled: Boolean(projectId), queryKey: "drift-records" },
  );
  const overviewLoader = useAsyncLoader(
    () => (projectId ? api.operationsOverview(projectId, labId || undefined) : Promise.resolve(null)),
    [projectId, labId],
    { enabled: Boolean(projectId), queryKey: "drift-overview" },
  );

  const items = driftLoader.data?.items || [];
  const counts = useMemo(() => {
    const out = { COSMETIC: 0, FUNCTIONAL: 0, SECURITY: 0, OPEN: 0 };
    for (const r of items) {
      if (out[r.severity] !== undefined) out[r.severity] += 1;
      if (r.status === "OPEN") out.OPEN += 1;
    }
    return out;
  }, [items]);

  const runReconcile = async () => {
    try {
      const res = await mutation.run(() => api.reconcileDrift({ project_id: projectId, lab_id: labId || undefined }));
      await Promise.all([driftLoader.reload(), overviewLoader.reload()]);
      notify({ title: "Drift reconciliation completed", description: `Evaluated ${res.evaluated_devices} device(s); ${res.drift_ids?.length || 0} drift event(s).`, tone: "info", category: "SECURITY" });
    } catch {}
  };

  const executeBulkIgnore = async (reason) => {
    try {
      const cosmeticIds = items.filter((i) => selectedIds.includes(i.drift_id) && i.severity === "COSMETIC" && i.status === "OPEN").map((i) => i.drift_id);
      for (const id of cosmeticIds) {
        await api.resolveDriftRecord(id, { status: "IGNORED", note: reason });
      }
      setBulkIgnoreOpen(false);
      setSelectedIds([]);
      await driftLoader.reload();
      notify({ title: "Cosmetic drifts ignored", description: `Updated ${cosmeticIds.length} cosmetic drift record(s).`, tone: "info", category: "SECURITY" });
    } catch {}
  };

  if (!projectId) return <EmptyState title="Select a Project" message="Choose a Project in the header to monitor configuration and observation drift." />;
  const soc = overviewLoader.data?.soc_metrics;

  return (
    <div className="page-stack">
      <PageHeader
        eyebrow="Observe"
        icon={ShieldAlert}
        title="Drift Monitoring"
        description="Track real-time divergence between observed runtime telemetry and desired Configuration/Intent revisions."
        actions={
          <>
            <ScopeChip label={workspace.selectedProject?.name || projectId} scoped />
            {canManageDrift ? (
              <Button variant="outline" size="sm" loading={mutation.loading} onClick={runReconcile}>
                <RefreshCw size={14} /> Reconcile snapshots now
              </Button>
            ) : null}
            {canManageDrift && selectedIds.length ? (
              <Button size="sm" variant="outline" onClick={() => setBulkIgnoreOpen(true)}>
                Ignore selected cosmetic ({selectedIds.length})
              </Button>
            ) : null}
          </>
        }
      />

      <div className="stat-grid">
        <StatCard label="Open Drift" value={counts.OPEN} hint="Currently unclosed divergence" />
        <StatCard label="Security Severity" value={counts.SECURITY} tone={counts.SECURITY ? "danger" : "success"} hint="ACL / Auth / Encryption mismatch" />
        <StatCard label="Functional Severity" value={counts.FUNCTIONAL} tone={counts.FUNCTIONAL ? "warning" : "default"} hint="Interface / Routing / Firmware" />
        <StatCard label="MTTD / MTTR" value={`${soc?.mttd_seconds ?? "—"}s / ${soc?.mttr_seconds ?? "—"}s`} hint="Mean time to detect & resolve" />
      </div>

      {mutation.error ? <InlineNotice tone="danger">{mutation.error.message}</InlineNotice> : null}

      <Section title="Filter drift records">
        <FilterBar onReset={() => { setSeverityFilter(""); setStatusFilter(""); }}>
          <Field label="Severity">
            <select value={severityFilter} onChange={(e) => setSeverityFilter(e.target.value)}>
              <option value="">All severities</option>
              <option value="SECURITY">SECURITY</option>
              <option value="FUNCTIONAL">FUNCTIONAL</option>
              <option value="COSMETIC">COSMETIC</option>
            </select>
          </Field>
          <Field label="Status">
            <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
              <option value="">All statuses</option>
              <option value="OPEN">OPEN</option>
              <option value="ACKNOWLEDGED">ACKNOWLEDGED / IGNORED</option>
              <option value="RESOLVED">RESOLVED</option>
            </select>
          </Field>
        </FilterBar>
      </Section>

      <Section title="Drift inventory" subtitle={`${items.length} record(s)`}>
        {driftLoader.loading && !driftLoader.data ? (
          <LoadingState variant="table" label="Loading drift records…" />
        ) : driftLoader.error && !driftLoader.data ? (
          <ErrorState error={driftLoader.error} onRetry={driftLoader.reload} />
        ) : (
          <DataTable
            caption="Detected configuration and observation drift"
            rows={items}
            rowKey={(r) => r.drift_id}
            onRowClick={(r) => navigate(`/drift/${encodeURIComponent(r.drift_id)}`)}
            columns={[
              {
                key: "select",
                label: "Sel",
                render: (r) => (
                  <input
                    type="checkbox"
                    aria-label={`Select drift ${r.drift_id}`}
                    disabled={r.severity !== "COSMETIC" || r.status !== "OPEN"}
                    checked={selectedIds.includes(r.drift_id)}
                    onClick={(e) => e.stopPropagation()}
                    onChange={(e) =>
                      setSelectedIds((prev) =>
                        e.target.checked ? [...prev, r.drift_id] : prev.filter((id) => id !== r.drift_id),
                      )
                    }
                  />
                ),
              },
              { key: "device_id", label: "Device", render: (r) => <code>{r.device_id}</code> },
              { key: "severity", label: "Severity", render: (r) => <StatusBadge value={r.severity} kind="drift" /> },
              { key: "fields", label: "Fields", render: (r) => (r.drift_fields || []).map((f) => f.field).join(", ") || "—" },
              { key: "expected_hash", label: "Expected / Observed", render: (r) => <code>{String(r.expected_hash || "").slice(0, 8)} → {String(r.observed_hash || "").slice(0, 8)}</code> },
              { key: "occurrence_count", label: "Hits", align: "right" },
              { key: "status", label: "Status", render: (r) => <StatusBadge value={r.ignored ? "IGNORED" : r.status} /> },
              { key: "detected_at", label: "Detected", render: (r) => formatDate(r.detected_at) },
            ]}
            emptyTitle="Zero configuration drift"
            emptyMessage="All observed device snapshots currently match desired baselines."
          />
        )}
      </Section>

      <ConfirmDialog
        open={bulkIgnoreOpen}
        title="Ignore selected cosmetic drift records?"
        message="Only COSMETIC-severity OPEN drift records selected above will be marked ignored with your justification."
        requireReason
        reasonLabel="Justification"
        loading={mutation.loading}
        onCancel={() => setBulkIgnoreOpen(false)}
        onConfirm={executeBulkIgnore}
      />
    </div>
  );
}
