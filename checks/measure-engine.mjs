// Recomputes the analyzer's tempo on the deployed site with inputs of known tempo:
// a synthesized click track at 128 BPM and 90 BPM, and the example track (120 BPM, A major).
import { chromium } from "playwright";
import fs from "fs";
import path from "path";
const URL_ = process.env.SHIPSITE_URL;
if (!URL_) { console.log('MEASURE {"name":"engine","ok":false,"value":0,"detail":"no SHIPSITE_URL"}'); process.exit(1); }
const root = "[data-capability='song-analyzer']";
function clickWav(bpm) {
  const sr = 22050, sec = 30, n = sr * sec, period = 60 / bpm;
  const data = Buffer.alloc(44 + n * 2);
  data.write("RIFF", 0); data.writeUInt32LE(36 + n * 2, 4); data.write("WAVEfmt ", 8);
  data.writeUInt32LE(16, 16); data.writeUInt16LE(1, 20); data.writeUInt16LE(1, 22);
  data.writeUInt32LE(sr, 24); data.writeUInt32LE(sr * 2, 28); data.writeUInt16LE(2, 32); data.writeUInt16LE(16, 34);
  data.write("data", 36); data.writeUInt32LE(n * 2, 40);
  let next = 0.1;
  for (let i = 0; i < n; i++) {
    const t = i / sr; let v = 0;
    if (t >= next && t < next + 0.02) v = Math.sin(2 * Math.PI * 1000 * (t - next)) * 0.8 * (1 - (t - next) / 0.02);
    if (t >= next + 0.02) next += period;
    data.writeInt16LE(Math.round(v * 32767), 44 + i * 2);
  }
  return data;
}
const rows = [];
let ok = true;
const b = await chromium.launch(); const p = await b.newPage();
await p.goto(URL_ + "/", { waitUntil: "load" });
for (const bpm of [128, 90]) {
  const f = path.join(process.cwd(), ".cache", `click-${bpm}.wav`); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, clickWav(bpm));
  await p.setInputFiles(root + " input[type=file]", f);
  await p.waitForSelector(root + " [data-tool-output][data-state='success']", { timeout: 120000 });
  await p.waitForTimeout(300);
  const got = await p.evaluate((r) => Number(document.querySelector(r + " .bpm-value")?.textContent.replace(/[^0-9.]/g, "")), root);
const ratio = got / bpm, near = Math.abs(ratio - 1) < 0.015 || Math.abs(ratio - 2) < 0.03 || Math.abs(ratio - 0.5) < 0.0075;
  const exact = Math.abs(ratio - 1) < 0.015;
  rows.push({ name: `click track ${bpm} BPM`, ok: near && exact, value: got, detail: exact ? "read at the true tempo" : near ? "read at half/double" : "off" });
  await p.locator(root + " button", { hasText: "Clear list" }).first().click().catch(() => {});
  await p.waitForTimeout(500);
}
await p.locator(root + " button", { hasText: "Load the example track" }).click();
await p.waitForSelector(root + " [data-tool-output][data-state='success']", { timeout: 120000 });
const text = await p.locator(root + " .readout").innerText();
const eBpm = Number(/(\d+(?:\.\d+)?)\s*BPM/.exec(text)?.[1]);
rows.push({ name: "example track tempo", ok: Math.abs(eBpm - 120) < 1.5, value: eBpm, unit: "BPM", detail: "bounds 118.5..121.5; readout: " + text.replace(/\s+/g, " ").slice(0, 90) });
rows.push({ name: "example track key", ok: /A major/.test(text), value: /A major/.test(text) ? 1 : 0, detail: "A major shown" });
await b.close();
for (const r of rows) { if (!r.ok) ok = false; console.log("MEASURE " + JSON.stringify({ unit: r.unit ?? "BPM", bounds: "true tempo", ...r })); }
process.exit(ok ? 0 : 1);
