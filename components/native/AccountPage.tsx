"use client";

import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import type { PageContent, SiteConfig } from "../../lib/content";
import { uiStringsFor } from "../../lib/ui-strings";
import { SiteFooter, SiteHeader, TaskEventObserver } from "../site/SiteChrome";
import { CopyText } from "../copy/CopyText";
import { BpmAnalyzer, type AnalyzerResultActions } from "./tools/BpmAnalyzer";
import { RefundLine } from "./RefundNote";

type Me = { signed_in: boolean; email: string | null; plan: string };
type LibTrack = {
  id: string;
  filename: string;
  bpm: number;
  octave: string | null;
  key: string | null;
  camelot: string | null;
  confidence: number | null;
};

const isPro = (plan: string) => plan === "pro" || plan === "pro-annual" || plan === "pro-lifetime";

function useMe() {
  const [me, setMe] = useState<Me | null>(null);
  useEffect(() => {
    const ctrl = new AbortController();
    fetch("/api/auth/me", { credentials: "same-origin", signal: ctrl.signal })
      .then((r) => (r.ok ? r.json() : { signed_in: false, email: null, plan: "free" }))
      .then((d) => setMe({ signed_in: !!d.signed_in, email: d.email ?? null, plan: d.plan ?? "free" }))
      .catch(() => ctrl.signal.aborted || setMe({ signed_in: false, email: null, plan: "free" }));
    return () => ctrl.abort();
  }, []);
  return me;
}

function fmt(n: number) {
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
}

function downloadCsv(name: string, rows: (string | number | null)[][]) {
  const body = rows.map((r) => r.map((c) => `"${String(c ?? "").replace(/"/g, '""')}"`).join(",")).join("\n");
  const url = URL.createObjectURL(new Blob([body], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

type Undo = { ids: string[]; factor: 0.5 | 2; count: number };

function LibraryPanel({ strings, me, savedTick }: { strings: ReturnType<typeof uiStringsFor>; me: Me; savedTick: number }) {
  const [tracks, setTracks] = useState<LibTrack[] | null>(null);
  const [limit, setLimit] = useState(0);
  const [err, setErr] = useState<string | null>(null);
  const [sel, setSel] = useState<string[]>([]);
  const [confirm, setConfirm] = useState<0.5 | 2 | null>(null);
  const [undo, setUndo] = useState<Undo | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const pro = isPro(me.plan);

  const load = useCallback(async () => {
    try {
      const r = await fetch("/api/library", { credentials: "same-origin" });
      const d = await r.json().catch(() => null);
      if (!r.ok || !d || !Array.isArray(d.tracks)) throw new Error("lib");
      setTracks(d.tracks);
      setLimit(Number(d.limit) || 0);
      setErr(null);
    } catch {
      setTracks([]);
      setErr(strings.libErr);
    }
  }, [strings.libErr]);
  useEffect(() => {
    if (pro) void load();
  }, [pro, load, savedTick]);

  const applyOctave = async (ids: string[], factor: 0.5 | 2) => {
    setBusy(true);
    try {
      const r = await fetch("/api/library/octave", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids, factor }),
      });
      const d = await r.json().catch(() => null);
      if (!r.ok || !d?.ok) throw new Error("octave");
      setNote(strings.libUpdated.replace("{n}", String(d.updated ?? ids.length)));
      setUndo({ ids, factor, count: Number(d.updated) || ids.length });
      setSel([]);
      await load();
    } catch {
      setErr(strings.libErr);
    } finally {
      setConfirm(null);
      setBusy(false);
    }
  };

  const removeOne = async (id: string) => {
    setBusy(true);
    try {
      const r = await fetch(`/api/library/${encodeURIComponent(id)}`, { method: "DELETE", credentials: "same-origin" });
      if (!r.ok) throw new Error("del");
      setSel((s) => s.filter((x) => x !== id));
      await load();
    } catch {
      setErr(strings.libErr);
    } finally {
      setBusy(false);
    }
  };

  const exportCsv = () => {
    const head = ["Track", "BPM", "Key", "Camelot", "Confidence", "Octave"];
    downloadCsv(
      "bpm-finder-library.csv",
      [head, ...(tracks ?? []).map((t) => [t.filename, t.bpm, t.key, t.camelot, t.confidence, t.octave])],
    );
  };

  const toggle = (id: string) => setSel((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
  const selectDouble = () => setSel((tracks ?? []).filter((t) => t.bpm > 150).map((t) => t.id));

  const proCard = (
    <a className="btn btn-secondary" href="/api/pay/checkout?plan=pro&moment=library&offer=pro" data-shipsite-paywall data-shipsite-cta data-shipsite-moment="library" data-shipsite-offer="pro" data-shipsite-checkout="pro" onClick={(e) => e.currentTarget.setAttribute("aria-busy", "true")}>
      {strings.libUpgrade}
    </a>
  );

  let body: ReactNode;
  if (!pro) {
    body = (
      <div className="account-card lib-locked" data-shipsite-plan="free">
        <p className="account-status">
          <strong>{strings.libProTitle}.</strong> {strings.libProBody}
        </p>
        {proCard}
        <RefundLine />
      </div>
    );
  } else if (!tracks) {
    body = <p className="account-status">{strings.accountLoading}</p>;
  } else {
    body = (
      <>
        <p className="account-status">
          {strings.libLimit.replace("{n}", String(tracks.length)).replace("{max}", String(limit))}
        </p>
        {err ? (
          <p className="row-error" role="alert">{err}</p>
        ) : null}
        {tracks.length === 0 ? (
          <p className="account-status">
            {strings.libEmpty} {strings.libLoadHint}
          </p>
        ) : (
          <div className="data-table-wrap lib-table">
            <table className="data-table">
              <thead>
                <tr>
                  <th scope="col">{strings.libSelect.replace("{name}", "all")}</th>
                  <th scope="col">{strings.colTrack}</th>
                  <th scope="col">{strings.colBpm}</th>
                  <th scope="col">{strings.colKey}</th>
                  <th scope="col">{strings.colCamelot}</th>
                  <th scope="col">{strings.colConfidence}</th>
                  <th scope="col">{strings.libColOctave}</th>
                  <th scope="col" aria-label={strings.libDelete.replace("{name}", "")}></th>
                </tr>
              </thead>
              <tbody>
                {tracks.map((t) => {
                  const checked = sel.includes(t.id);
                  return (
                    <tr key={t.id} aria-current={checked ? "true" : undefined}>
                      <td>
                        <input type="checkbox" checked={checked} onChange={() => toggle(t.id)} aria-label={strings.libSelect.replace("{name}", t.filename)} />
                      </td>
                      <td className="name-cell">{t.filename}</td>
                      <td><strong>{fmt(t.bpm)}</strong></td>
                      <td>{t.key}</td>
                      <td>{t.camelot}</td>
                      <td>{t.confidence}</td>
                      <td>{t.octave ?? "1×"}</td>
                      <td>
                        <button type="button" className="btn btn-secondary btn-remove" disabled={busy} aria-label={strings.libDelete.replace("{name}", t.filename)} onClick={() => removeOne(t.id)}>
                          {strings.libRemove}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        <div className="account-actions lib-actions">
          <button type="button" className="btn btn-secondary" onClick={selectDouble} disabled={tracks.length === 0}>
            {strings.libSelectDouble}
          </button>
          <button type="button" className="btn btn-secondary" disabled={busy || sel.length === 0} onClick={() => setConfirm(0.5)}>
            {strings.libHalve}
          </button>
          <button type="button" className="btn btn-secondary" disabled={busy || sel.length === 0} onClick={() => setConfirm(2)}>
            {strings.libDouble}
          </button>
          <button type="button" className="btn-export" onClick={exportCsv} disabled={tracks.length === 0}>
            {strings.libExport}
          </button>
        </div>

        <div className="lib-confirm" role="status" aria-live="polite">
          {confirm != null ? (
            <>
              <span>{strings[confirm === 0.5 ? "libConfirmHalve" : "libConfirmDouble"].replace("{n}", String(sel.length))}</span>
              <button type="button" className="btn btn-primary" disabled={busy} onClick={() => applyOctave(sel, confirm)}>
                {strings.libConfirm}
              </button>
              <button type="button" className="btn btn-secondary" onClick={() => setConfirm(null)}>
                {strings.libCancel}
              </button>
            </>
          ) : null}
          {!confirm && undo ? (
            <>
              <span>{note}</span>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => {
                  const u = undo;
                  setUndo(null);
                  void applyOctave(u.ids, u.factor === 0.5 ? 2 : 0.5);
                }}
              >
                {strings.libUndo}
              </button>
            </>
          ) : null}
          {!confirm && !undo && sel.length === 0 && note ? <span>{note}</span> : null}
        </div>
      </>
    );
  }

  return (
    <section className="account-section section" id="library" aria-label={strings.libTitle}>
      <div className="account-panel">
        <h2>{strings.libTitle}</h2>
        {body}
      </div>
    </section>
  );
}

export function AccountPage({ content, config }: { content: PageContent; config: SiteConfig }) {
  const strings = uiStringsFor(config.language ?? "en");
  const me = useMe();
  const [savedTick, setSavedTick] = useState(0);
  const [saveNote, setSaveNote] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const asideCta = content.ctas[0];

  const signedIn = !!me?.signed_in;
  const pro = !!me && isPro(me.plan);

  const resultActions = useMemo<AnalyzerResultActions>(() => {
    if (!me) return () => null;
    if (!signedIn) {
      return () => (
        <a className="btn btn-secondary" href="#session">{strings.signInToSave}</a>
      );
    }
    if (!pro) {
      return () => (
        <span className="refund-inline">
          <a className="btn btn-secondary" href="/api/pay/checkout?plan=pro&moment=save&offer=pro" data-shipsite-paywall data-shipsite-cta data-shipsite-moment="save" data-shipsite-offer="pro" data-shipsite-checkout="pro" onClick={(e) => e.currentTarget.setAttribute("aria-busy", "true")}>
            {strings.saveToLibrary} · Pro
          </a>
          <RefundLine />
        </span>
      );
    }
    return ({ track, result, bpm }) => (
      <button
        type="button"
        className="btn btn-secondary"
        data-save-library
        disabled={saving}
        onClick={async () => {
          setSaving(true);
          try {
            const octave = track.candidate != null ? "candidate" : track.octave === 0.5 ? "half" : track.octave === 2 ? "double" : "normal";
            const r = await fetch("/api/library/track", {
              method: "POST",
              credentials: "same-origin",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                track: {
                  filename: track.name,
                  bpm,
                  octave,
                  key: result.key,
                  camelot: result.camelot,
                  confidence: result.confidence,
                  first_beat_offset: result.firstBeatSec,
                },
              }),
            });
            if (!r.ok) throw new Error("save");
            setSaveNote(strings.savedToLibrary);
            setSavedTick((n) => n + 1);
          } catch {
            setSaveNote(strings.libErr);
          } finally {
            setSaving(false);
          }
        }}
      >
        {strings.saveToLibrary}
      </button>
    );
  }, [me, signedIn, pro, saving, strings]);

  return (
    <>
      <SiteHeader config={config} path="/account/" strings={strings} />
      <TaskEventObserver />
      <main id="main">
        <div className="container-site account-page">
          <header className="page-head">
            <h1>{content.h1}</h1>
            {content.heroText ? <p className="lede"><CopyText text={content.heroText} /></p> : null}
            {asideCta ? (
              <p className="head-ctas">
                {content.ctas.map((c) => (
                  <a key={c.href} className={c.primary ? "btn btn-primary" : "btn btn-secondary"} href={c.href}>{c.label}</a>
                ))}
              </p>
            ) : null}
          </header>

          <div className="account-deck">
            <BpmAnalyzer strings={strings} heading={<h2 className="tool-h1">{strings.cardLabel}</h2>} resultActions={resultActions} />
            {saveNote ? <p className="account-status" role="status">{saveNote}</p> : null}
          </div>

          <section className="account-section section" id="session" aria-label={strings.accountPanelTitle}>
            <div className="account-panel">
              <h2>{strings.accountPanelTitle}</h2>
              {!me ? (
                <p className="account-status">{strings.accountLoading}</p>
              ) : me.signed_in ? (
                <div className="account-card" data-shipsite-plan={me.plan}>
                  <p className="account-status">{strings.signedInAs} {me.email}</p>
                  <p className="account-status">{strings.yourPlan}: {me.plan}</p>
                  <div className="account-actions">
                    <form method="post" action="/api/auth/signout">
                      <button className="btn btn-secondary" type="submit">{strings.signOut}</button>
                    </form>
                  </div>
                </div>
              ) : (
                <div className="account-card">
                  <p className="account-status">{strings.notSignedIn}</p>
                  <a className="btn btn-primary signin-link" data-shipsite-google-login href="/api/auth/google/start" rel="nofollow">{strings.signInGoogle}</a>
                  <p className="account-status">{strings.libSignedOutHint}</p>
                </div>
              )}
            </div>
          </section>

          {me?.signed_in ? <LibraryPanel strings={strings} me={me} savedTick={savedTick} /> : null}

          <div className="account-grid">
            {content.sections.map((s) => (
              <section key={s.id} id={s.id} className="section">
                <h2>{s.title}</h2>
                {s.body ? <p className="section-lede"><CopyText text={s.body} /></p> : null}
                {s.items?.map((it) => (
                  <div key={it.title}>
                    <h3>{it.title}</h3>
                    <p><CopyText text={it.body} /></p>
                  </div>
                ))}
              </section>
            ))}
          </div>
          <section id="faq" className="section">
            <h2>{strings.accountFaqTitle}</h2>
            <div className="faq-list">
              {(content.faq ?? []).map((entry) => (
                <details key={entry.question} className="faq-item">
                  <summary>{entry.question}</summary>
                  <div className="faq-answer"><CopyText text={entry.answer} /></div>
                </details>
              ))}
            </div>
          </section>
        </div>
      </main>
      <SiteFooter config={config} strings={strings} />
    </>
  );
}
