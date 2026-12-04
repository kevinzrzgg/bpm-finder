import { formatUpdated, type PageContent, type PageSection, type SiteConfig } from "../../lib/content";
import { uiStringsFor } from "../../lib/ui-strings";
import { SiteFooter, SiteHeader, TaskEventObserver } from "../site/SiteChrome";
import { CopyText } from "../copy/CopyText";
import { TapTempo } from "./tools/TapTempo";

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
        <CopyText text={"Ready to tap? Use the [tap pad](#tap-pad) at the top of this page, or [analyze a file instead](/) with the BPM Finder."} />
      </p>
    </section>
  );
}

// /tap-tempo/: the site's existing tap pad given its own page. The copy says
// "the pad above", so the tool sits between the h1 and the lede.
export function TapTempoPage({ content, config }: Props) {
  const updated = config.routes.find((r) => r.path === "/tap-tempo/")?.lastModified;
  const strings = uiStringsFor(config.language ?? "en");
  const faq = (content as unknown as { faq?: { question: string; answer: string }[] }).faq ?? [];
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
          {content.heroText ? <p className="lede"><CopyText text={content.heroText} /></p> : null}
          {content.sections.map((s) =>
            s.id === "faq" ? <FaqSection key={s.id} section={s} faq={faq} /> : <TextSection key={s.id} section={s} />,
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
