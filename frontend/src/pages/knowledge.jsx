import React, { useMemo, useState } from "react";
import { BookOpen, Plus, Search } from "lucide-react";
import { api } from "@/api";
import { useAsyncLoader, useMutation } from "@/hooks";
import { useWorkspace } from "@/components/workspace-context";
import { useNotifications } from "@/components/notifications";
import { canPerform } from "@/permissions";
import { formatDate } from "@/utils";
import { navigate } from "@/router";
import { Button, DataTable, EmptyState, ErrorState, Field, InlineNotice, LoadingState, PageHeader, ScopeChip, Section, StatusBadge } from "@/components/ui";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

const DOC_TYPES = ["ARCHITECTURE_OVERVIEW", "ADR", "RUNBOOK", "NEW_JOINER_PLAYBOOK", "INCIDENT_POSTMORTEM"];

export default function KnowledgePage({ user }) {
  const workspace = useWorkspace();
  const projectId = workspace.activeProjectId;
  const { notify } = useNotifications();
  const mutation = useMutation();
  const [tab, setTab] = useState("docs");
  const [searchQuery, setSearchQuery] = useState("");
  const [createOpen, setCreateOpen] = useState(false);
  const [form, setForm] = useState({ title: "", slug: "", doc_type: "ARCHITECTURE_OVERVIEW" });

  const canManage = canPerform(user, "knowledge.manage", projectId || null);

  const docsLoader = useAsyncLoader(
    () => (projectId ? api.knowledgeDocuments(projectId) : Promise.resolve({ items: [] })),
    [projectId],
    { enabled: Boolean(projectId), queryKey: "knowledge-docs" },
  );
  const onboardingLoader = useAsyncLoader(
    () => (projectId && typeof api.projectOnboarding === "function" ? api.projectOnboarding(projectId) : Promise.resolve(null)),
    [projectId],
    { enabled: Boolean(projectId), queryKey: "knowledge-onboarding" },
  );
  const ftsLoader = useAsyncLoader(
    () => (projectId && searchQuery.trim().length >= 2 ? api.searchEvidence(projectId, searchQuery.trim(), 20) : Promise.resolve({ items: [] })),
    [projectId, searchQuery],
    { enabled: Boolean(projectId && searchQuery.trim().length >= 2), queryKey: "knowledge-fts" },
  );

  const filteredDocs = useMemo(() => {
    const items = docsLoader.data?.items || [];
    const byTab = tab === "adr" ? items.filter((d) => d.doc_type === "ADR") : items.filter((d) => d.doc_type !== "ADR");
    const q = searchQuery.trim().toLowerCase();
    if (!q) return byTab;
    const ftsSnippets = Object.fromEntries((ftsLoader.data?.items || []).filter((h) => h.entity_type === "KNOWLEDGE_DOC").map((h) => [h.entity_id, h.snippet]));
    return byTab
      .map((d) => ({ ...d, snippet: ftsSnippets[d.doc_id] || "" }))
      .filter((d) => `${d.title} ${d.slug} ${d.snippet}`.toLowerCase().includes(q));
  }, [docsLoader.data, tab, searchQuery, ftsLoader.data]);

  const submitCreate = async (e) => {
    e.preventDefault();
    try {
      const slug = (form.slug || form.title).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 79);
      const created = await mutation.run(() =>
        api.createKnowledgeDocument({ project_id: projectId, doc_type: form.doc_type, slug, title: form.title }),
      );
      setCreateOpen(false);
      setForm({ title: "", slug: "", doc_type: "ARCHITECTURE_OVERVIEW" });
      await docsLoader.reload();
      notify({ title: "Document created", description: `Created ${created.title}. Add and publish its first immutable revision.`, tone: "success", category: "WORKSPACE" });
      navigate(`/knowledge/${encodeURIComponent(created.doc_id)}`);
    } catch {}
  };

  if (!projectId) return <EmptyState title="Select a Project" message="Choose a Project to open its Knowledge Vault and Architecture Decision Records." />;

  return (
    <div className="page-stack">
      <PageHeader
        eyebrow="Govern"
        icon={BookOpen}
        title="Knowledge Vault"
        description="Entity-linked Topology guides, immutable ADRs, Runbooks, and New-Joiner onboarding playbooks."
        actions={
          <>
            <ScopeChip label={workspace.selectedProject?.name || projectId} scoped />
            {canManage ? (
              <Button size="sm" onClick={() => setCreateOpen(true)}>
                <Plus size={14} /> New Document / ADR
              </Button>
            ) : null}
          </>
        }
      />

      {onboardingLoader.data ? (
        <InlineNotice tone="info">
          New-Joiner Onboarding Progress: <strong>{onboardingLoader.data.completed_steps} / {onboardingLoader.data.total_steps} steps completed</strong>
        </InlineNotice>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex gap-2" role="tablist">
          <Button type="button" size="sm" variant={tab === "docs" ? "default" : "outline"} onClick={() => setTab("docs")}>Documents &amp; Runbooks</Button>
          <Button type="button" size="sm" variant={tab === "adr" ? "default" : "outline"} onClick={() => setTab("adr")}>Architecture Decision Records (ADRs)</Button>
        </div>
        <div className="relative w-72">
          <Field label="FTS5 Search Vault">
            <div className="flex items-center gap-1.5">
              <Search size={14} aria-hidden="true" />
              <input value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} placeholder="Search titles or published Markdown…" />
            </div>
          </Field>
        </div>
      </div>

      <Section title={tab === "adr" ? "Architecture Decision Records" : "Project & Topology Documents"} subtitle={`${filteredDocs.length} document(s)`}>
        {docsLoader.loading && !docsLoader.data ? (
          <LoadingState variant="table" label="Loading Knowledge Vault…" />
        ) : docsLoader.error && !docsLoader.data ? (
          <ErrorState error={docsLoader.error} onRetry={docsLoader.reload} />
        ) : (
          <DataTable
            caption="Knowledge Vault documents"
            rows={filteredDocs}
            rowKey={(r) => r.doc_id}
            onRowClick={(r) => navigate(`/knowledge/${encodeURIComponent(r.doc_id)}`)}
            columns={[
              {
                key: "title",
                label: "Title",
                render: (r) => (
                  <div className="run-table-identity">
                    <strong>{r.title}</strong>
                    <code className="table-secondary">{r.slug}</code>
                    {r.snippet ? <span className="text-xs text-muted-foreground">{r.snippet}</span> : null}
                  </div>
                ),
              },
              { key: "doc_type", label: "Type", render: (r) => <StatusBadge value={r.doc_type} /> },
              { key: "latest_status", label: "Latest Status", render: (r) => <StatusBadge value={r.latest_revision?.adr_status || r.latest_revision?.status || "DRAFT"} /> },
              { key: "stale", label: "Topology Sync", render: (r) => (r.stale ? <StatusBadge value="STALE_TOPO_SHA" /> : <StatusBadge value="CURRENT" />) },
              { key: "created_by", label: "Author" },
              { key: "updated_at", label: "Updated", render: (r) => formatDate(r.updated_at) },
            ]}
            emptyTitle="No Knowledge Vault entries"
            emptyMessage="Create a topology guide, Runbook, or ADR to document architectural decisions alongside the codebase."
          />
        )}
      </Section>

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>New Knowledge Document or ADR</DialogTitle>
            <DialogDescription>ADRs automatically scaffold Context, Decision, Consequences, Status, and Last-Updated headings.</DialogDescription>
          </DialogHeader>
          <form className="form-grid" onSubmit={submitCreate}>
            <Field label="Document Type" required>
              <select value={form.doc_type} onChange={(e) => setForm({ ...form, doc_type: e.target.value })}>
                {DOC_TYPES.map((t) => <option key={t}>{t}</option>)}
              </select>
            </Field>
            <Field label="Title" required>
              <input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} required placeholder="e.g. ADR-001: OSPF Spine-Leaf Underlay" />
            </Field>
            <Field label="Slug (optional)">
              <input value={form.slug} onChange={(e) => setForm({ ...form, slug: e.target.value })} placeholder="auto-generated-from-title" />
            </Field>
            <DialogFooter className="form-grid-span-all">
              <Button type="button" variant="outline" onClick={() => setCreateOpen(false)}>Cancel</Button>
              <Button type="submit" loading={mutation.loading}>Create Document</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
