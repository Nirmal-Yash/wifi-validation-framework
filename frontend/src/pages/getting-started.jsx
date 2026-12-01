import React, { useState } from "react";
import { ArrowRight, BookOpen, CheckCircle2, Compass, Layers, Play, RefreshCw, ShieldCheck } from "lucide-react";
import { api } from "@/api";
import { useAsyncLoader } from "@/hooks";
import { useWorkspace } from "@/components/workspace-context";
import { FirstRunTourDialog } from "@/components/help-drawer";
import { Button, Section, StatusBadge } from "@/components/ui";
import { navigate } from "@/router";

export default function GettingStartedPage() {
  const workspace = useWorkspace();
  const projectId = workspace.activeProjectId || "";
  const labId = workspace.activeLabId || "";
  const [tourOpen, setTourOpen] = useState(false);

  const probe = useAsyncLoader(async () => {
    const [orgs, devs, creds, topos, runsRes, baseRes] = await Promise.all([
      api.workspaceOrganizations().catch(() => ({ items: [] })),
      projectId && typeof api.devices === "function" ? api.devices(projectId, labId || undefined, "ACTIVE").catch(() => ({ items: [] })) : Promise.resolve({ items: [] }),
      projectId && typeof api.credentials === "function" ? api.credentials(projectId).catch(() => ({ items: [] })) : Promise.resolve({ items: [] }),
      projectId && typeof api.topologies === "function" ? api.topologies(projectId).catch(() => ({ items: [] })) : Promise.resolve({ items: [] }),
      typeof api.runs === "function" ? api.runs({ project_id: projectId || undefined, limit: 5 }).catch(() => ({ items: [] })) : Promise.resolve({ items: [] }),
      typeof api.baselines === "function" ? api.baselines().catch(() => ({ items: [] })) : Promise.resolve({ items: [] }),
    ]);
    return {
      orgCount: (orgs?.items || []).length,
      deviceCount: (devs?.items || []).length,
      verifiedCredCount: (creds?.items || []).filter((c) => c.status === "ACTIVE").length,
      topologyCount: (topos?.items || []).length,
      runCount: (runsRes?.items || []).length,
      baselineCount: (baseRes?.items || []).length,
    };
  }, [projectId, labId], { queryKey: "getting-started-probe" });

  const stats = probe.data || {};
  const steps = [
    {
      id: "org-project",
      title: "1. Organization & Active Project",
      detail: projectId ? `Scoped to project '${workspace.selectedProject?.name || projectId}'.` : "Create or select an active Organization and Project in Workspaces.",
      done: Boolean(stats.orgCount > 0 && projectId),
      route: "/workspace",
      cta: "Manage Workspace",
    },
    {
      id: "lab",
      title: "2. Validation Lab Provisioned",
      detail: labId ? `Active Lab '${workspace.selectedLab?.name || labId}' (${workspace.selectedLab?.provider_id || "provider"}) selected.` : "Create or select an active Lab inside your Project.",
      done: Boolean(labId),
      route: "/workspace",
      cta: "Configure Lab",
    },
    {
      id: "devices",
      title: "3. Lab Device Inventory Registered",
      detail: `${stats.deviceCount || 0} active device(s) registered in current Lab scope.`,
      done: Boolean((stats.deviceCount || 0) > 0),
      route: "/devices",
      cta: "Register Devices",
    },
    {
      id: "vault",
      title: "4. Credential Vault Links Configured",
      detail: `${stats.verifiedCredCount || 0} active Vault credential reference(s) stored cleanly without plaintext secrets.`,
      done: Boolean((stats.verifiedCredCount || 0) > 0),
      route: "/credentials",
      cta: "Open Vault",
    },
    {
      id: "topology",
      title: "5. Topology Studio Profile Authored",
      detail: `${stats.topologyCount || 0} topology profile(s) available for GNS3/CML/EVE-NG/PKT design.`,
      done: Boolean((stats.topologyCount || 0) > 0),
      route: "/topologies",
      cta: "Open Topology Studio",
    },
    {
      id: "runs",
      title: "6. First Validation Run Executed",
      detail: `${stats.runCount || 0} persisted validation Run(s) recorded.`,
      done: Boolean((stats.runCount || 0) > 0),
      route: "/runs",
      cta: "Launch Validation Run",
    },
    {
      id: "baseline",
      title: "7. Golden Baseline Promoted",
      detail: `${stats.baselineCount || 0} promoted baseline(s) protecting release gates.`,
      done: Boolean((stats.baselineCount || 0) > 0),
      route: "/baselines",
      cta: "Review Baselines",
    },
  ];

  const completedCount = steps.filter((s) => s.done).length;
  const pct = Math.round((completedCount / steps.length) * 100);

  return (
    <div className="page-stack">
      <div className="page-actions-row">
        <span className="context-caption">Interactive First-Time Onboarding · Live Workspace Prerequisites ({completedCount}/{steps.length} complete)</span>
        <div style={{ display: "flex", gap: 8 }}>
          <Button variant="outline" size="sm" onClick={() => probe.reload()}><RefreshCw size={14} /> Refresh Checks</Button>
          <Button variant="outline" size="sm" onClick={() => navigate("/docs")}><BookOpen size={14} /> Open Manual (/docs)</Button>
          <Button size="sm" onClick={() => setTourOpen(true)}><Compass size={14} /> Interactive Welcome Tour</Button>
        </div>
      </div>

      <Section
        title="Workspace Readiness Checklist"
        subtitle={`Completion: ${pct}% — verify each operational building block before launching production firmware certification.`}
        actions={<StatusBadge value={completedCount === steps.length ? "READY" : "IN_PROGRESS"} />}
      >
        <div style={{ height: 8, width: "100%", borderRadius: 999, background: "var(--surface-2)", overflow: "hidden", marginBottom: 14 }}>
          <div style={{ height: "100%", width: `${pct}%`, background: "linear-gradient(90deg, #0ea5e9, #10b981)", transition: "width 240ms ease" }} />
        </div>
        <div className="nr-checklist-grid">
          {steps.map((step, idx) => (
            <div key={step.id} className={`nr-checklist-item ${step.done ? "is-done" : ""}`}>
              <div className="nr-checklist-step-num" aria-hidden="true">
                {step.done ? <CheckCircle2 size={15} /> : idx + 1}
              </div>
              <div>
                <strong style={{ fontSize: 13.5 }}>{step.title}</strong>
                <p className="muted" style={{ margin: "2px 0 0", fontSize: 12.5 }}>{step.detail}</p>
              </div>
              <Button size="sm" variant={step.done ? "outline" : "default"} onClick={() => navigate(step.route)}>
                {step.cta} <ArrowRight size={14} />
              </Button>
            </div>
          ))}
        </div>
      </Section>

      <div className="two-column">
        <Section title="Role Playbooks" subtitle="Recommended entry points tailored by operational responsibility.">
          <div className="nr-preflight-stack">
            <div className="nr-preflight-item is-pass">
              <span className="nr-preflight-item-icon"><ShieldCheck size={16} /></span>
              <div className="nr-preflight-item-body">
                <strong>Owner / Admin Playbook</strong>
                <p>Bootstrap `.env` secrets, configure Organizations &amp; Projects, bind Credential Vault secrets cleanly, and enforce least-privilege RBAC roles in Administration.</p>
              </div>
            </div>
            <div className="nr-preflight-item is-pass">
              <span className="nr-preflight-item-icon"><Play size={16} /></span>
              <div className="nr-preflight-item-body">
                <strong>Validation Operator Loop</strong>
                <p>Design Lab topology → Validate &amp; publish Intent → Run pre-flight readiness check → Launch validation Run → Compare regressions &amp; release gate.</p>
              </div>
            </div>
            <div className="nr-preflight-item is-pass">
              <span className="nr-preflight-item-icon"><Layers size={16} /></span>
              <div className="nr-preflight-item-body">
                <strong>Release Auditor / Reviewer</strong>
                <p>Verify artifact SHA-256 provenance, review two-person OpenTofu &amp; Ansible hash approvals, and audit expiring waivers before promotion.</p>
              </div>
            </div>
          </div>
        </Section>

        <Section title="Command Line Companions" subtitle="Local daemon and operational verification commands.">
          <div style={{ display: "grid", gap: 10 }}>
            <div>
              <strong style={{ fontSize: 12.5 }}>1. Validate environment &amp; launch UI + Backend</strong>
              <pre className="nr-code-block">./scripts/start_dashboard.sh</pre>
            </div>
            <div>
              <strong style={{ fontSize: 12.5 }}>2. Start local Pipeline &amp; Provider Worker</strong>
              <pre className="nr-code-block">python scripts/netregress_pipeline_worker.py --poll-interval 5</pre>
            </div>
            <div>
              <strong style={{ fontSize: 12.5 }}>3. Run Local Security &amp; Schema Audit</strong>
              <pre className="nr-code-block">python scripts/netregress_security_audit.py --strict</pre>
            </div>
          </div>
        </Section>
      </div>

      <FirstRunTourDialog open={tourOpen} onOpenChange={setTourOpen} />
    </div>
  );
}
