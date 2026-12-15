import { formatUpdated, type PageContent, type PageSection, type SiteConfig } from "../../lib/content";
import { uiStringsFor } from "../../lib/ui-strings";
import { SiteFooter, SiteHeader, TaskEventObserver } from "../site/SiteChrome";
import { CopyText } from "../copy/CopyText";
import { TempoCalculator } from "./tools/TempoCalculator";

type Props = { content: PageContent; config: SiteConfig };
type FaqEntry = { question: string; answer: string };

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

// /tempo-calculator/: the tool first — one BPM in, the beat, bar and delay
// times out — with the approved copy (the formula, the note values, the worked
// example, what the numbers are for) below, and the hand-back to the other
// direction (the BPM calculator) at the very end.
export function TempoCalculatorPage({ content, config }: Props) {
  const updated = config.routes.find((r) => r.path === "/tempo-calculator/")?.lastModified;
  const strings = uiStringsFor(config.language ?? "en");
  const faq = (content as unknown as { faq?: FaqEntry[] }).faq ?? [];
  return (
    <>
      <SiteHeader config={config} path="/tempo-calculator/" strings={strings} />
      <TaskEventObserver />
      <main id="main">
        <div className="container-site calculator-page">
          <header className="page-head calculator-head">
            <h1>{content.h1}</h1>
          </header>
          <div className="tool-card calculator-tool" id="tempo-calculator">
            <TempoCalculator />
          </div>
          {content.heroText ? <p className="lede"><CopyText text={content.heroText} /></p> : null}
          {content.sections.map((s) => (
            <TextSection key={s.id} section={s} />
          ))}
          {faq.length ? <FaqBlock faq={faq} title={strings.faqHeading} /> : null}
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
