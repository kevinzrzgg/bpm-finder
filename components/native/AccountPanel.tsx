"use client";

import { useCallback, useEffect, useState } from "react";
import type { UiStrings } from "../../lib/ui-strings";

type Me = { signed_in: boolean; email?: string | null; plan?: string };
type LibRow = {
  id: string;
  filename: string;
  bpm: number;
  octave: string;
  key: string;
  camelot: string;
  confidence: number;
  first_beat_offset: number;
};
type Library = { tracks: LibRow[]; limit: number; plan: string };

// The account surface: sign-in state from /api/auth/me, the synced library
// from /api/library (GET, DELETE per row) and a client-side CSV export of the
// whole table. The plan badge carries data-shipsite-plan so a buyer who lands
// here after paying sees their plan and what room their library has left.
export function AccountPanel({ strings }: { strings: UiStrings }) {
  const [me, setMe] = useState<Me | null>(null);
  const [lib, setLib] = useState<Library | null>(null);
  const [error, setError] = useState(false);

  const loadLibrary = useCallback(async () => {
    try {
      const res = await fetch("/api/library");
      if (!res.ok) throw new Error(String(res.status));
      setLib((await res.json()) as Library);
      setError(false);
    } catch {
      setError(true);
    }
  }, []);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const res = await fetch("/api/auth/me");
        const json = (await res.json()) as Me;
        if (alive) setMe(json);
      } catch {
        if (alive) setMe({ signed_in: false });
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (me?.signed_in) void loadLibrary();
  }, [me, loadLibrary]);

  async function removeTrack(id: string) {
    await fetch(`/api/library/${encodeURIComponent(id)}`, { method: "DELETE" });
    setLib((current) =>
      current ? { ...current, tracks: current.tracks.filter((t) => t.id !== id) } : current,
    );
  }

  async function signOut() {
    try {
      await fetch("/api/auth/signout", { method: "POST" });
    } catch {
      /* the local state below is what matters */
    }
    setMe({ signed_in: false });
    setLib(null);
  }

  function exportCsv() {
    if (!lib) return;
    const head = "filename,bpm,octave,key,camelot,confidence,first_beat_offset";
    const rows = lib.tracks.map((t) =>
      [
        t.filename,
        t.bpm.toFixed(1),
        t.octave,
        t.key,
        t.camelot,
        t.confidence.toFixed(3),
        t.first_beat_offset.toFixed(3),
      ]
        .map((v) => `"${String(v).replaceAll('"', '""')}"`)
        .join(","),
    );
    const blob = new Blob([`${head}\n${rows.join("\n")}\n`], { type: "text/csv" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "bpm-finder-library.csv";
    a.click();
    URL.revokeObjectURL(a.href);
  }

  function planLabel(plan: string | undefined): string {
    switch (plan) {
      case "pro_monthly":
      case "pro_annual":
        return strings.acctPlanPro;
      case "pro_lifetime":
        return strings.acctPlanLifetime;
      case "free":
        return strings.acctPlanFree;
      default:
        return strings.acctPlanUnknown.replace("{plan}", plan ?? "");
    }
  }

  if (me === null) {
    return (
      <div className="acct-panel" data-acct-state="loading">
        <p className="acct-note">{strings.acctLoading}</p>
      </div>
    );
  }

  if (!me.signed_in) {
    return (
      <div className="acct-panel" data-acct-state="signed-out">
        <div className="acct-signedout">
          <h3>{strings.acctSignedOutTitle}</h3>
          <p>{strings.acctSignedOutBody}</p>
          <a className="btn btn-primary" data-shipsite-google-login href="/api/auth/google/start">
            {strings.signInWithGoogle}
          </a>
        </div>
      </div>
    );
  }

  const activePlan = lib?.plan ?? me.plan;
  const paid = Boolean(activePlan && activePlan !== "free");
  const label = planLabel(activePlan);
  const badge = lib ? `${label} · ${lib.tracks.length}/${lib.limit}` : label;

  return (
    <div className="acct-panel" data-acct-state="signed-in">
      <div className="acct-head">
        <span className="plan-badge" data-shipsite-plan={badge}>
          {label}
        </span>
        {me.email ? <span className="acct-email">{`${strings.acctSignedInAs} ${me.email}`}</span> : null}
        {paid ? (
          <a className="acct-note" data-shipsite-billing-portal href="/api/pay/portal">
            {strings.planManageBilling}
          </a>
        ) : null}
        <button type="button" className="row-remove" onClick={() => void signOut()}>
          {strings.acctSignOut}
        </button>
      </div>
      <h3>{strings.acctLibTitle}</h3>
      {error ? (
        <p className="acct-note">{strings.acctLibError}</p>
      ) : lib === null ? (
        <p className="acct-note">{strings.acctLoading}</p>
      ) : lib.tracks.length === 0 ? (
        <p className="acct-note">{strings.acctLibEmpty}</p>
      ) : (
        <div className="acct-table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th scope="col">{strings.acctColFile}</th>
                <th scope="col">{strings.acctColBpm}</th>
                <th scope="col">{strings.acctColOctave}</th>
                <th scope="col">{strings.acctColKey}</th>
                <th scope="col">{strings.acctColCamelot}</th>
                <th scope="col">{strings.acctColConfidence}</th>
                <th scope="col">
                  <span className="visually-hidden">{strings.acctColActions}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {lib.tracks.map((t) => (
                <tr key={t.id}>
                  <td>{t.filename}</td>
                  <td>{t.bpm.toFixed(1)}</td>
                  <td>{t.octave}</td>
                  <td>{t.key}</td>
                  <td>{t.camelot}</td>
                  <td>{`${Math.round(t.confidence * 100)}%`}</td>
                  <td>
                    <button
                      type="button"
                      className="row-remove"
                      onClick={() => void removeTrack(t.id)}
                      aria-label={`${strings.acctRemove}: ${t.filename}`}
                    >
                      {strings.acctRemove}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="acct-actions">
        {lib && lib.tracks.length > 0 ? (
          <button type="button" className="row-remove" onClick={exportCsv}>
            {strings.acctExportCsv}
          </button>
        ) : null}
        {lib && Number.isFinite(lib.limit) && lib.limit > 0 ? (
          <p className="acct-note">
            {strings.acctLimit.replace("{used}", String(lib.tracks.length)).replace("{limit}", String(lib.limit))}
          </p>
        ) : null}
      </div>
    </div>
  );
}
