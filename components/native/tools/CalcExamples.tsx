"use client";

// Worked-example buttons for the bpm-calculator page: each loads a real,
// editable example into the calculator above. The tool listens for the
// bpmcalc:example event and fills its own inputs, so the visitor starts from
// the example and edits their own count in the tool.
type Example = { beats: string; seconds: string; label: string };

export function CalcExamples({ examples }: { examples: Example[] }) {
  if (!examples?.length) return null;
  return (
    <div className="calc-examples">
      {examples.map((ex) => (
        <button
          key={`${ex.beats}-${ex.seconds}`}
          type="button"
          className="btn btn-secondary"
          data-calc-example={`${ex.beats}/${ex.seconds}`}
          onClick={() => {
            window.dispatchEvent(
              new CustomEvent("bpmcalc:example", { detail: { beats: ex.beats, seconds: ex.seconds } }),
            );
          }}
        >
          {ex.label}
        </button>
      ))}
    </div>
  );
}
