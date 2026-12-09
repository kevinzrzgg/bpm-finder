import type { PageContent, PageSection, SiteConfig } from "../../lib/content";
import { uiStringsFor } from "../../lib/ui-strings";
import { SiteFooter, SiteHeader, TaskEventObserver } from "../site/SiteChrome";
import { CopyText } from "../copy/CopyText";
import { formatUpdated } from "../../lib/content";

type Props = { content: PageContent; config: SiteConfig; route: { path: string } };

type FaqEntry = { question: string; answer: string };

const LAST_UPDATED = "Last updated";

function GuideSection({ section }: { section: PageSection }) {
  const asideItems = section.aside && section.items?.length ? section.items : null;
  const itemsList = section.items?.length ? (
    <div className="item-grid">
      {section.items.map((item) => (
        <div key={item.title}>
          <h3>{item.title}</h3>
          <p><CopyText text={item.body ?? ""} /></p>
        </div>
      ))}
    </div>
  ) : null;
  return (
    <section id={section.id} className="section">
      <h2>{section.title}</h2>
      {asideItems ? (
        <div className="guide-split">
          <div className="guide-split-main">
            {section.body ? <p className="section-lede"><CopyText text={section.body} /></p> : null}
          </div>
          <aside className="guide-aside">
            {asideItems.map((item) => (
              <div key={item.title}>
                <h3>{item.title}</h3>
                <p><CopyText text={item.body ?? ""} /></p>
              </div>
            ))}
          </aside>
        </div>
      ) : (
        <>
          {section.body ? <p className="section-lede"><CopyText text={section.body} /></p> : null}
          {itemsList}
        </>
      )}
      {section.table?.rows?.length ? (
        <div className="cmp-wrap">
          <table className="data-table">
            {section.table.caption ? <caption className="visually-hidden">{section.table.caption}</caption> : null}
            <thead><tr>{section.table.columns.filter((c) => c !== "Row").map((c) => <th key={c} scope="col">{c}</th>)}</tr></thead>
            <tbody>
              {section.table.rows.map((row) => (
                <tr key={row.cells[0]}>
                  {row.cells.map((cell, j) => j === 0 ? <th key={j} scope="row">{cell}</th> : <td key={j}>{cell}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </section>
  );
}

function FaqSection({ section, faq }: { section: PageSection; faq: FaqEntry[] }) {
  return (
    <section id={section.id} className="section">
      <h2>{section.title}</h2>
      {section.body ? <p className="section-lede"><CopyText text={section.body} /></p> : null}
      <div className="faq-list">
        {faq.map((entry) => (
          <details key={entry.question} className="faq-item">
            <summary>{entry.question}</summary>
            <div className="faq-answer"><CopyText text={entry.answer} /></div>
          </details>
        ))}
      </div>
    </section>
  );
}

// /bpm-key-finder/: a guide page in the comparison page's family (same header,
// footer, type, palette and section components). Words come from content.
export function GuidePage({ content, config, route }: Props) {
  const path = route.path;
  const updated = config.routes.find((r) => r.path === path)?.lastModified;
  const strings = uiStringsFor(config.language ?? "en");
  const faq = ((content as unknown as { faq?: FaqEntry[] }).faq ?? []);
  const primary = content.ctas.find((c) => c.primary) ?? content.ctas[0];
  const rest = content.ctas.filter((c) => c !== primary);
  return (
    <>
      <SiteHeader config={config} path={path} strings={strings} />
      <TaskEventObserver />
      <main id="main">
        <div className="container-site compare-page">
          <div className="page-head-row">
            <header className="page-head" style={{ paddingTop: 0 }}>
              <h1>{content.h1}</h1>
              {content.heroText ? <p className="lede"><CopyText text={content.heroText} /></p> : null}
              {updated ? <p className="page-updated"><time dateTime={updated}>{LAST_UPDATED} {formatUpdated(updated).replace(/^Updated /, "")}</time></p> : null}
            </header>
            <div className="head-actions">
              {primary ? <a className="btn btn-secondary" href={primary.href}>{primary.label}</a> : null}
              {rest.map((c) => (
                <a key={c.href} className="link-quiet" href={c.href}>{c.label}</a>
              ))}
            </div>
          </div>
          {content.sections.map((s) => (
            s.id === "faq"
              ? <FaqSection key={s.id} section={s} faq={faq} />
              : <GuideSection key={s.id} section={s} />
          ))}
        </div>
      </main>
      <SiteFooter config={config} strings={strings} />
    </>
  );
}
