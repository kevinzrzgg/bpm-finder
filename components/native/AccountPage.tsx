"use client";

import { useEffect, useState } from "react";
import type { PageContent, SiteConfig } from "../../lib/content";
import { uiStringsFor } from "../../lib/ui-strings";
import { SiteFooter, SiteHeader, TaskEventObserver } from "../site/SiteChrome";
import { CopyText } from "../copy/CopyText";

type Me = { signed_in: boolean; email: string | null; plan: string };

function AccountPanel({ strings }: { strings: ReturnType<typeof uiStringsFor> }) {
  const [me, setMe] = useState<Me | null>(null);
  useEffect(() => {
    const ctrl = new AbortController();
    fetch("/api/auth/me", { credentials: "same-origin", signal: ctrl.signal })
      .then((r) => (r.ok ? r.json() : { signed_in: false, email: null, plan: "free" }))
      .then((d) => setMe({ signed_in: !!d.signed_in, email: d.email ?? null, plan: d.plan ?? "free" }))
      .catch(() => ctrl.signal.aborted || setMe({ signed_in: false, email: null, plan: "free" }));
    return () => ctrl.abort();
  }, []);

  let body;
  if (!me) {
    body = <p className="account-status">{strings.accountLoading}</p>;
  } else if (me.signed_in) {
    body = (
      <div className="account-card">
        <p className="account-status">{strings.signedInAs} {me.email}</p>
        <p className="account-status">{strings.yourPlan}: {me.plan}</p>
        <div className="account-actions">
          <form method="post" action="/api/auth/signout">
            <button className="btn btn-secondary" type="submit">{strings.signOut}</button>
          </form>
          <a className="btn btn-ghost" href="/api/pay/portal">{strings.manageBilling}</a>
        </div>
      </div>
    );
  } else {
    body = (
      <div className="account-card">
        <p className="account-status">{strings.notSignedIn}</p>
        <a className="btn btn-primary signin-link" data-shipsite-google-login href="/api/auth/google/start" rel="nofollow">{strings.signInGoogle}</a>
      </div>
    );
  }
  return (
    <section className="account-section section" aria-label="Your session">
      <div className="account-panel">
        <h2>{strings.accountPanelTitle}</h2>
        {body}
      </div>
    </section>
  );
}

// The account page: the session (who is signed in, sign out, or sign in)
// first, then the frozen copy about what the account holds.
export function AccountPage({ content, config }: { content: PageContent; config: SiteConfig }) {
  const strings = uiStringsFor(config.language ?? "en");
  const asideCta = content.ctas[0];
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
          <AccountPanel strings={strings} />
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
