import React from "react";
import { Button } from "@/components/ui";

export function FilterBar({ children, onApply, onReset, applyLabel = "Apply", resetLabel = "Reset", actions }) {
  return (
    <div className="nr-filter-bar" role="search">
      <div className="nr-filter-bar-fields">{children}</div>
      <div className="filter-actions">
        {onReset ? (
          <Button type="button" variant="outline" size="sm" onClick={onReset}>
            {resetLabel}
          </Button>
        ) : null}
        {onApply ? (
          <Button type="button" size="sm" onClick={onApply}>
            {applyLabel}
          </Button>
        ) : null}
        {actions}
      </div>
    </div>
  );
}

export default FilterBar;
