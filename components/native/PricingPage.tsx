import type { PageContent, PageSection, SiteConfig } from "../../lib/content";
import { uiStringsFor, type UiStrings } from "../../lib/ui-strings";
import { SiteFooter, SiteHeader, TaskEventObserver } from "../site/SiteChrome";
import { CopyText } from "../copy/CopyText";
import { PricingExtras } from "./PricingExtras";
import { BillingToggle } from "./BillingToggle";
import { PlanBuy, FreeNowNote } from "./PlanBuy";
import { RecoveryOffer } from "./RecoveryOffer";
import { RefundLine, RefundLineLifetime, WeeklyResults } from "./RefundNote";

type Props = { content: PageContent; config: SiteConfig };

function cellText(value: unknown): string {
  if (typeof value === "string") return value;
  if (value && typeof value === "object") {
    const o = value as { text?: string; label?: string };
    return o.text ?? o.label ?? "";
  }
  return String(value ?? "");
}

function formatDate(iso: string): string {
  try {
    return new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", {
      day: "numeric",
      month: "short",
      year: "numeric",
      timeZone: "UTC",
    });
  } catch {
    return iso;
  }
}

function PlansSection({ section, strings, analyzeCta, salesAllowed }: { section: PageSection; strings: UiStrings; analyzeCta?: { label: string; href: string }; salesAllowed: boolean }) {
  const items = section.items ?? [];
  const free = items[0];
  const pro = items[1];
  const lifetime = items[2];
  return (
    <section id={section.id} className="section">
      <h2>{section.title}</h2>
      <p className="section-lede">{section.body ? <CopyText text={section.body} /> : null}</p>
      <FreeNowNote salesAllowed={salesAllowed} text="Paid plans are coming soon. Everything on the Free plan — the BPM and key analyzer, the batch table and CSV export — is free to use now, no account needed." />
      <RecoveryOffer strings={strings} path="/pricing/" />
      <BillingToggle strings={strings}>
        <div className="plans-grid">
          {free ? (
            <article className="plan-card">
              <h3>{free.title}</h3>
              <div className="price">
                <span className="amount">$0</span>
                <span className="per">{strings.planNoteFree}</span>
              </div>
              <ul className="plan-specs">
                {planSpecLines(free.body).map((line) => (
                  <li key={line}><CopyText text={line} /></li>
                ))}
              </ul>
              {analyzeCta ? (
                <div className="plan-cta">
                  <a className="link-quiet" href={analyzeCta.href}>{analyzeCta.label}</a>
                </div>
              ) : null}
            </article>
          ) : null}
          {pro ? (
            <article className="plan-card plan-featured">
              <h3>{pro.title}</h3>
              <div className="price only-monthly">
                <span className="amount">$1</span>
                <span className="per">first month</span>
              </div>
              <p className="price-note only-monthly"><s>$9</s> {strings.planNoteMonthly}</p>
              <div className="price only-annual">
                <span className="amount">$7.50</span>
                <span className="per">/mo</span>
                <span className="save-badge">{strings.planSaveBadge}</span>
              </div>
              <p className="price-note only-annual">{strings.planNoteAnnual}</p>
              <ul className="plan-specs">
                {planSpecLines(pro.body).map((line) => (
                  <li key={line}><CopyText text={line} /></li>
                ))}
              </ul>
              <div className="plan-cta">
                <PlanBuy comingSoon="Coming soon" salesAllowed={salesAllowed} links={[{ plan: "pro", label: "Get Pro — $1 first month", className: "btn btn-primary only-monthly" }, { plan: "pro-annual", label: "Get Pro — $90/year", className: "btn btn-primary only-annual" }]} />
                <RefundLine />
              </div>
            </article>
          ) : null}
          {lifetime ? (
            <article className="plan-card">
              <h3>{lifetime.title}</h3>
              <div className="price">
                <span className="amount">$99</span>
                <span className="per">once</span>
              </div>
              <p className="price-note">{strings.planNoteLifetime}</p>
              <ul className="plan-specs">
                {planSpecLines(lifetime.body).map((line) => (
                  <li key={line}><CopyText text={line} /></li>
                ))}
              </ul>
<div className="plan-cta">
                <PlanBuy comingSoon="Coming soon" salesAllowed={salesAllowed} links={[{ plan: "pro-lifetime", label: "Get Pro Lifetime — $99" }]} />
                <p className="refund-line"><RefundLineLifetime /></p>
              </div>
            </article>
          ) : null}
        </div>
      </BillingToggle>
      {salesAllowed ? (
        <p className="guest-recover">
          {strings.guestRecover}{" "}
          <a href="/api/auth/google/start?returnTo=/pricing/" data-shipsite-google-login rel="nofollow">{strings.signInGoogle}</a>
        </p>
      ) : null}
      <WeeklyResults />
      <PricingExtras strings={strings} salesAllowed={salesAllowed} />
      <figure className="photo-band">
        <img
          src="/images/account-library.png"
          alt="Rows of vinyl record sleeves lined up on wooden shelves, spines facing out"
          loading="lazy"
        />
        <figcaption>
          A crate you can search: Pro keeps every analysed track — file name, BPM, octave, key and Camelot code —
          in one synced library, and fixes a whole batch's octave at once.
        </figcaption>
      </figure>
    </section>
  );
}

function ComparisonSection({ section, strings }: { section: PageSection; strings: UiStrings }) {
  const table = section.table as unknown as { caption?: string; columns?: string[]; rows?: (string[] | { cells?: string[] })[]; lastCheckedAt?: string } | undefined;
  const checked = table?.lastCheckedAt ?? (section as unknown as { lastCheckedAt?: string }).lastCheckedAt;
  const columns = table?.columns ?? [];
  const cellsOf = (row: string[] | { cells?: string[] }): string[] => (Array.isArray(row) ? row : (row.cells ?? []));
  const rows = (table?.rows ?? []).map(cellsOf);
  return (
    <section id={section.id} className="section">
      <h2>{section.title}</h2>
      {section.body ? <p className="section-lede"><CopyText text={section.body} /></p> : null}
      {rows.length > 0 ? (
        <div className="cmp-wrap">
          <table className="data-table">
            {table?.caption ? <caption className="visually-hidden">{table.caption}</caption> : null}
            <thead>
              <tr>
                {columns.map((c) => (
                  <th key={c} scope="col">{cellText(c)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, i) => (
                <tr key={i}>
                  {row.map((cell, j) =>
                    j === 0 ? (
                      <th key={j} scope="row">{cellText(cell)}</th>
                    ) : (
                      <td key={j} data-plan={cellText(columns[j])}>{cellText(cell)}</td>
                    ),
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      {checked ? (
        <p className="table-checked">
          {`${strings.checkedPrefix} `}
          <time dateTime={checked}>{formatDate(checked)}</time>
        </p>
      ) : null}
    </section>
  );
}

function FaqSection({ section }: { section: PageSection }) {
  const faq = (section as unknown as { faq?: { question: string; answer: string }[] }).faq ?? [];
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

function renderSection(section: PageSection, strings: UiStrings, analyzeCta: { label: string; href: string } | undefined, salesAllowed: boolean, siteFaq?: { question: string; answer: string }[]) {
  if (section.id === "faq" && siteFaq?.length) return <FaqSection key={section.id} section={{ ...section, faq: siteFaq } as unknown as PageSection} />;
  if (section.id === "plans") return <PlansSection key={section.id} section={section} strings={strings} analyzeCta={analyzeCta} salesAllowed={salesAllowed} />;
  if (section.table) return <ComparisonSection key={section.id} section={section} strings={strings} />;
  if ((section as unknown as { faq?: unknown }).faq) return <FaqSection key={section.id} section={section} />;
  return (
    <section key={section.id} id={section.id} className="section">
      <h2>{section.title}</h2>
      {section.body ? <p className="section-lede"><CopyText text={section.body} /></p> : null}
    </section>
  );
}

function planSpecLines(body: string): string[] {
  const parts = body.split(/(?<=[.!?])\s+(?=[A-Z$0-9])/).map((s) => s.trim()).filter(Boolean);
  const out: string[] = [];
  for (const part of parts) {
    const last = out[out.length - 1];
    if (part.length < 10 && last) out[out.length - 1] = last + " " + part;
    else if (last && last.length < 10) out[out.length - 1] = last + " " + part;
    else out.push(part);
  }
  return out;
}

export function PricingPage({ content, config }: Props) {
  const strings = uiStringsFor(config.language ?? "en");
  const analyzeCta = content.ctas.find((c) => c.href === "/" || c.href.startsWith("/#"));
  return (
    <>
      <SiteHeader config={config} path="/pricing/" strings={strings} />
      <TaskEventObserver />
      <main id="main">
        <div className="container-site pricing-page">
          <div className="page-head-row">
            <header className="page-head" style={{ paddingTop: 0 }}>
              <h1>{content.h1}</h1>
              {content.heroText ? <p className="lede"><CopyText text={content.heroText} /></p> : null}
            </header>
            <div className="head-actions">
              {analyzeCta ? (
                <a className="btn btn-secondary" href={analyzeCta.href}>{analyzeCta.label}</a>
              ) : null}
              <a className="link-quiet" href="/tap-tempo/">Tap tempo calculator</a>
              <a className="link-quiet" href="/bpm-finder-vs-tunebat/">BPM Finder vs Tunebat</a>
            </div>
          </div>
          {content.sections.map((s) => renderSection(s, strings, analyzeCta, config.publicSalesAllowed !== false, content.faq))}
        </div>
      </main>
      <SiteFooter config={config} strings={strings} />
    </>
  );
}
