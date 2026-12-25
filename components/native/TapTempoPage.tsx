import { formatUpdated, type PageContent, type PageSection, type SiteConfig } from "../../lib/content";
import { uiStringsFor } from "../../lib/ui-strings";
import { SiteFooter, SiteHeader, TaskEventObserver } from "../site/SiteChrome";
import { CopyText } from "../copy/CopyText";
import { TapTempo } from "./tools/TapTempo";

type Props = { content: PageContent; config: SiteConfig };

// One renderer for the guide's own section shapes: prose, scanned steps, a
// fact table in the layout kit's scroll wrapper, and item cards — the same
// family the other guide pages draw from.
function SectionBlock({ section }: { section: PageSection }) {
  const table = section.table;
  return (
    <section id={section.id} className="section">
      <h2>{section.title}</h2>
      {section.body ? <p className="section-lede"><CopyText text={section.body} /></p> : null}
      {section.steps?.length ? (
        <ol className="steps">
          {section.steps.map((step) => (
            <li key={step.title} id={step.anchor}>
              <strong>{step.title}</strong>
              {step.lead ? <p className="step-lead"><CopyText text={step.lead} /></p> : null}
              <p className="step-detail"><CopyText text={step.body} /></p>
            </li>
          ))}
        </ol>
      ) : null}
      {table ? (
        <div className="ss-scroll">
          <table className="data-table fact-table">
            <caption className="visually-hidden">{table.caption}</caption>
            <thead>
              <tr>
                {table.columns.map((c) => (
                  <th key={c} scope="col">{c}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {table.rows.map((row) => (
                <tr key={row.cells[0] ?? undefined}>
                  {row.cells.map((cell, i) => (
                    <td key={i} data-label={table.columns[i]}>{cell}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      {section.items?.length ? (
        <div className="item-grid">
          {section.items.map((item) => (
            <div key={item.title} id={item.anchor}>
              <h3>{item.title}</h3>
              <CopyText text={item.body ?? ""} />
            </div>
          ))}
        </div>
      ) : null}
    </section>
  );
}

function FaqSection({ section, faq }: { section: PageSection; faq: { question: string; answer: string }[] }) {
  return (
    <section id={section.id} className="section">
      <h2>{section.title}</h2>
      <div className="faq-list">
        {faq.map((entry) => (
          <details key={entry.question} className="faq-item">
            <summary>{entry.question}</summary>
            <div className="faq-answer"><CopyText text={entry.answer} /></div>
          </details>
        ))}
      </div>
      <p className="section-lede tap-hand-back">
        <CopyText text={"Ready to find a tempo? [Tap it out on the pad](#tap-pad) at the top of this page, or [analyze a file instead](/) with the BPM Finder."} />
      </p>
    </section>
  );
}

// /tap-tempo/: the site's existing tap pad given its own page — extended into
// the full tempo-finder guide (upload route, readings and error, half/double
// judgement), while the tap pad stays between the h1 and the lede.
export function TapTempoPage({ content, config }: Props) {
  const updated = config.routes.find((r) => r.path === "/tap-tempo/")?.lastModified;
  const strings = uiStringsFor(config.language ?? "en");
  const faq = (content as unknown as { faq?: { question: string; answer: string }[] }).faq ?? [];
  const ctas = content.ctas ?? [];
  return (
    <>
      <SiteHeader config={config} path="/tap-tempo/" strings={strings} />
      <TaskEventObserver />
      <main id="main">
        <div className="container-site tap-tempo-page">
          <header className="page-head tap-tempo-head">
            <h1>{content.h1}</h1>
          </header>
          <div className="tool-card tap-tempo-tool">
            <TapTempo strings={strings} pageKeys />
          </div>
          {ctas.length > 0 ? (
            <div className="cta-row">
              {ctas.map((c) => (
                <a key={c.href} className="link-quiet" href={c.href}>
                  {c.label}
                </a>
              ))}
            </div>
          ) : null}
          {content.heroText ? <p className="lede" id={content.ledeAnchor}><CopyText text={content.heroText} /></p> : null}
          {content.sections.map((s) =>
            s.id === "faq" ? <FaqSection key={s.id} section={s} faq={faq} /> : <SectionBlock key={s.id} section={s} />,
          )}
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
