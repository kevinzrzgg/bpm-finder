"use client";

// The tempo calculator tool: one BPM in, the timing numbers out — beat length
// in milliseconds, one bar, and the straight, dotted and bar-length delay
// times a plugin asks for. It is the existing local conversion engine run in
// reverse (the bpm-calculator turns beats and seconds into BPM); like it, the
// division runs in the page — no model, no network, no working state — so the
// readout updates the moment the BPM changes.
// Root contract: data-capability / data-operation / data-state; the result is
// the [data-tool-output] inside.

import { useMemo, useState } from "react";

function ms(value: number): string {
  const rounded = Math.round(value * 100) / 100;
  return Number.isInteger(rounded)
    ? rounded.toLocaleString("en-US")
    : rounded.toFixed(2).replace(/\.?0+$/, "");
}

function seconds(value: number): string {
  return `${(Math.round((value / 1000) * 1000) / 1000).toLocaleString("en-US")} s`;
}

export function TempoCalculator() {
  const [bpm, setBpm] = useState("120");
  const bpmNum = Number.parseFloat(bpm);
  const valid = Number.isFinite(bpmNum) && bpmNum > 0 && bpmNum <= 999;
  const state = valid ? "result" : "error";

  const rows = useMemo(() => {
    if (!valid) return null;
    const beat = 60000 / bpmNum;
    return {
      beat,
      bar: beat * 4,
      cells: [
        { label: "Whole note (one bar)", value: beat * 4 },
        { label: "Half note (half a bar)", value: beat * 2 },
        { label: "Quarter note (the beat)", value: beat },
        { label: "Dotted quarter", value: beat * 1.5 },
        { label: "Eighth note", value: beat / 2 },
        { label: "Dotted eighth", value: beat * 0.75 },
        { label: "Sixteenth note", value: beat / 4 },
        { label: "Bar — full echo", value: beat * 4 },
      ],
    };
  }, [bpmNum, valid]);

  return (
    <div
      className="calc-tool"
      data-capability="tempo-conversion"
      data-operation="tool-variant"
      data-state={state}
    >
      <div className="calc-inputs">
        <div className="field">
          <label className="lbl" htmlFor="tempo-bpm-input">
            Tempo in BPM
          </label>
          <input
            id="tempo-bpm-input"
            type="number"
            inputMode="decimal"
            min="1"
            max="999"
            step="1"
            value={bpm}
            onChange={(event) => setBpm(event.target.value)}
            placeholder="120"
            aria-describedby="tempo-bpm-hint"
          />
          <p className="field-hint" id="tempo-bpm-hint">
            Type any tempo from 1 to 999 BPM; the beat, bar and delay times recompute as you type.
          </p>
        </div>
      </div>
      <div className="calc-readout" data-tool-output="" data-state={state} aria-live="polite">
        {rows ? (
          <>
            <div className="calc-result">
              <p className="calc-readout-value">
                {ms(rows.beat)} <span className="calc-unit">ms</span>
              </p>
              <p className="calc-readout-sub">
                One beat at {bpmNum.toLocaleString("en-US")} BPM ({seconds(rows.beat)}) · one bar in 4/4 is{" "}
                {ms(rows.bar)} ms ({seconds(rows.bar)})
              </p>
            </div>
            <dl className="calc-notes">
              {rows.cells.map((cell) => (
                <div className="calc-note" key={cell.label}>
                  <dt>{cell.label}</dt>
                  <dd>
                    {ms(cell.value)} <span className="calc-unit">ms</span>
                  </dd>
                </div>
              ))}
            </dl>
          </>
        ) : (
          <p className="form-error" role="alert">
            Enter a tempo greater than 0 BPM to convert it.
          </p>
        )}
      </div>
    </div>
  );
}
