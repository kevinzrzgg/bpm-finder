import type { PageContent, SiteConfig } from "../../lib/content";
import { uiStringsFor } from "../../lib/ui-strings";
import { SiteFooter, SiteHeader, TaskEventObserver } from "../site/SiteChrome";
import { CopyText } from "../copy/CopyText";
import { ContactForm } from "./ContactForm";

// The contact page: the form is the first thing the eye lands on, the guidance
// about what to write sits beside it, and the way back to the tool is the
// opening action.
export function ContactPage({ content, config }: { content: PageContent; config: SiteConfig }) {
  const strings = uiStringsFor(config.language ?? "en");
  const asideCta = content.ctas[0];
  return (
    <>
      <SiteHeader config={config} path="/contact/" strings={strings} />
      <TaskEventObserver />
      <main id="main">
        <div className="container-site contact-page">
          <header className="page-head">
            <h1>{content.h1}</h1>
            {content.heroText ? <p className="lede"><CopyText text={content.heroText} /></p> : null}
            {config.contactEmail ? (
              <p className="contact-mail">
                <a className="btn btn-secondary" href={`mailto:${config.contactEmail}`}>{config.contactEmail}</a>
              </p>
            ) : null}
            {asideCta ? (
              <p className="head-ctas">
                <a className="btn btn-secondary" href={asideCta.href}>{asideCta.label}</a>
              </p>
            ) : null}
          </header>
          <div className="contact-grid">
            <ContactForm strings={strings} />
            <div className="contact-aside">
              {content.sections.map((s) => (
                <section key={s.id} id={s.id}>
                  <h2>{s.title}</h2>
                  {s.body ? <p><CopyText text={s.body} /></p> : null}
                  {s.items?.map((it) => (
                    <div key={it.title}>
                      <h3>{it.title}</h3>
                      <p><CopyText text={it.body} /></p>
                    </div>
                  ))}
                </section>
              ))}
            </div>
          </div>
        </div>
      </main>
      <SiteFooter config={config} strings={strings} />
    </>
  );
}
