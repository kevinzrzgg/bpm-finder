"use client";

// The tap-tempo-counter tool: tap the pad (or press Space while it holds
// focus) on the beat and the pad answers with the rolling average over the
// last 8 taps, at whatever interval the visitor taps. Slow taps (2 s apart
// and more) render like fast ones — an implausible tempo shows with an
// honest warning instead of hiding; once two real taps are in, the pad
// never sits silent. Own root: data-capability / data-operation /
// data-state carry the tool-state contract; its readout is the
// [data-tool-output] inside it.

import { useState } from "react";
import type { UiStrings } from "../../../lib/ui-strings";

// Tempos a human taps as a beat: outside this range the number still
// shows, with an honest warning instead of silence (run_7181dcbb: slow
// taps must never leave the pad on "Keep tapping…" with no output).
const MIN_PLAUSIBLE = 40;
const MAX_PLAUSIBLE = 240;

export function TapTempo({ strings }: { strings: UiStrings }) {
  const [taps, setTaps] = useState<number[]>([]);

  function tap() {
    const now = performance.now();
    // No time-based reset: any interval is a valid tap, slow ones included.
    // Only the pad's own Reset taps clears the history.
    setTaps((prev) => [...prev, now].slice(-8));
  }

  const n = taps.length;
  let readout = strings.tapToStart;
  let warn = "";
  let state: "idle" | "working" | "success" = "idle";
  if (n === 1) {
    // One tap is a prompt for the next one, not a running job: the pad stays
    // ready (not busy) so nothing reads it as a wait that never ends.
    readout = strings.tapOnce;
  } else if (n > 1) {
    // Average the real intervals; ignore accidental double-fires (< 50 ms).
    const intervals: number[] = [];
    for (let i = 1; i < taps.length; i++) {
      const gap = taps[i] - taps[i - 1];
      if (gap >= 50) intervals.push(gap);
    }
    if (intervals.length > 0) {
      const avg = intervals.reduce((a, b) => a + b, 0) / intervals.length;
      const bpm = Math.round(60000 / avg);
      warn =
        bpm < MIN_PLAUSIBLE
          ? strings.tapSlowWarn
          : bpm > MAX_PLAUSIBLE
            ? strings.tapFastWarn
            : "";
      readout = strings.tapReadout.replace("{bpm}", String(bpm)).replace("{n}", String(n));
      state = "success";
    } else {
      readout = strings.tapKeep;
      state = "working";
    }
  }

  return (
    <div className="tap-strip" data-capability="tap-tempo-counter" data-operation="tool-spec" data-state={state}>
      <button type="button" className="tap-pad" data-tap-pad data-tool-input="tappad" data-jtbd-action="tap" onClick={tap}>
        {strings.tapPad}
      </button>
      <span className="tap-out" data-tool-output aria-live="polite">
        {readout}
      </span>
      {warn ? (
        <span className="tap-warn" role="status">
          {warn}
        </span>
      ) : null}
      <button type="button" className="link-quiet" data-tap-reset onClick={() => setTaps([])}>
        {strings.tapReset}
      </button>
    </div>
  );
}
