import { formatUpdated, type PageContent, type PageSection, type SiteConfig } from "../../lib/content";
import { uiStringsFor } from "../../lib/ui-strings";
import { SiteFooter, SiteHeader, TaskEventObserver } from "../site/SiteChrome";
import { CopyText } from "../copy/CopyText";

type Props = { content: PageContent; config: SiteConfig };
type FaqEntry = { question: string; answer: string };

function ItemSection({ section }: { section: PageSection }) {
  const image = section.image;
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
      {image ? (
        <figure className="section-figure">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={image.src} alt={image.alt} width={1200} height={800} loading="lazy" />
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

// /pricing/: the plan sells nothing — this page states what free covers, why
// it can stay free and what happens if that ever changes. No tiers, no
// checkout: the plan's pricing contract carries no tiers and the site takes no
// payments, so the page renders the approved free-declaration copy.
export function PricingPage({ content, config }: Props) {
  const updated = config.routes.find((r) => r.path === "/pricing/")?.lastModified;
  const strings = uiStringsFor(config.language ?? "en");
  const faq = (content as unknown as { faq?: FaqEntry[] }).faq ?? [];
  return (
    <>
      <SiteHeader config={config} path="/pricing/" strings={strings} />
      <TaskEventObserver />
      <main id="main">
        <div className="container-site">
          <header className="page-head">
            <h1>{content.h1}</h1>
            {content.heroText ? <p className="lede"><CopyText text={content.heroText} /></p> : null}
            {content.ctas.length > 0 ? (
              <p className="head-ctas">
                {content.ctas.map((c) => (
                  <a key={c.href} className={c.primary ? "btn btn-primary" : "link-quiet"} href={c.href}>
                    {c.label}
                  </a>
                ))}
              </p>
            ) : null}
          </header>
          {content.sections.map((s) => (
            <ItemSection key={s.id} section={s} />
          ))}
          {faq.length ? <FaqBlock faq={faq} title={strings.pricingFaqTitle} /> : null}
          <p className="section-lede tap-hand-back">
            <CopyText text={strings.pricingHandBack} />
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
