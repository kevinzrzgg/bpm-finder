"use client";

// A paid plan's buy control. Two things decide whether it is shown, and the page
// shows the plan as coming soon (no buy control, no link into /api/pay) until
// both are true:
//   1. publicSalesAllowed in lib/site-config.json — the site's free-first launch
//      switch; the platform turns it on once the owner's live payment keys are
//      saved, so a signed-out visitor never reaches a checkout that cannot charge;
//   2. GET /api/auth/config (contract: exactly { sign_in_ready }) — checkout
//      needs a signed-in account.
// The checkout link is in the page's markup; both switches off means "coming
// soon", and it turns back into the checkout button when both are on.
import { useEffect, useState } from "react";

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
  const ready = useSignInReady();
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
  if (!salesAllowed || ready === false) {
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
          href={`/api/pay/checkout?plan=${l.plan}`}
          data-shipsite-checkout
          data-shipsite-cta
          data-product={l.plan}
          data-shipsite-moment="page"
          data-shipsite-offer={l.plan}
          onClick={() => reportCheckout(l.plan)}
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
