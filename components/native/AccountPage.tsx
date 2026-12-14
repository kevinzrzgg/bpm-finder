import { formatUpdated, type PageContent, type PageSection, type SiteConfig } from "../../lib/content";
import { uiStringsFor } from "../../lib/ui-strings";
import { SiteFooter, SiteHeader, TaskEventObserver } from "../site/SiteChrome";
import { CopyText } from "../copy/CopyText";

type Props = { content: PageContent; config: SiteConfig };

function TextSection({ section }: { section: PageSection }) {
  return (
    <section id={section.id} className="section">
      <h2>{section.title}</h2>
      {section.body ? <p className="section-lede"><CopyText text={section.body} /></p> : null}
      {section.items?.length ? (
        <div className="item-grid">
          {section.items.map((item) => (
            <div key={item.title}>
              <h3>{item.title}</h3>
              <CopyText text={item.body ?? ""} />
            </div>
          ))}
        </div>
      ) : null}
    </section>
  );
}

// /account/: the plan has no accounts — analysis runs on the visitor's device
// and nothing is stored server-side. This page states what that means (nothing
// to sign in to, settings that live in the browser) instead of rendering a
// login screen.
export function AccountPage({ content, config }: Props) {
  const updated = config.routes.find((r) => r.path === "/account/")?.lastModified;
  const strings = uiStringsFor(config.language ?? "en");
  return (
    <>
      <SiteHeader config={config} path="/account/" strings={strings} />
      <TaskEventObserver />
      <main id="main">
        <div className="container-site">
          <header className="page-head">
            <h1>{content.h1}</h1>
            {content.heroText ? <p className="lede"><CopyText text={content.heroText} /></p> : null}
            {content.ctas.length > 0 ? (
              <p className="head-ctas">
                {content.ctas.map((c) => (
                  <a key={c.href} className={c.primary ? "btn btn-primary" : "link-quiet"} href={c.href}>
                    {c.label}
                  </a>
                ))}
              </p>
            ) : null}
          </header>
          {content.sections.map((s) => (
            <TextSection key={s.id} section={s} />
          ))}
        </div>
        {updated ? (
          <p className="page-updated">
            <time dateTime={updated}>{formatUpdated(updated)}</time>
          </p>
        ) : null}
      </main>
      <SiteFooter config={config} strings={strings} />
    </>
  );
}
