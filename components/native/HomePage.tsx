import type { ReactNode } from "react";
import { formatUpdated, type PageContent } from "../../lib/content";
import type { SiteConfig } from "../../lib/site-config";
import { uiStringsFor, type UiStrings } from "../../lib/ui-strings";
import { CopyText } from "../copy/CopyText";
import { SiteFooter, SiteHeader, TaskEventObserver } from "../site/SiteChrome";
import { BpmAnalyzer } from "./tools/BpmAnalyzer";
import { TapTempo } from "./tools/TapTempo";

type Section = PageContent["sections"][number];
type Cta = NonNullable<PageContent["ctas"]>[number];
type FaqEntry = NonNullable<PageContent["faq"]>[number];

type Photo = { src: string; alt: string; caption: string };

const PHOTOS: Record<string, Photo> = {
  "how-it-works": {
    src: "/images/how-it-works-mixer.png",
    alt: "A mixer and decks under low light — the pairing work the readings feed.",
    caption: "The moment the reading is for: two sources, one mixer, and a tempo you can trust.",
  },
  "what-is-bpm": {
    src: "/images/what-is-bpm-metronome.png",
    alt: "A mechanical metronome mid-swing on a desk.",
    caption: "The mechanical ancestor of the beat grid: one tick per beat, exactly like the analyzer's click.",
  },
  faq: {
    src: "/images/faq-crate.png",
    alt: "Hands flicking through a crate of vinyl records in dim light.",
    caption: "Where tempos get decided: the crate, seconds before the transition.",
  },
};

function fmtTime(totalSeconds: number): string {
  const t = Math.max(0, Math.round(totalSeconds));
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`;
}

// A code-drawn beat grid from real numbers: 120 BPM means 0.5 s between beats,
// four beats per bar, downbeat accented — the same grid the tool draws.
function BeatGridDiagram() {
  const bpm = 120;
  const beatSec = 60 / bpm;
  const bars = 4;
  const w = 640;
  const h = 132;
  const x0 = 24;
  const x1 = w - 24;
  const midY = 58;
  const barW = (x1 - x0) / bars;
  const beats: { x: number; k: number }[] = [];
  for (let b = 0; b < bars; b += 1) {
    for (let k = 0; k < 4; k += 1) beats.push({ x: x0 + b * barW + (k * barW) / 4, k });
  }
  const downbeats = beats.filter((b) => b.k === 0);
  return (
    <figure className="diagram">
      <svg
        viewBox={`0 0 ${w} ${h}`}
        role="img"
        aria-label="Beat grid for a 120 BPM track: four bars of four beats, the first beat of each bar accented."
      >
        {beats.map((b, i) =>
          b.k === 0 ? (
            <rect key={i} x={b.x - 4} y={midY - 14} width={8} height={28} rx={3} fill="#f2a71b" />
          ) : (
            <rect key={i} x={b.x - 2.5} y={midY - 8} width={5} height={16} rx={2} fill="#b7ad9a" />
          ),
        )}
        {downbeats.map((b, i) => (
          <text key={i} x={b.x} y={midY + 40} textAnchor="middle" fill="#b7ad9a" fontSize="13" fontFamily="Familjen Grotesk, sans-serif">
            {`Bar ${i + 1}`}
          </text>
        ))}
        <text x={x0} y={20} fill="#b7ad9a" fontSize="13" fontFamily="Familjen Grotesk, sans-serif">
          0:00
        </text>
        <text x={x1} y={20} textAnchor="end" fill="#b7ad9a" fontSize="13" fontFamily="Familjen Grotesk, sans-serif">
          {`0:08 · 120 BPM · four beats per bar`}
        </text>
      </svg>
      <figcaption>120 BPM means 0.5 s between beats; the bright tick starts each four-beat bar.</figcaption>
    </figure>
  );
}

// Code-drawn from the engine's own formula (bpm-engine.ts): confidence is
// 0.55 * tempo dominance ^ 0.6 + 0.45 * beat clarity. The sample reading
// drawn here (dominance 78, clarity 94) combines to 90 — real weights, not decoration.
function ConfidenceMeter({ strings }: { strings: UiStrings }) {
  const dom = 78;
  const clar = 94;
  const conf = Math.round(100 * (0.55 * Math.pow(dom / 100, 0.6) + 0.45 * (clar / 100)));
  const rows = [
    { label: strings.meterDominance, weight: "55%", value: dom, fill: "#f2a71b", y: 46 },
    { label: strings.meterClarity, weight: "45%", value: clar, fill: "#b7ad9a", y: 108 },
  ];
  return (
    <figure className="diagram">
      <svg viewBox="0 0 420 240" role="img" aria-label={strings.meterAria}>
        {rows.map((r) => (
          <g key={r.label}>
            <text x={0} y={r.y - 8} fill="#efe9dc" fontSize="17" fontFamily="Familjen Grotesk,sans-serif">
              {r.label}
            </text>
            <text x={420} y={r.y - 8} textAnchor="end" fill="#b7ad9a" fontSize="17" fontFamily="Familjen Grotesk,sans-serif">
              {`${r.value} · ${r.weight}`}
            </text>
            <rect x={0} y={r.y} width={420} height={14} rx={7} fill="#1e1a12" />
            <rect x={0} y={r.y} width={(420 * r.value) / 100} height={14} rx={7} fill={r.fill} />
          </g>
        ))}
        <text x={0} y={178} fill="#b7ad9a" fontSize="17" fontFamily="Familjen Grotesk,sans-serif">
          {strings.meterFormula}
        </text>
        <text x={0} y={222} fill="#efe9dc" fontSize="32" fontWeight="600" fontFamily="Unbounded,sans-serif">
          {`${conf} / 100`}
        </text>
      </svg>
      <figcaption>{strings.meterCap}</figcaption>
    </figure>
  );
}

// The batch table the section describes: one row per file, the columns the
// CSV export carries — the same table the analyzer and /account/ draw.
function BatchTableDiagram() {
  const rows = [
    { name: "01 — Night Drive.mp3", bpm: "124.0", key: "8A", conf: 92 },
    { name: "02 — Rooftop Set.wav", bpm: "96.5", key: "11B", conf: 88 },
    { name: "03 — Late Bus.flac", bpm: "128.0", key: "5A", conf: 95 },
    { name: "04 — Closing Hour.mp3", bpm: "112.0", key: "2A", conf: 90 },
  ];
  return (
    <figure className="diagram batch-table">
      <table>
        <caption>Batch results — one row per file, exportable as CSV</caption>
        <thead>
          <tr>
            <th scope="col">File</th>
            <th scope="col">BPM</th>
            <th scope="col">Key</th>
            <th scope="col">Conf.</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.name}>
              <th scope="row">{r.name}</th>
              <td>{r.bpm}</td>
              <td>{r.key}</td>
              <td>{`${r.conf}%`}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <figcaption>Every file in the folder analysed, lined up and ready to export.</figcaption>
    </figure>
  );
}

function SectionBody({ section }: { section: Section }) {
  const steps = section.steps ?? [];
  const items = section.items ?? [];
  return (
    <>
      <h2>{section.title}</h2>
      {section.body ? (
        <p className="lede">
          <CopyText text={section.body} />
        </p>
      ) : null}
      {steps.length > 0 ? (
        <ol className="steps">
          {steps.map((s) => (
            <li key={s.title}>
              <div>
                <strong>{s.title}</strong>
                <CopyText text={s.body} />
              </div>
            </li>
          ))}
        </ol>
      ) : null}
      {items.length > 0 ? (
        <div className="item-grid">
          {items.map((it) => (
            <div key={it.title}>
              <h3>{it.title}</h3>
              <CopyText text={it.body} />
            </div>
          ))}
        </div>
      ) : null}
    </>
  );
}

function FaqList({ entries }: { entries: FaqEntry[] }) {
  return (
    <div className="faq-list">
      {entries.map((entry) => (
        <details key={entry.question} className="faq-item">
          <summary>{entry.question}</summary>
          <div className="faq-body">
            <CopyText text={entry.answer} />
          </div>
        </details>
      ))}
    </div>
  );
}

export function HomePage({ content, config }: { content: PageContent; config: SiteConfig }) {
  const strings = uiStringsFor(config.language ?? "en");
  const ctas = content.ctas ?? [];
  const faq = content.faq ?? [];
  const photo = (id: string) => PHOTOS[id];
  const hero = content.heroText ?? "";
  const heroDot = hero.indexOf(". ");
  const heroLead = heroDot > 0 ? hero.slice(0, heroDot + 1) : hero;
  const heroTail = heroDot > 0 ? hero.slice(heroDot + 2) : "";

  const renderSection = (section: Section): ReactNode => {
    if (section.id === "faq") {
      const p = photo("faq");
      return (
        <section key={section.id} id={section.id} className="section">
          <div className="container-site split">
            <div>
              <h2>{section.title}</h2>
              {section.body ? (
                <p className="lede">
                  <CopyText text={section.body} />
                </p>
              ) : null}
              <FaqList entries={faq} />
            </div>
            <div>
            <figure>
              <img src={p.src} alt={p.alt} loading="lazy" />
              <figcaption>
                {p.caption}
                <span className="credit">Photo: Pexels</span>
              </figcaption>
            </figure>
            <div className="hand-back">
                <p>
                  <strong>{strings.handBackTitle}</strong> {strings.handBackBody}
                </p>
                <a className="btn btn-primary" href="#analyzer">
                  {strings.handBackCta}
                </a>
              </div>
            </div>
          </div>
        </section>
      );
    }
    if (section.id === "what-is-bpm") {
      const p = photo(section.id);
      return (
        <section key={section.id} id={section.id} className="section">
          <div className="container-site split">
            <SectionBody section={section} />
            <div>
              <BeatGridDiagram />
              <figure style={{ marginTop: 24 }} className="wide">
                <img src={p.src} alt={p.alt} loading="lazy" />
                <figcaption>
                  {p.caption}
                  <span className="credit">Photo: Pexels</span>
                </figcaption>
              </figure>
            </div>
          </div>
        </section>
      );
    }
    if (section.id === "accuracy") {
      return (
        <section key={section.id} id={section.id} className="section">
          <div className="container-site split">
            <SectionBody section={section} />
            <ConfidenceMeter strings={strings} />
          </div>
        </section>
      );
    }
    if (section.id === "batch-analysis") {
      return (
        <section key={section.id} id={section.id} className="section">
          <div className="container-site split">
            <SectionBody section={section} />
            <BatchTableDiagram />
          </div>
        </section>
      );
    }
    if (section.id === "get-started") {
      return (
        <section key={section.id} id={section.id} className="section">
          <div className="container-site">
            <SectionBody section={section} />
            <p className="section-cta">
              <a className="btn btn-secondary" href="#analyzer">
                {strings.chooseFile}
              </a>
            </p>
          </div>
        </section>
      );
    }
    const p = photo(section.id);
    if (p) {
      return (
        <section key={section.id} id={section.id} className="section">
          <div className="container-site split">
            <SectionBody section={section} />
            <figure>
              <img src={p.src} alt={p.alt} loading="lazy" />
              <figcaption>
                {p.caption}
                <span className="credit">Photo: Pexels</span>
              </figcaption>
            </figure>
          </div>
        </section>
      );
    }
    return (
      <section key={section.id} id={section.id} className="section">
        <div className="container-site">
          <SectionBody section={section} />
        </div>
      </section>
    );
  };

  return (
    <>
      <SiteHeader config={config} path="/" strings={strings} />
      <TaskEventObserver />
      <main id="main" className="home-main">
        <section className="container-site stage" aria-label={strings.cardLabel}>
          <div className="stage-head">
            <p className="display-line">{strings.displayLine}</p>
            <h1 className="display-h1">{content.h1}</h1>
          </div>
          <div className="stage-lede">
            <p className="lede">
              {heroLead ? <CopyText text={heroLead} /> : null}
            </p>
          </div>
          <div id="analyzer" className="stage-tool">
            <BpmAnalyzer
              strings={strings}
              heading={<h2 className="tool-h1">{strings.cardLabel}</h2>}
              tapStrip={<TapTempo strings={strings} />}
            />
          </div>
          <div className="stage-sub">
            <figure className="stage-figure">
              <img src="/images/how-it-works-mixer.png" alt={strings.stageFigureAlt} width={650} height={108} loading="eager" />
              <figcaption>{strings.stageFigureCaption}</figcaption>
            </figure>
            <p className="privacy-line">{strings.privacyLine}</p>
        </div>
        </section>
        <div className="container-site intro-band">
          <p className="lede intro-tail">{heroTail ? <CopyText text={heroTail} /> : null}</p>
          {ctas.length > 0 ? (
            <div className="cta-row">
              {ctas.map((c: Cta) => (
                <a key={c.href} className="link-quiet" href={c.href}>
                  {c.label}
                </a>
              ))}
            </div>
          ) : null}
        </div>
        {content.sections.map(renderSection)}
      {content.dateModified ? (
        <p className="page-updated">
          <time dateTime={content.dateModified}>{formatUpdated(content.dateModified)}</time>
        </p>
      ) : null}
      </main>
      <SiteFooter config={config} strings={strings} />
    </>
  );
}
