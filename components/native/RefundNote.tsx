"use client";

import { useEffect, useState } from "react";
import Link from "next/link";

// The trust line beside every offer: it restates the refund & cancellation
// policy (content/refund-policy.json) in one sentence, and links to it.
export const REFUND_LINE =
  "Cancel Pro any time to stop the next charge; if Pro does not work for you, request a refund within 14 days of the charge.";

// Pro Lifetime is a one-time payment: there is no renewal to cancel (the
// refund policy grants it the same 14-day refund window).
export const REFUND_LINE_LIFETIME =
  "Pro Lifetime is one payment with no renewals; if it does not work for you within 14 days of purchase, request a refund.";

export function RefundLine() {
  return (
    <p className="refund-line">
      {REFUND_LINE}{" "}
      <Link href="/refund-policy/">Refund &amp; cancellation policy</Link>
    </p>
  );
}

export function RefundLineLifetime() {
  return (
    <>
      {REFUND_LINE_LIFETIME}{" "}
      <Link href="/refund-policy/">Refund &amp; cancellation policy</Link>
    </>
  );
}

// This week's real results, counted from the site's own event records
// (POST /api/_site/events, table shipsite_events). Honest at zero.
export function WeeklyResults() {
  const [count, setCount] = useState<number | null>(null);

  useEffect(() => {
    let alive = true;
    fetch("/api/_site/events?metric=result&days=7", { headers: { accept: "application/json" } })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { count?: number } | null) => {
        if (alive && d && typeof d.count === "number") setCount(d.count);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  const n = count ?? 0;
  return (
    <p className="weekly-results" data-weekly-results>
      {n === 1
        ? "1 analysis completed this week — counted from this site's own records, updated weekly."
        : `${n} analyses completed this week — counted from this site's own records, updated weekly.`}
    </p>
  );
}
