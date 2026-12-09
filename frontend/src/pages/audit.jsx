import React, { useState } from "react";
import { ClipboardList, Download, Lock, RefreshCw, ShieldCheck } from "lucide-react";
import { api } from "@/api";
import { useAsyncLoader, useMutation } from "@/hooks";
import { useNotifications } from "@/components/notifications";
import { canPerform } from "@/permissions";
import { downloadBlobFile, formatDate } from "@/utils";
import { FilterBar } from "@/components/filter-bar";
import { Button, DataTable, ErrorState, Field, InlineNotice, JsonPanel, LoadingState, PageHeader, ScopeChip, Section, StatusBadge } from "@/components/ui";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";

export default function AuditPage({ user }) {
  const { notify } = useNotifications();
  const mutation = useMutation();
  const urlParams = new URLSearchParams(window.location.search);

  const [actorFilter, setActorFilter] = useState("");
  const [actionFilter, setActionFilter] = useState("");
  const [resourceFilter, setResourceFilter] = useState(urlParams.get("resource_id") || "");
  const [selectedEvent, setSelectedEvent] = useState(null);

  const canManageUsers = canPerform(user, "users.manage");
  const canExport = canPerform(user, "audit.export");

  const auditLoader = useAsyncLoader(
    () =>
      api.auditEvents({
        limit: 100,
        ...(actorFilter.trim() ? { actor: actorFilter.trim() } : {}),
        ...(actionFilter.trim() ? { action: actionFilter.trim() } : {}),
        ...(resourceFilter.trim() ? { resource_id: resourceFilter.trim() } : {}),
      }),
    [actorFilter, actionFilter, resourceFilter],
    { queryKey: "audit-events" },
  );

  const sealCheckpoint = async () => {
    try {
      await mutation.run(() => api.createSecurityAuditCheckpoint());
      await auditLoader.reload();
      notify({ title: "Audit checkpoint sealed", description: "SHA-256 hash chain sealed through current record.", tone: "success", category: "SECURITY" });
    } catch {}
  };

  const handleExport = async (fmt) => {
    try {
      const res = await api.exportAuditEvents(fmt, {
        ...(actorFilter.trim() ? { actor: actorFilter.trim() } : {}),
        ...(actionFilter.trim() ? { action: actionFilter.trim() } : {}),
      });
      downloadBlobFile(res.blob, res.filename || `netregress-audit.${fmt}`);
    } catch {}
  };

  const chain = auditLoader.data?.chain_integrity;

  return (
    <div className="page-stack">
      <PageHeader
        eyebrow="Observe"
        icon={ClipboardList}
        title="Audit Log & Chain Integrity"
        description="Tamper-evident append-only audit trail covering executions, RBAC changes, OIDC logins, and outbound integrations."
        actions={
          <>
            <ScopeChip label="Global" />
            <Button variant="outline" size="sm" onClick={() => auditLoader.reload()}><RefreshCw size={14} /> Refresh</Button>
            {canExport ? (
              <>
                <Button variant="outline" size="sm" onClick={() => handleExport("csv")}><Download size={14} /> Export CSV</Button>
                <Button variant="outline" size="sm" onClick={() => handleExport("json")}><Download size={14} /> Export JSON</Button>
              </>
            ) : null}
            {canManageUsers ? (
              <Button size="sm" loading={mutation.loading} onClick={sealCheckpoint}><Lock size={14} /> Seal SHA-256 Checkpoint</Button>
            ) : null}
          </>
        }
      />

      {chain ? (
        <InlineNotice tone={chain.status === "TAMPER_DETECTED" ? "danger" : chain.verified ? "success" : "warning"}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>
              <strong>Chain integrity: {chain.status}</strong> ({chain.total_events} total events, {chain.checkpoint_count} checkpoint(s)) — {chain.reason}
            </span>
            {chain.latest_chain_sha256 ? <code className="hash">{chain.latest_chain_sha256.slice(0, 16)}…</code> : null}
          </div>
        </InlineNotice>
      ) : null}

      <Section title="Filter audit trail">
        <FilterBar onReset={() => { setActorFilter(""); setActionFilter(""); setResourceFilter(""); }}>
          <Field label="Actor"><input value={actorFilter} onChange={(e) => setActorFilter(e.target.value)} placeholder="username…" /></Field>
          <Field label="Action"><input value={actionFilter} onChange={(e) => setActionFilter(e.target.value)} placeholder="e.g. CHANGE_REQUEST_APPROVED" /></Field>
          <Field label="Resource ID"><input value={resourceFilter} onChange={(e) => setResourceFilter(e.target.value)} placeholder="Entity ID…" /></Field>
        </FilterBar>
      </Section>

      <Section title="Immutable events" subtitle={`${auditLoader.data?.total ?? 0} total events`}>
        {auditLoader.loading && !auditLoader.data ? (
          <LoadingState variant="table" label="Loading immutable audit trail…" />
        ) : auditLoader.error && !auditLoader.data ? (
          <ErrorState error={auditLoader.error} onRetry={auditLoader.reload} />
        ) : (
          <DataTable
            caption="Immutable audit log"
            rows={auditLoader.data?.items || []}
            rowKey={(r) => r.audit_id}
            onRowClick={(r) => setSelectedEvent(r)}
            columns={[
              { key: "occurred_at", label: "Timestamp", render: (r) => formatDate(r.occurred_at) },
              { key: "actor_username", label: "Actor" },
              { key: "action", label: "Action", render: (r) => <StatusBadge value={r.action} /> },
              { key: "resource", label: "Resource", render: (r) => <code>{r.resource_type}: {r.resource_id}</code> },
              { key: "trace_id", label: "Trace ID", render: (r) => <code>{r.details?.trace_id || "—"}</code> },
              { key: "integrity_hash", label: "Chain Digest", render: (r) => <code className="hash">{String(r.integrity_hash || "").slice(0, 14)}…</code> },
            ]}
            emptyTitle="No matching audit events"
            emptyMessage="Adjust filters or record operations to inspect audit events."
          />
        )}
      </Section>

      <Dialog open={Boolean(selectedEvent)} onOpenChange={(open) => !open && setSelectedEvent(null)}>
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2"><ShieldCheck size={16} /> Audit Event {selectedEvent?.audit_id}</DialogTitle>
          </DialogHeader>
          {selectedEvent ? (
            <div className="space-y-3 text-sm">
              <div><strong>Actor:</strong> {selectedEvent.actor_username} · <strong>When:</strong> {formatDate(selectedEvent.occurred_at)}</div>
              <div><strong>Action:</strong> {selectedEvent.action} · <strong>Target:</strong> <code>{selectedEvent.resource_type}:{selectedEvent.resource_id}</code></div>
              <div><strong>SHA-256 Chain Digest:</strong> <code className="hash">{selectedEvent.integrity_hash}</code></div>
              <JsonPanel value={selectedEvent.details || {}} />
            </div>
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}
