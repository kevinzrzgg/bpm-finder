import { formatUpdated, type PageContent, type PageSection, type SiteConfig } from "../../lib/content";
import { uiStringsFor } from "../../lib/ui-strings";
import { SiteFooter, SiteHeader, TaskEventObserver } from "../site/SiteChrome";
import { CopyText } from "../copy/CopyText";

type Props = { content: PageContent; config: SiteConfig };

type FaqEntry = { question: string; answer: string };
type SectionImage = { src: string; alt: string; credit: string; sourceUrl: string };

// The drawing gives the metronome way a column-width photo with a credit:
// the page's one image, next to the verification step it proves.
const SECTION_IMAGES: Record<string, SectionImage> = {
  "way-metronome": {
    src: "/images/what-is-bpm-metronome.png",
    alt: "A red mechanical metronome, pendulum mid-swing, tempo scale labeled from Largo to Prestissimo",
    credit: "Photo via Pexels",
    sourceUrl: "https://www.pexels.com/search/metronome/",
  },
};

function GuideSection({ section }: { section: PageSection }) {
  const image = SECTION_IMAGES[section.id];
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
      {image ? (
        <figure className="section-figure">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={image.src} alt={image.alt} width={1500} height={1300} loading="lazy" />
          <figcaption>
            <a href={image.sourceUrl} target="_blank" rel="noopener noreferrer">
              {image.credit}
            </a>
          </figcaption>
        </figure>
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

// /how-to-find-the-bpm-of-a-song/: a guide in the content family — head action
// first, sections in the copy's order, FAQ, and one action back to the tool.
export function GuidePage({ content, config }: Props) {
  const updated = config.routes.find((r) => r.path === "/how-to-find-the-bpm-of-a-song/")?.lastModified
    ?? content.dateModified;
  const strings = uiStringsFor(config.language ?? "en");
  const faq = ((content as unknown as { faq?: FaqEntry[] }).faq ?? []);
  const primary = content.ctas.find((c) => c.primary) ?? content.ctas[0];
  const rest = content.ctas.filter((c) => c !== primary);
  return (
    <>
      <SiteHeader config={config} path="/how-to-find-the-bpm-of-a-song/" strings={strings} />
      <TaskEventObserver />
      <main id="main">
        <div className="container-site guide-page">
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
            <GuideSection key={s.id} section={s} />
          ))}
          <FaqList faq={faq} />
          {primary ? (
            <p className="hand-back">
              <a className="link-quiet" href={primary.href}>{primary.label}</a>
            </p>
          ) : null}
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
