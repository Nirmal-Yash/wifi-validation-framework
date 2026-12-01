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
    body: "Use the sidebar workspace switcher to anchor every page to an active Organization, Project, and Lab. All device credentials, OpenTofu state, pipelines, and topologies remain strictly isolated per Project/Lab.",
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
      "Verify Organization, Project, and Lab selection in the sidebar workspace switcher.",
      "Review red or amber readiness banners before kicking off overnight firmware regressions.",
      "New to this workspace? Open Getting Started to check every onboarding prerequisite.",
    ],
  },
  topologies: {
    title: "Topology Studio SOP",
    summary: "Full-canvas Packet Tracer style designer with native GNS3, CML, EVE-NG, and PKT/PKA codec interop.",
    steps: [
      "Double-click palette device cards or click 'Add to canvas' for instant placement without awkward dragging.",
      "Click a device node to inspect ports, credentials, native config files, and routing settings.",
      "Press Esc to deselect nodes/links, Ctrl/Cmd+K for quick search, and + / - to zoom.",
      "Publish a canonical revision before binding Network Intent or applying to GNS3.",
    ],
  },
  runs: {
    title: "Validation Runs & Pre-Flight",
    summary: "Launch deterministic validation suites with pre-flight lock, credential, and flaky test checks.",
    steps: [
      "Click 'Start Run', select firmware and optional tests, then review the Pre-flight Readiness dialog.",
      "Address any BLOCK items (revoked credentials or archived Lab) before execution.",
      "Inspect flaky history warnings or active pipeline locks when hardware contention is flagged.",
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
                <div className="nr-preflight-diff-row"><code>Double-click node card</code><span className="nr-diff-vals">Quick-place on canvas</span></div>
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
