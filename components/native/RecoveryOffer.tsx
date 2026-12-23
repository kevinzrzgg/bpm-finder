"use client";

import { useEffect, useRef, useState } from "react";
import type { UiStrings } from "../../lib/ui-strings";
import { getVisitorId } from "../../lib/visitor-id";

type Offer = {
  tier: string;
  label: string;
  deadline: string;
};

// The same labels the pricing cards carry, so the entry offer reads
// identically on every paid control (intro price stays consistent).
const RECOVERY_CTAS: Record<string, string> = {
  pro: "Get Pro — $2 first month",
  "pro-annual": "Get Pro yearly — $90/year",
  "pro-lifetime": "Get Lifetime — $99",
};

// Conversion step 8 (abandoned-checkout recovery): a visitor who opened a
// checkout and left is reminded once, on their next visit, about the exact
// plan they left. The countdown runs to the deadline the Worker recorded
// when the checkout opened (never reset); "No thanks" ends the recovery for
// good, and a paid session closes the record on its own.
export function RecoveryOffer({ strings, path }: { strings: UiStrings; path: string }) {
  const [offer, setOffer] = useState<Offer | null>(null);
  const [msLeft, setMsLeft] = useState<number | null>(null);
  const vidRef = useRef<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const vid = getVisitorId();
    vidRef.current = vid;
    if (!vid) return; // no durable id (private mode): recovery stays off, quietly
    fetch(`/api/pay/abandonment?vid=${vid}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data: any) => {
        if (cancelled || !data || data.active !== true || !data.tier) return;
        const deadline = Date.parse(String(data.deadline_at));
        if (!Number.isFinite(deadline) || deadline <= Date.now()) return;
        setOffer({ tier: String(data.tier), label: String(data.label ?? data.tier), deadline: String(data.deadline_at) });
        setMsLeft(deadline - Date.now());
        void fetch("/api/_site/events", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ type: "event", event: "recovery_shown", props: { tier: data.tier, path } }),
        }).catch(() => {});
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [path]);

  // The countdown never resets: it always runs on the deadline recorded
  // server-side, recomputed from the clock each tick.
  useEffect(() => {
    if (!offer) return;
    const tick = () => {
      const left = Date.parse(offer.deadline) - Date.now();
      if (left <= 0) {
        setOffer(null);
        setMsLeft(null);
      } else {
        setMsLeft(left);
      }
    };
    tick();
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
  }, [offer]);

  if (!offer || msLeft === null) return null;

  const total = Math.floor(msLeft / 1000);
  const hh = String(Math.floor(total / 3600)).padStart(2, "0");
  const mm = String(Math.floor((total % 3600) / 60)).padStart(2, "0");
  const ss = String(total % 60).padStart(2, "0");
  const ctaLabel = RECOVERY_CTAS[offer.tier] ?? strings.recoveryCtaGeneric;
  const href = `/api/pay/checkout?plan=${encodeURIComponent(offer.tier)}&moment=recovery${
    vidRef.current ? `&vid=${vidRef.current}` : ""
  }`;

  const sendEvent = (event: string, tier: string | null) => {
    void fetch("/api/_site/events", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ type: "event", event, props: { tier, path } }),
    }).catch(() => {});
  };

  const dismiss = () => {
    setOffer(null);
    setMsLeft(null);
    const vid = vidRef.current;
    if (vid) {
      void fetch("/api/pay/abandonment", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ vid, dismiss: true, tier: offer.tier }),
      }).catch(() => {});
    }
    sendEvent("recovery_dismissed", offer.tier);
  };

  return (
    <aside className="recovery-offer" data-recovery-offer aria-label={strings.recoveryTitle.replace("{plan}", offer.label)}>
      <div className="recovery-copy">
        <strong>{strings.recoveryTitle.replace("{plan}", offer.label)}</strong>
        <span>{strings.recoveryBody}</span>
      </div>
      <div className="recovery-actions">
        <time className="recovery-countdown" dateTime={offer.deadline}>
          {strings.recoveryExpires.replace("{time}", `${hh}:${mm}:${ss}`)}
        </time>
        <a
          className="btn btn-primary"
          href={href}
          data-shipsite-checkout={offer.tier}
          onClick={() => sendEvent("checkout_open", offer.tier)}
        >
          {ctaLabel}
        </a>
        <button type="button" className="btn btn-quiet" onClick={dismiss}>
          {strings.recoveryDismiss}
        </button>
      </div>
    </aside>
  );
}
