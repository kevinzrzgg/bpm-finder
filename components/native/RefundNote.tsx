"use client";

import { useEffect, useState } from "react";
import Link from "next/link";

// The trust line beside every offer: it restates the refund & cancellation
// policy (content/refund-policy.json) in one sentence, and links to it.
// Plan-aware: each plan card passes its own plan name so the line names the
// plan it sits on (the default keeps the Pro wording). null renders the
// plan-neutral wording for a one-time purchase, which never renews and so
// has nothing to cancel (content/refund-policy.json, "What you are charged").
export function refundLine(planName: string = "Pro"): string {
  return `Cancel ${planName} any time to stop the next charge; if ${planName} does not work for you, request a refund within 14 days of the charge.`;
}

export const REFUND_LINE = refundLine("Pro");

export const REFUND_LINE_PACK =
  "A Credit Pack is one purchase and never renews; if it does not work for you, request a refund within 14 days of purchase while it is unused.";

export function RefundLine({ planName = "Pro" }: { planName?: string | null }) {
  return (
    <p className="refund-line">
      {planName === null ? REFUND_LINE_PACK : refundLine(planName)}{" "}
      <Link href="/refund-policy/">Refund &amp; cancellation policy</Link>
    </p>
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
