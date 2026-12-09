import React from "react";
import { navigate } from "@/router";
import { StatusBadge } from "@/components/ui";

export function ContextHeader({ segments = [], status = "", statusKind = "" }) {
  if (!segments.length) return null;
  return (
    <nav className="nr-context-header" aria-label="Object context hierarchy">
      <div className="nr-context-segments">
        {segments.map((seg, index) => {
          const isLast = index === segments.length - 1;
          return (
            <React.Fragment key={(seg.label || "") + "-" + index}>
              {index > 0 ? <span aria-hidden="true">/</span> : null}
              {seg.href && !isLast ? (
                <button
                  type="button"
                  className="nr-context-seg"
                  onClick={() => navigate(seg.href)}
                >
                  {seg.label}
                </button>
              ) : (
                <span className={`nr-context-seg ${isLast ? "is-current" : ""}`}>
                  {seg.label}
                </span>
              )}
            </React.Fragment>
          );
        })}
      </div>
      {status ? <StatusBadge value={status} kind={statusKind} /> : null}
    </nav>
  );
}

export default ContextHeader;
