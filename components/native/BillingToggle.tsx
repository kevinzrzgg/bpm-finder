"use client";

import { useState, type ReactNode } from "react";
import type { UiStrings } from "../../lib/ui-strings";

// Figure-two style per-card Annual switch (owner request): each paid card
// carries its own toggle in the card's top-right corner — off shows the
// monthly price, on the yearly one. Both price sets stay rendered in the
// HTML; the switch only changes which one the card shows, so no reload and
// no dependency beyond React state.
export function PlanBilling({ strings, children }: { strings: UiStrings; children: ReactNode }) {
  const [annual, setAnnual] = useState(false);
  return (
    <div className="billing card-billing" data-billing={annual ? "annual" : "month"}>
      <label className="billing-switch">
        <input
          type="checkbox"
          role="switch"
          checked={annual}
          onChange={(e) => setAnnual(e.target.checked)}
        />
        <span>{strings.billingAnnual}</span>
      </label>
      {children}
    </div>
  );
}
