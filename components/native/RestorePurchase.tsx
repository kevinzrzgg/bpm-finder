"use client";

import { useState } from "react";
import type { UiStrings } from "../../lib/ui-strings";

// Post-launch finding 1: guest buyers need a visible way to get a purchase
// back on another device. The action asks the Worker to re-read the plan from
// the verified session only — the entitlement is matched to the paid email
// server-side when that email signs in with Google — never from a return URL.
export function RestorePurchase({ strings }: { strings: UiStrings }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [failed, setFailed] = useState(false);

  async function restore() {
    setBusy(true);
    setFailed(false);
    try {
      const res = await fetch("/api/pay/restore", {
        method: "POST",
        headers: { accept: "application/json" },
      });
      const data = (await res.json().catch(() => null)) as
        | { ok?: boolean; label?: string; error?: string }
        | null;
      if (res.status === 401 || data?.error === "sign_in_required") {
        setFailed(true);
        setMessage(strings.restoreNeedSignIn);
        return;
      }
      if (!res.ok || !data?.ok) {
        setFailed(true);
        setMessage(data?.error === "no_plan" ? strings.restoreNothing : strings.restoreFailed);
        return;
      }
      setFailed(false);
      setMessage(`${strings.restoredTo} ${data.label}`);
    } catch {
      setFailed(true);
      setMessage(strings.restoreFailed);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="restore-purchase">
      <button type="button" data-shipsite-restore-purchase onClick={restore} disabled={busy}>
        {busy ? strings.restoreBusy : strings.restorePurchase}
      </button>
      {message ? (
        <p role="status" data-restored={failed ? undefined : ""}>
          {message}
        </p>
      ) : null}
    </div>
  );
}
