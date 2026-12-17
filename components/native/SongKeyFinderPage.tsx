import { formatUpdated, type PageCta, type PageContent, type PageSection, type SiteConfig } from "../../lib/content";
import { uiStringsFor } from "../../lib/ui-strings";
import { SiteFooter, SiteHeader, TaskEventObserver } from "../site/SiteChrome";
import { CopyText } from "../copy/CopyText";
import { BpmAnalyzer } from "./tools/BpmAnalyzer";

type Props = { content: PageContent; config: SiteConfig };

function StepsSection({ section }: { section: PageSection }) {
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
    </section>
  );
}

// The Camelot wheel as a fact chart: plain cells only — the rows' evidence
// metadata (status chips) stays in the content file, not on the page.
function CamelotSection({ section }: { section: PageSection }) {
  const table = section.table;
  if (!table) return null;
  return (
    <section id={section.id} className="section">
      <h2>{section.title}</h2>
      {/* The lede leads above the chart: inside .split it sat beside the wide
          table column and left most of that column empty. */}
      {section.body ? <p className="section-lede"><CopyText text={section.body} /></p> : null}
      <div className="ss-scroll">
          <table className="data-table camelot-table fact-table">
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
      {table.lastCheckedAt ? (
        <p className="table-checked">
          Chart checked <time dateTime={table.lastCheckedAt}>{formatUpdated(table.lastCheckedAt)}</time>.
        </p>
      ) : null}
    </section>
  );
}

// TextSection carries prose, a supporting fact table (in the layout kit's
// scroll wrapper) and item cards — whichever shape the section's copy takes.
function TextSection({ section }: { section: PageSection }) {
  const table = section.table;
  return (
    <section id={section.id} className="section">
      <h2>{section.title}</h2>
      {section.body ? <p className="section-lede"><CopyText text={section.body} /></p> : null}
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
                    <td key={i} data-label={table.columns[i]}><CopyText text={cell} /></td>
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

function FaqSection({ section, faq }: { section: PageSection; faq: { question: string; answer: string }[] }) {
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
      <p className="section-lede tap-hand-back">
        <CopyText text={"Want the answer for your own track? Drop a file on the [key analyzer](#key-tool) at the top of this page, or [tap out the tempo](/tap-tempo/) first and read the key here."} />
      </p>
    </section>
  );
}

// /song-key-finder/: the analyzer with the key readout leading (variant="key").
// The copy says "drop an audio file on this page", so the tool sits between
// the h1 and the lede, exactly as on the tap-tempo page.
export function SongKeyFinderPage({ content, config }: Props) {
  const updated = config.routes.find((r) => r.path === "/song-key-finder/")?.lastModified;
  const strings = uiStringsFor(config.language ?? "en");
  const faq = (content as unknown as { faq?: { question: string; answer: string }[] }).faq ?? [];
  const ctas = content.ctas ?? [];
  return (
    <>
      <SiteHeader config={config} path="/song-key-finder/" strings={strings} />
      <TaskEventObserver />
      <main id="main">
        <div className="container-site song-key-page">
          <header className="page-head song-key-head">
            <h1>{content.h1}</h1>
          </header>
          <div id="key-tool" className="tool-card song-key-tool">
            <BpmAnalyzer
              strings={strings}
              variant="key"
              heading={<h2 className="tool-h1">{strings.cardLabelKey}</h2>}
            />
          </div>
          {content.heroText ? <p className="lede"><CopyText text={content.heroText} /></p> : null}
          {ctas.length > 0 ? (
            <div className="cta-row">
              {ctas.map((c: PageCta) => (
                <a key={c.href} className="link-quiet" href={c.href}>
                  {c.label}
                </a>
              ))}
            </div>
          ) : null}
          {content.sections.map((s) =>
            s.id === "how-it-works" ? (
              <StepsSection key={s.id} section={s} />
            ) : s.id === "camelot-chart" ? (
              <CamelotSection key={s.id} section={s} />
            ) : s.id === "faq" ? (
              <FaqSection key={s.id} section={s} faq={faq} />
            ) : (
              <TextSection key={s.id} section={s} />
            ),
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
