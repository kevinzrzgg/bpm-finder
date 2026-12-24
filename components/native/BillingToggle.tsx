"use client";

import { useState, type ReactNode } from "react";
import type { UiStrings } from "../../lib/ui-strings";
import { PlanBuy, type PlanBuyLink } from "./PlanBuy";

// One option row in a card's size ladder. The row the visitor selects decides
// the card's single buy button (plan, label) and, for cards with both periods,
// the Annual switch position.
export type PlanOption = PlanBuyLink & {
  annual: boolean;
  name: string;
  allowance: string;
  price: string;
  perAnalysis?: string;
  note?: string;
};

// Figure-two style per-card Annual switch (owner request): each paid card
// carries its own toggle in the card's top-right corner — off shows the
// monthly price, on the yearly one. Both price sets stay rendered in the
// HTML; the switch only changes which one the card shows, so no reload and
// no dependency beyond React state. Below the prices the card lists its
// sizes as selectable rows; the one buy button always checks out the row
// that is selected.
export function PlanBilling({
  strings,
  children,
  options,
  salesAllowed,
  comingSoon,
  ctaExtra,
}: {
  strings: UiStrings;
  children: ReactNode;
  options: PlanOption[];
  salesAllowed: boolean;
  comingSoon: string;
  ctaExtra?: ReactNode;
}) {
  const [selected, setSelected] = useState(options[0]?.plan ?? "");
  const selectedOption = options.find((o) => o.plan === selected) ?? options[0];
  const annual = Boolean(selectedOption?.annual);
  const buyLink: PlanBuyLink | undefined = selectedOption
    ? { plan: selectedOption.plan, label: selectedOption.label, className: selectedOption.className }
    : undefined;
  return (
    <div className="billing card-billing" data-billing={annual ? "annual" : "month"}>
      <label className="billing-switch">
        <input
          type="checkbox"
          role="switch"
          checked={annual}
          onChange={(e) => {
            const next = options.find((o) => o.annual === e.target.checked);
            if (next) setSelected(next.plan);
          }}
        />
        <span>{strings.billingAnnual}</span>
      </label>
      {children}
      <div className="plan-options" role="radiogroup" aria-label={strings.planOptionsLabel}>
        {options.map((o) => (
          <label
            key={o.plan}
            className={selected === o.plan ? "plan-option is-selected" : "plan-option"}
            data-shipsite-plan-option
            data-product={o.plan}
          >
            <input
              type="radio"
              name={`plan-options-${options[0]?.plan}`}
              checked={selected === o.plan}
              onChange={() => setSelected(o.plan)}
            />
            <span className="plan-option-main">
              <span className="plan-option-name">{o.name}</span>
              <span className="plan-option-allowance">{o.allowance}</span>
            </span>
            <span className="plan-option-price">
              {o.price}
              {o.perAnalysis ? <span className="plan-option-per">{o.perAnalysis}</span> : null}
              {o.note ? <span className="plan-option-note">{o.note}</span> : null}
            </span>
          </label>
        ))}
      </div>
      <div className="plan-cta">
        {buyLink ? <PlanBuy salesAllowed={salesAllowed} comingSoon={comingSoon} links={[buyLink]} /> : null}
        {ctaExtra}
      </div>
    </div>
  );
}
