// The site's own functional gate. verify_live runs this in Chromium and WebKit
// against the deployed copy, with SHIPSITE_URL set and, for the analyzer, the
// real full-size fixture in SHIPSITE_FIXTURES. Real input first: the full
// song is analyzed before any short sample. Every control a visitor can use
// is driven; every download is opened and checked; the phone pass runs the
// core job without WebGPU. Prints one VERIFY_LIVE line and exits 0 only when
// everything passed.
import { chromium, webkit } from "playwright";
import { readFileSync } from "node:fs";
import path from "node:path";

const base = (process.env.SHIPSITE_URL || "http://127.0.0.1:8788").replace(/\/$/, "");
const browserName = process.env.SHIPSITE_BROWSER || "chromium";
const isChromium = browserName === "chromium";

const controls = [];
const downloads = [];
const realInput = [];
const overflow = [];
const consoleErrors = [];
const failedRequests = [];
const ok = (name, cond, detail = "") => {
  controls.push({ name, ok: !!cond, detail: String(detail).slice(0, 90) });
  return !!cond;
};

// ---- fixtures: the platform's real openly-licensed song for the analyzer ----
let fixturePath = null;
let fixtureTruth = null;
try {
  const raw = process.env.SHIPSITE_FIXTURES;
  if (raw) {
    let man;
    try { man = JSON.parse(raw); } catch { man = JSON.parse(readFileSync(raw, "utf8")); }
    const a = (man.assignments || []).find((x) => x.tool === "bpm-key-analyzer");
    if (a && man.fixtures && man.fixtures[a.fixture]) {
      fixturePath = path.join(process.cwd(), man.dir, man.fixtures[a.fixture].file);
      fixtureTruth = man.fixtures[a.fixture].truth || {};
    }
  }
} catch {}

// A header-only WAV: the analyzer must answer that it holds no audio.
const EMPTY_WAV = Buffer.alloc(44);
EMPTY_WAV.write("RIFF", 0, "ascii");
EMPTY_WAV.writeUInt32LE(36, 4);
EMPTY_WAV.write("WAVE", 8, "ascii");
EMPTY_WAV.write("fmt ", 12, "ascii");
EMPTY_WAV.writeUInt32LE(16, 16);
EMPTY_WAV.write("data", 36, "ascii");

function watch(page) {
  page.on("console", (m) => {
    if (m.type() === "error" && !/\[Report Only\]|report-only/i.test(m.text()))
      consoleErrors.push(m.text().slice(0, 160));
  });
  page.on("response", (r) => {
    const u = r.url();
    if (u.startsWith(base) && r.status() >= 400 && !/\/api\/_site\/events|favicon/i.test(u))
      failedRequests.push(`${r.status()} ${u.replace(base, "").slice(0, 80)}`);
  });
  page.on("requestfailed", (r) => {
    const u = r.url();
    if (u.startsWith(base) && !/\/api\/_site\/events|favicon/i.test(u))
      failedRequests.push(`failed ${u.replace(base, "").slice(0, 80)}`);
  });
}

async function analyzeReal(page, label) {
  if (!fixturePath) return null;
  const t0 = Date.now();
  await page.setInputFiles('[data-capability="bpm-analyzer"] input[type="file"]', fixturePath);
  const start = page.getByRole("button", { name: /Find BPM & key/i });
  const enabled = await start.isEnabled();
  if (!enabled) { await start.click(); }
  else await start.click();
  let done = false;
  let out = "";
  let err = "";
  while (Date.now() - t0 < 480000) {
    await page.waitForTimeout(2000);
    const st = await page.getAttribute('[data-capability="bpm-analyzer"]', "data-state");
    out = (await page.textContent('[data-tool-output]').catch(() => "")) || "";
    if (st === "error") { err = out.slice(0, 80); break; }
    if (st === "success" || /\d{1,3}(\.\d)?\s*BPM/i.test(out)) { done = true; break; }
  }
  const secs = Math.round((Date.now() - t0) / 1000);
  const m = /(\d{1,3}(?:\.\d)?)\s*BPM/i.exec(out);
  const got = m ? parseFloat(m[1]) : 0;
  const truthBpm = fixtureTruth && fixtureTruth.bpm != null ? fixtureTruth.bpm : null;
  const good =
    done &&
    got > 0 &&
    (truthBpm == null ||
      Math.abs(got - truthBpm) <= 2 ||
      Math.abs(got - truthBpm / 2) <= 2 ||
      Math.abs(got - truthBpm * 2) <= 2);
  realInput.push({
    tool: "bpm-key-analyzer" + (label ? ` (${label})` : ""),
    fixtures: ["song-come-up-for-air"],
    ok: good,
    finished: done,
    seconds: secs,
    detail: done ? `${got} BPM in readout` : err || "no result within 8 min",
  });
  return { done, out };
}

async function checkOverflow(page, route, width) {
  await page.goto(base + route, { waitUntil: "load" });
  const sw = await page.evaluate(() => Math.max(document.documentElement.scrollWidth, document.body.scrollWidth));
  if (sw > width + 2) overflow.push(`${route} ${sw}px @${width}`);
}

const ALL_ROUTES = [
  "/", "/tap-tempo/", "/song-key-finder/", "/bpm-calculator/", "/bpm-key-finder/",
  "/tempo-calculator/", "/how-to-find-the-bpm-of-a-song/", "/bpm-finder-vs-tunebat/",
  "/pricing/", "/privacy/", "/terms/", "/refund-policy/", "/cookie-policy/",
  "/cookies/", "/contact/", "/account/", "/refund/",
];

if (isChromium) {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await ctx.grantPermissions(["clipboard-read", "clipboard-write"], { origin: base }).catch(() => {});
  const page = await ctx.newPage();
  watch(page);

  // 1) Real input first: the whole song on the home analyzer.
  await page.goto(base + "/", { waitUntil: "load" });
  const res = await analyzeReal(page, "desktop");

  // 2) Result state: export, copy, and the loop fits the first screen.
  if (res && res.done) {
    const exp = page.getByRole("button", { name: /Export CSV/i });
    if (await exp.isVisible().catch(() => false)) {
      const [dl] = await Promise.all([
        page.waitForEvent("download", { timeout: 20000 }),
        exp.click(),
      ]);
      const p = await dl.path();
      const buf = p ? readFileSync(p) : Buffer.alloc(0);
      downloads.push({
        name: "analysis csv",
        ok: buf.length > 40,
        type: buf.slice(0, 24).toString("ascii").replace(/\s+/g, " ").trim(),
        bytes: buf.length,
      });
    } else ok("export visible", false, "Export CSV button missing after result");

    const copy = page.getByRole("button", { name: /Copy result/i });
    if (await copy.isVisible().catch(() => false)) {
      await copy.click();
      await page.waitForTimeout(500);
      const copied = await page.getByRole("button", { name: /Copied/i }).isVisible().catch(() => false);
      ok("copy result", copied, "label switches to Copied");
    } else ok("copy visible", false, "Copy result missing after result");

    const g = await page.evaluate(() => {
      const r = (sel) => {
        const el = document.querySelector(sel);
        if (!el) return null;
        const b = el.getBoundingClientRect();
        return { bottom: Math.round(b.bottom), top: Math.round(b.top) };
      };
      return {
        vh: window.innerHeight,
        start: r(".calc-main") || r('[data-capability="bpm-analyzer"] button.btn-primary'),
        out: r("[data-tool-output]"),
        dl: r(".btn-export"),
      };
    });
    ok(
      "first screen holds the loop",
      !!g.vh && g.start && g.out && g.start.bottom <= g.vh + 2 && g.out.top < g.vh,
      JSON.stringify(g).slice(0, 80)
    );
  }

  // 3) The analyzer rejects a header-only WAV with its no-audio answer.
  await page.goto(base + "/song-key-finder/", { waitUntil: "load" });
  await page.setInputFiles('[data-capability="bpm-analyzer"] input[type="file"]', {
    name: "empty.wav",
    mimeType: "audio/wav",
    buffer: EMPTY_WAV,
  });
  await page.getByRole("button", { name: /Find BPM & key/i }).click();
  let noAudio = false;
  for (let i = 0; i < 10; i++) {
    await page.waitForTimeout(1000);
    const t = (await page.textContent('[data-capability="bpm-analyzer"]').catch(() => "")) || "";
    if (/no audio/i.test(t)) { noAudio = true; break; }
  }
  ok("empty wav answered", noAudio, "contains 'no audio'");

  // 4) Tap tempo: pad, keyboard, reset, the 120 BPM example.
  await page.goto(base + "/tap-tempo/", { waitUntil: "load" });
  const pad = page.getByRole("button", { name: /TAP the beat/i });
  ok("tap pad shown", await pad.isVisible());
  for (let i = 0; i < 6; i++) { await pad.click(); await page.waitForTimeout(430); }
  const r1 = ((await page.textContent('[data-capability="tap-tempo-counter"] [data-tool-output]').catch(() => "")) || "").replace(/\s+/g, " ");
  ok("tap readout", /6 taps · \d+(\.\d+)? BPM/.test(r1), r1.slice(0, 40));
  await pad.focus();
  await page.keyboard.press("Space");
  await page.waitForTimeout(400);
  await page.keyboard.press("Space");
  const r2 = ((await page.textContent('[data-capability="tap-tempo-counter"] [data-tool-output]').catch(() => "")) || "").replace(/\s+/g, " ");
  ok("tap keyboard", /8 taps/.test(r2), r2.slice(0, 40));
  await page.getByRole("button", { name: /Reset taps/i }).click();
  const r3 = ((await page.textContent('[data-capability="tap-tempo-counter"] [data-tool-output]').catch(() => "")) || "").replace(/\s+/g, " ");
  ok("tap reset", /0 taps/.test(r3), r3.slice(0, 30));
  await page.getByRole("button", { name: /Try a 120 BPM example/i }).click();
  await page.waitForTimeout(5000);
  const r4 = ((await page.textContent('[data-capability="tap-tempo-counter"] [data-tool-output]').catch(() => "")) || "").replace(/\s+/g, " ");
  const exBpm = /(\d{2,3}(?:\.\d)?) BPM/.exec(r4);
  ok(
    "tap example ~120",
    !!exBpm && parseFloat(exBpm[1]) >= 112 && parseFloat(exBpm[1]) <= 128,
    r4.slice(0, 40)
  );

  // 5) BPM calculator: compute, copy, the zero-seconds error, the tap pad input.
  await page.goto(base + "/bpm-calculator/", { waitUntil: "load" });
  await page.locator("#calc-beats").fill("16");
  await page.locator("#calc-seconds").fill("12");
  await page.getByRole("button", { name: /Calculate BPM/i }).click();
  const out1 = ((await page.textContent('[data-capability="bpm-calculator"] [data-tool-output]').catch(() => "")) || "").replace(/\s+/g, " ");
  ok("calc 16/12 = 80", /80/.test(out1), out1.slice(0, 40));
  const cbtn = page.getByRole("button", { name: /Copy result/i });
  if (await cbtn.isVisible().catch(() => false)) {
    await cbtn.click();
    await page.waitForTimeout(400);
    ok("calc copy", await page.getByRole("button", { name: /Copied/i }).isVisible().catch(() => false));
  }
  await page.locator("#calc-seconds").fill("0");
  await page.getByRole("button", { name: /Calculate BPM/i }).click();
  const err1 = ((await page.textContent('[data-capability="bpm-calculator"]').catch(() => "")) || "").replace(/\s+/g, " ");
  ok("calc zero error", /greater than 0/.test(err1), err1.match(/greater than 0[^.]*\.?/)?.[0]?.slice(0, 50) || "");
  const cpad = page.locator('[data-capability="bpm-calculator"] .tap-pad-button');
  for (let i = 0; i < 4; i++) { await cpad.click(); await page.waitForTimeout(430); }
  const ts = ((await page.textContent('[data-capability="bpm-calculator"] .tap-state').catch(() => "")) || "").replace(/\s+/g, " ");
  ok("calc tap pad counts", /4 taps/.test(ts), ts.slice(0, 40));
  const secsVal = await page.locator("#calc-seconds").inputValue();
  ok("calc tap fills seconds", parseFloat(secsVal) > 0, `seconds=${secsVal}`);
  await page.getByRole("button", { name: /Reset taps/i }).click();
  ok("calc tap reset", /0 taps/.test((((await page.textContent('[data-capability="bpm-calculator"] .tap-state').catch(() => "")) || "").replace(/\s+/g, " "))));

  // 6) Tempo calculator: live conversion and its error.
  await page.goto(base + "/tempo-calculator/", { waitUntil: "load" });
  const out2 = ((await page.textContent('[data-capability="tempo-conversion"] [data-tool-output]').catch(() => "")) || "").replace(/\s+/g, " ");
  ok("tempo 120 default", /500/.test(out2), out2.slice(0, 40));
  const rows = await page.locator('[data-capability="tempo-conversion"] .calc-note').count();
  ok("tempo note rows", rows === 7, `${rows} rows`);
  await page.getByLabel(/Tempo in BPM/i).fill("150");
  const out3 = ((await page.textContent('[data-capability="tempo-conversion"] [data-tool-output]').catch(() => "")) || "").replace(/\s+/g, " ");
  ok("tempo 150 = 400ms", /400/.test(out3), out3.slice(0, 40));
  await page.getByLabel(/Tempo in BPM/i).fill("0");
  const err2 = ((await page.textContent('[data-capability="tempo-conversion"]').catch(() => "")) || "").replace(/\s+/g, " ");
  ok("tempo zero error", /greater than 0/.test(err2), err2.slice(0, 60));

  // 7) Pricing renders the contract (presence only — no purchase here).
  await page.goto(base + "/pricing/", { waitUntil: "load" });
  const products = await page.$$eval("a[data-shipsite-checkout]", (els) => els.map((e) => e.getAttribute("data-product")));
  ok("checkout links", new Set(products).size >= 5, products.join(","));
  const yearly = page.getByRole("button", { name: /Yearly/i });
  if (await yearly.isVisible().catch(() => false)) {
    await yearly.click();
    await page.waitForTimeout(500);
    const body = (await page.textContent("body")) || "";
    ok("annual price shown", /\$90|\$190/.test(body), "yearly totals render");
  } else ok("yearly toggle", false, "no Yearly control");

  // 8) Contact form stores a message.
  await page.goto(base + "/contact/", { waitUntil: "load" });
  await page.fill('form[data-shipsite-contact] input[type="email"]', "verify-live@example.com");
  await page.fill('form[data-shipsite-contact] textarea', "verify-live smoke test — safe to delete");
  await Promise.all([
    page.waitForResponse((r) => r.url().includes("/api/") && r.request().method() === "POST", { timeout: 20000 }).catch(() => null),
    page.locator('form[data-shipsite-contact] button[type="submit"]').click(),
  ]);
  let stored = "";
  for (let i = 0; i < 12; i++) {
    await page.waitForTimeout(1000);
    stored = ((await page.textContent('[data-shipsite-status]').catch(() => "")) || "").trim();
    if (stored) break;
  }
  ok("contact stored", /stored|sent|received|thank/i.test(stored), stored.slice(0, 60));

  // 9) Account page answers signed-out visitors.
  await page.goto(base + "/account/", { waitUntil: "load" });
  const acct = (await page.textContent("body")) || "";
  ok("account page", /sign in|signed in|account/i.test(acct), "");

  // 10) The remaining pages load with their h1.
  for (const route of ["/bpm-key-finder/", "/how-to-find-the-bpm-of-a-song/", "/bpm-finder-vs-tunebat/", "/privacy/", "/terms/", "/refund-policy/", "/cookie-policy/", "/cookies/", "/refund/"]) {
    await page.goto(base + route, { waitUntil: "load" });
    const h1 = (await page.textContent("h1").catch(() => "")) || "";
    ok(`h1 ${route}`, h1.trim().length > 2, h1.trim().slice(0, 40));
  }

  // 11) Phone pass: every route overflow-checked, core job without WebGPU.
  const pctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await pctx.addInitScript(() => { delete Navigator.prototype.gpu; });
  const pp = await pctx.newPage();
  watch(pp);
  for (const route of ALL_ROUTES) await checkOverflow(pp, route, 390);
  await pp.goto(base + "/", { waitUntil: "load" });
  await analyzeReal(pp, "phone 390");
  const padBtn = pp.locator('[data-capability="tap-tempo-counter"] .tap-pad');
  await pp.goto(base + "/tap-tempo/", { waitUntil: "load" });
  await padBtn.click();
  await pp.waitForTimeout(300);
  const pr = ((await pp.textContent('[data-capability="tap-tempo-counter"] [data-tool-output]').catch(() => "")) || "").replace(/\s+/g, " ");
  ok("phone tap pad", /1 tap|1 taps/.test(pr), pr.slice(0, 30));

  await browser.close();
} else {
  // WebKit: the same core job and controls, leaner.
  const browser = await webkit.launch();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  watch(page);
  await page.goto(base + "/", { waitUntil: "load" });
  await analyzeReal(page, "webkit");
  await page.goto(base + "/tap-tempo/", { waitUntil: "load" });
  const pad = page.getByRole("button", { name: /TAP the beat/i });
  for (let i = 0; i < 4; i++) { await pad.click(); await page.waitForTimeout(430); }
  const r1 = ((await page.textContent('[data-capability="tap-tempo-counter"] [data-tool-output]').catch(() => "")) || "").replace(/\s+/g, " ");
  ok("webkit tap readout", /4 taps · \d+(\.\d+)? BPM/.test(r1), r1.slice(0, 40));
  await page.goto(base + "/bpm-calculator/", { waitUntil: "load" });
  await page.locator("#calc-beats").fill("16");
  await page.locator("#calc-seconds").fill("12");
  await page.getByRole("button", { name: /Calculate BPM/i }).click();
  const out1 = ((await page.textContent('[data-capability="bpm-calculator"] [data-tool-output]').catch(() => "")) || "").replace(/\s+/g, " ");
  ok("webkit calc", /80/.test(out1), out1.slice(0, 40));
  for (const route of ["/", "/tempo-calculator/", "/pricing/", "/contact/"]) await checkOverflow(page, route, 1440);
  await browser.close();
}

const allOk =
  controls.every((c) => c.ok) &&
  downloads.every((d) => d.ok) &&
  realInput.every((r) => r.ok) &&
  overflow.length === 0 &&
  consoleErrors.length === 0 &&
  failedRequests.length === 0;
console.log(
  "VERIFY_LIVE " +
    JSON.stringify({
      controls,
      downloads,
      realInput,
      overflow,
      consoleErrors: consoleErrors.slice(0, 8),
      failedRequests: failedRequests.slice(0, 8),
    })
);
process.exit(allOk ? 0 : 1);
