import React, { useEffect, useState } from "react";
import { ArrowLeft, BookOpen, CheckCircle2, FileCode2 } from "lucide-react";
import { api } from "@/api";
import { useAsyncLoader, useMutation } from "@/hooks";
import { useNotifications } from "@/components/notifications";
import { canPerform } from "@/permissions";
import { formatDate } from "@/utils";
import { navigate } from "@/router";
import { ContextHeader } from "@/components/context-header";
import { Button, ConfirmDialog, ErrorState, Field, InlineNotice, LoadingState, PageHeader, Section, StatusBadge } from "@/components/ui";

const ADR_TEMPLATE = `## Context
Describe the architectural forces, topology constraints, and security posture requirements.

## Decision
State the decision clearly so downstream operators and auditors know the invariant.

## Consequences
Document positive impacts, operational trade-offs, and rollback prerequisites.

## Status
ACCEPTED

## Last-Updated
${new Date().toISOString().slice(0, 10)}
`;

function SafeMarkdownView({ content }) {
  const lines = String(content || "").split(/\r?\n/);
  return (
    <div className="space-y-1.5 text-sm">
      {lines.map((line, idx) => {
        if (line.startsWith("### ")) return <h4 key={idx} className="font-semibold mt-2">{line.slice(4)}</h4>;
        if (line.startsWith("## ")) return <h3 key={idx} className="font-semibold text-base mt-3">{line.slice(3)}</h3>;
        if (line.startsWith("# ")) return <h2 key={idx} className="font-bold text-lg mt-3">{line.slice(2)}</h2>;
        if (line.startsWith("- ")) return <p key={idx} className="pl-3">• {line.slice(2)}</p>;
        return line.trim() ? <p key={idx}>{line}</p> : <div key={idx} className="h-1" />;
      })}
    </div>
  );
}

export default function KnowledgeDocPage({ docId, user }) {
  const { notify } = useNotifications();
  const mutation = useMutation();
  const loader = useAsyncLoader(() => api.getKnowledgeDocument(docId), [docId], { queryKey: "knowledge-doc" });
  const doc = loader.data;
  const [selectedRevId, setSelectedRevId] = useState("");
  const [draftText, setDraftText] = useState("");
  const [adrStatus, setAdrStatus] = useState("PROPOSED");
  const [publishConfirmRev, setPublishConfirmRev] = useState(null);

  useEffect(() => {
    if (!doc) return;
    const revs = doc.revisions || [];
    const latest = revs[0];
    if (latest && !selectedRevId) setSelectedRevId(latest.revision_id);
    if (!draftText) {
      setDraftText(latest?.content_md || (doc.doc_type === "ADR" ? ADR_TEMPLATE : `# ${doc.title}\n\nDocument operational topology notes here.`));
    }
  }, [doc]);

  if (loader.loading && !doc) return <LoadingState variant="detail" label="Loading document…" />;
  if (loader.error && !doc) return <ErrorState error={loader.error} onRetry={loader.reload} />;
  if (!doc) return null;

  const canManage = canPerform(user, "knowledge.manage", doc.project_id || null);
  const canPublish = canPerform(user, "knowledge.publish", doc.project_id || null);
  const revisions = doc.revisions || [];
  const activeRevision = revisions.find((r) => r.revision_id === selectedRevId) || revisions[0];

  const saveDraft = async (e) => {
    e.preventDefault();
    try {
      const rev = await mutation.run(() =>
        api.createKnowledgeRevision(docId, {
          content_md: draftText,
          ...(doc.doc_type === "ADR" ? { adr_status: adrStatus } : {}),
        }),
      );
      setSelectedRevId(rev.revision_id);
      await loader.reload();
      notify({ title: "Draft revision saved", description: `Revision r${rev.revision_number} created cleanly.`, tone: "success", category: "WORKSPACE" });
    } catch {}
  };

  const publishRevision = async () => {
    try {
      await mutation.run(() => api.publishKnowledgeRevision(docId, { revision_id: publishConfirmRev }));
      setPublishConfirmRev(null);
      await loader.reload();
      notify({ title: "Revision published", description: "Revision is now immutable and indexed in FTS5 search.", tone: "success", category: "WORKSPACE" });
    } catch {}
  };

  return (
    <div className="page-stack">
      <ContextHeader
        status={activeRevision?.adr_status || activeRevision?.status || "DRAFT"}
        segments={[
          { label: doc.project_id, href: "/knowledge" },
          ...(doc.topology_profile_id ? [{ label: `Topology: ${doc.topology_profile_id}`, href: "/topologies" }] : []),
          { label: doc.title },
        ]}
      />

      <PageHeader
        eyebrow={`Reading Path · ${doc.doc_type}`}
        icon={BookOpen}
        title={doc.title}
        description={`Slug: ${doc.slug} · Author: ${doc.created_by}`}
        actions={
          <>
            <Button variant="outline" size="sm" onClick={() => navigate("/knowledge")}><ArrowLeft size={14} /> Knowledge Vault</Button>
            {canPublish && activeRevision?.status === "DRAFT" ? (
              <Button size="sm" onClick={() => setPublishConfirmRev(activeRevision.revision_id)}>
                <CheckCircle2 size={14} /> Publish revision
              </Button>
            ) : null}
          </>
        }
      />

      {activeRevision?.status === "PUBLISHED" ? (
        <InlineNotice tone="info">Published revisions are immutable by database trigger and indexed in FTS5 search. Create a new revision below to propose updates.</InlineNotice>
      ) : null}
      {doc.stale ? (
        <InlineNotice tone="warning">Linked topology SHA-256 differs from the active published TopologyRevision — review and publish an updated doc revision.</InlineNotice>
      ) : null}
      {mutation.error ? <InlineNotice tone="danger">{mutation.error.message}</InlineNotice> : null}

      <div className="dashboard-grid">
        <Section title={activeRevision ? `Viewing r${activeRevision.revision_number}` : "Preview"} actions={activeRevision ? <StatusBadge value={activeRevision.status} /> : null}>
          {activeRevision ? <SafeMarkdownView content={activeRevision.content_md} /> : <p className="muted">No revisions saved yet.</p>}
        </Section>

        <Section title="Immutable revision history" subtitle={`${revisions.length} revision(s)`}>
          <div className="space-y-2">
            {revisions.map((r) => (
              <div key={r.revision_id} className="flex items-center justify-between rounded border p-2 text-xs">
                <div>
                  <strong>r{r.revision_number}</strong> · {formatDate(r.created_at)}
                  <div className="text-muted-foreground">{r.created_by}</div>
                </div>
                <div className="flex items-center gap-2">
                  <StatusBadge value={r.adr_status || r.status} />
                  <Button size="sm" variant="ghost" onClick={() => setSelectedRevId(r.revision_id)}>View</Button>
                </div>
              </div>
            ))}
          </div>
        </Section>
      </div>

      {canManage ? (
        <Section title="Author new revision" subtitle="Draft edits never mutate published history.">
          <form className="form-stack" onSubmit={saveDraft}>
            {doc.doc_type === "ADR" ? (
              <Field label="ADR Status">
                <select value={adrStatus} onChange={(e) => setAdrStatus(e.target.value)}>
                  {["PROPOSED", "ACCEPTED", "DEPRECATED", "SUPERSEDED"].map((s) => <option key={s}>{s}</option>)}
                </select>
              </Field>
            ) : null}
            <Field label="Markdown content" required>
              <textarea value={draftText} onChange={(e) => setDraftText(e.target.value)} rows={12} required className="mono" />
            </Field>
            <div className="form-actions">
              <Button type="submit" loading={mutation.loading}><FileCode2 size={14} /> Save Draft Revision</Button>
            </div>
          </form>
        </Section>
      ) : null}

      <ConfirmDialog
        open={Boolean(publishConfirmRev)}
        title="Publish Knowledge Revision?"
        message="Publishing this revision makes it permanently immutable in SQLite, supersedes prior versions, and updates the global FTS5 Evidence index."
        impact="Published revisions cannot be edited or deleted. Subsequent edits must create a new revision."
        confirmLabel="Publish immutable revision"
        loading={mutation.loading}
        onCancel={() => setPublishConfirmRev(null)}
        onConfirm={publishRevision}
      />
    </div>
  );
}
