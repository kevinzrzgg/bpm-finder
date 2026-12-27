import { formatUpdated, type PageCta, type PageContent, type PageSection, type PageTable, type SiteConfig } from "../../lib/content";
import { uiStringsFor, type UiStrings } from "../../lib/ui-strings";
import type { ReactNode } from "react";
import { SiteFooter, SiteHeader, TaskEventObserver } from "../site/SiteChrome";
import { CopyText } from "../copy/CopyText";
import { BpmAnalyzer } from "./tools/BpmAnalyzer";
import { TapTempo } from "./tools/TapTempo";

type Props = { content: PageContent; config: SiteConfig };

// The Camelot mapping, numbers clockwise from 12: each number's outer
// segment is the major key, its inner segment the relative minor — the same
// pairing the analyzer reports (8A A minor / 8B C major / 9A E minor).
const CAMELOT: { n: number; minor: string; major: string }[] = [
  { n: 1, minor: "Ab", major: "B" },
  { n: 2, minor: "Eb", major: "F#" },
  { n: 3, minor: "Bb", major: "Db" },
  { n: 4, minor: "F", major: "Ab" },
  { n: 5, minor: "C", major: "Eb" },
  { n: 6, minor: "G", major: "Bb" },
  { n: 7, minor: "D", major: "F" },
  { n: 8, minor: "A", major: "C" },
  { n: 9, minor: "E", major: "G" },
  { n: 10, minor: "B", major: "D" },
  { n: 11, minor: "F#", major: "A" },
  { n: 12, minor: "Db", major: "E" },
];

const CX = 260;
const CY = 260;
const RAD = Math.PI / 180;

function polar(r: number, deg: number) {
  return { x: CX + r * Math.cos((deg - 90) * RAD), y: CY + r * Math.sin((deg - 90) * RAD) };
}

function sector(r0: number, r1: number, center: number, span: number) {
  const a0 = center - span / 2;
  const a1 = center + span / 2;
  const p1 = polar(r1, a0);
  const p2 = polar(r1, a1);
  const p3 = polar(r0, a1);
  const p4 = polar(r0, a0);
  return `M ${p1.x.toFixed(2)} ${p1.y.toFixed(2)} A ${r1} ${r1} 0 0 1 ${p2.x.toFixed(2)} ${p2.y.toFixed(2)} L ${p3.x.toFixed(2)} ${p3.y.toFixed(2)} A ${r0} ${r0} 0 0 0 ${p4.x.toFixed(2)} ${p4.y.toFixed(2)} Z`;
}

// Drawn from the real Camelot wheel, not a photo: codes only in the segments
// (the table and caption carry the key names), highlights = the table's rows.
function CamelotWheel() {
  const segs: ReactNode[] = [];
  for (const row of CAMELOT) {
    const center = (row.n % 12) * 30;
    const innerHl = row.n === 8 ? "#f2a71b" : row.n === 9 ? "#9dc7b2" : "#2b251a";
    const outerHl = row.n === 8 ? "#9dc7b2" : "#2b251a";
    const innerText = row.n === 8 || row.n === 9 ? "#16120a" : "#b7ad9a";
    const outerText = row.n === 8 ? "#16120a" : "#b7ad9a";
    segs.push(
      <path key={`a${row.n}`} d={sector(76, 146, center, 26)} fill={innerHl} stroke="#14110b" strokeWidth={2} />,
      <path key={`b${row.n}`} d={sector(158, 236, center, 26)} fill={outerHl} stroke="#14110b" strokeWidth={2} />,
      <text
        key={`at${row.n}`}
        x={polar(111, center).x}
        y={polar(111, center).y}
        textAnchor="middle"
        dominantBaseline="central"
        fontSize={21}
        fontWeight={600}
        fill={innerText}
        fontFamily="Familjen Grotesk, sans-serif"
      >
        {`${row.n}A`}
      </text>,
      <text
        key={`bt${row.n}`}
        x={polar(197, center).x}
        y={polar(197, center).y}
        textAnchor="middle"
        dominantBaseline="central"
        fontSize={21}
        fontWeight={600}
        fill={outerText}
        fontFamily="Familjen Grotesk, sans-serif"
      >
        {`${row.n}B`}
      </text>,
    );
  }
  return (
    <svg
      viewBox="0 0 520 520"
      role="img"
      aria-label="The Camelot wheel: twelve inner segments for minor keys and twelve outer segments for their relative majors. 8A, 9A and 8B are highlighted."
    >
      {segs}
      <circle cx={CX} cy={CY} r={56} fill="#1e1a12" />
      <text x={CX} y={CY - 8} textAnchor="middle" fontSize={32} fontWeight={700} fill="#f2a71b" fontFamily="Familjen Grotesk, sans-serif">
        8A
      </text>
      <text x={CX} y={CY + 22} textAnchor="middle" fontSize={17} fill="#b7ad9a" fontFamily="Familjen Grotesk, sans-serif">
        A minor
      </text>
    </svg>
  );
}

function CamelotSection({ section }: { section: PageSection }) {
  const table = section.table;
  if (!table) return null;
  return (
    <section id={section.id} className="section">
      <h2>{section.title}</h2>
      {section.body ? <p className="section-lede"><CopyText text={section.body} /></p> : null}
      {section.ledeParts?.length ? (
        <div className="item-grid lede-parts">
          {section.ledeParts.map((part) => (
            <div key={part.label}>
              <h3>{part.label}</h3>
              <p><CopyText text={part.body} /></p>
            </div>
          ))}
        </div>
      ) : null}
      {section.ledeOutro ? (
        <p className="section-lede section-lede-outro"><CopyText text={section.ledeOutro} /></p>
      ) : null}
      <figure className="diagram camelot-figure" style={{ maxWidth: 480, margin: "28px auto 12px" }}>
        <div style={{ width: "100%" }}>
          <CamelotWheel />
        </div>
        <figcaption>
          The wheel drawn from the real mapping: each number&apos;s outer segment is the major key, the inner segment
          its relative minor. Highlighted: 8A (A minor) with 9A (E minor) and 8B (C major) — the rows the table spells
          out.
        </figcaption>
      </figure>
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
      {section.items?.length ? (
        <div className="item-grid">
          {section.items.map((item) => (
            <div key={item.title} id={item.anchor}>
              <h3>{item.title}</h3>
              <CopyText text={item.body ?? ""} />
              {item.table ? <ItemTable table={item.table} /> : null}
            </div>
          ))}
        </div>
      ) : null}
    </section>
  );
}

// A data table drawn from the section's own table object, with the first
// column as row headers so each row names itself.
function CompareTable({ section }: { section: PageSection }) {
  const table = section.table;
  if (!table) return null;
  return (
    <div className="cmp-wrap ss-scroll">
      <table className="data-table">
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
              <th scope="row">{row.cells[0]}</th>
              {row.cells.slice(1).map((cell, i) => (
                <td key={i} data-label={table.columns[i + 1]}>{cell}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {table.lastCheckedAt ? (
        <p className="table-checked">
          Checked <time dateTime={table.lastCheckedAt}>{formatUpdated(table.lastCheckedAt)}</time>.
        </p>
      ) : null}
    </div>
  );
}

// A table that belongs to one grid item (e.g. the tempo-candidate rows under
// the half-time/double-time note): the same data-table markup at item scale,
// first column as row headers.
function ItemTable({ table }: { table: PageTable }) {
  return (
    <div className="ss-scroll item-table">
      <table className="data-table">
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
              <th scope="row">{row.cells[0]}</th>
              {row.cells.slice(1).map((cell, i) => (
                <td key={i} data-label={table.columns[i + 1]}>{cell}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function FaqSection({ faq, section, strings }: { faq: { question: string; answer: string; anchor?: string }[]; section?: PageSection; strings: UiStrings }) {
  return (
    <section id="faq" className="section">
      {section ? <h2>{section.title}</h2> : null}
      {section?.body ? <p className="section-lede"><CopyText text={section.body} /></p> : null}
      <div className="faq-list">
        <dl className="faq-dl">
          {faq.map((entry) => (
            <div key={entry.question} className="faq-pair" id={entry.anchor}>
              <dt>{entry.question}</dt>
              <dd><CopyText text={entry.answer} /></dd>
            </div>
          ))}
        </dl>
      </div>
      <div className="hand-back">
        <p>
          <strong>{strings.handBackTitle}</strong> {strings.handBackBody}
        </p>
        <a className="btn btn-primary" href="#bpm-key-tool">
          {strings.handBackCta}
        </a>
      </div>
    </section>
  );
}

// /bpm-key-finder/: the full workbench the home uses (BPM + key + tap strip +
// metronome), preset for this page; sections follow the draft's order.
export function BpmKeyFinderPage({ content, config }: Props) {
  const updated = config.routes.find((r) => r.path === "/bpm-key-finder/")?.lastModified;
  const strings = uiStringsFor(config.language ?? "en");
  const faq = (content as unknown as { faq?: { question: string; answer: string; anchor?: string }[] }).faq ?? [];
  const ctas = content.ctas ?? [];
  return (
    <>
      <SiteHeader config={config} path="/bpm-key-finder/" strings={strings} />
      <TaskEventObserver />
      <main id="main">
        <div className="container-site bpm-key-page">
          <header className="page-head">
            <h1>{content.h1}</h1>
          </header>
          <nav className="page-jump" aria-label="On this page">
            <ol>
              <li><a href="#bpm-key-tool">The finder</a></li>
              {content.sections.map((s) => (
                <li key={s.id}><a href={`#${s.id}`}>{s.title}</a></li>
              ))}
            </ol>
          </nav>
          <div id="bpm-key-tool" className="tool-card workbench-tool">
            <BpmAnalyzer
              strings={strings}
              heading={<h2 className="tool-h1">{strings.cardLabel}</h2>}
              tapStrip={<TapTempo strings={strings} />}
            />
          </div>
          {content.heroText ? <p className="lede" id={content.ledeAnchor}><CopyText text={content.heroText} /></p> : null}
          {ctas.length > 0 ? (
            <div className="cta-row">
              {ctas.map((c: PageCta) => (
                <a key={c.href} className="link-quiet" href={c.href}>
                  {c.label}
                </a>
              ))}
            </div>
          ) : null}
          {content.sections.map((s) => {
            if (s.id === "read-tempo-and-key") return <CamelotSection key={s.id} section={s} />;
            if (s.id === "faq") return null;
            return (
              <section key={s.id} id={s.id} className="section">
                <h2>{s.title}</h2>
                {s.body ? <p className="section-lede"><CopyText text={s.body} /></p> : null}
                {s.steps?.length ? (
                  <ol className="steps">
                    {s.steps.map((step) => (
                      <li key={step.title} id={step.anchor}>
                        <strong>{step.title}</strong>
                        <p><CopyText text={step.body} /></p>
                      </li>
                    ))}
                  </ol>
                ) : null}
                {s.table ? <CompareTable section={s} /> : null}
                {s.items?.length ? (
                  <div className="item-grid">
                    {s.items.map((item) => (
                      <div key={item.title} id={item.anchor}>
                        <h3>{item.title}</h3>
                        <CopyText text={item.body ?? ""} />
                        {item.table ? <ItemTable table={item.table} /> : null}
                      </div>
                    ))}
                  </div>
                ) : null}
              </section>
            );
          })}
          <FaqSection faq={faq} section={content.sections.find((s) => s.id === "faq")} strings={strings} />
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
