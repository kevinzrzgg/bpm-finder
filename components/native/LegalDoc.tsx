import type { PageContent, SiteConfig } from "../../lib/content";
import { uiStringsFor } from "../../lib/ui-strings";
import { SiteFooter, SiteHeader, TaskEventObserver } from "../site/SiteChrome";
import { CopyText } from "../copy/CopyText";
import { formatUpdated } from "../../lib/content";

// Shared document layout for the four legal pages. Each page is its own
// registered component; they are one kind of page (a policy document), so they
// share this one reading-column shell and differ only in their approved copy.
export function LegalDoc({ route, content, config }: { route: string; content: PageContent; config: SiteConfig }) {
  const strings = uiStringsFor(config.language ?? "en");
  const updated = config.routes.find((r) => r.path === route)?.lastModified;
  return (
    <>
      <SiteHeader config={config} path={route} strings={strings} />
      <TaskEventObserver />
      <main id="main">
        <div className="container-site">
          <div className="legal">
            <header className="legal-head">
              <h1>{content.h1}</h1>
              {content.heroText ? <p className="lede"><CopyText text={content.heroText} /></p> : null}
              {content.ctas.length > 0 ? (
                <p className="head-ctas">
                  {content.ctas.map((c) => (
                    <a key={c.href} className="link-quiet" href={c.href}>
                      {c.label}
                    </a>
                  ))}
                </p>
              ) : null}
            </header>
            {content.sections.map((s) => (
              <section key={s.id} id={s.id}>
                <h2>{s.title}</h2>
                <CopyText text={s.body} />
                {s.items?.length ? (
                  <div className="item-grid">
                    {s.items.map((item) => (
                      <div key={item.title}>
                        <h3>{item.title}</h3>
                        <CopyText text={item.body ?? ""} />
                      </div>
                    ))}
                  </div>
                ) : null}
              </section>
            ))}
          </div>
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
