import React, { useMemo, useState } from "react";
import { FileCheck2, Plus, RefreshCw } from "lucide-react";
import { api } from "@/api";
import { useAsyncLoader, useMutation } from "@/hooks";
import { useWorkspace } from "@/components/workspace-context";
import { useNotifications } from "@/components/notifications";
import { canPerform } from "@/permissions";
import { formatDate } from "@/utils";
import { navigate } from "@/router";
import { ResourceSelect } from "@/components/resource-controls";
import { FilterBar } from "@/components/filter-bar";
import { Button, DataTable, EmptyState, ErrorState, Field, InlineNotice, LoadingState, PageHeader, ScopeChip, Section, StatusBadge } from "@/components/ui";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

const CHANGE_TYPES = ["TOPOLOGY", "CONFIGURATION", "NETWORK_INTENT", "FIRMWARE", "INFRASTRUCTURE"];
const STATUSES = ["", "DRAFT", "VALIDATING", "READY_FOR_APPROVAL", "APPROVED", "DEPLOYED", "REJECTED", "CANCELLED"];

export default function ChangesPage({ user }) {
  const workspace = useWorkspace();
  const projectId = workspace.activeProjectId;
  const labId = workspace.activeLabId;
  const { notify } = useNotifications();
  const mutation = useMutation();

  const [statusFilter, setStatusFilter] = useState("");
  const [requesterFilter, setRequesterFilter] = useState("");
  const [onlyMyApprovals, setOnlyMyApprovals] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [form, setForm] = useState({
    lab_id: labId || "",
    title: "",
    description: "",
    change_type: "CONFIGURATION",
    topology_profile_id: "",
    topology_revision_id: "",
    configuration_profile_id: "",
    configuration_revision_id: "",
    target_firmware_version: "",
  });

  const canManage = canPerform(user, "changes.manage", projectId || null);
  const labsLoader = useAsyncLoader(
    () => (projectId ? api.workspaceLabs(projectId) : Promise.resolve({ items: [] })),
    [projectId],
    { enabled: Boolean(projectId), queryKey: "changes-labs" },
  );
  const changesLoader = useAsyncLoader(
    () => (projectId ? api.changeRequests(projectId, { ...(labId ? { lab_id: labId } : {}), ...(statusFilter ? { status: statusFilter } : {}) }) : Promise.resolve({ items: [] })),
    [projectId, labId, statusFilter],
    { enabled: Boolean(projectId), queryKey: "changes-list" },
  );
  const topologiesLoader = useAsyncLoader(
    () => (projectId && createOpen && typeof api.topologies === "function" ? api.topologies(projectId, labId || undefined) : Promise.resolve({ items: [] })),
    [projectId, labId, createOpen],
    { enabled: Boolean(projectId && createOpen), queryKey: "changes-topologies" },
  );
  const configsLoader = useAsyncLoader(
    () => (projectId && createOpen && typeof api.configurationProfiles === "function" ? api.configurationProfiles(projectId) : Promise.resolve({ items: [] })),
    [projectId, createOpen],
    { enabled: Boolean(projectId && createOpen), queryKey: "changes-configs" },
  );

  const labItems = (labsLoader.data?.items || []).filter((l) => l.status === "ACTIVE");
  const visibleRows = useMemo(() => {
    const items = changesLoader.data?.items || [];
    return items.filter((item) => {
      if (onlyMyApprovals && item.status !== "READY_FOR_APPROVAL") return false;
      if (requesterFilter.trim() && !String(item.created_by || "").toLowerCase().includes(requesterFilter.trim().toLowerCase())) return false;
      return true;
    });
  }, [changesLoader.data, onlyMyApprovals, requesterFilter]);

  const submitCreate = async (event) => {
    event.preventDefault();
    try {
      const created = await mutation.run(() =>
        api.createChangeRequest({
          project_id: projectId,
          lab_id: form.lab_id || labId || labItems[0]?.lab_id,
          title: form.title,
          description: form.description,
          change_type: form.change_type,
          topology_profile_id: form.topology_profile_id || undefined,
          topology_revision_id: form.topology_revision_id || undefined,
          configuration_profile_id: form.configuration_profile_id || undefined,
          configuration_revision_id: form.configuration_revision_id || undefined,
          target_firmware_version: form.target_firmware_version || undefined,
        }),
      );
      setCreateOpen(false);
      setForm({ lab_id: labId || "", title: "", description: "", change_type: "CONFIGURATION", topology_profile_id: "", topology_revision_id: "", configuration_profile_id: "", configuration_revision_id: "", target_firmware_version: "" });
      await changesLoader.reload();
      notify({ title: "ChangeRequest created", description: `${created.change_id} is now in DRAFT.`, tone: "success", category: "WORKSPACE", route: `/changes/${created.change_id}` });
    } catch {}
  };

  if (!projectId) {
    return <EmptyState title="Select a Project" message="Choose an Organization and Project in the header to view ChangeRequests." />;
  }

  return (
    <div className="page-stack">
      <PageHeader
        eyebrow="Validate"
        icon={FileCheck2}
        title="Change Requests"
        description="Trace configuration, topology, and firmware changes through regression validation, peer approval, and deployment."
        actions={
          <>
            <ScopeChip label={workspace.selectedProject?.name || projectId} scoped />
            <Button variant="outline" size="sm" onClick={() => changesLoader.reload()}>
              <RefreshCw size={14} /> Refresh
            </Button>
            {canManage ? (
              <Button size="sm" onClick={() => setCreateOpen(true)}>
                <Plus size={14} /> New Change Request
              </Button>
            ) : null}
          </>
        }
      />

      {mutation.error ? <InlineNotice tone="danger">{mutation.error.message}</InlineNotice> : null}

      <Section title="Filters">
        <FilterBar
          onReset={() => { setStatusFilter(""); setRequesterFilter(""); setOnlyMyApprovals(false); }}
          actions={
            <Button
              type="button"
              size="sm"
              variant={onlyMyApprovals ? "default" : "outline"}
              onClick={() => setOnlyMyApprovals((v) => !v)}
            >
              My approvals queue
            </Button>
          }
        >
          <Field label="Status">
            <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
              {STATUSES.map((s) => (
                <option key={s || "all"} value={s}>{s || "All statuses"}</option>
              ))}
            </select>
          </Field>
          <Field label="Requester">
            <input value={requesterFilter} onChange={(e) => setRequesterFilter(e.target.value)} placeholder="Filter by creator username…" />
          </Field>
        </FilterBar>
      </Section>

      <Section title="Change registry" subtitle={`${visibleRows.length} change request(s)`}>
        {changesLoader.loading && !changesLoader.data ? (
          <LoadingState variant="table" label="Loading ChangeRequests…" />
        ) : changesLoader.error && !changesLoader.data ? (
          <ErrorState error={changesLoader.error} onRetry={changesLoader.reload} />
        ) : (
          <DataTable
            caption="Project ChangeRequests"
            rows={visibleRows}
            rowKey={(r) => r.change_id}
            onRowClick={(r) => navigate(`/changes/${encodeURIComponent(r.change_id)}`)}
            columns={[
              {
                key: "title",
                label: "Change",
                render: (r) => (
                  <div className="run-table-identity">
                    <strong>{r.title}</strong>
                    <code className="table-secondary">{r.change_id}</code>
                  </div>
                ),
              },
              { key: "change_type", label: "Type", render: (r) => <StatusBadge value={r.change_type} /> },
              { key: "status", label: "Status", render: (r) => <StatusBadge value={r.status} kind="change" /> },
              { key: "target_firmware_version", label: "Firmware / Scope", render: (r) => r.target_firmware_version || r.topology_profile_id || r.configuration_profile_id || "General" },
              { key: "created_by", label: "Requested by" },
              { key: "approved_by", label: "Approved by", render: (r) => r.approved_by || "Pending" },
              { key: "updated_at", label: "Updated", render: (r) => formatDate(r.updated_at) },
            ]}
            emptyTitle="No ChangeRequests"
            emptyMessage="Create a ChangeRequest to gate topology, configuration, or firmware updates behind regression verification."
          />
        )}
      </Section>

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle>New Change Request</DialogTitle>
            <DialogDescription>Bind this change to a target Lab, topology/configuration revision, or firmware version.</DialogDescription>
          </DialogHeader>
          <form className="form-grid" onSubmit={submitCreate}>
            <Field label="Title" required>
              <input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} maxLength={200} required placeholder="e.g. Upgrade Core APs to 23.05.3" />
            </Field>
            <Field label="Change type" required>
              <select value={form.change_type} onChange={(e) => setForm({ ...form, change_type: e.target.value })}>
                {CHANGE_TYPES.map((t) => <option key={t}>{t}</option>)}
              </select>
            </Field>
            <ResourceSelect
              label="Target Lab"
              value={form.lab_id || labId || labItems[0]?.lab_id || ""}
              onChange={(v) => setForm({ ...form, lab_id: v })}
              items={labItems}
              getValue={(l) => l.lab_id}
              getLabel={(l) => `${l.name} (${l.provider_id || "lab"})`}
              placeholder="Select target Lab"
              required
            />
            <ResourceSelect
              label="Topology Profile (optional)"
              value={form.topology_profile_id}
              onChange={(v) => setForm({ ...form, topology_profile_id: v })}
              items={topologiesLoader.data?.items || []}
              getValue={(t) => t.profile_id}
              getLabel={(t) => t.name}
              placeholder="Optional Topology Profile"
            />
            <ResourceSelect
              label="Configuration Profile (optional)"
              value={form.configuration_profile_id}
              onChange={(v) => setForm({ ...form, configuration_profile_id: v })}
              items={configsLoader.data?.items || []}
              getValue={(c) => c.profile_id}
              getLabel={(c) => c.name}
              placeholder="Optional Configuration Profile"
            />
            <Field label="Target Firmware Version">
              <input value={form.target_firmware_version} onChange={(e) => setForm({ ...form, target_firmware_version: e.target.value })} placeholder="e.g. 23.05.3" />
            </Field>
            <Field label="Engineering rationale" className="form-grid-span-all">
              <textarea value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} rows={3} placeholder="Explain why this change is needed and its rollback criteria…" />
            </Field>
            <DialogFooter className="form-grid-span-all">
              <Button type="button" variant="outline" onClick={() => setCreateOpen(false)}>Cancel</Button>
              <Button type="submit" loading={mutation.loading}>Create ChangeRequest</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
