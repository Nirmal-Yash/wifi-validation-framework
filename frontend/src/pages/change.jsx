import React, { useState } from "react";
import { ArrowLeft, CheckCircle2, FileCheck2, Play, ShieldAlert, XCircle } from "lucide-react";
import { api } from "@/api";
import { useAsyncLoader, useMutation } from "@/hooks";
import { useWorkspaceOptional } from "@/components/workspace-context";
import { useNotifications } from "@/components/notifications";
import { canPerform } from "@/permissions";
import { formatDate } from "@/utils";
import { navigate } from "@/router";
import { ContextHeader } from "@/components/context-header";
import { TraceabilityTimeline } from "@/components/traceability-timeline";
import { Button, ConfirmDialog, DataTable, ErrorState, InlineNotice, KeyValueGrid, LoadingState, PageHeader, Section, StatusBadge } from "@/components/ui";

export default function ChangeDetailPage({ changeId, user }) {
  const workspace = useWorkspaceOptional();
  const { notify } = useNotifications();
  const mutation = useMutation();
  const [transitionModal, setTransitionModal] = useState(null);

  const changeLoader = useAsyncLoader(() => api.getChangeRequest(changeId), [changeId], { queryKey: "change-detail" });
  const timelineLoader = useAsyncLoader(() => (typeof api.changeTimeline === "function" ? api.changeTimeline(changeId) : Promise.resolve({ items: [] })), [changeId], { queryKey: "change-timeline" });

  const item = changeLoader.data;
  const canManage = canPerform(user, "changes.manage", item?.project_id || null);
  const canApprove = canPerform(user, "changes.approve", item?.project_id || null);

  if (changeLoader.loading && !item) return <LoadingState variant="detail" label="Loading ChangeRequest…" />;
  if (changeLoader.error && !item) return <ErrorState error={changeLoader.error} onRetry={changeLoader.reload} />;
  if (!item) return null;

  const executeTransition = async (comment) => {
    try {
      await mutation.run(() =>
        api.transitionChangeRequest(changeId, {
          status: transitionModal,
          comment: comment || `Transitioned to ${transitionModal}`,
          require_peer_approval: transitionModal === "APPROVED",
        }),
      );
      setTransitionModal(null);
      await Promise.all([changeLoader.reload(), timelineLoader.reload()]);
      notify({ title: "ChangeRequest updated", description: `${changeId} transitioned to ${transitionModal}.`, tone: transitionModal === "REJECTED" ? "warning" : "success", category: "WORKSPACE" });
    } catch {}
  };

  const risk = item.risk_score || { score: 0, level: "LOW", factors: [] };

  return (
    <div className="page-stack">
      <ContextHeader
        status={item.status}
        statusKind="change"
        segments={[
          { label: workspace?.selectedProject?.name || item.project_id, href: "/changes" },
          { label: "Change Requests", href: "/changes" },
          { label: item.title || item.change_id },
        ]}
      />

      <PageHeader
        eyebrow="ChangeRequest Traceability"
        icon={FileCheck2}
        title={item.title}
        description={item.description || `${item.change_type} · ${item.change_id}`}
        actions={
          <>
            <Button variant="outline" size="sm" onClick={() => navigate("/changes")}><ArrowLeft size={14} /> All changes</Button>
            <Button variant="outline" size="sm" onClick={() => navigate(`/audit?resource_id=${encodeURIComponent(changeId)}`)}>View audit trail</Button>
            {canManage ? (
              <Button variant="outline" size="sm" onClick={() => navigate(`/runs?launch=1&change_request_id=${encodeURIComponent(changeId)}`)}>
                <Play size={14} /> Run covering regression
              </Button>
            ) : null}
            {canApprove && item.status === "READY_FOR_APPROVAL" ? (
              <>
                <Button size="sm" onClick={() => setTransitionModal("APPROVED")}><CheckCircle2 size={14} /> Approve</Button>
                <Button size="sm" variant="destructive" onClick={() => setTransitionModal("REJECTED")}><XCircle size={14} /> Reject</Button>
              </>
            ) : null}
            {canManage && item.status === "DRAFT" ? (
              <Button size="sm" onClick={() => setTransitionModal("READY_FOR_APPROVAL")}>Submit for approval</Button>
            ) : null}
          </>
        }
      />

      {mutation.error ? (
        <InlineNotice tone={mutation.error.code === "REGRESSION_REQUIRED" ? "warning" : "danger"}>
          <div>{mutation.error.message}</div>
          {mutation.error.code === "REGRESSION_REQUIRED" ? (
            <div className="button-row" style={{ marginTop: "0.5rem" }}>
              <Button size="sm" variant="outline" onClick={() => navigate(`/runs?launch=1&change_request_id=${encodeURIComponent(changeId)}`)}>
                <Play size={14} /> Run covering regression now
              </Button>
            </div>
          ) : null}
          {mutation.error.code === "FIRMWARE_INCOMPATIBLE" ? (
            <div className="button-row" style={{ marginTop: "0.5rem" }}>
              <Button size="sm" variant="outline" onClick={() => navigate("/devices")}>
                <ShieldAlert size={14} /> Review Firmware Matrix
              </Button>
            </div>
          ) : null}
        </InlineNotice>
      ) : null}

      <div className="dashboard-grid">
        <Section title="Governance metadata" actions={<StatusBadge value={risk.level} />}>
          <KeyValueGrid
            items={[
              { label: "Change ID", value: <code>{item.change_id}</code> },
              { label: "Type", value: item.change_type },
              { label: "Requested by", value: item.created_by },
              { label: "Created", value: formatDate(item.created_at) },
              { label: "Target firmware", value: item.target_firmware_version || "None" },
              { label: "Risk score", value: `${risk.score}/100 (${risk.level})` },
              { label: "Approved by", value: item.approved_by || "Pending peer approval" },
              { label: "Approval comment", value: item.approval_comment || "—" },
              { label: "ServiceNow ref", value: item.metadata?.servicenow_number || item.metadata?.servicenow_sys_id || "Local only" },
            ]}
          />
          {risk.factors?.length ? (
            <div className="mt-3">
              <InlineNotice tone={risk.score >= 45 ? "warning" : "info"}>
                Risk factors: {risk.factors.join(" · ")}
              </InlineNotice>
            </div>
          ) : null}
        </Section>

        <Section title="Closed-loop traceability timeline">
          <TraceabilityTimeline items={timelineLoader.data?.items || []} />
        </Section>
      </div>

      <Section title="Linked regression runs" subtitle={`${(item.linked_runs || []).length} run(s)`}>
        <DataTable
          caption="Covering regression runs"
          rows={item.linked_runs || []}
          rowKey={(r) => r.run_id}
          onRowClick={(r) => navigate(`/runs/${encodeURIComponent(r.run_id)}`)}
          columns={[
            { key: "display_id", label: "Run", render: (r) => <strong>{r.display_id || r.run_id}</strong> },
            { key: "firmware_version", label: "Firmware" },
            { key: "lifecycle", label: "Lifecycle", render: (r) => <StatusBadge value={r.lifecycle} /> },
            { key: "outcome", label: "Outcome", render: (r) => <StatusBadge value={r.outcome} /> },
            { key: "environment_health", label: "Env Health", render: (r) => <StatusBadge value={r.environment_health} /> },
            { key: "created_at", label: "Created", render: (r) => formatDate(r.created_at) },
          ]}
          emptyTitle="No linked regression runs yet"
          emptyMessage="Click 'Run covering regression' above to attach validation evidence."
        />
      </Section>

      <ConfirmDialog
        open={Boolean(transitionModal)}
        title={transitionModal === "APPROVED" ? "Approve ChangeRequest" : transitionModal === "REJECTED" ? "Reject ChangeRequest" : "Submit ChangeRequest for Approval"}
        message={`Transition ${item.change_id} from ${item.status} to ${transitionModal}.`}
        impact={transitionModal === "APPROVED" ? "Approving unlocks gated deployment operations and syncs configured ServiceNow webhooks." : ""}
        requireReason={transitionModal === "APPROVED" || transitionModal === "REJECTED"}
        reasonLabel="Peer review comment"
        danger={transitionModal === "REJECTED"}
        loading={mutation.loading}
        onCancel={() => setTransitionModal(null)}
        onConfirm={executeTransition}
      />
    </div>
  );
}
