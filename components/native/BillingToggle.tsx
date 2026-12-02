"use client";

import { useState, type ReactNode } from "react";
import type { UiStrings } from "../../lib/ui-strings";

// Monthly/annual switch for the Pro plan card. Both price sets are rendered
// into the HTML; this toggle only switches which one is visible, so the
// checkout anchors for both billing periods always exist in the page.
export function BillingToggle({ strings, children }: { strings: UiStrings; children: ReactNode }) {
  const [billing, setBilling] = useState<"month" | "annual">("month");
  return (
    <div className="billing" data-billing={billing}>
      <div className="billing-toggle" role="group" aria-label={strings.billingLabel}>
        <button
          type="button"
          aria-pressed={billing === "month"}
          onClick={() => setBilling("month")}
        >
          {strings.billingMonthly}
        </button>
        <button
          type="button"
          aria-pressed={billing === "annual"}
          onClick={() => setBilling("annual")}
        >
          {strings.billingAnnual}
        </button>
      </div>
      {children}
    </div>
  );
}
