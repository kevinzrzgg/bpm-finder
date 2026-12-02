"use client";

// The tap-tempo-counter tool: tap the pad (or press Space while it holds
// focus) on the beat and the pad answers with the rolling average over the
// last 8 taps. Own root: data-capability / data-operation / data-state carry
// the tool-state contract; its readout is the [data-tool-output] inside it.

import { useState } from "react";
import type { UiStrings } from "../../../lib/ui-strings";

export function TapTempo({ strings }: { strings: UiStrings }) {
  const [taps, setTaps] = useState<number[]>([]);

  function tap() {
    const now = performance.now();
    setTaps((prev) => {
      const last = prev[prev.length - 1];
      const base = last != null && now - last > 2000 ? [] : prev;
      return [...base, now].slice(-8);
    });
  }

  const n = taps.length;
  let readout = strings.tapToStart;
  let state: "idle" | "working" | "result" = "idle";
  if (n === 1) {
    readout = strings.tapKeep;
    state = "working";
  } else if (n > 1) {
    let sum = 0;
    for (let i = 1; i < taps.length; i++) sum += taps[i] - taps[i - 1];
    const avg = sum / (taps.length - 1);
    readout = strings.tapReadout.replace("{bpm}", String(Math.round(60000 / avg))).replace("{n}", String(n));
    state = "result";
  }

  return (
    <div className="tap-strip" data-capability="tap-tempo-counter" data-operation="tool-spec" data-state={state}>
      <button type="button" className="tap-pad" data-tap-pad data-tool-input="tappad" onClick={tap}>
        {strings.tapPad}
      </button>
      <span className="tap-out" data-tool-output aria-live="polite">
        {readout}
      </span>
      <button type="button" className="link-quiet" data-tap-reset onClick={() => setTaps([])}>
        {strings.tapReset}
      </button>
    </div>
  );
}
