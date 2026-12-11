import React, { useEffect, useMemo, useState } from "react";
import { BookOpen, Cpu, FileCode2, GitBranch, KeyRound, Keyboard, Layers, Play, Search, ShieldCheck, Wrench } from "lucide-react";
import { api } from "@/api";
import { useAsyncLoader } from "@/hooks";
import { useWorkspace } from "@/components/workspace-context";
import { Button, DataTable, InlineNotice, Section, StatusBadge } from "@/components/ui";
import { MarkdownViewer } from "@/components/markdown-viewer";
import { navigate } from "@/router";

const SECTIONS = [
  { id: "architecture", label: "1. Architecture & Data Flow", icon: Layers },
  { id: "env-setup", label: "2. First-Run .env & Startup SOP", icon: Wrench },
  { id: "topology-studio", label: "3. Topology Studio & Native Codecs", icon: FileCode2 },
  { id: "config-intent", label: "4. Config, Intent & Ansible", icon: Cpu },
  { id: "pipelines-infra", label: "5. Pipelines & OpenTofu", icon: GitBranch },
  { id: "runs-gate", label: "6. Runs, Pre-Flight & Release Gate", icon: Play },
  { id: "rbac-vault", label: "7. RBAC Roles & Credential Vault", icon: ShieldCheck },
  { id: "shortcuts-faq", label: "8. Shortcuts & Troubleshooting FAQ", icon: Keyboard },
];

const RBAC_MATRIX = [
  { role: "OWNER", scope: "Global / Org", manageUsers: "Full + Owner transfer", publishDeploy: "Yes (all projects)", infraDestroy: "Yes + recovery" },
  { role: "ADMIN", scope: "Global / Project", manageUsers: "Invite, roles, reset", publishDeploy: "Yes (assigned scope)", infraDestroy: "Plan + second-person approve" },
  { role: "OPERATOR", scope: "Project / Lab", manageUsers: "Read only", publishDeploy: "Execute Runs & pipelines", infraDestroy: "Apply approved plan only" },
  { role: "VIEWER", scope: "Project / Lab", manageUsers: "None", publishDeploy: "Read metrics & artifacts", infraDestroy: "Read plans only" },
];

export default function DocsPage() {
  const workspace = useWorkspace();
  const projectId = workspace?.activeProjectId || "";
  const [query, setQuery] = useState("");
  const [activeId, setActiveId] = useState("architecture");
  const vaultDocs = useAsyncLoader(
    () => (projectId && typeof api.knowledgeDocuments === "function" ? api.knowledgeDocuments(projectId) : Promise.resolve({ items: [] })),
    [projectId],
    { enabled: Boolean(projectId), queryKey: "docs-knowledge-vault" },
  );
  const onboarding = useAsyncLoader(
    () => (projectId && typeof api.projectOnboarding === "function" ? api.projectOnboarding(projectId) : Promise.resolve(null)),
    [projectId],
    { enabled: Boolean(projectId), queryKey: "docs-project-onboarding" },
  );

  const visibleSections = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return SECTIONS;
    return SECTIONS.filter((s) => s.label.toLowerCase().includes(q) || s.id.includes(q));
  }, [query]);

  const jumpTo = (id) => {
    setActiveId(id);
    const el = document.getElementById(`doc-sec-${id}`);
    if (el && typeof el.scrollIntoView === "function") el.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.IntersectionObserver !== "function") return undefined;
    const observer = new window.IntersectionObserver(
      (entries) => {
        const visible = entries.filter((entry) => entry.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (visible.length > 0) {
          const id = String(visible[0].target.id || "").replace(/^doc-sec-/, "");
          if (id) setActiveId(id);
        }
      },
      { rootMargin: "-15% 0px -65% 0px", threshold: [0, 0.25] },
    );
    SECTIONS.forEach((sec) => {
      const el = document.getElementById(`doc-sec-${sec.id}`);
      if (el) observer.observe(el);
    });
    return () => observer.disconnect();
  }, []);

  return (
    <div className="page-stack">
      <div className="page-actions-row">
        <span className="context-caption">NetRegress Production Software Engineering Manual &amp; Operator Reference</span>
        <div style={{ display: "flex", gap: 8 }}>
          <Button variant="outline" size="sm" onClick={() => navigate("/getting-started")}>Onboarding Checklist</Button>
          <Button size="sm" onClick={() => navigate("/topologies")}>Open Topology Studio</Button>
        </div>
      </div>

      <div className="nr-docs-shell">
        <aside className="nr-docs-nav" aria-label="Documentation table of contents">
          <div className="nr-docs-search">
            <Search size={14} aria-hidden="true" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter chapters..."
              aria-label="Filter documentation sections"
            />
          </div>
          {visibleSections.map((sec) => {
            const Icon = sec.icon;
            return (
              <button
                key={sec.id}
                type="button"
                aria-current={activeId === sec.id ? "location" : undefined}
                className={`nr-docs-nav-btn ${activeId === sec.id ? "is-active" : ""}`}
                onClick={() => jumpTo(sec.id)}
              >
                <span style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <Icon size={14} aria-hidden="true" />
                  <span>{sec.label}</span>
                </span>
              </button>
            );
          })}
        </aside>

        <div className="nr-docs-article">
          {projectId ? (
            <Section
              title="Project Knowledge Vault &amp; New-Joiner Onboarding"
              subtitle="Versioned architecture docs, ADRs, and Runbooks pinned to immutable Topology SHA-256."
            >
              <div className="mb-3 rounded border p-2.5 space-y-2">
                <strong className="text-xs uppercase tracking-wide text-muted-foreground">New-Hire Reading Path</strong>
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <Button type="button" size="sm" variant="outline" onClick={() => navigate("/workspace")}>
                    1. Project ({workspace?.selectedProject?.name || projectId})
                  </Button>
                  <span>→</span>
                  <Button type="button" size="sm" variant="outline" onClick={() => navigate("/topologies")}>
                    2. Topology Studio
                  </Button>
                  <span>→</span>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => navigate(vaultDocs.data?.items?.[0]?.doc_id ? `/knowledge/${vaultDocs.data.items[0].doc_id}` : "/knowledge")}
                  >
                    3. Runbook / ADR
                  </Button>
                  <span>→</span>
                  <Button type="button" size="sm" variant="outline" onClick={() => navigate("/runs")}>
                    4. Recent Runs
                  </Button>
                </div>
              </div>
              {onboarding.data?.steps ? (
                <div className="mb-3 space-y-1">
                  <strong>New-Joiner Checklist ({onboarding.data.completed_steps}/{onboarding.data.total_steps})</strong>
                  <div className="readiness-check-list readiness-check-list--compact">
                    {onboarding.data.steps.map((s) => (
                      <div className="readiness-check" key={s.key}>
                        <span className="readiness-check-title">{s.step}. {s.title}</span>
                        <StatusBadge value={s.completed ? "PASS" : "PENDING"} />
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}
              {(vaultDocs.data?.items || []).length ? (
                <div className="space-y-3">
                  {vaultDocs.data.items.map((doc) => (
                    <div key={doc.doc_id} className="rounded border p-3">
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                        <strong>{doc.title}</strong>
                        <div style={{ display: "flex", gap: 6 }}>
                          <StatusBadge value={doc.doc_type} />
                          {doc.stale ? <StatusBadge value="WARNING" /> : null}
                        </div>
                      </div>
                      {doc.stale ? (
                        <InlineNotice tone="warning">
                          Documentation stale: linked topology SHA-256 differs from latest published topology revision.
                        </InlineNotice>
                      ) : null}
                      {doc.latest_revision?.content_md ? <MarkdownViewer content={doc.latest_revision.content_md} /> : null}
                    </div>
                  ))}
                </div>
              ) : (
                <p className="muted">No Project Knowledge Vault documents published yet for this Project.</p>
              )}
            </Section>
          ) : null}
          <div id="doc-sec-architecture">
            <Section title="1. System Architecture & Non-Goals" subtitle="Local-first execution, immutable evidence provenance, and explicit separation of control layers.">
              <p className="muted">
                NetRegress separates declarative topology/intent modeling from live device configuration and infrastructure provisioning.
                Every mutable revision is hashed with SHA-256, and every API write enforces server-side RBAC, CSRF origin protection, and Idempotency Keys.
              </p>
              <svg viewBox="0 0 780 185" className="nr-arch-svg" role="img" aria-label="NetRegress four-tier local-first system architecture diagram">
                <rect x="18" y="34" width="160" height="114" rx="12" fill="#0f172a" stroke="#38bdf8" strokeWidth="2" />
                <text x="98" y="64" textAnchor="middle" fill="#f8fafc" fontSize="13" fontWeight="700">React Operator Console</text>
                <text x="98" y="88" textAnchor="middle" fill="#94a3b8" fontSize="11">Topology Studio · Pre-flight</text>
                <text x="98" y="108" textAnchor="middle" fill="#94a3b8" fontSize="11">Toast Log · Release Gate</text>

                <line x1="178" y1="91" x2="222" y2="91" stroke="#38bdf8" strokeWidth="2.5" strokeDasharray="4 3" />
                <polygon points="222,86 232,91 222,96" fill="#38bdf8" />

                <rect x="234" y="34" width="175" height="114" rx="12" fill="#0f172a" stroke="#2dd4bf" strokeWidth="2" />
                <text x="321" y="64" textAnchor="middle" fill="#f8fafc" fontSize="13" fontWeight="700">Flask API v1 &amp; RBAC</text>
                <text x="321" y="88" textAnchor="middle" fill="#94a3b8" fontSize="11">Pre-flight Readiness Engine</text>
                <text x="321" y="108" textAnchor="middle" fill="#94a3b8" fontSize="11">CSRF · Idempotency · Audit</text>

                <line x1="409" y1="91" x2="453" y2="91" stroke="#2dd4bf" strokeWidth="2.5" strokeDasharray="4 3" />
                <polygon points="453,86 463,91 453,96" fill="#2dd4bf" />

                <rect x="465" y="24" width="142" height="58" rx="10" fill="#132a3e" stroke="#60a5fa" strokeWidth="1.8" />
                <text x="536" y="49" textAnchor="middle" fill="#f8fafc" fontSize="12" fontWeight="700">SQLite + Alembic</text>
                <text x="536" y="67" textAnchor="middle" fill="#cbd5e1" fontSize="10.5">Immutable Revisions &amp; Vault</text>

                <rect x="465" y="100" width="142" height="58" rx="10" fill="#132a3e" stroke="#34d399" strokeWidth="1.8" />
                <text x="536" y="125" textAnchor="middle" fill="#f8fafc" fontSize="12" fontWeight="700">Pipeline Worker</text>
                <text x="536" y="143" textAnchor="middle" fill="#cbd5e1" fontSize="10.5">Resource Locks · Ansible</text>

                <line x1="607" y1="129" x2="640" y2="129" stroke="#34d399" strokeWidth="2.2" />
                <polygon points="640,124 650,129 640,134" fill="#34d399" />

                <rect x="652" y="34" width="110" height="114" rx="12" fill="#0f172a" stroke="#f59e0b" strokeWidth="2" />
                <text x="707" y="68" textAnchor="middle" fill="#f8fafc" fontSize="12" fontWeight="700">Lab Targets</text>
                <text x="707" y="92" textAnchor="middle" fill="#94a3b8" fontSize="10.5">GNS3 · CML · EVE</text>
                <text x="707" y="112" textAnchor="middle" fill="#94a3b8" fontSize="10.5">OpenWrt · Linux</text>
              </svg>
            </Section>
          </div>

          <div id="doc-sec-env-setup">
            <Section title="2. First-Run .env & Deployment SOP" subtitle="Validating device credentials, session secrets, and database initialization cleanly.">
              <pre className="nr-code-block">{`cp .env.example .env
# Populate NETREGRESS_SESSION_SECRET (>=32 random chars) and device password variables
python scripts/validate_lab_configs.py
./scripts/start_dashboard.sh`}</pre>
              <p className="muted">
                Tip: Always avoid quoting passwords with unstripped whitespace in <code>.env</code>; the config validator strips outer quotes cleanly and reports unset keys before lab execution.
              </p>
            </Section>
          </div>

          <div id="doc-sec-topology-studio">
            <Section title="3. Topology Studio & Native Codecs" subtitle="Interactive network modeling and native project interoperability (source bytes preserved; presentation edits scoped to layout and node properties).">
              <ul style={{ margin: 0, paddingLeft: 18, display: "grid", gap: 6, fontSize: 13 }}>
                <li><strong>Supported Native Formats (up to 50 MiB):</strong> GNS3 (<code>.gns3</code>), Cisco CML (<code>.yaml</code>), EVE-NG (<code>.unl</code>), and constrained Packet Tracer (<code>.pkt</code> — presentation coordinates &amp; names only; native reopen gate remains external).</li>
                <li><strong>Vendor Badges:</strong> Nodes display crisp vendor glyphs (<code>C</code> Cisco, <code>A</code> Arista, <code>J</code> Juniper, <code>G</code> GNS3) with hover telemetry and click-to-inspect configuration drawers.</li>
                <li><strong>Quick Placement &amp; Shortcuts:</strong> Click or drag any palette card to place on the canvas (or arm stamp placement); press <code>Esc</code> to clear selection; drag nodes smoothly with snap-to-grid alignment.</li>
              </ul>
              <div className="mt-3">
                <MarkdownViewer content={`| Capability | Current Scope | Boundary / Gate |\n|---|---|---|\n| Core Wi-Fi & Network Validation | **IMPLEMENTED_LOCAL** (25 tests) | Real-lab execution required for RF/hardware certification |\n| GNS3 / CML / EVE-NG Interop | **IMPLEMENTED_LOCAL** (atomic import + preview) | Controller/image qualification required per target lab |\n| Packet Tracer (.pkt) | **PRESENTATION_ONLY** | Reopen in native Cisco Packet Tracer not verified |\n| Governance & Change Gate | **CONTROLLED_POLICY** | Set Project \`governance_mode = CONTROLLED\` for mandatory enforcement |`} />
              </div>
            </Section>
          </div>

          <div id="doc-sec-config-intent">
            <Section title="4. Configuration, Network Intent & Ansible" subtitle="Schema validation, redacted diff impact popups, and two-person execution approvals.">
              <p className="muted">
                Configuration Profiles enforce registered JSON schemas per Project/Lab/Device scope. Publishing or deploying opens the <strong>Impact &amp; Blast-Radius Dialog</strong> showing secret-redacted key diffs and affected assignments.
                Network Intent revisions require an aligned published Topology revision and observed device capabilities before Ansible playbook preview and execution.
              </p>
            </Section>
          </div>

          <div id="doc-sec-pipelines-infra">
            <Section title="5. Pipelines & OpenTofu Infrastructure" subtitle="DAG step scheduling, isolated Terraform/OpenTofu state, and lock-safe execution.">
              <pre className="nr-code-block">python scripts/netregress_pipeline_worker.py --poll-interval 5</pre>
              <p className="muted">
                Pipelines enforce published immutable revisions and pre-flight check active resource locks. OpenTofu plans enforce strict separation of duties: the author who previews a plan SHA-256 cannot independently approve it.
              </p>
            </Section>
          </div>

          <div id="doc-sec-runs-gate">
            <Section title="6. Runs, Pre-Flight Readiness & Release Gate" subtitle="Preventing contaminated firmware runs and flagging flaky histories automatically.">
              <ul style={{ margin: 0, paddingLeft: 18, display: "grid", gap: 6, fontSize: 13 }}>
                <li><strong>Pre-Flight Checks:</strong> Evaluates Project/Lab status, device credential status/verification, provider observation freshness, active Run/Pipeline contention locks, flaky test history, and waivers expiring within 48h.</li>
                <li><strong>Comparability Guard:</strong> Cross-environment runs (<code>VIRTUAL_WIFI</code> vs <code>REAL_LAB</code>) are automatically blocked from false pass promotion.</li>
                <li><strong>Strict API Enforcement:</strong> Pass <code>strict_preflight: true</code> to <code>POST /api/v1/runs</code> to reject blocked environments at HTTP 409.</li>
              </ul>
            </Section>
          </div>

          <div id="doc-sec-rbac-vault">
            <Section title="7. RBAC Capability Matrix & Credential Vault" subtitle="Built-in roles enforced on every Flask API endpoint; vault references never expose plaintext.">
              <DataTable
                caption="Built-in Role Permissions"
                rows={RBAC_MATRIX}
                rowKey={(r) => r.role}
                columns={[
                  { key: "role", label: "Role", render: (r) => <strong>{r.role}</strong> },
                  { key: "scope", label: "Scope" },
                  { key: "manageUsers", label: "Identity & RBAC" },
                  { key: "publishDeploy", label: "Validation & Config" },
                  { key: "infraDestroy", label: "OpenTofu & Recovery" },
                ]}
              />
            </Section>
          </div>

          <div id="doc-sec-shortcuts-faq">
            <Section title="8. Shortcuts & Troubleshooting FAQ" subtitle="Fast recovery answers for operators.">
              <div className="nr-preflight-stack">
                <div className="nr-preflight-item">
                  <span className="nr-preflight-item-icon"><KeyRound size={15} /></span>
                  <div className="nr-preflight-item-body">
                    <strong>Q: Why is Run launch or Config Deploy blocked on credential status?</strong>
                    <p>A: A linked device or provider credential is marked <code>REVOKED</code> or <code>FAILED</code> verification. Open Vault Credentials, verify or rotate the secret, and retry pre-flight.</p>
                  </div>
                </div>
                <div className="nr-preflight-item">
                  <span className="nr-preflight-item-icon"><BookOpen size={15} /></span>
                  <div className="nr-preflight-item-body">
                    <strong>Q: Pipeline queued forever without progressing?</strong>
                    <p>A: Ensure <code>python scripts/netregress_pipeline_worker.py</code> is running locally; the web dashboard intentionally never runs blocking provider operations inside HTTP requests.</p>
                  </div>
                </div>
              </div>
            </Section>
          </div>
        </div>
      </div>
    </div>
  );
}
