import type { PageContent, SiteConfig } from "../../lib/content";
import { uiStringsFor } from "../../lib/ui-strings";
import { SiteFooter, SiteHeader, TaskEventObserver } from "../site/SiteChrome";
import { CopyText } from "../copy/CopyText";
import { BpmAnalyzer } from "./tools/BpmAnalyzer";
import { AccountPanel } from "./AccountPanel";

// The account page: the Pro buyer's landing place. The analyzer runs again in
// its batch preset on the right of the headline; the synced-library section
// carries the real account surface (plan badge, saved tracks, CSV export); the
// remaining sections map in the approved order, with the photo panel set
// beside its prose when a section carries an image.
export function AccountPage({ content, config }: { content: PageContent; config: SiteConfig }) {
  const strings = uiStringsFor(config.language ?? "en");
  return (
    <>
      <SiteHeader config={config} path="/account/" strings={strings} />
      <TaskEventObserver />
      <main id="main">
        <div className="container-site account-page">
          <div className="account-hero-row">
            <header className="account-hero">
              <h1>{content.h1}</h1>
              {content.heroText ? <p className="lede"><CopyText text={content.heroText} /></p> : null}
              <div className="head-actions">
                {content.ctas.filter((c) => c.primary).map((c) => (
                  <a key={c.href} className="btn btn-secondary" href={c.href}>
                    {c.label}
                  </a>
                ))}
              </div>
            </header>
            <section id="analyzer" aria-label={strings.acctToolTitle}>
              <h2 className="tool-h2">{strings.acctToolTitle}</h2>
              <BpmAnalyzer strings={strings} />
            </section>
          </div>
          {content.sections.map((s) => {
            const img = (s as unknown as { image?: { src?: string; file?: string; alt?: string; caption?: string } })
              .image;
            const imgSrc = img?.src ?? img?.file;
            if (s.id === "synced-library") {
              return (
                <section key={s.id} id={s.id} className="section">
                  <div className="acct-section-grid">
                    <div className="acct-prose">
                      <h2>{s.title}</h2>
                      {s.body ? <p><CopyText text={s.body} /></p> : null}
                      {s.items?.map((it) => (
                        <div key={it.title}>
                          <h3>{it.title}</h3>
                          <p><CopyText text={it.body} /></p>
                        </div>
                      ))}
                    </div>
                    <AccountPanel strings={strings} />
                  </div>
                </section>
              );
            }
            if (imgSrc) {
              return (
                <section key={s.id} id={s.id} className="section">
                  <h2>{s.title}</h2>
                  <div className="photo-panel">
                    <div className="acct-prose">{s.body ? <p><CopyText text={s.body} /></p> : null}</div>
                    <figure>
                      <img src={imgSrc} alt={img?.alt ?? ""} loading="lazy" />
                      {img?.caption ? <figcaption>{img.caption}</figcaption> : null}
                    </figure>
                  </div>
                </section>
              );
            }
            return (
              <section key={s.id} id={s.id} className="section">
                <h2>{s.title}</h2>
                {s.body ? <p className="section-lede"><CopyText text={s.body} /></p> : null}
              </section>
            );
          })}
          <section className="section closing-band" aria-labelledby="acct-closing-title">
            <div className="hand-back hand-back-wide">
              <div>
                <h2 id="acct-closing-title">{strings.acctClosingTitle}</h2>
                <p>{strings.acctClosingBody}</p>
                <a className="link-quiet" href="/contact/">{strings.acctSupportLink}</a>
              </div>
              <a className="btn btn-primary" href="#analyzer">
                {strings.acctClosingCta}
              </a>
            </div>
          </section>
        </div>
      </main>
      <SiteFooter config={config} strings={strings} />
    </>
  );
}
