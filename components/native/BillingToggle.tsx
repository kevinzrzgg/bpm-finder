"use client";

import { useState, type ReactNode } from "react";
import type { UiStrings } from "../../lib/ui-strings";

export type PlanOptionRow = {
  product: string; // tier id: pro, pro-annual, studio, studio-annual, credit-pack
  period: "month" | "year" | "none";
  name: string;
  analyses: string; // what the tier includes
  price: string;
  perAnalysis: string; // price per cloud analysis
  note?: string; // billing note, e.g. "Equals $7.50 / month, billed $90 yearly"
};

// Figure-two style per-card Annual switch (owner request): each paid card
// carries its own toggle in the card's top-right corner — off shows the
// monthly price, on the yearly one. Both price sets stay rendered in the
// HTML; the switch only changes which one the card shows, so no reload and
// no dependency beyond React state. Under the price sits the card's option
// list: one row per billing period, each marked data-shipsite-plan-option
// with its tier id, what it includes, its price and its price per analysis;
// the row matching the switch is the selected one the buy button follows.
export function PlanBilling({
  strings,
  options,
  children,
}: {
  strings: UiStrings;
  options: PlanOptionRow[];
  children?: ReactNode;
}) {
  const [annual, setAnnual] = useState(false);
  const period = annual ? "year" : "month";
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
      <ul className="plan-options">
        {options.map((o) => (
          <li
            key={o.product}
            data-shipsite-plan-option
            data-product={o.product}
            data-period={o.period}
            data-selected={o.period === period ? "" : undefined}
          >
            <span className="opt-name">{o.name}</span>
            <span className="opt-analyses">{o.analyses}</span>
            <span className="opt-price">{o.price}</span>
            {o.note ? <span className="opt-note">{o.note}</span> : null}
            <span className="opt-per">{o.perAnalysis}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
