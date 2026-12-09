import React, { useState } from "react";
import { ArrowRight, BookOpen, Compass, HelpCircle, Keyboard, Sparkles, Terminal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { navigate } from "@/router";

const TOUR_SLIDES = [
  {
    eyebrow: "STEP 1 OF 4 · LOCAL-FIRST ENGINE",
    title: "Deterministic Wi-Fi & Network Validation",
    body: "NetRegress runs locally against SQLite, your GNS3/CML/EVE-NG labs, and physical devices. Every revision, run result, artifact SHA-256, and waiver leaves an immutable audit trail without external cloud dependencies.",
  },
  {
    eyebrow: "STEP 2 OF 4 · SCOPED WORKSPACES",
    title: "Organization -> Project -> Lab Isolation",
    body: "Use the Organization, Project, and Lab selectors in the top header to anchor every page cleanly. All device credentials, OpenTofu state, pipelines, and topologies remain strictly isolated per Project/Lab.",
  },
  {
    eyebrow: "STEP 3 OF 4 · PRE-FLIGHT & BLAST RADIUS",
    title: "Pre-Flight Checks Before Every Risky Action",
    body: "Before starting a Run, publishing Config/Intent revisions, or queueing a Pipeline, NetRegress automatically checks Vault credentials, active lab locks, flaky test history, and redacted downstream diffs.",
  },
  {
    eyebrow: "STEP 4 OF 4 · MANUALS & SHORTCUTS",
    title: "Built-In Engineering Manuals & Live Activity Log",
    body: "Press Ctrl+K anytime for global search, open the ? icon in the top bar for contextual SOPs, inspect the Bell drawer for live config updates, or consult /docs for complete deployment runbooks.",
  },
];

export function FirstRunTourDialog({ open, onOpenChange }) {
  const [step, setStep] = useState(0);
  const current = TOUR_SLIDES[step] || TOUR_SLIDES[0];
  const isLast = step >= TOUR_SLIDES.length - 1;

  const dismiss = () => {
    try { globalThis.localStorage?.setItem("netregress.tour.dismissed", "1"); } catch {}
    onOpenChange(false);
    setStep(0);
  };

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) dismiss(); else onOpenChange(true); }}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <div className="eyebrow">{current.eyebrow}</div>
          <DialogTitle>{current.title}</DialogTitle>
          <DialogDescription>{current.body}</DialogDescription>
        </DialogHeader>
        <div className="nr-preflight-summary" style={{ justifyContent: "space-between" }}>
          <span>Progress: {step + 1} / {TOUR_SLIDES.length}</span>
          <div style={{ display: "flex", gap: 6 }}>
            {TOUR_SLIDES.map((s, idx) => (
              <span
                key={s.eyebrow}
                style={{
                  width: 24,
                  height: 6,
                  borderRadius: 999,
                  background: idx <= step ? "var(--primary)" : "var(--border)",
                }}
              />
            ))}
          </div>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={dismiss}>Skip tour</Button>
          {step > 0 ? <Button variant="outline" onClick={() => setStep((s) => Math.max(0, s - 1))}>Back</Button> : null}
          {isLast ? (
            <Button onClick={dismiss}><Sparkles size={14} /> Finish Tour</Button>
          ) : (
            <Button onClick={() => setStep((s) => Math.min(TOUR_SLIDES.length - 1, s + 1))}>Next <ArrowRight size={14} /></Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const ROUTE_GUIDES = {
  dashboard: {
    title: "Operations Overview",
    summary: "Real-time summary of active Labs, recent validation Runs, Provider bindings, and Pipeline queues.",
    steps: [
      "Verify Organization, Project, and Lab selection in the top header workspace bar.",
      "Review red or amber readiness banners before kicking off overnight firmware regressions.",
      "New to this workspace? Open Getting Started to check every onboarding prerequisite.",
    ],
  },
  topologies: {
    title: "Topology Studio SOP",
    summary: "Full-canvas Packet Tracer style designer with native GNS3, CML, EVE-NG, and Packet Tracer (.pkt) codec interop.",
    steps: [
      "Click or drag device cards from the left Device Palette, or click 'Arm stamp placement' to place multiple nodes.",
      "Click a device node to inspect ports, credentials, native config files, and routing settings.",
      "Press Esc to deselect nodes/links, Ctrl/Cmd+K for quick search, and 0 / + / - to fit or zoom.",
      "Publish a canonical revision before binding Network Intent or applying to GNS3.",
    ],
  },
  runs: {
    title: "Validation Runs & Pre-Flight",
    summary: "Launch deterministic validation suites with pre-flight lock, credential, and flaky test checks.",
    steps: [
      "Click 'Start Run', select scope/device/firmware, then review the Pre-flight Readiness dialog.",
      "Address any BLOCK items (revoked credentials or archived Lab) before execution.",
      "Inspect flaky history warnings or active pipeline locks when hardware contention is flagged.",
    ],
  },
  run: {
    title: "Run Detail & Release Gate",
    summary: "Inspect attempt history, test execution statuses, health snapshots, telemetry, and artifacts.",
    steps: [
      "Review attempt history and failure class before retrying or promoting baselines.",
      "Compare against a promoted Baseline on the Release Gate tab.",
    ],
  },
  test: {
    title: "Test Result & Raw Samples",
    summary: "Examine authoritative registry policy thresholds alongside preserved non-warmup raw metric samples.",
    steps: [
      "Inspect measurement_policy aggregate status and download verified test-scoped artifacts.",
    ],
  },
  artifacts: {
    title: "Registered Evidence Library",
    summary: "Browse integrity-verified artifacts registered by the Runner with SHA-256 checksums.",
    steps: [
      "Filter by Run ID or artifact type and download verified evidence securely.",
    ],
  },
  readiness: {
    title: "System Readiness Verification",
    summary: "Check local runtime, database, and execution prerequisites before starting validation.",
    steps: [
      "Resolve any non-ready runtime checks before dispatching lab Runs.",
    ],
  },
  regressions: {
    title: "Regression Analysis",
    summary: "Compare a baseline Run against a current Run using comparability-checked metrics.",
    steps: [
      "Select Baseline and Current Runs to inspect statistically valid regression deltas.",
    ],
  },
  performance: {
    title: "Performance Trend & Policy",
    summary: "Track historical KPIs and manage Lab-assigned performance threshold policies.",
    steps: [
      "Separate distinct metrics and units; publish immutable policy revisions before Lab assignment.",
    ],
  },
  telemetry: {
    title: "Wi-Fi Telemetry Explorer",
    summary: "Inspect environment-aware wireless metrics captured during validation Runs.",
    steps: [
      "Filter persisted telemetry samples cleanly without mixing virtual and REAL_LAB environments.",
    ],
  },
  "lab-health": {
    title: "Lab Health Snapshots",
    summary: "Inspect read-only health snapshots recorded prior to or during validation execution.",
    steps: [
      "Query by Run ID or Lab ID to review component observation timestamps and statuses.",
    ],
  },
  baselines: {
    title: "Golden Baselines",
    summary: "Promote validated Runs as comparison references for regression detection.",
    steps: [
      "Select a completed Run in the active Project and supply device/firmware scope metadata.",
    ],
  },
  operations: {
    title: "Governance & Firmware Operations",
    summary: "Perform authorized firmware flashing, rollback, release waivers, and offline sync inspection.",
    steps: [
      "Firmware actions require explicit confirmation and verified vault/device identity.",
    ],
  },
  workspace: {
    title: "Projects, Organizations & Labs",
    summary: "Administer Organizations, active Projects, registered Labs, and scoped Project memberships.",
    steps: [
      "Create Organization -> create Project -> register Labs and assign scoped members.",
    ],
  },
  credentials: {
    title: "OS Credential Vault",
    summary: "Store SSH passwords, private keys, Wi-Fi PSKs, and API tokens outside SQLite.",
    steps: [
      "Bind each credential to its target managed Device ID (`dev_...`) and verify SSH reachability cleanly.",
    ],
  },
  administration: {
    title: "Identity, RBAC & Audit Ledger",
    summary: "Manage user invitations, custom role permissions, and cryptographic audit checkpoints.",
    steps: [
      "Roles assigned to your own account cannot be self-modified; inspect Security Posture before shipping.",
    ],
  },
  configuration: {
    title: "Schema-Validated Configuration",
    summary: "Author versioned config profiles, review redacted diffs & blast radius, and deploy safely.",
    steps: [
      "Register JSON schema -> create draft revision -> review Impact Dialog on Publish.",
      "Device-scoped profiles verify SSH + Wi-Fi PSK vault credentials before live deployment.",
    ],
  },
  "network-intent": {
    title: "Network Intent & Ansible",
    summary: "Vendor-neutral network intent compiled against observed capabilities and approved via SHA-256.",
    steps: [
      "Bind Intent profiles to an active published Topology revision.",
      "Publish Intent -> Compile adapters -> Generate Ansible plan -> Obtain independent Admin/Owner approval -> Execute.",
    ],
  },
  pipelines: {
    title: "Durable Workflow Pipelines",
    summary: "Multi-step DAG orchestrations executed by the local NetRegress pipeline worker.",
    steps: [
      "Publish an immutable revision before enqueueing execution.",
      "Pre-flight verifies referenced config profiles, device credentials, and concurrent Lab locks.",
      "Start the local daemon with: python scripts/netregress_pipeline_worker.py --poll-interval 5",
    ],
  },
  infrastructure: {
    title: "OpenTofu Infrastructure Automation",
    summary: "Isolated Lab OpenTofu workspaces with separation-of-duties hash approval and drift recovery.",
    steps: [
      "Generate an APPLY/DESTROY plan; the creator cannot approve their own SHA-256 plan hash.",
      "If an apply is interrupted, inspect actual provider resources before triggering Recovery.",
    ],
  },
  devices: {
    title: "Device Inventory & Vault Links",
    summary: "Manage routers, APs, monitors, and clients with opaque Credential Vault references.",
    steps: [
      "Raw SSH passwords and API tokens never touch UI payloads; link opaque vault IDs only.",
      "Capture read-only interface/RF observations after verifying device credentials.",
    ],
  },
  "getting-started": {
    title: "Workspace Onboarding Guide",
    summary: "Interactive setup checklist checking live Project, Lab, Vault, Topology, and Baseline readiness.",
    steps: [
      "Follow steps 1 through 7 in order to prepare a new validation workspace.",
      "Launch the 4-step Interactive Welcome Tour at any time.",
    ],
  },
  changes: {
    title: "ChangeRequests & Governance Gates",
    summary: "Create traceable change carriers across topology, configuration, intent, firmware, and infrastructure.",
    steps: [
      "Create a ChangeRequest scoped to a Lab and target revision or firmware version.",
      "Run a covering validation Run to automatically advance VALIDATED changes to READY_FOR_APPROVAL.",
    ],
  },
  change: {
    title: "ChangeRequest Detail & Peer Approval",
    summary: "Inspect Risk Score breakdown, linked regression runs, traceability timeline, and ServiceNow correlation.",
    steps: [
      "Verify covering Runs passed before submitting peer approval with an audit justification comment.",
      "Use 'View audit trail' to jump directly to immutable SHA-256 chained events for this ChangeRequest.",
    ],
  },
  drift: {
    title: "Continuous Drift Monitoring",
    summary: "Compare live device telemetry against approved Config/Intent baselines with severity classification.",
    steps: [
      "Investigate SECURITY and FUNCTIONAL drift records immediately; repeated identical hits debounce safely.",
      "Bulk ignore approved COSMETIC drift with a mandatory audit justification or spin up a remediating ChangeRequest.",
    ],
  },
  "drift-detail": {
    title: "Drift Diff & Closed-Loop Remediation",
    summary: "Inspect expected vs observed JSON field diffs, occurrence counts, and automatic system resolution.",
    steps: [
      "Use 'Create ChangeRequest to fix' to link remediation directly to regression validation.",
      "Resolved drift auto-closes with resolved_by='system' when subsequent snapshots match the baseline.",
    ],
  },
  knowledge: {
    title: "Project Knowledge Vault & ADRs",
    summary: "Entity-linked Markdown architecture guides, immutable ADRs, runbooks, and new-joiner onboarding.",
    steps: [
      "Browse Runbooks & Architecture docs or switch to Architecture Decision Records (ADRs).",
      "Search across published knowledge and run evidence via FTS5 or Ctrl+K Global Search.",
    ],
  },
  "knowledge-doc": {
    title: "Immutable Knowledge Document & ADR",
    summary: "Author draft Markdown revisions using the 5-heading ADR template and publish immutable snapshots.",
    steps: [
      "Published revisions cannot be mutated (enforced by SQLite trigger) and are indexed into FTS5 automatically.",
      "Stale banners warn whenever a linked Topology's SHA-256 advances past the documented revision.",
    ],
  },
  audit: {
    title: "Tamper-Evident Audit Ledger",
    summary: "Browse SHA-256 hash-chained audit events, seal checkpoints, and export compliance reports.",
    steps: [
      "Verify the top chain integrity banner before exporting filtered CSV or JSON compliance packages.",
    ],
  },
  docs: {
    title: "Production Engineering Manual",
    summary: "Architecture overview, `.env` deployment runbooks, native codecs, RBAC matrix, and recovery SOPs.",
    steps: [
      "Use the left index or filter box to jump straight to any module specification or troubleshooting FAQ.",
    ],
  },
};

export function HelpDrawerButton({ routeName = "dashboard", onOpenTour = null }) {
  const [open, setOpen] = useState(false);
  const guide = ROUTE_GUIDES[routeName] || ROUTE_GUIDES.dashboard;

  return (
    <>
      <Button
        variant="ghost"
        size="icon"
        aria-label="Help and documentation drawer"
        title="Contextual guide & docs"
        onClick={() => setOpen(true)}
      >
        <HelpCircle size={17} />
      </Button>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent side="right" size="narrow" aria-describedby="nr-help-desc">
          <SheetHeader>
            <SheetTitle>{guide.title}</SheetTitle>
            <SheetDescription id="nr-help-desc">{guide.summary}</SheetDescription>
          </SheetHeader>

          <div className="nr-preflight-stack" style={{ marginTop: 12 }}>
            <div className="nr-preflight-section">
              <h4><Compass size={14} aria-hidden="true" /> Recommended SOP Workflow</h4>
              <ol style={{ margin: "4px 0 0", paddingLeft: 18, display: "grid", gap: 6, fontSize: 12.5, lineHeight: 1.45 }}>
                {guide.steps.map((step) => (
                  <li key={step}>{step}</li>
                ))}
              </ol>
            </div>

            <div className="nr-preflight-section">
              <h4><Keyboard size={14} aria-hidden="true" /> Essential Shortcuts</h4>
              <div className="nr-preflight-diff-list">
                <div className="nr-preflight-diff-row"><code>Ctrl/Cmd + K</code><span className="nr-diff-vals">Global search</span></div>
                <div className="nr-preflight-diff-row"><code>Esc</code><span className="nr-diff-vals">Deselect canvas / close modal</span></div>
                <div className="nr-preflight-diff-row"><code>Delete / Backspace</code><span className="nr-diff-vals">Remove selected topology node</span></div>
                <div className="nr-preflight-diff-row"><code>Click / Drag node card</code><span className="nr-diff-vals">Place node on canvas</span></div>
              </div>
            </div>

            <div className="nr-preflight-section">
              <h4><Terminal size={14} aria-hidden="true" /> Quick Navigation</h4>
              <div style={{ display: "grid", gap: 8 }}>
                <Button variant="outline" size="sm" onClick={() => { navigate("/getting-started"); setOpen(false); }}>
                  <Sparkles size={14} /> Open Getting Started Checklist
                </Button>
                <Button variant="outline" size="sm" onClick={() => { navigate("/docs"); setOpen(false); }}>
                  <BookOpen size={14} /> Open Full Engineering Manual (/docs)
                </Button>
                {typeof onOpenTour === "function" ? (
                  <Button size="sm" onClick={() => { setOpen(false); onOpenTour(); }}>
                    <Compass size={14} /> Launch Interactive Welcome Tour
                  </Button>
                ) : null}
              </div>
            </div>
          </div>

          <SheetFooter>
            <Button variant="ghost" size="sm" onClick={() => setOpen(false)}>Close guide</Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>
    </>
  );
}
