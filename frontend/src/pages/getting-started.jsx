import React, { useState } from "react";
import { AlertTriangle, ArrowRight, BookOpen, CheckCircle2, Compass, Layers, Loader2, Play, RefreshCw, ShieldCheck } from "lucide-react";
import { api } from "@/api";
import { useAsyncLoader } from "@/hooks";
import { useWorkspace } from "@/components/workspace-context";
import { FirstRunTourDialog } from "@/components/help-drawer";
import { Button, Section, StatusBadge } from "@/components/ui";
import { navigate } from "@/router";

function settledList(entry) {
  if (!entry || entry.status === "rejected") return { ok: false, items: [], error: entry?.reason?.message || "API request failed" };
  return { ok: true, items: Array.isArray(entry.value?.items) ? entry.value.items : [], error: "" };
}

export default function GettingStartedPage() {
  const workspace = useWorkspace();
  const projectId = workspace.activeProjectId || "";
  const labId = workspace.activeLabId || "";
  const [tourOpen, setTourOpen] = useState(false);

  const probe = useAsyncLoader(async () => {
    const [orgsR, devsR, credsR, toposR, runsR, baseR] = await Promise.allSettled([
      api.workspaceOrganizations(),
      projectId && typeof api.devices === "function" ? api.devices(projectId, labId || undefined, "ACTIVE") : Promise.resolve({ items: [] }),
      projectId && typeof api.credentials === "function" ? api.credentials(projectId) : Promise.resolve({ items: [] }),
      projectId && typeof api.topologies === "function" ? api.topologies(projectId) : Promise.resolve({ items: [] }),
      typeof api.runs === "function" ? api.runs({ project_id: projectId || undefined, limit: 5 }) : Promise.resolve({ items: [] }),
      typeof api.baselines === "function" ? api.baselines() : Promise.resolve({ items: [] }),
    ]);
    return {
      orgs: settledList(orgsR),
      devs: projectId ? settledList(devsR) : { ok: true, skipped: true, items: [] },
      creds: projectId ? settledList(credsR) : { ok: true, skipped: true, items: [] },
      topos: projectId ? settledList(toposR) : { ok: true, skipped: true, items: [] },
      runs: settledList(runsR),
      baselines: settledList(baseR),
    };
  }, [projectId, labId], { queryKey: "getting-started-probe" });

  const checking = probe.loading && !probe.data;
  const stats = probe.data || {};
  const credsItems = stats.creds?.items || [];
  const activeCreds = credsItems.filter((c) => c.status === "ACTIVE");
  const verifiedCreds = activeCreds.filter((c) => String(c.verification_status || "").toUpperCase() === "VERIFIED");

  const topoItems = stats.topos?.items || [];
  const publishedTopos = topoItems.filter((t) => Number(t.published_revision_count || 0) > 0 || String(t.latest_published_revision_id || "").length > 0 || String(t.status || "").toUpperCase() === "PUBLISHED");
  const runItems = stats.runs?.items || [];
  const passingRuns = runItems.filter(
    (r) =>
      String(r.lifecycle || "").toUpperCase() === "COMPLETED" &&
      String(r.outcome || "").toUpperCase() === "PASS" &&
      (!r.environment_health || String(r.environment_health).toUpperCase() === "HEALTHY")
  );
  const baselineItems = stats.baselines?.items || [];
  const activeBaselines = baselineItems.filter((b) => String(b.status || "ACTIVE").toUpperCase() === "ACTIVE");

  const buildStep = ({ id, title, checkOk, skipped, complete, completeDetail, incompleteDetail, unableDetail, naDetail, route, cta }) => {
    let state = "INCOMPLETE";
    let detail = incompleteDetail;
    if (checking) {
      state = "CHECKING";
      detail = "Verifying live workspace prerequisites…";
    } else if (!checkOk) {
      state = "UNABLE_TO_VERIFY";
      detail = unableDetail;
    } else if (skipped) {
      state = "NOT_APPLICABLE";
      detail = naDetail;
    } else if (complete) {
      state = "COMPLETE";
      detail = completeDetail;
    }
    return { id, title, state, detail, done: state === "COMPLETE", route, cta };
  };

  const steps = [
    buildStep({
      id: "org-project",
      title: "1. Organization & Active Project",
      checkOk: stats.orgs ? stats.orgs.ok : true,
      skipped: false,
      complete: Boolean((stats.orgs?.items?.length || 0) > 0 && projectId),
      completeDetail: `Scoped to project '${workspace.selectedProject?.name || projectId}'.`,
      incompleteDetail: "Create or select an active Organization and Project in Workspaces or the top header.",
      unableDetail: `Unable to verify organizations (${stats.orgs?.error || "API error"}).`,
      route: "/workspace",
      cta: "Manage Workspace",
    }),
    buildStep({
      id: "lab",
      title: "2. Validation Lab Provisioned",
      checkOk: stats.orgs ? stats.orgs.ok : true,
      skipped: !projectId,
      complete: Boolean(labId) && ["READY", "RUNNING"].includes(String(workspace.selectedLab?.runtime_state || "").toUpperCase()),
      completeDetail: `Active Lab '${workspace.selectedLab?.name || labId}' (${workspace.selectedLab?.provider_id || "provider"}) verified in ${String(workspace.selectedLab?.runtime_state || "READY").toUpperCase()} state.`,
      incompleteDetail: labId
        ? `Lab '${workspace.selectedLab?.name || labId}' is in ${String(workspace.selectedLab?.runtime_state || "DRAFT").toUpperCase()} state. Run Discover & Verify in Workspaces.`
        : "Create or select an active Lab inside your Project.",
      unableDetail: "Unable to verify Lab workspace scope.",
      naDetail: "Select an active Project first before checking Labs.",
      route: "/workspace",
      cta: "Configure Lab",
    }),
    buildStep({
      id: "devices",
      title: "3. Lab Device Inventory Registered",
      checkOk: stats.devs ? stats.devs.ok : true,
      skipped: Boolean(stats.devs?.skipped),
      complete: Boolean((stats.devs?.items?.length || 0) > 0),
      completeDetail: `${stats.devs?.items?.length || 0} active device(s) registered in current Lab scope.`,
      incompleteDetail: "0 active devices registered in current Lab scope.",
      unableDetail: `Unable to verify Device inventory (${stats.devs?.error || "API error"}).`,
      naDetail: "Select an active Project to verify Device inventory.",
      route: "/devices",
      cta: "Register Devices",
    }),
    buildStep({
      id: "vault",
      title: "4. Verified Credential Vault Links",
      checkOk: stats.creds ? stats.creds.ok : true,
      skipped: Boolean(stats.creds?.skipped),
      complete: verifiedCreds.length > 0,
      completeDetail: `${verifiedCreds.length} verified active Vault credential(s) linked cleanly without plaintext secrets.`,
      incompleteDetail: activeCreds.length > 0
        ? `${activeCreds.length} active credential(s) stored, 0 verified yet. Verify host keys in Credential Vault.`
        : "0 verified Vault credentials found for this Project.",
      unableDetail: `Unable to verify Credential Vault (${stats.creds?.error || "API error"}).`,
      naDetail: "Select an active Project to verify Credential Vault records.",
      route: "/credentials",
      cta: "Open Vault",
    }),
    buildStep({
      id: "topology",
      title: "5. Published Topology Profile",
      checkOk: stats.topos ? stats.topos.ok : true,
      skipped: Boolean(stats.topos?.skipped),
      complete: publishedTopos.length > 0,
      completeDetail: `${publishedTopos.length} published topology profile(s) available for GNS3/CML/EVE-NG/PKT design.`,
      incompleteDetail: topoItems.length > 0
        ? `${topoItems.length} draft topology profile(s) exist, 0 published revisions yet. Publish a revision in Topology Studio.`
        : "0 published topology profiles authored for this Project.",
      unableDetail: `Unable to verify topology profiles (${stats.topos?.error || "API error"}).`,
      naDetail: "Select an active Project to verify topology profiles.",
      route: "/topologies",
      cta: "Open Topology Studio",
    }),
    buildStep({
      id: "runs",
      title: "6. Passing Validation Run Executed",
      checkOk: stats.runs ? stats.runs.ok : true,
      skipped: false,
      complete: passingRuns.length > 0,
      completeDetail: `${passingRuns.length} completed passing validation Run(s) recorded.`,
      incompleteDetail: runItems.length > 0
        ? `${runItems.length} Run(s) recorded, 0 completed passing/healthy Runs yet.`
        : "0 completed passing validation Runs recorded in scope.",
      unableDetail: `Unable to verify Run history (${stats.runs?.error || "API error"}).`,
      route: "/runs",
      cta: "Launch Validation Run",
    }),
    buildStep({
      id: "baseline",
      title: "7. Active Golden Baseline Promoted",
      checkOk: stats.baselines ? stats.baselines.ok : true,
      skipped: false,
      complete: activeBaselines.length > 0,
      completeDetail: `${activeBaselines.length} active promoted baseline(s) protecting release gates.`,
      incompleteDetail: "0 active promoted baselines protecting release gates yet.",
      unableDetail: `Unable to verify baselines (${stats.baselines?.error || "API error"}).`,
      route: "/baselines",
      cta: "Review Baselines",
    }),
  ];

  const completedCount = steps.filter((s) => s.state === "COMPLETE").length;
  const unverifiedCount = steps.filter((s) => s.state === "UNABLE_TO_VERIFY").length;
  const pct = Math.round((completedCount / steps.length) * 100);

  return (
    <div className="page-stack">
      <div className="page-actions-row">
        <span className="context-caption">
          Interactive First-Time Onboarding · Live Workspace Prerequisites ({completedCount}/{steps.length} complete{unverifiedCount > 0 ? `, ${unverifiedCount} unable to verify` : ""})
        </span>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <Button variant="outline" size="sm" onClick={() => probe.reload()}><RefreshCw size={14} /> Refresh Checks</Button>
          <Button variant="outline" size="sm" onClick={() => navigate("/docs")}><BookOpen size={14} /> Open Manual (/docs)</Button>
          <Button size="sm" onClick={() => setTourOpen(true)}><Compass size={14} /> Interactive Welcome Tour</Button>
        </div>
      </div>

      <Section
        title="Workspace Readiness Checklist"
        subtitle={`Completion: ${pct}% — verify each operational building block before launching production firmware certification.`}
        actions={<StatusBadge value={checking ? "CHECKING" : unverifiedCount > 0 ? "UNABLE_TO_VERIFY" : completedCount === steps.length ? "READY" : "IN_PROGRESS"} />}
      >
        <div style={{ height: 8, width: "100%", borderRadius: 999, background: "var(--surface-2)", overflow: "hidden", marginBottom: 14 }}>
          <div style={{ height: "100%", width: `${pct}%`, background: "linear-gradient(90deg, #0ea5e9, #10b981)", transition: "width 240ms ease" }} />
        </div>
        <div className="nr-checklist-grid">
          {steps.map((step, idx) => (
            <div key={step.id} className={`nr-checklist-item ${step.done ? "is-done" : step.state === "UNABLE_TO_VERIFY" ? "is-unverified" : ""}`}>
              <div className="nr-checklist-step-num" aria-hidden="true">
                {step.done ? <CheckCircle2 size={15} /> : step.state === "UNABLE_TO_VERIFY" ? <AlertTriangle size={15} /> : step.state === "CHECKING" ? <Loader2 size={15} className="spin" /> : idx + 1}
              </div>
              <div>
                <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                  <strong style={{ fontSize: 13.5 }}>{step.title}</strong>
                  <StatusBadge value={step.state} />
                </div>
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
