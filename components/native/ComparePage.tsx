import type { PageContent, PageSection, SiteConfig } from "../../lib/content";
import { uiStringsFor } from "../../lib/ui-strings";
import { SiteFooter, SiteHeader, TaskEventObserver } from "../site/SiteChrome";
import { CopyText } from "../copy/CopyText";

type Props = { content: PageContent; config: SiteConfig };

type FaqEntry = { question: string; answer: string };

function ItemsSection({ section }: { section: PageSection }) {
  return (
    <section id={section.id} className="section">
      <h2>{section.title}</h2>
      {section.body ? <p className="section-lede"><CopyText text={section.body} /></p> : null}
      {section.items?.length ? (
        <div className="item-grid">
          {section.items.map((item) => (
            <div key={item.title}>
              <h3>{item.title}</h3>
              <p><CopyText text={item.body ?? ""} /></p>
            </div>
          ))}
        </div>
      ) : null}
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
          {section.table.rows.some((r) => r.sourceUrl) ? (
            <p className="table-checked">
              Tunebat figures read {section.table.rows.find((r) => r.observedAt)?.observedAt} on{" "}
              {[...new Set(section.table.rows.map((r) => r.sourceUrl).filter(Boolean))].map((u, i) => (
                <span key={u}>{i ? " and " : ""}<a href={String(u)} target="_blank" rel="noopener noreferrer">{new URL(String(u)).hostname + new URL(String(u)).pathname}</a></span>
              ))}.
            </p>
          ) : null}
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

// /bpm-finder-vs-tunebat/: a comparison page in the pricing page's family.
export function ComparePage({ content, config }: Props) {
  const strings = uiStringsFor(config.language ?? "en");
  const faq = ((content as unknown as { faq?: FaqEntry[] }).faq ?? []);
  const primary = content.ctas.find((c) => c.primary) ?? content.ctas[0];
  const rest = content.ctas.filter((c) => c !== primary);
  return (
    <>
      <SiteHeader config={config} path="/bpm-finder-vs-tunebat/" strings={strings} />
      <TaskEventObserver />
      <main id="main">
        <div className="container-site compare-page">
          <div className="page-head-row">
            <header className="page-head" style={{ paddingTop: 0 }}>
              <h1>{content.h1}</h1>
              {content.heroText ? <p className="lede"><CopyText text={content.heroText} /></p> : null}
            </header>
            <div className="head-actions">
              {primary ? <a className="btn btn-secondary" href={primary.href}>{primary.label}</a> : null}
              {rest.map((c) => (
                <a key={c.href} className="link-quiet" href={c.href}>{c.label}</a>
              ))}
              <a className="link-quiet" href="/pricing/">Pricing</a>
            </div>
          </div>
          {content.sections.map((s) => (
            s.id === "faq"
              ? <FaqSection key={s.id} section={s} faq={faq} />
              : <ItemsSection key={s.id} section={s} />
          ))}
        </div>
      </main>
      <SiteFooter config={config} strings={strings} />
    </>
  );
}
