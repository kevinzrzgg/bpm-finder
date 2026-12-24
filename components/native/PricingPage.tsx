import type { PageContent, PageSection, SiteConfig } from "../../lib/content";
import type { ReactNode } from "react";
import { uiStringsFor, type UiStrings } from "../../lib/ui-strings";
import { SiteFooter, SiteHeader, TaskEventObserver } from "../site/SiteChrome";
import { CopyText } from "../copy/CopyText";
import { PricingExtras } from "./PricingExtras";
import { PlanBilling } from "./BillingToggle";
import { PlanBuy } from "./PlanBuy";
import { RecoveryOffer } from "./RecoveryOffer";
import { RefundLine, WeeklyResults } from "./RefundNote";
import { RestorePurchase } from "./RestorePurchase";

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

// A plan item's selling points: the copy's first sentence is the price itself,
// which the card shows in the big price block, so it is not repeated as a line.
function specLines(body: string): string[] {
  const sentences = body.split(/(?<=[.!?])\s+(?=[A-Z$0-9])/).map((s) => s.trim()).filter(Boolean);
  const rest = sentences.length > 1 && sentences[0].startsWith("$") ? sentences.slice(1) : sentences;
  const out: string[] = [];
  for (const part of rest) {
    const last = out[out.length - 1];
    if (part.length < 10 && last) out[out.length - 1] = `${last} ${part}`;
    else if (last && last.length < 10) out[out.length - 1] = `${last} ${part}`;
    else out.push(part);
  }
  return out;
}

function PlanSpecs({ body }: { body: string }) {
  return (
    <ul className="plan-specs">
      {specLines(body).map((line) => (
        <li key={line}>
          <CopyText text={line} />
        </li>
      ))}
    </ul>
  );
}

function PlansSection({
  section,
  strings,
  analyzeCta,
  salesAllowed,
}: {
  section: PageSection;
  strings: UiStrings;
  analyzeCta?: { label: string; href: string };
  salesAllowed: boolean;
}) {
  const items = section.items ?? [];
  const byTitle = (t: string) => items.find((i) => i.title === t);
  const free = byTitle("Free");
  const pro = byTitle("Pro");
  const studio = byTitle("Studio");
  const proYearly = byTitle("Pro yearly");
  const studioYearly = byTitle("Studio yearly");
  const pack = byTitle("Credit Pack");
  const buy = (links: { plan: string; label: string; className?: string }[]) => (
    <PlanBuy salesAllowed={salesAllowed} comingSoon="Coming soon" links={links} />
  );
  return (
    <section id={section.id} className="section">
      <h2>{section.title}</h2>
      <p className="section-lede">{section.body ? <CopyText text={section.body} /> : null}</p>
      <RecoveryOffer strings={strings} path="/pricing/" />
      <div className="plans-grid">
          {free ? (
            <article className="plan-card">
              <h3>{free.title}</h3>
              <div className="price">
                <span className="amount">$0</span>
                <span className="per">{strings.planNoteFree}</span>
              </div>
              <PlanSpecs body={free.body} />
              <div className="plan-cta">
                <a className="link-quiet" href={analyzeCta?.href ?? "/"}>
                  {analyzeCta?.label ?? strings.freePlanCta}
                </a>
              </div>
            </article>
          ) : null}
          {pro ? (
            <article className="plan-card plan-featured">
              <PlanBilling
                strings={strings}
                options={[
                  {
                    product: "pro",
                    period: "month",
                    name: "Pro monthly",
                    analyses: "500 cloud analyses every month",
                    price: "$2 first month, then $7.50 / month",
                    perAnalysis: "$0.015 per analysis",
                  },
                  {
                    product: "pro-annual",
                    period: "year",
                    name: "Pro yearly",
                    analyses: "500 cloud analyses every month",
                    price: "$90 / year",
                    perAnalysis: "$0.015 per analysis",
                    note: "Equals $7.50 / month, billed $90 yearly",
                  },
                ]}
              >
              <h3>{pro.title}</h3>
              <div className="price only-monthly">
                <span className="amount">$2</span>
                <s className="price-was">$7.50</s>
                <span className="per">for the first month</span>
                <span className="plan-badge">First-month offer</span>
                <span className="price-note">Then renews at $7.50 / month</span>
              </div>
              <div className="price only-annual">
                <span className="amount">$90</span>
                <span className="per">/ year</span>
                <span className="price-note">Equals $7.50 / month, billed $90 yearly</span>
              </div>
              <div className="only-monthly"><PlanSpecs body={pro.body} /></div>
              <div className="only-annual">{proYearly ? <PlanSpecs body={proYearly.body} /> : null}</div>
              <div className="plan-cta">
                {buy([
                  { plan: "pro", label: "Get Pro — $2 first month", className: "btn btn-primary only-monthly" },
                  { plan: "pro-annual", label: "Get Pro — $90/year", className: "btn btn-primary only-annual" },
                ])}
                <p className="plan-save only-monthly">Save $5.50 on your first month.</p>
                <RefundLine planName="Pro" />
              </div>
              </PlanBilling>
            </article>
          ) : null}
          {studio ? (
            <article className="plan-card">
              <PlanBilling
                strings={strings}
                options={[
                  {
                    product: "studio",
                    period: "month",
                    name: "Studio monthly",
                    analyses: "2,500 cloud analyses every month",
                    price: "$19 / month",
                    perAnalysis: "$0.0076 per analysis",
                  },
                  {
                    product: "studio-annual",
                    period: "year",
                    name: "Studio yearly",
                    analyses: "2,500 cloud analyses every month",
                    price: "$190 / year",
                    perAnalysis: "$0.0063 per analysis",
                    note: "Equals $15.83 / month — saves $38 a year vs the regular $19 monthly price",
                  },
                ]}
              >
              <h3>{studio.title}</h3>
              <div className="price only-monthly">
                <span className="amount">$19</span>
                <span className="per">/ month</span>
              </div>
              <div className="price only-annual">
                <span className="amount">$190</span>
                <span className="per">/ year</span>
                <span className="price-note">Equals $15.83 / month — saves $38 a year vs the regular $19 monthly price</span>
              </div>
              <div className="only-monthly"><PlanSpecs body={studio.body} /></div>
              <div className="only-annual">{studioYearly ? <PlanSpecs body={studioYearly.body} /> : null}</div>
              <div className="plan-cta">
                {buy([
                  { plan: "studio", label: "Get Studio — $19/month", className: "btn btn-secondary only-monthly" },
                  { plan: "studio-annual", label: "Get Studio — $190/year", className: "btn btn-secondary only-annual" },
                ])}
                <RefundLine planName="Studio" />
              </div>
              </PlanBilling>
            </article>
          ) : null}
          {pack ? (
            <article className="plan-card">
              <h3>{pack.title}</h3>
              <div className="price">
                <span className="amount">$9</span>
                <span className="per">once</span>
              </div>
              <PlanSpecs body={pack.body} />
              <ul className="plan-options">
                <li
                  data-shipsite-plan-option
                  data-product="credit-pack"
                  data-period="none"
                  data-selected=""
                >
                  <span className="opt-name">Credit Pack</span>
                  <span className="opt-analyses">400 cloud analyses, never expire</span>
                  <span className="opt-price">$9 once</span>
                  <span className="opt-per">About $0.022 per analysis</span>
                </li>
              </ul>
              <div className="plan-cta">
                {buy([{ plan: "credit-pack", label: "Buy Credit Pack — $9", className: "btn btn-secondary" }])}
                <RefundLine planName={null} />
              </div>
            </article>
          ) : null}
        </div>
      {salesAllowed ? (
        <p className="guest-recover">
          {strings.guestRecover}{" "}
          <a href="/api/auth/google/start?returnTo=/pricing/" data-shipsite-google-login rel="nofollow">
            {strings.signInGoogle}
          </a>
        </p>
      ) : null}
      <RestorePurchase strings={strings} />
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
  const table = section.table as unknown as
    | {
        caption?: string;
        columns?: string[];
        rows?: (string[] | { cells?: string[] })[];
        lastCheckedAt?: string;
      }
    | undefined;
  const checked = table?.lastCheckedAt ?? (section as unknown as { lastCheckedAt?: string }).lastCheckedAt;
  const columns = table?.columns ?? [];
  const cellsOf = (row: string[] | { cells?: string[] }): string[] => (Array.isArray(row) ? row : (row.cells ?? []));
  const rows = (table?.rows ?? []).map(cellsOf);
  return (
    <section id={section.id} className="section">
      <h2>{section.title}</h2>
      {section.body ? (
        <p className="section-lede">
          <CopyText text={section.body} />
        </p>
      ) : null}
      {rows.length > 0 ? (
        <div className="cmp-wrap">
          <table className="data-table">
            {table?.caption ? <caption className="visually-hidden">{table.caption}</caption> : null}
            <thead>
              <tr>
                {columns.map((c) => (
                  <th key={c} scope="col">
                    {cellText(c)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, i) => (
                <tr key={i} data-recommended={row[0] === "Pro" || row[0] === "Pro yearly" ? "" : undefined}>
                  {row.map((cell, j) =>
                    j === 0 ? (
                      <th key={j} scope="row">
                        {cellText(cell)}
                      </th>
                    ) : (
                      <td key={j} data-plan={cellText(columns[j])}>
                        {cellText(cell)}
                      </td>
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
      {section.body ? (
        <p className="section-lede">
          <CopyText text={section.body} />
        </p>
      ) : null}
      <div className="faq-list">
        {faq.map((entry) => (
          <details key={entry.question} className="faq-item">
            <summary>{entry.question}</summary>
            <div className="faq-answer">
              <CopyText text={entry.answer} />
            </div>
          </details>
        ))}
      </div>
    </section>
  );
}

function renderSection(
  section: PageSection,
  strings: UiStrings,
  analyzeCta: { label: string; href: string } | undefined,
  salesAllowed: boolean,
  siteFaq?: { question: string; answer: string }[],
) {
  if (section.id === "faq" && siteFaq?.length)
    return <FaqSection key={section.id} section={{ ...section, faq: siteFaq } as unknown as PageSection} />;
  if (section.id === "plans")
    return <PlansSection key={section.id} section={section} strings={strings} analyzeCta={analyzeCta} salesAllowed={salesAllowed} />;
  if (section.table) return <ComparisonSection key={section.id} section={section} strings={strings} />;
  if ((section as unknown as { faq?: unknown }).faq) return <FaqSection key={section.id} section={section} />;
  return (
    <section key={section.id} id={section.id} className="section">
      <h2>{section.title}</h2>
      {section.body ? (
        <p className="section-lede">
          <CopyText text={section.body} />
        </p>
      ) : null}
    </section>
  );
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
              {content.heroText ? (
                <p className="lede">
                  <CopyText text={content.heroText} />
                </p>
              ) : null}
            </header>
            <div className="head-actions">
              {analyzeCta ? (
                <a className="btn btn-secondary" href={analyzeCta.href}>
                  {analyzeCta.label}
                </a>
              ) : null}
              <a className="link-quiet" href="/tap-tempo/">
                Tap tempo calculator
              </a>
              <a className="link-quiet" href="/bpm-finder-vs-tunebat/">
                BPM Finder vs Tunebat
              </a>
            </div>
          </div>
          {content.sections.map((s) => renderSection(s, strings, analyzeCta, config.publicSalesAllowed !== false, content.faq))}
        </div>
      </main>
      <SiteFooter config={config} strings={strings} />
    </>
  );
}
