"use client";

// The tap-tempo-counter tool: tap the pad (or press Space while it holds
// focus) on the beat and the pad answers with the rolling average over the
// last 8 taps, at whatever interval the visitor taps. Slow taps (2 s apart
// and more) render like fast ones — an implausible tempo shows with an
// honest warning instead of hiding; once two real taps are in, the pad
// never sits silent. Own root: data-capability / data-operation /
// data-state carry the tool-state contract; its readout is the
// [data-tool-output] inside it.

import { useEffect, useRef, useState } from "react";

// The analyzer's example track (CC BY 4.0), played by the tap example.
const EXAMPLE_TRACK_URL = "/examples/kevin-macleod-electrodoodle.mp3";
import type { UiStrings } from "../../../lib/ui-strings";

// Tempos a human taps as a beat: outside this range the number still
// shows, with an honest warning instead of silence (run_7181dcbb: slow
// taps must never leave the pad on "Keep tapping…" with no output).
const MIN_PLAUSIBLE = 40;
const MAX_PLAUSIBLE = 240;

export function TapTempo({ strings, pageKeys }: { strings: UiStrings; pageKeys?: boolean }) {
  const [taps, setTaps] = useState<number[]>([]);

  // On the dedicated page any key on the keyboard taps (the copy promises
  // "the spacebar or any key"), not only Space on the focused pad.
  useEffect(() => {
    if (!pageKeys) return;
    function onKey(e: KeyboardEvent) {
      if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
      if (["Shift", "Control", "Alt", "Meta", "CapsLock", "Tab", "Escape"].includes(e.key)) return;
      const el = e.target as HTMLElement | null;
      if (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) return;
      if (el && (el.tagName === "A" || el.closest("[data-tap-pad]"))) return;
      if (!el || el === document.body) e.preventDefault();
      setTaps((prev) => [...prev, performance.now()].slice(-8));
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [pageKeys]);

  function tap() {
    const now = performance.now();
    // No time-based reset: any interval is a valid tap, slow ones included.
    // Only the pad's own Reset taps clears the history.
    setTaps((prev) => [...prev, now].slice(-8));
  }

  // Example (data-shipsite-example): the real CC BY example track (the same one
  // the analyzer loads). Its first two seconds are played and a tap is fed to
  // the real tap handler on each of its four beats, so the pad shows what a
  // visitor's four taps on this song give.
  const [demoRunning, setDemoRunning] = useState(false);
  const demoTimers = useRef<number[]>([]);
  const demoNodes = useRef<{ ctx: AudioContext; src: AudioBufferSourceNode } | null>(null);
  useEffect(
    () => () => {
      for (const t of demoTimers.current) window.clearTimeout(t);
      void demoNodes.current?.src.stop();
      void demoNodes.current?.ctx.close().catch(() => {});
    },
    [],
  );
  async function runExample() {
    if (demoRunning) return;
    demoTimers.current.forEach((t) => window.clearTimeout(t));
    demoTimers.current = [];
    void demoNodes.current?.src.stop();
    void demoNodes.current?.ctx.close().catch(() => {});
    setTaps([]);
    setDemoRunning(true);
    let audio: AudioContext | null = null;
    try {
      const res = await fetch(EXAMPLE_TRACK_URL);
      if (!res.ok) throw new Error(String(res.status));
      const bytes = await res.arrayBuffer();
      audio = new AudioContext();
      const buffer = await audio.decodeAudioData(bytes);
      const src = audio.createBufferSource();
      src.buffer = buffer;
      src.connect(audio.destination);
      src.start(0, 0, 2.1);
      demoNodes.current = { ctx: audio, src };
    } catch {
      /* the readout still shows without sound */
    }
    // The track is 120 BPM: one beat every 500 ms.
    for (let i = 0; i < 4; i++) {
      demoTimers.current.push(
        window.setTimeout(() => {
          setTaps((prev) => [...prev, performance.now()].slice(-8));
        }, i * 500),
      );
    }
    demoTimers.current.push(
      window.setTimeout(() => {
        setDemoRunning(false);
        void audio?.close().catch(() => {});
        demoNodes.current = null;
      }, 4 * 500 + 80),
    );
  }
  useEffect(() => () => demoTimers.current.forEach(clearTimeout), []);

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
    const raw: number[] = [];
    const intervals: number[] = [];
    for (let i = 1; i < taps.length; i++) {
      const gap = taps[i] - taps[i - 1];
      raw.push(gap);
      if (gap >= 50) intervals.push(gap);
    }
    // When every gap is a sub-50 ms double-fire, the raw gaps still answer:
    // an implausible tempo shows with the honest fast warning instead of
    // leaving the pad on "Keep tapping…" with no output (the same rule that
    // keeps slow taps visible).
    const used = intervals.length > 0 ? intervals : raw;
    if (used.length > 0) {
      const avg = used.reduce((a, b) => a + b, 0) / used.length;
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
      <button type="button" className="tap-pad" id="tap-pad" data-tap-pad data-tool-input="tappad" data-jtbd-action="tap" onClick={tap}>
        {strings.tapPad}
      </button>
      <div className="tap-side">
        <span className="tap-out" data-tool-output aria-live="polite">
          {readout}
        </span>
        {warn ? (
          <span className="tap-warn" role="status">
            {warn}
          </span>
        ) : null}
      </div>
      <div className="tap-actions">
        <button
          type="button"
          className="link-quiet"
          data-shipsite-example=""
          aria-describedby="tap-example-credit"
          onClick={runExample}
        >
          {demoRunning ? strings.tapExampleRunning : strings.tapExampleCta}
        </button>
        <button type="button" className="link-quiet" data-tap-reset onClick={() => setTaps([])}>
          {strings.tapReset}
        </button>
        <a
          id="tap-example-credit"
          className="example-credit"
          data-shipsite-example-credit={strings.tapExampleCredit}
          href="https://incompetech.com/music/royalty-free/index.html?keywords=Electrodoodle"
          target="_blank"
          rel="noreferrer noopener"
        >
          {strings.tapExampleCredit}
        </a>
      </div>
    </div>
  );
}
