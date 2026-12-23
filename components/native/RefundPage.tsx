import type { PageContent, PageSection, SiteConfig } from "../../lib/content";
import { uiStringsFor } from "../../lib/ui-strings";
import { SiteFooter, SiteHeader, TaskEventObserver } from "../site/SiteChrome";
import { CopyText } from "../copy/CopyText";

type Props = { content: PageContent; config: SiteConfig };

// Billing help: the visitor arrives with a money question ("can I get it
// back?"), so the answer path sits in the page head — the two actions they
// can take — and the sections answer in the order they ask. Item sections
// (cancel, refund cases) read as short cards; prose sections stay plain.
function ItemSection({ section }: { section: PageSection }) {
  return (
    <section id={section.id} className="section">
      <h2>{section.title}</h2>
      <p className="section-lede">{section.body ? <CopyText text={section.body} /> : null}</p>
      {section.items?.length ? (
        <div className="item-grid">
          {section.items.map((item) => (
            <div key={item.title} className="item-card">
              <h3>{item.title}</h3>
              <CopyText text={item.body ?? ""} />
            </div>
          ))}
        </div>
      ) : null}
    </section>
  );
}

export function RefundPage({ content, config }: Props) {
  const strings = uiStringsFor(config.language ?? "en");
  const primary = content.ctas.find((c) => c.primary) ?? content.ctas[0];
  const secondary = content.ctas.find((c) => c !== primary);
  return (
    <>
      <SiteHeader config={config} path="/refund/" strings={strings} />
      <TaskEventObserver />
      <main id="main">
        <div className="container-site">
          <div className="page-head-row">
            <header className="page-head" style={{ paddingTop: 0 }}>
              <h1>{content.h1}</h1>
              {content.heroText ? (
                <p className="lede">
                  <CopyText text={content.heroText} />
                </p>
              ) : null}
            </header>
            <div className="head-actions">
              {primary ? (
                <a className="btn btn-primary" href={primary.href}>
                  {primary.label}
                </a>
              ) : null}
              {secondary ? (
                <a className="link-quiet" href={secondary.href}>
                  {secondary.label}
                </a>
              ) : null}
            </div>
          </div>
          {content.sections.map((s) => (
            <ItemSection key={s.id} section={s} />
          ))}
        </div>
      </main>
      <SiteFooter config={config} strings={strings} />
    </>
  );
}
