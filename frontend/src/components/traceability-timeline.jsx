import React from "react";
import { navigate } from "@/router";
import { formatDate } from "@/utils";
import { EmptyState, StatusBadge } from "@/components/ui";

export function TraceabilityTimeline({ items = [] }) {
  if (!items.length) {
    return (
      <EmptyState
        title="No lifecycle events yet"
        message="Regression runs, approvals, deployments, and drift observations will build the closed-loop timeline here."
      />
    );
  }
  return (
    <ol className="nr-timeline" aria-label="Change traceability timeline">
      {items.map((item, idx) => (
        <li className="nr-timeline-item" key={(item.step || "step") + "-" + (item.entity_id || idx)}>
          <span className="nr-timeline-dot" aria-hidden="true" />
          <div className="rounded-md border p-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <strong>{item.title || item.step}</strong>
              <StatusBadge value={item.status} />
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
              <span>{formatDate(item.timestamp)}</span>
              {item.actor ? <span>Actor: {item.actor}</span> : null}
              {item.link ? (
                <button
                  type="button"
                  className="text-link"
                  onClick={() => navigate(item.link)}
                >
                  Open record →
                </button>
              ) : null}
            </div>
          </div>
        </li>
      ))}
    </ol>
  );
}

export default TraceabilityTimeline;
