"use client";

// The bpm-calculator tool: beats counted + seconds timed → BPM. The division
// runs in the page — no model, no network, no working state — so the result
// appears the moment the primary is pressed. The "Tap the beat instead" pad
// below feeds the same two inputs from the visitor's taps: the first tap
// starts the clock, every tap counts one beat.
// Root contract: data-capability / data-operation / data-state; the result is
// the [data-tool-output] inside. This action is instant, so it reports its own
// task events through lib/shipsite-events (start in the handler, outcome at
// the end of it).

import { useEffect, useRef, useState } from "react";
import { track } from "../../../lib/shipsite-events";
import type { UiStrings } from "../../../lib/ui-strings";

type Props = { strings: UiStrings };
type Result = { beats: number; seconds: number; bpm: number };

export function BpmCalculator({ strings }: Props) {
  const [beats, setBeats] = useState("");
  const [seconds, setSeconds] = useState("");
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState<"zero" | "beats" | null>(null);
  const [copied, setCopied] = useState(false);
  const [taps, setTaps] = useState(0);
  const tapStart = useRef<number | null>(null);
  const tapSeconds = useRef<number>(0);

  const beatsNum = Number.parseFloat(beats);
  const secondsNum = Number.parseFloat(seconds);
  const hasBeats = Number.isFinite(beatsNum) && beatsNum > 0;
  const hasSeconds = Number.isFinite(secondsNum) && secondsNum >= 0;
  const ready = hasBeats && hasSeconds && beats !== "" && seconds !== "";
  const state = error ? "error" : result ? "result" : "idle";

  // Worked-example buttons below the tool load a real example into these same
  // editable inputs, so the visitor starts from it and edits their own count.
  useEffect(() => {
    function onExample(event: Event) {
      const detail = (event as CustomEvent<{ beats?: string; seconds?: string }>).detail;
      if (!detail?.beats || !detail?.seconds) return;
      setBeats(detail.beats);
      setSeconds(detail.seconds);
      setResult(null);
      setError(null);
      document.getElementById("calculator")?.scrollIntoView({ behavior: "smooth", block: "start" });
      document.getElementById("calc-beats")?.focus({ preventScroll: true });
    }
    window.addEventListener("bpmcalc:example", onExample);
    return () => window.removeEventListener("bpmcalc:example", onExample);
  }, []);

  function fill(beats: string, seconds: string) {
    setBeats(beats);
    setSeconds(seconds);
  }

  function calculate() {
    if (!ready) return;
    track("task_start", { capability: "bpm-calculator", operation: "tool-spec" });
    const b = Number.parseFloat(beats);
    const s = Number.parseFloat(seconds);
    if (!Number.isFinite(b) || b <= 0) {
      setError("beats");
      setResult(null);
      track("task_error", { capability: "bpm-calculator", reason: "beats_missing" });
      return;
    }
    if (!Number.isFinite(s) || s <= 0) {
      setError("zero");
      setResult(null);
      track("task_error", { capability: "bpm-calculator", reason: "seconds_zero" });
      return;
    }
    const bpm = (b / s) * 60;
    setError(null);
    setCopied(false);
    setResult({ beats: b, seconds: s, bpm });
    track("task_complete", { capability: "bpm-calculator", operation: "tool-spec" });
  }

  function onTap() {
    const now = performance.now();
    if (tapStart.current === null) {
      tapStart.current = now;
      tapSeconds.current = 0;
      setTaps(1);
      fill("1", "0");
      return;
    }
    const n = taps + 1;
    const elapsed = (now - tapStart.current) / 1000;
    tapSeconds.current = elapsed;
    setTaps(n);
    fill(String(n), elapsed.toFixed(1));
  }

  function resetTaps() {
    tapStart.current = null;
    tapSeconds.current = 0;
    setTaps(0);
    fill("", "");
  }

  function copyResult() {
    if (!result) return;
    const line = `${result.beats} beats in ${result.seconds} seconds = ${result.bpm.toFixed(1)} BPM`;
    navigator.clipboard?.writeText(line).then(
      () => setCopied(true),
      () => setCopied(false),
    );
  }

  const tapSecondsShown = taps > 0 ? tapSeconds.current.toFixed(1) : "0";

  return (
    <div
      className="calc-tool"
      data-capability="bpm-calculator-tool"
      data-operation="tool-spec"
      data-state={state}
    >
      <div className="calc-inputs">
        <div className="field">
          <label htmlFor="calc-beats">{strings.calcBeats}</label>
          <input
            id="calc-beats"
            data-tool-input="beats"
            type="number"
            min="1"
            step="1"
            inputMode="numeric"
            autoComplete="off"
            placeholder={strings.calcBeatsPh}
            value={beats}
            onChange={(e) => { fill(e.target.value, seconds); setError(null); setResult(null); }}
          />
          <p className="field-hint">{strings.calcBeatsHint}</p>
        </div>
        <div className="field">
          <label htmlFor="calc-seconds">{strings.calcSeconds}</label>
          <input
            id="calc-seconds"
            data-tool-input="seconds"
            type="number"
            min="0"
            step="0.1"
            inputMode="decimal"
            autoComplete="off"
            placeholder={strings.calcSecondsPh}
            value={seconds}
            onChange={(e) => { fill(beats, e.target.value); setError(null); setResult(null); }}
          />
          <p className="field-hint">{strings.calcSecondsHint}</p>
        </div>
      </div>

      <button
        type="button"
        data-jtbd-action=""
        className={ready ? "btn btn-primary calc-main" : "btn btn-primary is-not-ready calc-main"}
        aria-disabled={!ready}
        onClick={calculate}
      >
        {ready ? strings.calcCalculate : strings.calcNotReady}
      </button>

      <div className="calc-readout" data-tool-output="" data-state={state} aria-live="polite">
        {error ? (
          <p className="form-error" role="alert">
            {error === "zero" ? strings.calcErrZero : strings.calcErrBeats}
          </p>
        ) : null}
        {result ? (
          <div className="calc-result">
            <p className="calc-readout-value">
              {result.bpm.toFixed(1)} <span className="calc-unit">BPM</span>
            </p>
            <p className="calc-readout-sub">
              {strings.calcResultHint
                .replace("{beats}", String(result.beats))
                .replace("{seconds}", String(result.seconds))}
            </p>
            <button type="button" className="link-quiet" onClick={copyResult}>
              {copied ? strings.calcCopied : strings.calcCopy}
            </button>
          </div>
        ) : null}
      </div>

      <div className="calc-tap">
        <p className="lbl">{strings.calcTapPad}</p>
        <button
          type="button"
          className="tap-pad-button"
          aria-label={strings.calcTapPad}
          onClick={onTap}
        >
          {strings.tapPad}
        </button>
        <p className="tap-state" aria-live="polite">
          {taps === 0
            ? strings.tapToStart
            : strings.calcTapCount.replace("{n}", String(taps)).replace("{s}", tapSecondsShown)}
        </p>
        <button type="button" className="link-quiet" onClick={resetTaps}>
          {strings.tapReset}
        </button>
      </div>
    </div>
  );
}
