// Layout invariants measured on the rendered pages.
// 1. A block whose text is centred must itself sit centred in its container
//    (deviation over 8px reads as neither centred nor left-set).
// 2. The comparison table wrapper on /bpm-finder-vs-tunebat/ must hold real
//    padding so the table never touches its own border.
import { chromium } from "playwright";

const base = process.env.SHIPSITE_URL || "http://localhost:4173";
const results = [];
let fail = false;
const record = (name, ok, value, unit, detail) => {
  results.push({ name, ok, value, unit, detail });
  if (!ok) fail = true;
};

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });

  await page.goto(base + "/", { waitUntil: "load" });
  await page.waitForTimeout(400);
  const centered = await page.evaluate(() => {
    const seen = [];
    document
      .querySelectorAll("main h1, main h2, main h3, main p, main .cta-row, main .lede, main figcaption")
      .forEach((el) => {
        if (getComputedStyle(el).textAlign !== "center") return;
        const text = (el.innerText || "").trim();
        if (!text) return;
        const r = el.getBoundingClientRect();
        let cont = el.parentElement;
        while (cont && cont !== document.body) {
          const cr = cont.getBoundingClientRect();
          if (cr.width > r.width + 40) break;
          cont = cont.parentElement;
        }
        const cr = (cont || document.body).getBoundingClientRect();
        const dev = Math.abs((r.left + r.right) / 2 - (cr.left + cr.right) / 2);
        seen.push({
          sel: el.tagName.toLowerCase() + "." + String(el.className).split(" ")[0],
          text: text.slice(0, 36),
          dev: Math.round(dev * 10) / 10,
        });
      });
    return seen;
  });
  const worst = centered.reduce((a, b) => (b.dev > ((a && a.dev) || 0) ? b : a), null);
  record(
    "home centred blocks centred in container",
    !worst || worst.dev <= 8,
    worst ? worst.dev : 0,
    "px",
    worst ? `worst ${worst.sel} "${worst.text}" off by ${worst.dev}px` : `${centered.length} centred blocks, all centred`
  );

  await page.goto(base + "/bpm-finder-vs-tunebat/", { waitUntil: "load" });
  const pad = await page.evaluate(() => {
    const el = document.querySelector(".cmp-wrap");
    if (!el) return null;
    const cs = getComputedStyle(el);
    return { top: parseFloat(cs.paddingTop), left: parseFloat(cs.paddingLeft), bottom: parseFloat(cs.paddingBottom) };
  });
  record(
    "compare table wrapper padding",
    !!pad && pad.left >= 12 && pad.top >= 4,
    pad ? pad.left : -1,
    "px",
    pad ? `top ${pad.top} left ${pad.left} bottom ${pad.bottom}` : ".cmp-wrap missing"
  );

  console.log(results.map((r) => `MEASURE ${JSON.stringify(r)}`).join("\n"));
  process.exit(fail ? 1 : 0);
} finally {
  await browser.close();
}
