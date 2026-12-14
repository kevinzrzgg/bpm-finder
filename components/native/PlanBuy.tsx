"use client";

// A paid plan's buy control. Coming soon (no buy control, no link into /api/pay)
// only while publicSalesAllowed in lib/site-config.json is false — the site's
// free-first launch switch; the platform turns it on once the owner's live
// payment keys are saved. Google sign-in is not a wall in front of Checkout:
// a signed-out visitor still opens Stripe, and the plan is delivered from the
// email Stripe collects.
import { useEffect, useState } from "react";
import { getVisitorId } from "../../lib/visitor-id";

function useSignInReady(): boolean | null {
  const [ready, setReady] = useState<boolean | null>(null);
  useEffect(() => {
    let alive = true;
    fetch("/api/auth/config", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (alive) setReady(Boolean(d && d.sign_in_ready === true));
      })
      .catch(() => {
        if (alive) setReady(false);
      });
    return () => {
      alive = false;
    };
  }, []);
  return ready;
}

// Paused sales (publicSalesAllowed false) gate at render time, on the server
// too: the links are described by data (plan ids, labels) and only built into
// anchors when both switches are on, so no checkout link is shipped in the
// page, not even in its data, while the site is in free-first mode.
export type PlanBuyLink = { plan: string; label: string; className?: string };

export function PlanBuy({
  links,
  comingSoon,
  salesAllowed,
}: {
  links: PlanBuyLink[];
  comingSoon: string;
  salesAllowed: boolean;
}) {
  // Funnel: the visitor pressed buy — report the checkout step the moment it
  // happens (the payment webhook records the charge itself, not the click).
  const reportCheckout = (plan: string) => {
    void fetch("/api/_site/events", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ type: "event", event: "checkout_open", props: { plan, path: window.location.pathname } }),
      keepalive: true,
    }).catch(() => {});
  };
  if (!salesAllowed) {
    return (
      <p className="plan-coming-soon" role="status">
        {comingSoon}
      </p>
    );
  }
  return (
    <span className="plan-buy">
      {links.map((l) => (
        <a
          key={l.plan}
          className={l.className ?? "btn btn-primary"}
          href={`/api/pay/checkout?plan=${encodeURIComponent(l.plan)}&moment=page&offer=${encodeURIComponent(l.plan)}`}
          data-shipsite-checkout
          data-shipsite-cta
          data-product={l.plan}
          data-shipsite-moment="page"
          data-shipsite-offer={l.plan}
          onClick={(e) => {
            e.currentTarget.setAttribute("aria-busy", "true");
            reportCheckout(l.plan);
            // Recovery step 8: attach the visitor id as the checkout opens so
            // an abandoned checkout can be recovered once, with consent.
            const vid = getVisitorId();
            if (vid && !e.currentTarget.href.includes("vid=")) {
              e.currentTarget.href = `${e.currentTarget.href}&vid=${vid}`;
            }
          }}
        >
          {l.label}
        </a>
      ))}
    </span>
  );
}

export function FreeNowNote({ text, salesAllowed }: { text: string; salesAllowed: boolean }) {
  const ready = useSignInReady();
  if (salesAllowed && ready !== false) return null;
  return (
    <p className="free-now-note" role="status">
      {text}
    </p>
  );
}
