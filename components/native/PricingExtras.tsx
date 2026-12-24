"use client";

import { useEffect, useState } from "react";
import { track } from "../../lib/analytics";
import type { UiStrings } from "../../lib/ui-strings";

// What the pricing page shows once the site's own Worker has answered:
// the visitor's plan and the way to manage or cancel it, and price_view (when the
// prices are seen); cta_click comes from the marked buy buttons (lib/shipsite-funnel.ts).
export function PricingExtras({ strings, salesAllowed }: { strings: UiStrings; salesAllowed: boolean }) {
  const [me, setMe] = useState<{ signed_in: boolean; plan?: string } | null>(null);
  useEffect(() => {
    track("price_view", { path: "/pricing/" });
    const ctrl = new AbortController();
    fetch("/api/auth/me", { credentials: "same-origin", signal: ctrl.signal })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => (d && typeof d.signed_in === "boolean" ? setMe(d) : null))
      .catch(() => {});
  }, []);
  // The way to manage or cancel a subscription is listed once the site sells:
  // while sales are paused (free-first) nobody holds a plan, so no /api/pay
  // link is rendered; when sales are on, a signed-out visitor who follows it
  // is signed in first and then reaches it.
  return (
    <p className="price-note plan-status">
      {me?.signed_in ? (
        <span data-shipsite-plan={me.plan ?? "free"}>
          {me.plan && me.plan !== "free" ? strings.planActive.replace("{plan}", me.plan) : strings.planFreeAccount}
        </span>
      ) : null}{" "}
      {salesAllowed ? (
        <a className="link-quiet" href="/api/pay/portal" data-shipsite-billing-portal>
          {strings.managePlanPolicy}
        </a>
      ) : null}
    </p>
  );
}
