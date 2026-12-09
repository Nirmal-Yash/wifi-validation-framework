import React from "react";
import { EmptyState, StatusBadge } from "@/components/ui";

export function DiffViewer({ fields = [], expected, observed }) {
  const rows = Array.isArray(fields) && fields.length
    ? fields
    : expected && observed && typeof expected === "object" && typeof observed === "object"
      ? [...new Set([...Object.keys(expected), ...Object.keys(observed)])]
          .filter((k) => JSON.stringify(expected[k]) !== JSON.stringify(observed[k]))
          .map((k) => ({ field: k, expected: expected[k], observed: observed[k], severity: "FUNCTIONAL" }))
      : [];

  if (!rows.length) {
    return <EmptyState title="No differences" message="Observed state matches expected desired configuration." />;
  }

  return (
    <div className="nr-diff-grid" role="region" aria-label="Configuration difference comparison">
      {rows.map((row, idx) => (
        <div className="nr-diff-row" key={(row.field || "field") + "-" + idx}>
          <div>
            <strong>{row.field}</strong>
            {row.severity ? <div className="mt-1"><StatusBadge value={row.severity} kind="drift" /></div> : null}
          </div>
          <div className="nr-diff-expected" aria-label="Expected value">
            <div className="text-[11px] uppercase text-muted-foreground">Expected</div>
            <code>{typeof row.expected === "string" ? row.expected : JSON.stringify(row.expected ?? "—")}</code>
          </div>
          <div className="nr-diff-observed" aria-label="Observed value">
            <div className="text-[11px] uppercase text-muted-foreground">Observed</div>
            <code>{typeof row.observed === "string" ? row.observed : JSON.stringify(row.observed ?? "—")}</code>
          </div>
        </div>
      ))}
    </div>
  );
}

export default DiffViewer;
