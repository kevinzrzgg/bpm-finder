// Pure in-browser audio analysis for BPM Finder — no dependencies, no upload.
// Pipeline: decode (the caller) → mono + decimation → spectral-flux onset
// envelope → comb-filter tempo with fine period/phase refinement → octave
// candidates → chroma → Krumhansl-Schmuckler key. Everything runs on typed
// arrays; nothing here touches the network or the DOM, so the same DSP is
// testable from Node.

export type AnalysisResult = {
  bpm: number;
  thirdCandidate: number | null;
  confidence: number;
  beatClarity: number;
  keyMatch: number;
  key: string;
  camelot: string;
  firstBeatSec: number;
  durationSec: number;
};

export type AnalysisHooks = {
  onStage?: (stage: "beat" | "key") => void;
  onProgress?: (fraction: number) => void;
  onProvisional?: (bpm: number) => void;
  cancelled?: () => boolean;
};

/** A file that decodes to no usable audio (empty or shorter than a beat). */
export class EmptyAudioError extends Error {}
export class CancelledError extends Error {
  constructor() {
    super("cancelled");
    this.name = "CancelledError";
  }
}

const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
const MAJOR_CAMELOT = ["8B", "3B", "10B", "5B", "12B", "7B", "2B", "9B", "4B", "11B", "6B", "1B"];
const MINOR_CAMELOT = ["5A", "12A", "7A", "2A", "9A", "4A", "11A", "6A", "1A", "8A", "3A", "10A"];
const KS_MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const KS_MINOR = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

const TARGET_SR = 11025;
const MAX_ANALYSIS_SEC = 300;
const WAVE_PEAKS = 1400;

const yieldToUi = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/** Downmix to mono and decimate toward ~11 kHz with a box average. */
export function monoDecimate(buffer: {
  sampleRate: number;
  numberOfChannels: number;
  duration: number;
  getChannelData(channel: number): Float32Array;
}): { mono: Float32Array; sampleRate: number } {
  const srIn = buffer.sampleRate;
  const factor = Math.max(1, Math.round(srIn / TARGET_SR));
  const srOut = srIn / factor;
  const outLen = Math.max(1, Math.floor(buffer.duration * srOut));
  const mono = new Float32Array(outLen);
  const chans: Float32Array[] = [];
  for (let c = 0; c < buffer.numberOfChannels; c++) chans.push(buffer.getChannelData(c));
  const inLen = Math.min(chans[0].length, Math.ceil(outLen * factor));
  for (let j = 0; j < outLen; j++) {
    const start = j * factor;
    const end = Math.min(inLen, start + factor);
    let sum = 0;
    let n = 0;
    for (let i = start; i < end; i++) {
      let frame = 0;
      for (let c = 0; c < chans.length; c++) frame += chans[c][i];
      sum += frame / chans.length;
      n++;
    }
    mono[j] = n > 0 ? sum / n : 0;
  }
  return { mono, sampleRate: srOut };
}

function fft(re: Float32Array, im: Float32Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const tr = re[i];
      re[i] = re[j];
      re[j] = tr;
      const ti = im[i];
      im[i] = im[j];
      im[j] = ti;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wRe = Math.cos(ang);
    const wIm = Math.sin(ang);
    const half = len >> 1;
    for (let i = 0; i < n; i += len) {
      let curRe = 1;
      let curIm = 0;
      for (let k = 0; k < half; k++) {
        const a = i + k;
        const b = a + half;
        const uRe = re[a];
        const uIm = im[a];
        const vRe = re[b] * curRe - im[b] * curIm;
        const vIm = re[b] * curIm + im[b] * curRe;
        re[a] = uRe + vRe;
        im[a] = uIm + vIm;
        re[b] = uRe - vRe;
        im[b] = uIm - vIm;
        const nRe = curRe * wRe - curIm * wIm;
        const nIm = curRe * wIm + curIm * wRe;
        curRe = nRe;
        curIm = nIm;
      }
    }
  }
}

function hannTable(n: number): Float32Array {
  const w = new Float32Array(n);
  for (let i = 0; i < n; i++) w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n);
  return w;
}

function medianOf(values: number[]): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** Spectral-flux onset envelope at ~43 frames per second. */
export async function onsetEnvelope(
  mono: Float32Array,
  sampleRate: number,
  hooks: AnalysisHooks,
): Promise<{ env: Float32Array; fps: number }> {
  const N = 1024;
  const hop = 256;
  const frames = Math.max(2, Math.floor((mono.length - N) / hop));
  const env = new Float32Array(frames);
  const win = hannTable(N);
  const re = new Float32Array(N);
  const im = new Float32Array(N);
  const bins = N / 2 + 1;
  const prev = new Float32Array(bins);
  const mags = new Float32Array(bins);
  let prevFilled = false;
  const chunk = 400;
  for (let start = 0; start < frames; start += chunk) {
    if (hooks.cancelled?.()) throw new CancelledError();
    const end = Math.min(frames, start + chunk);
    for (let f = start; f < end; f++) {
      const off = f * hop;
      for (let i = 0; i < N; i++) {
        re[i] = mono[off + i] * win[i];
        im[i] = 0;
      }
      fft(re, im);
      let flux = 0;
      for (let k = 1; k < bins; k++) {
        const mag = Math.sqrt(re[k] * re[k] + im[k] * im[k]);
        mags[k] = mag;
        if (prevFilled) {
          const d = mag - prev[k];
          if (d > 0) flux += d;
        } else {
          // Frame 0 has no previous frame: everything arrives from silence,
          // so its whole magnitude is an attack (a first click at t=0 must
          // surface as an onset, or the period fit loses the anchor beat).
          flux += mag;
        }
      }
      prev.set(mags);
      prevFilled = true;
      env[f] = flux;
    }
    hooks.onProgress?.(0.1 + 0.35 * (end / frames));
    await yieldToUi();
  }
  // 3-tap smoothing, then normalise by the median so long quiet passages
  // don't flatten the envelope.
  const smooth = new Float32Array(frames);
  for (let f = 0; f < frames; f++) {
    const a = env[Math.max(0, f - 1)];
    const b = env[f];
    const c = env[Math.min(frames - 1, f + 1)];
    smooth[f] = (a + b + c) / 3;
  }
  const med = medianOf(Array.from(smooth)) || 1;
  for (let f = 0; f < frames; f++) smooth[f] /= med;
  return { env: smooth, fps: sampleRate / hop };
}

function pulseVal(env: Float32Array, period: number, phase: number, w = 0.18): number {
  let v = 0;
  const inv = 1 / period;
  for (let i = 0; i < env.length; i++) {
    let d = (i - phase) * inv;
    d -= Math.round(d);
    const ad = Math.abs(d);
    if (ad < w) v += env[i] * (1 - ad / w);
  }
  return v;
}

function pulsePhase(env: Float32Array, period: number, w = 0.09): { phi: number; val: number } {
  const steps = Math.max(12, Math.round(period * 2));
  let phi = 0;
  let val = -Infinity;
  for (let s = 0; s < steps; s++) {
    const p = (s / steps) * period;
    const v = pulseVal(env, period, p, w);
    if (v > val) {
      val = v;
      phi = p;
    }
  }
  return { phi, val };
}

type TempoReading = {
  bpm: number;
  thirdCandidate: number | null;
  confidence: number;
  beatClarity: number;
  firstBeatSec: number;
};

async function tempoAndPhase(
  env: Float32Array,
  fps: number,
  hooks: AnalysisHooks,
  mono: Float32Array,
  sr: number,
): Promise<TempoReading> {
  const m = env.length;
  const minLag = Math.max(4, Math.floor((fps * 60) / 200));
  const maxLag = Math.min(m - 4, Math.ceil((fps * 60) / 55));
  const acMax = Math.min(m - 2, maxLag * 4 + 2);
  let mean = 0;
  for (let i = 0; i < m; i++) mean += env[i];
  mean /= m;
  const ac = new Float32Array(acMax + 1);
  for (let lag = 1; lag <= acMax; lag++) {
    let s = 0;
    const n = m - lag;
    for (let i = 0; i < n; i++) s += (env[i] - mean) * (env[i + lag] - mean);
    ac[lag] = s / n;
  }
  hooks.onProgress?.(0.45);
  await yieldToUi();

  const acAt = (L: number): number => {
    const i = Math.floor(L);
    const f = L - i;
    if (i + 1 <= acMax) return ac[i] * (1 - f) + ac[i + 1] * f;
    return ac[Math.min(i, acMax)];
  };
  const comb = (L: number): number => acAt(L) + 0.5 * acAt(2 * L) + 0.333 * acAt(3 * L) + 0.25 * acAt(4 * L);

  const grid: { L: number; s: number }[] = [];
  let best = { L: minLag, s: -Infinity };
  for (let L = minLag; L <= maxLag; L += 0.25) {
    const s = comb(L);
    grid.push({ L, s });
    if (s > best.s) best = { L, s };
  }
  const scores = grid.map((g) => g.s);
  const med = medianOf(scores);
  // Third candidate: strongest comb peak outside the chosen tempo's octave
  // family (±5% of bpm·2^k, which the ÷2 / 2× pills already cover).
  const inFamily = (L: number, ref: number): boolean => {
    for (let k = -2; k <= 2; k++) {
      const target = ref * Math.pow(2, k);
      if (Math.abs(L - target) < target * 0.05) return true;
      // A 3:2 relative (dotted or triplet pulse) lands on the same beat
      // grid every other bar, so it is not a rival reading either.
      for (const r of [1.5, 2 / 3, 3, 1 / 3]) {
        const t3 = ref * r * Math.pow(2, k);
        if (Math.abs(L - t3) < t3 * 0.05) return true;
      }
    }
    return false;
  };
  let third: { L: number; s: number } | null = null;
  for (const g of grid) {
    if (inFamily(g.L, best.L)) continue;
    const isLocalMax = g.s >= comb(g.L - 0.25) && g.s >= comb(g.L + 0.25);
    if (!isLocalMax) continue;
    if (!third || g.s > third.s) third = { L: g.L, s: g.s };
  }

  if (hooks.cancelled?.()) throw new CancelledError();

  // Candidate choice. The tallest autocorrelation peak is often the two-beat
  // or one-bar lag (their multiples all land on strong hits), which reads a
  // 120 BPM song as 60 or 30. Score each candidate as a phase-aligned pulse
  // grid over the whole envelope instead: total onset energy on the grid
  // (a finer grid that still catches every onset scores higher than a
  // coarser one) times the mean per tooth squared (a grid finer than the
  // beat is diluted by its empty teeth). Candidates are the comb's local
  // maxima plus their ÷2, ÷3 and ×2 relatives.
  // Onset frames carry the grid scoring: only frames above the envelope's
  // median matter, and the first 90 s are enough to tell a beat from a bar.
  const mUse = Math.min(m, Math.floor(90 * fps));
  const onT: number[] = [];
  const onV: number[] = [];
  for (let i = 0; i < mUse; i++) {
    if (env[i] > 1) {
      onT.push(i);
      onV.push(env[i]);
    }
  }
  const nOn = onT.length;
  // Sum over teeth of (mean onset strength on the tooth)^2. A grid twice as
  // coarse keeps only half the teeth (half the score); one twice as fine adds
  // teeth that are weak or empty (also a lower score). Each candidate period
  // is scanned finely because over 90 s a period error of a few thousandths
  // of a frame drifts the grid off its onsets.
  const gridScore = (P: number, phiOut?: { phi: number }): number => {
    if (nOn < 8) return 0;
    const bins = Math.round(P * 2);
    const hist = new Float32Array(bins);
    for (let i = 0; i < nOn; i++) hist[Math.floor(((onT[i] % P) / P) * bins) % bins] += onV[i];
    const teeth = mUse / P;
    let top = 0;
    let topPhi = 0;
    for (let b = 0; b < bins; b++) {
      const val =
        hist[b] +
        0.58 * (hist[(b + 1) % bins] + hist[(b + bins - 1) % bins]) +
        0.08 * (hist[(b + 2) % bins] + hist[(b + bins - 2) % bins]);
      const sc = (Math.pow(val, 1.5)) / (1.44 * teeth);
      if (sc > top) {
        top = sc;
        topPhi = (b / bins) * P;
      }
    }
    if (phiOut) phiOut.phi = topPhi;
    return top;
  };
  type Cand = { L: number; s: number; g: number };
  const cands: Cand[] = [];
  const tryCand = (L0: number) => {
    if (L0 < minLag || L0 > maxLag) return;
    if (cands.some((c) => Math.abs(c.L - L0) < 0.3)) return;
    let top = { L: L0, g: -Infinity };
    for (let P = Math.max(minLag, L0 - 0.75); P <= Math.min(maxLag, L0 + 0.75); P += 0.05) {
      const g = gridScore(P);
      if (g > top.g) top = { L: P, g };
    }
    for (let P = top.L - 0.05; P <= top.L + 0.05; P += 0.005) {
      if (P < minLag || P > maxLag) continue;
      const g = gridScore(P);
      if (g > top.g) top = { L: P, g };
    }
    cands.push({ L: top.L, g: top.g, s: comb(top.L) });
  };
  for (let i = 1; i < grid.length - 1; i++) {
    const g = grid[i];
    if (g.s >= grid[i - 1].s && g.s > grid[i + 1].s && g.s > med) tryCand(g.L);
  }
  for (const c of [...cands].sort((a, b) => b.s - a.s).slice(0, 10)) {
    tryCand(c.L / 2);
    tryCand(c.L / 3);
    tryCand(c.L * 2);
    tryCand(c.L * 1.5);
    tryCand(c.L / 1.5);
  }
  const best0 = { L: best.L, s: best.s };
  let chosen: Cand = { L: best.L, s: best.s, g: -Infinity };
  // Pulse-grid scores lean to the coarser grid whenever the energy repeats
  // at both levels (a two-beat chord change under a four-beat phrase), which
  // read a clean 120 BPM click track as 60. Weight each candidate by a log
  // tempo prior centred on 120 BPM (Ellis 2007: one octave wide), so a finer
  // grid wins when both explain the onsets about equally.
  const prior = (L: number): number => {
    const oct = Math.log2((60 * fps) / L / 120);
    return Math.exp(-0.5 * (oct / 0.9) ** 2);
  };
  const scored = cands.map((c) => ({ c, v: c.g * prior(c.L) }));
  for (const { c, v } of scored) {
    if (v > chosen.g * prior(chosen.L)) chosen = { L: c.L, s: c.s, g: c.g };
  }
  if (chosen.g > 0) best = { L: chosen.L, s: chosen.s };

  // The third candidate is the strongest comb peak outside the chosen grid's
  // octave family (those the ÷2 / 2× pills already reach).
  third = null;
  for (const g of grid) {
    if (inFamily(g.L, best.L)) continue;
    const isLocalMax = g.s >= comb(g.L - 0.25) && g.s >= comb(g.L + 0.25);
    if (isLocalMax && (!third || g.s > third.s)) third = { L: g.L, s: g.s };
  }

  // Phase fit at the winning period, then a fine period sweep around it so a
  // clean 120.0 BPM grid reads as 120.0, not 119.4.
  const phase0 = pulsePhase(env, best.L);
  // Fine period sweep with narrow comb teeth (they peak sharply on the true
  // grid), then a micro sweep to settle the last hundredths of a frame, so a
  // clean 120.0 BPM grid reads as exactly 120.0.
  let bestP = best.L;
  let bestV = -Infinity;
  for (let P = Math.max(minLag, best.L - 1.0); P <= Math.min(maxLag, best.L + 1.0); P += 0.02) {
    if (hooks.cancelled?.()) throw new CancelledError();
    const v = pulseVal(env, P, phase0.phi * (P / best.L), 0.09);
    if (v > bestV) {
      bestV = v;
      bestP = P;
    }
  }
  for (let P = Math.max(minLag, bestP - 0.08); P <= Math.min(maxLag, bestP + 0.08); P += 0.004) {
    if (hooks.cancelled?.()) throw new CancelledError();
    const v = pulseVal(env, P, phase0.phi * (P / best.L), 0.05);
    if (v > bestV) {
      bestV = v;
      bestP = P;
    }
  }
  // Onset frames are integers, so the comb grid alone floors near the frame
  // width. Refine the period from the parabolic peak times of strong onsets
  // near the winning period; keep the sweep value when too few are found.
  const combScore = (P: number): number => {
    let s = -Infinity;
    for (let q = 0; q < 24; q++) {
      const v = pulseVal(env, P, (q / 24) * P, 0.09);
      if (v > s) s = v;
    }
    return s;
  };
  const refined = refinePeriod(env, bestP, fps, mono, sr);
  const sweepP = bestP;
  if (refined > 0 && combScore(refined) >= 0.9 * combScore(sweepP)) {
    // The onset fit holds as a grid, and it is the sharper estimator: a
    // least-squares slope over onset times resolves ~1e-3 of a frame where
    // the comb's argmax resolves ~0.02, so it sets the period and the rescan
    // below is skipped — a coarser polish must not overwrite a sharper read.
    bestP = refined;
  } else {
    // Fine rescan: polish the sweep winner within 1% with the phase-aligned
    // pulse comb, re-optimising the phase coarsely at each candidate. (A
    // lag-product autocorrelation cannot do this: on a frame-quantised onset
    // train with a non-integer period it is flat between neighbouring frames
    // — every lag splits each pulse pair's weight across the two adjacent
    // frames — so its "peak" is set by window edges and attack asymmetry, and
    // it pinned exact-tempo readings to the scan edge, up to 1% off.)
    if (hooks.cancelled?.()) throw new CancelledError();
    const pLo = bestP * 0.99;
    const pHi = bestP * 1.01;
    const steps = 80;
    const scores: number[] = [];
    let bestP2 = bestP;
    let bestS = -Infinity;
    for (let s = 0; s <= steps; s++) {
      const P = pLo + ((pHi - pLo) * s) / steps;
      let sc = -Infinity;
      for (let q = 0; q < 24; q++) {
        const v = pulseVal(env, P, (q / 24) * P, 0.09);
        if (v > sc) sc = v;
      }
      scores.push(sc);
      if (sc > bestS) {
        bestS = sc;
        bestP2 = P;
      }
    }
    const idx = Math.round(((bestP2 - pLo) / (pHi - pLo)) * steps);
    if (idx > 0 && idx < steps) {
      const y0 = scores[idx - 1];
      const y1 = scores[idx];
      const y2 = scores[idx + 1];
      const den = y0 - 2 * y1 + y2;
      if (den < 0) {
        const d = (0.5 * (y0 - y2)) / den;
        if (d > -1 && d < 1) bestP2 = pLo + ((pHi - pLo) * (idx + d)) / steps;
      }
    }
    bestP = bestP2;
  }
  const finalPhase = pulsePhase(env, bestP);
  const bestPhi = finalPhase.phi;
  hooks.onProgress?.(0.55);

  const bpm = (60 * fps) / bestP;
  const thirdBpm =
    third && third.s > med * 1.1 && Math.abs(third.L - best.L) > 1 ? (60 * fps) / third.L : null;

  // Beat clarity: how tightly the strong onsets cluster on the winning grid.
  const strong: number[] = [];
  let envMax = 0;
  for (let i = 0; i < m; i++) envMax = Math.max(envMax, env[i]);
  const thresh = envMax * 0.35;
  for (let i = 1; i < m - 1; i++) {
    if (env[i] >= thresh && env[i] >= env[i - 1] && env[i] >= env[i + 1]) strong.push(i / fps);
  }
  let sumCos = 0;
  let sumSin = 0;
  const beatSec = 60 / bpm;
  for (const t of strong) {
    const ang = 2 * Math.PI * ((t / beatSec) % 1);
    sumCos += Math.cos(ang);
    sumSin += Math.sin(ang);
  }
  const R = (periodSec: number): number => {
    let c = 0;
    let si = 0;
    for (const t of strong) {
      const ang = 2 * Math.PI * ((t / periodSec) % 1);
      c += Math.cos(ang);
      si += Math.sin(ang);
    }
    return strong.length ? Math.sqrt(c * c + si * si) / strong.length : 0;
  };
  // A beat that also carries off-beat hits (hi-hats, chords on the "and")
  // clusters on the beat's half or sixteenth as tightly as a click train
  // clusters on the beat, so clarity is the tightest of those locks (a
  // sixteenth grid, discounted slightly, still belongs to the same beat).
  const clarity = Math.max(R(beatSec), R(beatSec / 2), 0.9 * R(beatSec / 4));
  const beatClarity = Math.max(0, Math.min(100, Math.round(clarity * 100)));

  // Confidence: the winning tempo's dominance over the best non-family peak,
  // blended with the grid clarity.
  const rival = third ? third.s : med * 1.05;
  const dominance = Math.max(0, Math.min(1, 1 - rival / Math.max(best.s, 1e-9)));;
  const confidence = Math.max(1, Math.min(100, Math.round(100 * (0.55 * Math.pow(dominance, 0.6) + 0.45 * clarity))));

  return {
    bpm: Math.round(bpm * 10) / 10,
    thirdCandidate: thirdBpm ? Math.round(thirdBpm * 10) / 10 : null,
    confidence,
    beatClarity,
    firstBeatSec: Math.round(((bestPhi / fps) % beatSec) * 1000) / 1000,
  };
}

/** Median of all pairwise slopes — the Theil–Sen estimator. */
function theilSenSlope(ks: number[], ts: number[]): number {
  const n = ks.length;
  const slopes: number[] = [];
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const dk = ks[j] - ks[i];
      if (dk !== 0) slopes.push((ts[j] - ts[i]) / dk);
    }
  }
  if (!slopes.length) return 0;
  slopes.sort((a, b) => a - b);
  const mid = slopes.length >> 1;
  return slopes.length % 2 ? slopes[mid] : (slopes[mid - 1] + slopes[mid]) / 2;
}

function refinePeriod(
  env: Float32Array,
  periodFrames: number,
  fps: number,
  mono?: Float32Array,
  sr?: number,
): number {
  const target = periodFrames / fps;
  let mx = 0;
  for (let i = 0; i < env.length; i++) if (env[i] > mx) mx = env[i];
  if (mx <= 0) return -1;
  const th = mx * 0.15;
  const times: number[] = [];
  for (let i = 1; i < env.length - 1; i++) {
    if (env[i] > env[i - 1] && env[i] >= env[i + 1] && env[i] >= th) {
      const den = env[i - 1] - 2 * env[i] + env[i + 1];
      const delta = den !== 0 ? (0.5 * (env[i - 1] - env[i + 1])) / den : 0;
      if (delta > -0.5 && delta < 0.5) times.push((i + delta) / fps);
    }
  }
  if (times.length < 2) return -1;
  // Sample-resolution onset re-pick: spectral flux localizes an onset only to
  // one envelope frame, and that quantization rides the fitted slope. For
  // each flux peak, go back to the waveform and find the exact energy rise,
  // then fit on those. Kept only when most re-picks stay on the flux grid, so
  // soft, smeared musical onsets keep the envelope estimate.
  let fit = times;
  if (mono && sr && mono.length > 2) {
    const hop = sr / fps;
    const w = Math.max(6, Math.round(hop / 4));
    const picked: number[] = [];
    let agree = 0;
    for (const t of times) {
      // The flux timestamp marks the start of the 1024-sample frame that
      // caught the attack, but the attack itself sits near that frame's
      // centre, about two hops later than the flux time. Centre the search
      // there, with room either side for parabolic jitter.
      const c = Math.round(t * sr) + Math.round(hop * 2);
      const a = Math.max(0, c - Math.round(hop * 1.5));
      const b = Math.min(mono.length - 1, c + Math.round(hop * 2));
      let bestS = -1;
      let bestV = -Infinity;
      for (let i = a; i <= b; i++) {
        let e1 = 0;
        let e2 = 0;
        for (let k = 0; k < w; k++) {
          const p = i - k;
          if (p >= 0) e1 += mono[p] * mono[p];
          const q = i + k;
          if (q < mono.length) e2 += mono[q] * mono[q];
        }
        const s = e2 - e1;
        if (s > bestV) {
          bestV = s;
          bestS = i;
        }
      }
      const tp = bestS / sr;
      if (bestS > a && bestS < b && Math.abs(tp - t) <= 4 / fps) agree++;
      picked.push(tp);
    }
    if (picked.length >= 2 && agree * 5 >= picked.length * 2) {
      fit = picked;
    }
  }
  // Candidate periods: the sweep's own target, the median gap between
  // detected onsets (recovers a sweep that landed on a wrong multiple), and
  // their halves and doubles. Fit each by least squares of onset time against
  // beat index — a clean grid's frame noise averages out in the slope — and
  // keep the best-supported candidate: most points matched wins, then the
  // residual, then closeness to the sweep's own reading.
  const tSweep = periodFrames / fps;
  const gaps: number[] = [];
  for (let i = 1; i < fit.length; i++) gaps.push(fit[i] - fit[i - 1]);
  gaps.sort((x, y) => x - y);
  const pMed = gaps[Math.floor(gaps.length / 2)];
  const cands = [pMed, pMed * 2, pMed / 2, tSweep, tSweep * 2, tSweep / 2];
  let bestSlope = -1;
  let bestScore = -Infinity;
  for (const c0 of cands) {
    // A refinement, not a second octave decision: the comb and the pulse-grid
    // scoring above already chose the beat. On dense onsets (a melodic run
    // between the beats) the median gap is a sixteenth and the best-supported
    // fit jumped to the bar, reading a 120 BPM click track as 32.7.
    if (!(c0 > 0) || c0 < tSweep * 0.9 || c0 > tSweep * 1.1) continue;
    const t0 = fit[0];
    const ks: number[] = [];
    const vs: number[] = [];
    for (const t of fit) {
      const k = Math.round((t - t0) / c0);
      if (Math.abs(t - t0 - k * c0) <= c0 * 0.25) {
        ks.push(k);
        vs.push(t);
      }
    }
    let n = ks.length;
    if (n < 2) continue;
    // Robust fit, two passes. A plain least-squares slope lets a couple of
    // off-centre picks tilt the whole grid — an early first hit or a late
    // transient rotates the line around the middle of the file, which moved
    // steady 120 BPM material by a tenth of a BPM. The slope is the Theil–Sen
    // estimator (median of all pairwise slopes): at the seven or eight onsets
    // a short loop gives, a MAD threshold clips nothing because sigma follows
    // the very noise being measured, so the estimator itself must resist the
    // tilt — the median does. On clean grids every pairwise slope agrees and
    // it is exact. Points off the line by more than max(3 sigma, 3% of the
    // slot) still drop, and the slope is re-taken on the survivors.
    let keepK = ks;
    let keepT = vs;
    let slope = 0;
    for (let pass = 0; pass < 2; pass++) {
      slope = theilSenSlope(keepK, keepT);
      if (!(slope > 0)) break;
      n = keepK.length;
      const offs: number[] = [];
      for (let i = 0; i < n; i++) offs.push(keepT[i] - slope * keepK[i]);
      offs.sort((x, y) => x - y);
      const om = offs.length >> 1;
      const icept = offs.length % 2 ? offs[om] : (offs[om - 1] + offs[om]) / 2;
      const residuals: number[] = [];
      for (let i = 0; i < n; i++) residuals.push(keepT[i] - (icept + slope * keepK[i]));
      const sortedR = [...residuals].sort((x, y) => x - y);
      const med = sortedR[Math.floor(n / 2)];
      const devs = residuals.map((e) => Math.abs(e - med)).sort((x, y) => x - y);
      const sigma = 1.4826 * devs[Math.floor(n / 2)];
      const lim = Math.max(3 * sigma, c0 * 0.03);
      const k2: number[] = [];
      const t2: number[] = [];
      for (let i = 0; i < n; i++) {
        if (Math.abs(residuals[i] - med) <= lim) {
          k2.push(keepK[i]);
          t2.push(keepT[i]);
        }
      }
      if (k2.length < 3 || k2.length === n) break;
      keepK = k2;
      keepT = t2;
    }
    n = keepK.length;
    let rss = 0;
    for (let i = 0; i < n; i++) {
      const e = keepT[i] - (t0 + slope * keepK[i]);
      rss += e * e;
    }
    const rms = Math.sqrt(rss / n);
    const score = n - (rms / c0) * 8 - Math.abs(slope - tSweep) / (c0 * 4);
    if (score > bestScore) {
      bestScore = score;
      bestSlope = slope;
    }
  }
  if (bestSlope <= 0) return -1;
  // Sample-level lock: the envelope hops are coarse (2-3 ms), so the median fit still
  // carries a fraction of a percent of error. Re-measure the period against a
  // sample-resolution energy-rise curve with a 2.5 ms window (short enough to see
  // a click's attack): a coarse grid search (periods within ±1% of the fit at
  // a 0.025% step, every phase) finds the grid collecting the most rise, a
  // fine pass narrows it, then every beat is snapped to the start of its attack
  // and a line is fitted through them (slope = the period). This is a
  // measurement, not a snap: a track whose onsets are not evenly spaced lands
  // wherever its attacks start.
  if (!mono || !sr) return bestSlope * fps;
  const n = mono.length;
  const w = Math.max(3, Math.round(sr / 400));
  const cum = new Float64Array(n + 1);
  for (let i = 0; i < n; i += 1) cum[i + 1] = cum[i] + mono[i] * mono[i];
  let rMax = 0;
  for (let i = w; i + w <= n; i += 1) {
    const v = cum[i + w] - 2 * cum[i] + cum[i - w];
    if (v > rMax) rMax = v;
  }
  if (!(rMax > 0)) return bestSlope * fps;
  const rise = new Float32Array(n);
  for (let i = w; i + w <= n; i += 1) {
    const v = cum[i + w] - 2 * cum[i] + cum[i - w];
    rise[i] = v > 0 ? v / rMax : 0;
  }
  const mid = times[times.length >> 1];
  const slopeSamples = bestSlope * sr;
  const span = [w, n - w];
  const gridScore = (p: number, origin: number): number => {
    const k0 = Math.ceil((span[0] - p - origin) / p);
    const k1 = Math.floor((span[1] + p - origin) / p);
    let s = 0;
    let c = 0;
    for (let i = k0; i <= k1; i += 1) {
      const x = origin + i * p;
      if (x < w || x >= n - w) continue;
      const j = Math.floor(x);
      const f = x - j;
      s += rise[j] + (rise[j + 1] - rise[j]) * f;
      c += 1;
    }
    return c > 0 ? s / c : 0;
  };
  // Best phase for one period: the phase is swept no coarser than the rise
  // window, so a narrow attack is never stepped over.
  const bestPhase = (p: number): number => {
    let origin = mid;
    let bestV = -1;
    const phStep = Math.max(1, Math.round(w / 4));
    const phases = Math.ceil(p / phStep);
    for (let ph = 0; ph < phases; ph += 1) {
      const o = mid + (ph / phases) * p;
      const v = gridScore(p, o);
      if (v > bestV) {
        bestV = v;
        origin = o;
      }
    }
    return origin;
  };
  // Coarse pass: the period within ±1% of the fit that collects the most rise.
  let bestP = slopeSamples;
  let bestOrigin = mid;
  let bestV = -1;
  for (let pi = -40; pi <= 40; pi += 1) {
    const p = slopeSamples * (1 + pi / 4000);
    const origin = bestPhase(p);
    const v = gridScore(p, origin);
    if (v > bestV) {
      bestV = v;
      bestP = p;
      bestOrigin = origin;
    }
  }
  // Fine pass: a hundredth of the coarse step around the best period, each with
  // its own best phase.
  const stepP = bestP / 4000;
  let fineP = bestP;
  let fineO = bestOrigin;
  let fineV = bestV;
  for (let pi = -100; pi <= 100; pi += 1) {
    const p = bestP + (pi / 100) * stepP;
    const origin = bestPhase(p);
    const v = gridScore(p, origin);
    if (v > fineV) {
      fineV = v;
      fineP = p;
      fineO = origin;
    }
  }
  // Snap every beat of the fine grid to its attack and fit
  // a straight line through the snapped positions (slope = the period), which
  // averages out the jitter of single attacks.
  const k0 = Math.ceil((span[0] - fineO) / fineP);
  const k1 = Math.floor((span[1] - fineO) / fineP);
  let sn = 0, sx = 0, sy = 0, sxx = 0, sxy = 0;
  for (let i = k0; i <= k1; i += 1) {
    const x = Math.round(fineO + i * fineP);
    if (x - w < w || x + w >= n - w) continue;
    let top = -1;
    for (let j = x - w; j <= x + w; j += 1) if (rise[j] > top) top = rise[j];
    // The attack starts where the rise first climbs, not at its peak: a beat's
    // peak lands wherever its own loudest sample is, its start is the beat.
    const level = Math.max(0.03, 0.08 * top);
    let at = x;
    for (let j = x - w; j <= x + w; j += 1) {
      if (rise[j] > level) { at = j; break; }
    }
    sn += 1; sx += i; sy += at; sxx += i * i; sxy += i * at;
  }
  const p = sn >= 2 && sn * sxx - sx * sx !== 0 ? (sn * sxy - sx * sy) / (sn * sxx - sx * sx) : fineP;
  return (p / sr) * fps;
}

/** Chroma energies from a coarser pass, then Krumhansl-Schmuckler correlation. */
export async function keyFromChroma(
  mono: Float32Array,
  sampleRate: number,
  hooks: AnalysisHooks,
): Promise<{ key: string; camelot: string; keyMatch: number }> {
  const N = 4096;
  const hop = 2048;
  const frames = Math.max(1, Math.floor((mono.length - N) / hop));
  const chroma = new Float64Array(12);
  const win = hannTable(N);
  const re = new Float32Array(N);
  const im = new Float32Array(N);
  const binHz = sampleRate / N;
  const lowBin = Math.max(2, Math.ceil(60 / binHz));
  const highBin = Math.min(N / 2, Math.floor(5200 / binHz));
  const chunk = 120;
  for (let start = 0; start < frames; start += chunk) {
    if (hooks.cancelled?.()) throw new CancelledError();
    const end = Math.min(frames, start + chunk);
    for (let f = start; f < end; f++) {
      const off = f * hop;
      for (let i = 0; i < N; i++) {
        re[i] = mono[off + i] * win[i];
        im[i] = 0;
      }
      fft(re, im);
      for (let k = lowBin; k <= highBin; k++) {
        const mag = Math.sqrt(re[k] * re[k] + im[k] * im[k]);
        if (mag < 1e-6) continue;
        const hz = k * binHz;
        const midi = 69 + 12 * Math.log2(hz / 440);
        const pc = ((Math.round(midi) % 12) + 12) % 12;

        // The bass voice usually carries the tonic; weight low octaves so a

        // chord's root out-weighs its third and fifth stacked above it.

        const bass = midi < 55 ? 2.2 : midi < 67 ? 1.4 : 1;

        // Magnitude, not its square root: the root compresses the peaks and
        // lifts the noise floor, so on a quiet or 8-bit file the thousands of
        // noise bins (clicks, quantisation) outvote the few tonal peaks and
        // the key flips between sample rates (C major at 8 kHz, C minor at
        // 11 kHz on one file). A tonal peak must dominate its own noise.
        chroma[pc] += mag * bass;
      }
    }
    hooks.onProgress?.(0.55 + 0.4 * (end / frames));
    await yieldToUi();
  }
  // Normalise, then correlate with the 24 rotated profiles.
  let energy = 0;
  for (let i = 0; i < 12; i++) energy += chroma[i] * chroma[i];
  const norm = Math.sqrt(energy) || 1;
  const vec = Array.from(chroma, (v) => v / norm);
  const chromaMean = vec.reduce((a, b) => a + b, 0) / 12;
  const centered = vec.map((v) => v - chromaMean);
  let bestR = -2;
  let bestPc = 0;
  let bestMinor = false;
  for (let minor = 0; minor < 2; minor++) {
    const profile = minor ? KS_MINOR : KS_MAJOR;
    const pMean = profile.reduce((a, b) => a + b, 0) / 12;
    const pCentered = profile.map((v) => v - pMean);
    let pNorm = 0;
    for (const v of pCentered) pNorm += v * v;
    pNorm = Math.sqrt(pNorm);
    for (let shift = 0; shift < 12; shift++) {
      let dot = 0;
      for (let i = 0; i < 12; i++) dot += centered[i] * pCentered[(i - shift + 12) % 12];
      const r = dot / pNorm;
      if (r > bestR) {
        bestR = r;
        bestPc = shift;
        bestMinor = minor === 1;
      }
    }
  }
  const tonic = NOTE_NAMES[bestPc];
  return {
    key: bestMinor ? `${tonic} minor` : `${tonic} major`,
    camelot: bestMinor ? MINOR_CAMELOT[bestPc] : MAJOR_CAMELOT[bestPc],
    keyMatch: Math.max(0, Math.min(100, Math.round(bestR * 100))),
  };
}

/** Waveform peaks for the readout canvas. */
function wavePeaks(mono: Float32Array): Float32Array {
  const peaks = new Float32Array(WAVE_PEAKS);
  const size = mono.length / WAVE_PEAKS;
  for (let b = 0; b < WAVE_PEAKS; b++) {
    const start = Math.floor(b * size);
    const end = Math.min(mono.length, Math.floor((b + 1) * size));
    let peak = 0;
    for (let i = start; i < end; i++) {
      const a = Math.abs(mono[i]);
      if (a > peak) peak = a;
    }
    peaks[b] = peak;
  }
  return peaks;
}

/**
 * Full DSP pass over a mono signal. `durationSec` is the source duration (the
 * analysis caps at 5 minutes of audio; tempo and key of a long set opener
 * carry through the track).
 */
export async function analyzeMono(
  mono: Float32Array,
  sampleRate: number,
  durationSec: number,
  hooks: AnalysisHooks = {},
): Promise<{ result: AnalysisResult; peaks: Float32Array }> {
  const { env, fps } = await onsetEnvelope(mono, sampleRate, hooks);
  const tempo = await tempoAndPhase(env, fps, hooks, mono, sampleRate);
  hooks.onProvisional?.(tempo.bpm);
  if (hooks.cancelled?.()) throw new CancelledError();
  const key = await keyFromChroma(mono, sampleRate, hooks);
  hooks.onProgress?.(0.97);
  const peaks = wavePeaks(mono);
  hooks.onProgress?.(1);
  return {
    result: {
      bpm: tempo.bpm,
      thirdCandidate: tempo.thirdCandidate,
      confidence: tempo.confidence,
      beatClarity: tempo.beatClarity,
      firstBeatSec: tempo.firstBeatSec,
      durationSec,
      key: key.key,
      camelot: key.camelot,
      keyMatch: key.keyMatch,
    },
    peaks,
  };
}
