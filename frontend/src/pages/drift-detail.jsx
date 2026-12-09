import React, { useState } from "react";
import { ArrowLeft, CheckCircle2, FileCheck2, ShieldAlert } from "lucide-react";
import { api } from "@/api";
import { useAsyncLoader, useMutation } from "@/hooks";
import { useNotifications } from "@/components/notifications";
import { canPerform } from "@/permissions";
import { formatDate } from "@/utils";
import { navigate } from "@/router";
import { ContextHeader } from "@/components/context-header";
import { DiffViewer } from "@/components/diff-viewer";
import { Button, ConfirmDialog, ErrorState, InlineNotice, KeyValueGrid, LoadingState, PageHeader, Section } from "@/components/ui";

export default function DriftDetailPage({ driftId, user }) {
  const { notify } = useNotifications();
  const mutation = useMutation();
  const [actionModal, setActionModal] = useState(null);

  const loader = useAsyncLoader(() => api.driftRecord(driftId), [driftId], { queryKey: "drift-detail" });
  const record = loader.data;
  const canManage = canPerform(user, "drift.manage", record?.project_id || null);
  const canCreateChange = canPerform(user, "changes.manage", record?.project_id || null);

  if (loader.loading && !record) return <LoadingState variant="detail" label="Loading drift detail…" />;
  if (loader.error && !record) return <ErrorState error={loader.error} onRetry={loader.reload} />;
  if (!record) return null;

  const executeResolve = async (note) => {
    try {
      await mutation.run(() => api.resolveDriftRecord(driftId, { status: actionModal, note }));
      setActionModal(null);
      await loader.reload();
      notify({ title: "Drift updated", description: `${driftId} marked ${actionModal}.`, tone: "success", category: "SECURITY" });
    } catch {}
  };

  const createFixChangeRequest = async () => {
    try {
      const cr = await mutation.run(() =>
        api.createChangeRequest({
          project_id: record.project_id,
          lab_id: record.lab_id,
          title: `Remediate ${record.severity} drift on ${record.device_id}`,
          description: `Auto-linked from drift ${driftId}. Fields: ${(record.drift_fields || []).map((f) => f.field).join(", ")}`,
          change_type: "CONFIGURATION",
          configuration_revision_id: record.config_revision_id || undefined,
        }),
      );
      navigate(`/changes/${encodeURIComponent(cr.change_id)}`);
    } catch {}
  };

  return (
    <div className="page-stack">
      <ContextHeader
        status={record.ignored ? "IGNORED" : record.status}
        segments={[
          { label: "Drift Monitoring", href: "/drift" },
          { label: record.device_id },
          { label: record.drift_id },
        ]}
      />

      <PageHeader
        eyebrow={`${record.severity} DRIFT`}
        icon={ShieldAlert}
        title={`Drift on ${record.device_id}`}
        description={`Detected ${formatDate(record.detected_at)} · Hits: ${record.occurrence_count || 1}`}
        actions={
          <>
            <Button variant="outline" size="sm" onClick={() => navigate("/drift")}><ArrowLeft size={14} /> All drift</Button>
            {canCreateChange ? (
              <Button variant="outline" size="sm" loading={mutation.loading} onClick={createFixChangeRequest}>
                <FileCheck2 size={14} /> Create ChangeRequest to fix
              </Button>
            ) : null}
            {canManage && record.status !== "RESOLVED" ? (
              <>
                <Button size="sm" onClick={() => setActionModal("RESOLVED")}><CheckCircle2 size={14} /> Mark resolved</Button>
                <Button size="sm" variant="outline" onClick={() => setActionModal("IGNORED")}>Ignore</Button>
              </>
            ) : null}
          </>
        }
      />

      {record.severity === "SECURITY" && record.status !== "RESOLVED" ? (
        <InlineNotice tone="danger">
          Security-severity drift detected — automated ServiceNow SecOps Incident &amp; Splunk HEC escalation applies for configured endpoints.
        </InlineNotice>
      ) : null}

      {record.status === "RESOLVED" && record.resolved_by === "system" ? (
        <InlineNotice tone="success">
          Closed automatically by closed-loop reconciler (`resolved_by = "system"`): {record.resolution_note}
        </InlineNotice>
      ) : null}

      {mutation.error ? <InlineNotice tone="danger">{mutation.error.message}</InlineNotice> : null}

      <Section title="Expected vs. Observed Diff">
        <DiffViewer fields={record.drift_fields || []} />
      </Section>

      <Section title="Provenance & Hash Comparison">
        <KeyValueGrid
          items={[
            { label: "Expected Hash", value: <code>{record.expected_hash}</code> },
            { label: "Observed Hash", value: <code>{record.observed_hash}</code> },
            { label: "Config Revision", value: record.config_revision_id || "Device baseline" },
            { label: "Observation Snapshot", value: record.observation_id || "—" },
            { label: "Resolved by", value: record.resolved_by || "Open" },
            { label: "Resolution note", value: record.resolution_note || "—" },
          ]}
        />
      </Section>

      <ConfirmDialog
        open={Boolean(actionModal)}
        title={actionModal === "IGNORED" ? "Ignore Drift Record" : "Resolve Drift Record"}
        message={`Set drift ${driftId} to ${actionModal}.`}
        requireReason={actionModal === "IGNORED"}
        reasonLabel="Resolution or ignore justification"
        loading={mutation.loading}
        onCancel={() => setActionModal(null)}
        onConfirm={executeResolve}
      />
    </div>
  );
}
