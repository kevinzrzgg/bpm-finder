"use client";

// A paid plan's buy control, rendered from GET /api/auth/config (contract:
// exactly { sign_in_ready }). The checkout link is in the page's markup; once the
// config answers that the site's sign-in is not configured (checkout needs a
// signed-in account) the plan is shown as coming soon with no buy control, and
// it turns back into the checkout button when the owner sets up the Google client.
import { useEffect, useState } from "react";

export function PlanBuy({ children, comingSoon }: { children: React.ReactNode; comingSoon: string }) {
  const [notReady, setNotReady] = useState(false);

  useEffect(() => {
    let alive = true;
    fetch("/api/auth/config", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (alive && !(d && d.sign_in_ready === true)) setNotReady(true);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  if (notReady) {
    return <p className="plan-coming-soon" role="status">{comingSoon}</p>;
  }
  return <span className="plan-buy">{children}</span>;
}

export function FreeNowNote({ text }: { text: string }) {
  const [show, setShow] = useState(false);
  useEffect(() => {
    let alive = true;
    fetch("/api/auth/config", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (alive && !(d && d.sign_in_ready === true)) setShow(true);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);
  if (!show) return null;
  return <p className="free-now-note" role="status">{text}</p>;
}
