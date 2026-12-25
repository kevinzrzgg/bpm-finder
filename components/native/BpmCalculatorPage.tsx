import { formatUpdated, type PageContent, type PageSection, type SiteConfig } from "../../lib/content";
import { uiStringsFor } from "../../lib/ui-strings";
import { SiteFooter, SiteHeader, TaskEventObserver } from "../site/SiteChrome";
import { CopyText } from "../copy/CopyText";
import { BpmCalculator } from "./tools/BpmCalculator";
import { CalcExamples } from "./tools/CalcExamples";

type Props = { content: PageContent; config: SiteConfig };
type FaqEntry = { question: string; answer: string };

function StepsSection({ section }: { section: PageSection }) {
  return (
    <section id={section.id} className="section">
      <h2>{section.title}</h2>
      {section.body ? <p className="section-lede"><CopyText text={section.body} /></p> : null}
      {section.steps?.length ? (
        <ol className="steps">
          {section.steps.map((st) => (
            <li key={st.title}>
              <strong>{st.title}</strong>
              {st.lead ? <p className="step-lead"><CopyText text={st.lead} /></p> : null}
              <p className="step-detail"><CopyText text={st.body} /></p>
            </li>
          ))}
        </ol>
      ) : null}
    </section>
  );
}

function TextSection({ section }: { section: PageSection }) {
  return (
    <section id={section.id} className="section">
      <h2>{section.title}</h2>
      {section.body ? <p className="section-lede"><CopyText text={section.body} /></p> : null}
      {section.table ? (
        <div className="ss-scroll">
          <table className="data-table fact-table">
            <caption className="visually-hidden">{section.table.caption}</caption>
            <thead>
              <tr>
                {section.table.columns.map((c) => (
                  <th key={c} scope="col">{c}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {section.table.rows.map((row) => (
                <tr key={row.cells[0] ?? undefined}>
                  {row.cells.map((cell, i) => (
                    <td key={i} data-label={section.table?.columns[i]}>{cell}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      {section.examples?.length ? <CalcExamples examples={section.examples} /> : null}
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

function FaqBlock({ faq, title }: { faq: FaqEntry[]; title: string }) {
  return (
    <section id="faq" className="section">
      <h2>{title}</h2>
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

// /bpm-calculator/: the tool first — two numbers in, the tempo out — with the
// approved copy (how to count, the worked examples, when to use it) below, and
// a hand-back to the calculator at the very end.
export function BpmCalculatorPage({ content, config }: Props) {
  const updated = config.routes.find((r) => r.path === "/bpm-calculator/")?.lastModified;
  const strings = uiStringsFor(config.language ?? "en");
  const faq = (content as unknown as { faq?: FaqEntry[] }).faq ?? [];
  return (
    <>
      <SiteHeader config={config} path="/bpm-calculator/" strings={strings} />
      <TaskEventObserver />
      <main id="main">
        <div className="container-site calculator-page">
          <header className="page-head calculator-head">
            <h1>{content.h1}</h1>
            {content.heroHint ? <p className="lede">{content.heroHint}</p> : null}
          </header>
          <div className="tool-card calculator-tool" id="calculator">
            <BpmCalculator strings={strings} />
          </div>
          {content.heroText ? <p className="lede"><CopyText text={content.heroText} /></p> : null}
          {content.sections.map((s) =>
            s.steps?.length ? (
              <StepsSection key={s.id} section={s} />
            ) : (
              <TextSection key={s.id} section={s} />
            ),
          )}
          {faq.length ? <FaqBlock faq={faq} title={strings.faqHeading} /> : null}
          <p className="section-lede tap-hand-back">
            <CopyText text={strings.calcHandBack} />
          </p>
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
