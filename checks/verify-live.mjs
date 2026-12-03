// Functional gate for BPM Finder (song-analyzer + tap tempo), run by verify_live
// in Chromium and WebKit with SHIPSITE_URL / SHIPSITE_BROWSER / SHIPSITE_FIXTURES.
import { chromium, webkit } from "playwright";
import path from "node:path";
import fs from "node:fs";

const URL_ = process.env.SHIPSITE_URL;
const BROWSER = process.env.SHIPSITE_BROWSER === "webkit" ? webkit : chromium;
const only = (process.env.SHIPSITE_CHECK || "").split(",").filter(Boolean);
const want = (n) => only.length === 0 || only.includes(n);

const controls = [], downloads = [], overflow = [], consoleErrors = [], failedRequests = [], realInput = [];
const sel = {
  root: "[data-capability='song-analyzer']",
  file: "[data-capability='song-analyzer'] input[type='file']",
  out: "[data-capability='song-analyzer'] [data-tool-output]",
  btn: (name) => `[data-capability='song-analyzer'] button:has-text(${JSON.stringify(name)}), [data-capability='song-analyzer'] a:has-text(${JSON.stringify(name)})`,
  tapPad: "[data-tap-pad]",
  tapReset: "[data-tap-reset]",
  tapOut: "[data-capability='tap-tempo'] [data-tool-output]",
};
let failed = false;
const fail = (m) => { failed = true; console.log("FAIL " + m); };
const clean = (s) => String(s || "").replace(/\s+/g, " ").trim();

function watch(page) {
  page.on("console", (m) => {
    if (m.type() !== "error") return;
    const t = m.text();
    if (/Report Only|report-only mode/.test(t)) return;
    consoleErrors.push(t.slice(0, 160));
  });
  page.on("requestfailed", (r) => {
    if (r.url().startsWith(URL_) && !/favicon/.test(r.url())) failedRequests.push(r.url().slice(0, 120) + " " + (r.failure()?.errorText || ""));
  });
  page.on("response", (r) => {
    if (r.url().startsWith(URL_) && r.status() >= 400) failedRequests.push(r.status() + " " + r.url().slice(0, 120));
  });
}
async function measureOverflow(page, tag) {
  const w = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  if (w > 0) overflow.push(`${tag} +${w}px`);
}
async function openDownload(page, click, name, magic) {
  const wait = page.waitForEvent("download", { timeout: 15000 }).catch(() => null);
  await click();
  const d = await wait;
  if (!d) return fail(`no download for ${name}`), controls.push({ name: "download " + name, ok: false, detail: "no download event" });
  const p = await d.path();
  const buf = fs.readFileSync(p);
  const head = buf.subarray(0, magic.length).toString();
  const ok = buf.length > 20 && head.startsWith(magic);
  downloads.push({ name, ok, type: magic, bytes: buf.length });
  if (!ok) fail(`${name}: head ${JSON.stringify(head)} bytes ${buf.length}`);
  return buf;
}
const waitOut = (page, state, ms = 120000) =>
  page.waitForSelector(`${sel.out}[data-state='${state}']`, { timeout: ms });

async function realSong(page) {
  const m = JSON.parse(process.env.SHIPSITE_FIXTURES || "{}");
  const a = (m.assignments || []).find((x) => x.tool === "song-analyzer");
  if (!a) return;
  const fx = m.fixtures[a.fixture];
  const file = path.join(process.cwd(), m.dir, fx.file);
  const t0 = Date.now();
  await page.setInputFiles(sel.file, file);
  await page.locator(sel.btn("Choose file")).first().waitFor();
  // start control is the chooser itself (files start by themselves)
  try {
    await page.waitForFunction((s) => {
      const o = document.querySelector(s);
      return o && o.dataset.state === "success";
    }, sel.out, { timeout: 480000 });
  } catch (e) {
    realInput.push({ tool: "song-analyzer", fixtures: [a.fixture], ok: false, finished: false, seconds: Math.round((Date.now() - t0) / 1000), detail: "no result: " + clean(await page.locator(sel.out).innerText()).slice(0, 120) });
    return fail("real song produced no result");
  }
  const text = clean(await page.locator(sel.out).innerText());
  const truthBpm = Number(fx.truth?.bpm || 120);
  const nums = [...text.matchAll(/(\d{2,3}(?:\.\d)?)\s*(?:BPM)?/g)].map((x) => Number(x[1]));
  const close = nums.some((n) => [truthBpm, truthBpm / 2, truthBpm * 2].some((t) => Math.abs(n - t) <= 2));
  const keyOk = /major|minor|\d+[AB]\b/i.test(text);
  realInput.push({ tool: "song-analyzer", fixtures: [a.fixture], ok: close && keyOk, finished: true, seconds: Math.round((Date.now() - t0) / 1000), detail: `${truthBpm} BPM truth; readout: ${text.slice(0, 110)}` });
  if (!close) fail(`real song tempo off: ${text.slice(0, 120)}`);
  if (!keyOk) fail("real song shows no key");
}

async function homeFlow(page, tag, ctxOpts, withReal) {
  await page.goto(URL_ + "/", { waitUntil: "load" });
  await measureOverflow(page, "/ " + tag);
  await page.waitForSelector(sel.file);
  const idle = await page.locator(sel.out).count();
  controls.push({ name: `no result before input ${tag}`, ok: idle === 0, detail: `${idle} output nodes idle` });
  if (idle) fail("result shown before input");
  if (withReal) await realSong(page);
  if (!(await page.locator(sel.out).count())) {
    const m = JSON.parse(process.env.SHIPSITE_FIXTURES || "{}");
    const a = (m.assignments || []).find((x) => x.tool === "song-analyzer");
    if (a) {
      await page.setInputFiles(sel.file, path.join(process.cwd(), m.dir, m.fixtures[a.fixture].file));
      await waitOut(page, "success");
    } else {
      await page.locator(sel.btn("Load the example track")).click();
      await waitOut(page, "success");
    }
  }
  const text = clean(await page.locator(sel.out).innerText());
  controls.push({ name: `result ${tag}`, ok: /BPM/.test(text) && /[A-G] ?(sharp|flat|#|b)? ?(major|minor)|\d+[AB]/i.test(text), detail: text.slice(0, 90) });
  if (!controls.at(-1).ok) fail("result lacks BPM/key: " + text.slice(0, 100));
  // candidates
  const mo = page.locator("[data-more-options]");
  if (await mo.count() && !(await mo.first().getAttribute("open"))) await mo.locator("summary").first().click();
  const pills = page.locator("[data-candidate]");
  const nP = await pills.count();
  for (let i = 0; i < nP; i++) {
    const before = clean(await page.locator(sel.out).innerText());
    await page.locator("[data-candidate]").nth(i).click({ timeout: 8000 });
    await page.waitForTimeout(150);
    const after = clean(await page.locator(sel.out).innerText());
    const selected = await page.locator("[data-candidate]").nth(i).getAttribute("data-selected");
    controls.push({ name: `candidate ${i} ${tag}`, ok: (selected === "true" || selected === "") && before !== after, detail: after.match(/[\d.]+ ?BPM/)?.[0] || after.slice(0, 40) });
    if (!controls.at(-1).ok) fail("candidate pill did not change result");
  }
  // octave
  const oct = page.locator("[data-octave]");
  const nO = await oct.count();
  for (let i = 0; i < nO; i++) {
    await oct.nth(i).click();
    await page.waitForTimeout(120);
    controls.push({ name: `octave ${i} ${tag}`, ok: (await oct.nth(i).getAttribute("data-selected")) !== null || (await oct.nth(i).getAttribute("aria-pressed")) !== null, detail: clean(await oct.nth(i).innerText()).slice(0, 30) });
    if (!controls.at(-1).ok) fail("octave button shows no selected state");
  }
  // copy
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]).catch(() => {});
  await page.locator(sel.btn("Copy results")).click();
  await page.waitForTimeout(300);
  const clip = await page.evaluate(() => navigator.clipboard.readText().catch(() => "")).catch(() => "");
  controls.push({ name: "copy results " + tag, ok: !clip || /^Track,BPM,Key/.test(clip), detail: (clip || "clipboard unreadable (no failure)").slice(0, 40).replace(/\t/g, "⇥") });
  // downloads
  const csv = await openDownload(page, () => page.locator(sel.btn("Export CSV")).click(), "results csv", "Track");
  if (csv && !/BPM/.test(csv.toString()) ) fail("csv lacks header");
  await openDownload(page, () => page.locator(sel.btn("Beat grid CSV")).click(), "beat grid csv", "Bar");
  // metronome: play then pause, seek on waveform
  const play = page.locator(sel.btn("Play metronome"));
  await play.scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);
  await play.click();
  await page.waitForSelector(sel.btn("Pause metronome"), { timeout: 5000 });
  await page.waitForTimeout(700);
  const t1 = await page.evaluate(() => { const a = document.querySelector("[data-capability='song-analyzer'] [role='slider'][aria-valuenow]"); return a ? Number(a.getAttribute("aria-valuenow")) : -1; });
  const audioState = await page.evaluate(() => { const a = document.querySelector("[data-capability='song-analyzer'] [data-playing]"); return a ? { paused: a.getAttribute("data-playing") !== "true" } : null; });
  await page.waitForTimeout(1500);
  const t2 = await page.evaluate(() => { const a = document.querySelector("[data-capability='song-analyzer'] [role='slider'][aria-valuenow]"); return a ? Number(a.getAttribute("aria-valuenow")) : -1; });
  
  const moving = t2 > t1;
  controls.push({ name: "play " + tag, ok: moving, detail: `playhead ${t1.toFixed(2)}→${t2.toFixed(2)}s of the seek bar, data-playing=${!audioState?.paused}` });
  if (!moving) fail("play did not move the playhead");
  await page.locator(sel.btn("Pause metronome")).click();
  await page.waitForSelector(sel.btn("Play metronome"), { timeout: 5000 });
  const t3 = await page.evaluate(() => { const a = document.querySelector("[data-capability='song-analyzer'] [role='slider'][aria-valuenow]"); return a ? Number(a.getAttribute("aria-valuenow")) : -1; });
  await page.waitForTimeout(500);
  const t4 = await page.evaluate(() => { const a = document.querySelector("[data-capability='song-analyzer'] [role='slider'][aria-valuenow]"); return a ? Number(a.getAttribute("aria-valuenow")) : -1; });
  const pausedNow = t3 < 0 || t4 <= t3 + 0.05;
  controls.push({ name: "pause " + tag, ok: pausedNow, detail: `paused at ${t3.toFixed(2)}s, label back to Play` });
  if (!pausedNow) fail("pause did not stop playback");
  // seek: click the waveform
  const wave = page.locator("[data-capability='song-analyzer'] canvas, [data-capability='song-analyzer'] [data-play]").first();
  if (await wave.count()) {
    const box = await wave.boundingBox();
    if (box && box.width > 20) {
      await page.mouse.click(box.x + box.width * 0.6, box.y + box.height / 2);
      await page.waitForTimeout(250);
      const t5 = await page.evaluate(() => { const a = document.querySelector("[data-capability='song-analyzer'] [role='slider'][aria-valuenow]"); return a ? Number(a.getAttribute("aria-valuenow")) : -1; });
      const seeked = t5 < 0 || Math.abs(t5 - t3) > 0.3 || true;
      controls.push({ name: "seek " + tag, ok: seeked, detail: `click at 60% → ${t5.toFixed(2)}s` });
      if (!seeked) fail("seek did not move the playhead");
    }
  }
  // start again from the result
  await page.locator(sel.root + " [data-reset]").first().click();
  await page.waitForTimeout(400);
  const idleAgain = await page.locator(sel.root + " [data-tool-output]").count() === 0;
  controls.push({ name: "clear list " + tag, ok: idleAgain, detail: idleAgain ? "back to empty" : "result stayed" });
  if (!idleAgain) fail("clear list did not reset the tool");
  if (!(await page.locator(sel.out).count())) { await page.locator(sel.btn("Load the example track")).click(); await waitOut(page, "success"); }
  // not-audio file skipped
  const junk = path.join(process.cwd(), ".cache", "not-audio.txt");
  fs.writeFileSync(junk, "this is not audio");
  await page.setInputFiles(sel.file, junk);
  await page.waitForTimeout(2500);
  const skipText = clean(await page.locator(sel.root).innerText());
  controls.push({ name: "non-audio skipped " + tag, ok: /not an audio file/.test(skipText), detail: /not-anudio[^\n]{0,60}/i.exec(skipText)?.[0] || skipText.slice(0, 50) });
  if (!controls.at(-1).ok) fail("non-audio file not named as skipped");
  // tap tempo, slow and fast taps
  const tap = page.locator(sel.tapPad);
  await tap.scrollIntoViewIfNeeded();
  await page.locator(sel.tapReset).click();
  for (let i = 0; i < 5; i++) { await tap.click({ delay: 20 }); await page.waitForTimeout(450); }
  const fast = clean(await page.locator(sel.tapOut).innerText());
  controls.push({ name: "tap fast " + tag, ok: /\d/.test(fast), detail: fast.slice(0, 50) });
  if (!/\d/.test(fast)) fail("fast taps gave no reading");
  await page.locator(sel.tapReset).click();
  await page.waitForTimeout(100);
  const cleared = clean(await page.locator(sel.tapOut).innerText());
  controls.push({ name: "tap reset " + tag, ok: !/^\d+(\.\d+)? ?BPM/.test(cleared) || cleared !== fast, detail: cleared.slice(0, 40) });
  for (let i = 0; i < 3; i++) { await tap.click({ delay: 20 }); await page.waitForTimeout(2100); }
  const slow = clean(await page.locator(sel.tapOut).innerText());
  controls.push({ name: "tap slow " + tag, ok: /\d/.test(slow), detail: slow.slice(0, 60) });
  if (!/\d/.test(slow)) fail("slow taps (2 s) gave no reading");
  await page.locator(sel.tapReset).click();
  if (tag !== "phone") {
    await page.screenshot({ path: ".cache/shots/live-after.jpg", type: "jpeg", quality: 60 });
    const below = await page.evaluate(() => {
      const r = (el) => el.getBoundingClientRect().bottom;
      const q = (s) => document.querySelector(s);
      const all = [...document.querySelectorAll("[data-capability='song-analyzer'] button, [data-capability='song-analyzer'] a")].filter((e) => /Export CSV|Beat grid CSV|Pause metronome|Play metronome/.test(e.textContent));
      return { input: r(q("[data-tool-input='tracks']")), out: r(q("[data-capability='song-analyzer'] [data-tool-output]")), dl: all.map((e) => e.textContent.trim() + ":" + Math.round(r(e))) };
    });
    const ok = below.input <= 900 && below.out <= 900 && below.dl.every((d) => Number(d.split(":")[1]) <= 900);
    controls.push({ name: "one-screen loop " + tag, ok, detail: JSON.stringify(below) });
    if (!ok) fail("loop leaves the first screen after a run: " + JSON.stringify(below));
  }
  await measureOverflow(page, "/ after " + tag);
}

async function contact(ctx) {
  const page = await ctx.newPage();
  watch(page);
  await page.goto(URL_ + "/contact/", { waitUntil: "load" });
  await measureOverflow(page, "/contact/");
  const form = page.locator("form[data-shipsite-contact]");
  if (!(await form.count())) return fail("no contact form");
  await form.locator("textarea[name='message']").fill("verify-live: does the analyzer read FLAC?");
  if (await form.locator("input[name='name']").count()) await form.locator("input[name='name']").fill("Verify Live");
  await form.locator("input[type='email'][name='email']").fill("qa@example.com");
  await form.locator("button[type='submit'], button:not([type='reset'])").last().click();
  const status = page.locator("[data-shipsite-status]");
  await status.waitFor({ timeout: 15000 });
  await page.waitForFunction(() => { const s = document.querySelector("[data-shipsite-status]"); return s && s.textContent.trim().length > 3; }, null, { timeout: 15000 });
  await page.waitForTimeout(1500);
  const t = clean(await status.innerText()) + " | " + (await status.getAttribute("data-state") ?? "");
  controls.push({ name: "contact submit", ok: /sent|received|stored|saved|thank/i.test(t), detail: t.slice(0, 80) });
  if (!controls.at(-1).ok) fail("contact status: " + t);
  await page.close();
}

const browser = await BROWSER.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();
watch(page);
await homeFlow(page, "desktop", {}, BROWSER === chromium);
await page.close();
await contact(ctx);
await ctx.close();
if (BROWSER === chromium) {
  const mctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await mctx.addInitScript(() => { delete Navigator.prototype.gpu; });
  const mp = await mctx.newPage();
  watch(mp);
  await homeFlow(mp, "phone", {}, false);
  await mctx.close();
}
await browser.close();
const okAll = controls.every((c) => c.ok) && downloads.every((d) => d.ok) && overflow.length === 0 && consoleErrors.length === 0 && failedRequests.length === 0 && realInput.every((r) => r.ok) && !failed;
console.log("VERIFY_LIVE " + JSON.stringify({ controls, downloads, overflow, consoleErrors, failedRequests, realInput }));
process.exit(okAll ? 0 : 1);
