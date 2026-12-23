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
      {section.steps?.length ? (
        <ol className="steps">
          {section.steps.map((step) => (
            <li key={step.title}>
              <strong>{step.title}</strong>
              <p><CopyText text={step.body} /></p>
            </li>
          ))}
        </ol>
      ) : null}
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
      {section.image ? (
        <figure className="section-figure">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={section.image.src} alt={section.image.alt} width={1200} height={800} loading="lazy" />
          <figcaption>
            <a href={section.image.sourceUrl} target="_blank" rel="noopener noreferrer">
              {section.image.credit}
            </a>
          </figcaption>
        </figure>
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
              Tunebat cells checked <time dateTime={String((section.table as unknown as { lastCheckedAt?: string }).lastCheckedAt ?? "")}>{String((section.table as unknown as { lastCheckedAt?: string }).lastCheckedAt ?? "")}</time> against{" "}
              {[...new Set(section.table.rows.map((r) => r.sourceUrl).filter(Boolean))].map((u, i) => (
                <span key={u}>{i ? " and " : ""}<a href={String(u)} target="_blank" rel="noopener noreferrer">{new URL(String(u)).hostname}</a></span>
              ))}.
            </p>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

function FaqList({ faq }: { faq: FaqEntry[] }) {
  return (
    <section id="faq" className="section">
      <h2>Frequently asked questions</h2>
      <dl className="faq-dl">
        {faq.map((entry) => (
          <div key={entry.question} className="faq-pair">
            <dt>{entry.question}</dt>
            <dd><CopyText text={entry.answer} /></dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

// /bpm-finder-vs-tunebat/: a comparison page in the content family — head
// actions first, side-by-side table, both tools' sections with their photos,
// FAQ, and one action back to the tool.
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
            </div>
          </div>
          {content.sections.map((s) => (
            <ItemsSection key={s.id} section={s} />
          ))}
          <FaqList faq={faq} />
          {primary ? (
            <p className="hand-back">
              <a className="link-quiet" href={primary.href}>{primary.label}</a>
            </p>
          ) : null}
        </div>
      </main>
      <SiteFooter config={config} strings={strings} />
    </>
  );
}
