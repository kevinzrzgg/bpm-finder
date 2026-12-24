"use client";
import { track } from "../../../lib/analytics";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import type { UiStrings } from "../../../lib/ui-strings";
import { analyzeMono, CancelledError, EmptyAudioError, monoDecimate, type AnalysisResult } from "./bpm-engine";

/** RIFF/WAVE header whose "data" chunk declares zero bytes of audio. */
export function isHeaderOnlyWav(bytes: ArrayBuffer): boolean {
  const v = new DataView(bytes);
  const four = (o: number) =>
    String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3));
  if (four(0) !== "RIFF" || four(8) !== "WAVE") return false;
  let o = 12;
  while (o + 8 <= bytes.byteLength) {
    const id = four(o);
    const size = v.getUint32(o + 4, true);
    if (id === "data") return size === 0;
    o += 8 + size + (size % 2);
  }
  return false;
}

const MAX_FILES = 20;
const MAX_BYTES = 100 * 1024 * 1024;
const AUDIO_EXTS = ["mp3", "wav", "m4a", "flac", "aac", "ogg", "oga", "opus", "aif", "aiff", "webm"];
const EVENTS_URL = "/api/_site/events";
// Example track (data-shipsite-example): a real CC BY 4.0 track by Kevin
// MacLeod, bundled under public/examples/ with the credit shown beside the
// button as the license asks. It loads through the same queue and engine
// as a dropped file.
const EXAMPLE_URL = "/examples/kevin-macleod-electrodoodle.mp3";

let sharedCtx: AudioContext | null = null;
function getSharedContext(): AudioContext {
  if (!sharedCtx) {
    const Ctor =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) throw new Error("Web Audio unavailable");
    sharedCtx = new Ctor();
  }
  return sharedCtx;
}

function fmtBpm(v: number): string {
  return v.toFixed(1);
}
// decodeAudioData detaches its ArrayBuffer, so every attempt gets its own
// copy. A shared AudioContext can also refuse a file a fresh one decodes
// (some browsers fail Ogg/Opus or 24-bit WAV there), so a decode failure is
// retried once on a clean context before the file is called unreadable.
async function decodeResilient(ctx: AudioContext, bytes: ArrayBuffer): Promise<AudioBuffer> {
  try {
    return await ctx.decodeAudioData(bytes.slice(0));
  } catch (err) {
    const Ctor =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) throw err;
    const fresh = new Ctor();
    try {
      return await fresh.decodeAudioData(bytes.slice(0));
    } finally {
      void fresh.close().catch(() => {});
    }
  }
}
function fmtTime(s: number): string {
  const t = Math.max(0, Math.round(s));
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`;
}
function isAudioName(name: string): boolean {
  const ext = (name.split(".").pop() ?? "").toLowerCase();
  return AUDIO_EXTS.includes(ext);
}
void isAudioName;

type TrackStatus = "waiting" | "working" | "done" | "error";
type Track = {
  id: string;
  // A bundled example track: its completions are sample work, excluded from
  // the usage ledger's settlement (sample: true on its own receipt).
  sample?: boolean;
  file: File;
  name: string;
  size: number;
  isAudio: boolean;
  status: TrackStatus;
  stage: "decode" | "beat" | "key";
  progress: number;
  provisional: number | null;
  error: string | null;
  /** Short failure code for task_error (too_large, unsupported_format, no_audio, decode_failed). */
  reason: string | null;
  result: AnalysisResult | null;
  peaks: Float32Array | null;
  octave: 0.5 | 1 | 2;
  candidate: number | null;
  aborted: boolean;
};

type Player = {
  ctx: AudioContext;
  src: AudioBufferSourceNode;
  clicks: AudioScheduledSourceNode[];
  buf: AudioBuffer;
  trackId: string;
  beats: number[];
  nextBeat: number;
  startCtxTime: number;
  offset: number;
  timer: number;
  beatSec: number;
};

function beatsFor(duration: number, bpm: number, firstBeatSec: number): number[] {
  const beatSec = 60 / bpm;
  const out: number[] = [];
  let t = firstBeatSec % beatSec;
  if (t < 0) t += beatSec;
  while (t < duration && out.length < 4096) {
    out.push(t);
    t += beatSec;
  }
  return out;
}

export type AnalyzerTrack = Track;
export type AnalyzerResult = AnalysisResult;
// An extra action on the finished result (the account page's "Save to
// library"); the home page passes none.
export type AnalyzerResultActions = (a: { track: Track; result: AnalysisResult; bpm: number }) => ReactNode;

export function BpmAnalyzer({ strings, heading, tapStrip, resultActions, variant }: { strings: UiStrings; heading?: ReactNode; tapStrip?: ReactNode; resultActions?: AnalyzerResultActions; variant?: "key" }) {
  const [tracks, setTracksState] = useState<Track[]>([]);
  const tracksRef = useRef<Track[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [drag, setDrag] = useState(false);
  const [capNote, setCapNote] = useState(false);
  const [copiedNote, setCopiedNote] = useState<string | null>(null);
  const [exampleError, setExampleError] = useState(false);
  const [countLabel, setCountLabel] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);
  const playheadRef = useRef(0);
  const [playhead, setPlayheadState] = useState(0);
  const [tickUnused, setTick] = useState(0);
  void tickUnused;

  const inputRef = useRef<HTMLInputElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const cancelRef = useRef(false);
  const toolStartRef = useRef(false);
  const busyRef = useRef(false);
  const startRef = useRef<number | null>(null);
  const playerRef = useRef<Player | null>(null);
  const decodeCache = useRef<Map<string, AudioBuffer>>(new Map());
  const copiedTimer = useRef<number | null>(null);

  const setTracks = (next: Track[]) => {
    tracksRef.current = next;
    setTracksState(next);
  };
  const patchTrack = useCallback((id: string, patch: Partial<Track>) => {
    setTracks(tracksRef.current.map((t) => (t.id === id ? { ...t, ...patch } : t)));
  }, []);

  const cacheDecode = (id: string, buf: AudioBuffer) => {
    decodeCache.current.set(id, buf);
    if (decodeCache.current.size > 3) {
      const first = decodeCache.current.keys().next().value;
      if (first != null && first !== id) decodeCache.current.delete(first);
    }
  };

  // ---- derived state -----------------------------------------------------
  const doneTracks = useMemo(() => tracks.filter((t) => t.status === "done" && t.result), [tracks]);
  const current = useMemo(() => {
    const working = tracks.find((t) => t.status === "working");
    if (working) return working;
    if (selectedId) {
      const sel = tracks.find((t) => t.id === selectedId);
      if (sel && sel.status === "done") return sel;
    }
    return doneTracks[0] ?? null;
  }, [tracks, selectedId, doneTracks]);

  const state: "idle" | "working" | "success" | "error" = useMemo(() => {
    if (tracks.some((t) => t.status === "working")) return "working";
    if (doneTracks.length > 0) return "success";
    if (tracks.some((t) => t.status === "error")) return "error";
    if (exampleError) return "error";
    return "idle";
  }, [tracks, doneTracks, exampleError]);

  // Short codes only (owner-accounts: too_large, unsupported_format, …), never
  // the error's own text. First failing track wins so one event tells the
  // failure apart from the next one.
  const errorReason = useMemo(() => {
    const failed = tracks.find((t) => t.status === "error" && t.reason);
    if (failed?.reason) return failed.reason;
    if (exampleError && tracks.every((t) => t.status !== "working" && t.status !== "done")) return "example_unavailable";
    return undefined;
  }, [tracks, exampleError]);

  // The failing track's job id, the settlement key for a real failed job. A
  // failed example fetch never ran a job, so it carries none, and a bundled
  // example that failed analysis is sample work — it must not settle either.
  const errorJobId = useMemo(() => {
    const failed = tracks.find((t) => t.status === "error" && t.reason && t.sample !== true);
    return failed ? failed.id : undefined;
  }, [tracks]);

  const overallProgress = useMemo(() => {
    if (!tracks.length) return 0;
    const sum = tracks.reduce((acc, t) => {
      if (t.status === "done" || t.status === "error") return acc + 1;
      return acc + Math.min(1, Math.max(0, t.progress));
    }, 0);
    return sum / tracks.length;
  }, [tracks]);

  const elapsed = state === "working" && startRef.current != null ? (Date.now() - startRef.current) / 1000 : 0;
  const eta = useMemo(() => {
    if (state !== "working") return null;
    if (overallProgress > 0.1) return (elapsed / overallProgress) * (1 - overallProgress);
    const pending = tracks.filter((t) => t.status === "waiting" || t.status === "working").length;
    return pending * 3;
  }, [state, overallProgress, elapsed, tracks]); // eslint-disable-line react-hooks/exhaustive-deps

  const displayBpm = useCallback((t: Track): number | null => {
    if (!t.result) return null;
    if (t.candidate != null) return t.candidate;
    return t.result.bpm * t.octave;
  }, []);

  // ---- device count line (T7) -------------------------------------------
  useEffect(() => {
    let alive = true;
    fetch(`${EVENTS_URL}?metric=result`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { count?: number } | null) => {
        if (alive && d && typeof d.count === "number" && d.count > 0) {
          setCountLabel(strings.engineLine.replace("{count}", d.count.toLocaleString("en-US")));
        }
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [strings]);

  // ---- working clock ------------------------------------------------------
  useEffect(() => {
    if (state !== "working") return;
    const iv = window.setInterval(() => setTick((x) => x + 1), 250);
    return () => window.clearInterval(iv);
  }, [state]);

  // ---- playback -----------------------------------------------------------
  const setPlayhead = (v: number) => {
    playheadRef.current = v;
    setPlayheadState(v);
  };

  const stopPlayback = useCallback((resetHead: boolean) => {
    const p = playerRef.current;
    if (p) {
      const at = Math.min(p.ctx.currentTime - p.startCtxTime + p.offset, p.buf.duration);
      window.clearInterval(p.timer);
      try {
        p.src.onended = null;
        p.src.stop();
      } catch {
        /* already stopped */
      }
      for (const c of p.clicks) {
        try {
          c.stop();
        } catch {
          /* already stopped */
        }
      }
      playerRef.current = null;
      setPlaying(false);
      setPlayhead(resetHead ? 0 : at);
    } else if (resetHead) {
      setPlayhead(0);
    }
  }, []);

  const startPlayback = useCallback(
    async (track: Track, buf: AudioBuffer, offset: number, bpm: number) => {
      if (!track.result) return;
      stopPlayback(false);
      const ctx = getSharedContext();
      if (ctx.state === "suspended") {
        try {
          await ctx.resume();
        } catch {
          /* stays suspended; sounds still scheduled for when it runs */
        }
      }
      const beatSec = 60 / bpm;
      const beats = beatsFor(buf.duration, bpm, track.result.firstBeatSec);
      const src = ctx.createBufferSource();
      src.buffer = buf;
      const gain = ctx.createGain();
      src.connect(gain);
      gain.connect(ctx.destination);
      const startCtxTime = ctx.currentTime + 0.06;
      src.start(startCtxTime, offset);
      const player: Player = {
        ctx,
        src,
        clicks: [],
        buf,
        trackId: track.id,
        beats,
        nextBeat: 0,
        startCtxTime,
        offset,
        timer: 0,
        beatSec,
      };
      while (player.nextBeat < beats.length && beats[player.nextBeat] < offset) player.nextBeat++;
      src.onended = () => {
        if (playerRef.current === player) {
          playerRef.current = null;
          setPlaying(false);
          setPlayhead(0);
        }
      };
      const scheduleAhead = () => {
        const p = playerRef.current;
        if (p !== player) return;
        const horizon = p.ctx.currentTime + 1.4;
        while (p.nextBeat < p.beats.length) {
          const t = p.beats[p.nextBeat];
          const when = p.startCtxTime + (t - p.offset);
          if (when > horizon) break;
          if (when > p.ctx.currentTime - 0.05) {
            const idx = Math.round((t - p.beats[0]) / p.beatSec);
            const accent = idx % 4 === 0;
            const osc = p.ctx.createOscillator();
            const g = p.ctx.createGain();
            osc.frequency.value = accent ? 1400 : 900;
            g.gain.setValueAtTime(0.0001, when);
            g.gain.exponentialRampToValueAtTime(accent ? 0.5 : 0.3, when + 0.004);
            g.gain.exponentialRampToValueAtTime(0.0001, when + 0.06);
            osc.connect(g);
            g.connect(p.ctx.destination);
            osc.start(when);
            osc.stop(when + 0.09);
            p.clicks.push(osc);
            if (p.clicks.length > 64) p.clicks.splice(0, p.clicks.length - 64);
          }
          p.nextBeat++;
        }
      };
      scheduleAhead();
      player.timer = window.setInterval(scheduleAhead, 300);
      playerRef.current = player;
      setPlaying(true);
      setPlayhead(offset);
    },
    [stopPlayback],
  );

  // tool_job (Events): what the visitor did next after a finished analysis.
  const jobRef = useRef<Record<string, string | number> | null>(null);
  const jobDone = (next: string) => {
    const job = jobRef.current;
    if (!job) return;
    jobRef.current = null;
    track("tool_job", { ...job, next });
  };
  useEffect(() => {
    const t = current;
    if (!t?.result) return;
    const started = startRef.current;
    jobRef.current = {
      tool: "bpm-analyzer",
      dur_ms: started != null ? Math.round(performance.now() - started) : 0,
      fmt: (t.name.split(".").pop() ?? "").toLowerCase(),
      size: Math.round(t.size / 1024),
    };
  }, [current?.id, current?.status]);
  useEffect(() => {
    const leave = () => jobDone("leave");
    window.addEventListener("pagehide", leave);
    return () => window.removeEventListener("pagehide", leave);
  }, []);
  const toggleMetronome = useCallback(() => {
    jobDone("play");
    const track = current;
    if (!track?.result) return;
    if (playing) {
      stopPlayback(false);
      return;
    }
    const bpm = displayBpm(track);
    if (bpm == null) return;
    const cached = decodeCache.current.get(track.id);
    if (cached) {
      const head = playheadRef.current;
      const offset = head >= cached.duration - 0.15 ? 0 : head;
      setPlaying(true); // pressed state shows at once; startPlayback settles it
      void startPlayback(track, cached, offset, bpm);
    } else {
      setPlaying(true); // pressed while decoding; startPlayback settles it
      void (async () => {
        try {
          const bytes = await track.file.arrayBuffer();
          const ctx = getSharedContext();
          const buf = await decodeResilient(ctx, bytes);
          cacheDecode(track.id, buf);
          await startPlayback(track, buf, 0, bpm);
        } catch {
          setPlaying(false);
        }
      })();
    }
  }, [current, playing, displayBpm, startPlayback, stopPlayback]);

  const seekTo = useCallback(
    (t: number) => {
      const track = current;
      if (!track?.result) return;
      const dur = track.result.durationSec;
      const clamped = Math.max(0, Math.min(t, dur - 0.05));
      setPlayhead(clamped);
      if (playing) {
        const cached = decodeCache.current.get(track.id);
        const bpm = displayBpm(track);
        if (cached && bpm != null) void startPlayback(track, cached, clamped, bpm);
      }
    },
    [current, playing, displayBpm, startPlayback],
  );

  useEffect(() => () => stopPlayback(false), [stopPlayback]);

  // playhead clock while playing
  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    const loop = () => {
      const p = playerRef.current;
      if (p) setPlayhead(Math.min(p.ctx.currentTime - p.startCtxTime + p.offset, p.buf.duration));
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [playing]);

  // ---- waveform drawing ---------------------------------------------------
  useEffect(() => {
    const canvas = canvasRef.current;
    const track = current;
    if (!canvas || !track?.peaks || !track.result) return;
    const dpr = window.devicePixelRatio || 1;
    const w = canvas.clientWidth || 300;
    const h = canvas.clientHeight || 64;
    canvas.width = Math.max(1, Math.round(w * dpr));
    canvas.height = Math.max(1, Math.round(h * dpr));
    const g = canvas.getContext("2d");
    if (!g) return;
    g.scale(dpr, dpr);
    g.clearRect(0, 0, w, h);
    const peaks = track.peaks;
    const buckets = peaks.length;
    const dur = track.result.durationSec;
    const headX = (playhead / dur) * w;
    const bw = Math.max(1, w / buckets - 0.6);
    for (let i = 0; i < buckets; i++) {
      const x = (i / buckets) * w;
      const amp = Math.min(1, peaks[i]);
      const bh = Math.max(2, amp * (h - 10));
      g.fillStyle = x <= headX ? "#f2a71b" : "rgba(147,198,180,0.5)";
      g.fillRect(x, (h - bh) / 2, bw, bh);
    }
    const bpm = displayBpm(track);
    if (bpm && bpm > 0) {
      const beatSec = 60 / bpm;
      const firstBeat = track.result.firstBeatSec;
      const startOffset = ((firstBeat % beatSec) + beatSec) % beatSec;
      for (let t = startOffset, k = 0; t < dur; t += beatSec, k++) {
        const x = (t / dur) * w;
        const barNo = Math.round((t - firstBeat) / beatSec);
        const bar = ((barNo % 4) + 4) % 4 === 0;
        g.fillStyle = bar ? "rgba(241,244,238,0.6)" : "rgba(109,131,124,0.38)";
        g.fillRect(bar ? x - 0.75 : x - 0.5, 0, bar ? 1.5 : 1, h);
      }
    }
    g.fillStyle = "#efe9dc";
    g.fillRect(headX - 0.75, 0, 1.5, h);
  }, [current, playhead, displayBpm]);

  // ---- queue --------------------------------------------------------------
  const runQueue = useCallback(async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    cancelRef.current = false;
    // Funnel: tool_start once per visit, when the tool first begins a job.
    if (!toolStartRef.current) {
      toolStartRef.current = true;
      void fetch(EVENTS_URL, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "tool_start" }),
        keepalive: true,
      }).catch(() => {});
    }
    if (startRef.current == null) startRef.current = Date.now();
    try {
      for (;;) {
        const next = tracksRef.current.find(
          (t) => t.status === "waiting" && !t.aborted && t.isAudio,
        );
        if (!next) break;
        patchTrack(next.id, { status: "working", stage: "decode", progress: 0.02, provisional: null });
        try {
          const bytes = await next.file.arrayBuffer();
          if (cancelRef.current) throw new CancelledError();
          patchTrack(next.id, { stage: "decode", progress: 0.08 });
          const ctx = getSharedContext();
          // A WAV whose data chunk holds no bytes (an empty export) is refused
          // by the browser's decoder; name the real cause instead.
          if (bytes.byteLength >= 44 && isHeaderOnlyWav(bytes)) throw new EmptyAudioError();
          const buf = await decodeResilient(ctx, bytes);
          cacheDecode(next.id, buf);
          if (cancelRef.current) throw new CancelledError();
          if (buf.duration < 0.25) throw new EmptyAudioError();
          const { mono, sampleRate } = monoDecimate(buf);
          const { result, peaks } = await analyzeMono(mono, sampleRate, buf.duration, {
            onStage: (s) => patchTrack(next.id, { stage: s }),
            onProgress: (f) => patchTrack(next.id, { progress: 0.12 + f * 0.83 }),
            onProvisional: (bpm) => patchTrack(next.id, { provisional: bpm }),
            cancelled: () => cancelRef.current,
          });
          patchTrack(next.id, {
            status: "done",
            progress: 1,
            provisional: null,
            result,
            peaks,
            octave: 1,
            candidate: null,
            error: null,
          });
          const ext = (next.name.split(".").pop() ?? "").toLowerCase();
          void fetch(EVENTS_URL, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              name: "result",
              props: { format: ext, seconds: Math.round(result.durationSec), jobId: next.id, sample: next.sample === true },
            }),
            keepalive: true,
          }).catch(() => {});
        } catch (err) {
          if (err instanceof CancelledError) {
            patchTrack(next.id, {
              status: "waiting",
              aborted: true,
              stage: "decode",
              progress: 0,
              provisional: null,
            });
            break;
          }
          const silent = err instanceof EmptyAudioError;
          patchTrack(next.id, {
            status: "error",
            progress: 1,
            provisional: null,
            reason: silent ? "no_audio" : "decode_failed",
            error: (silent ? strings.errNoAudio : strings.errDecode).replace(
              "{name}",
              next.name,
            ),
          });
        }
      }
    } finally {
      busyRef.current = false;
      setTracks([...tracksRef.current]); // nudge: pick up the next waiting track
    }
  }, [patchTrack, strings]);

  // The start stays in the visitor's hands: files stage in the drop zone and the
  // solid primary ("Find BPM & key") runs them — the comp's two-step, no auto-run.
  const hasWaiting = tracks.some((t) => t.status === "waiting" && !t.aborted && t.isAudio);
  const anyWorking = state === "working";
  const startJob = useCallback(() => {
    if (busyRef.current) return;
    if (!tracksRef.current.some((t) => t.status === "waiting" && !t.aborted && t.isAudio)) return;
    void runQueue();
  }, [runQueue]);

  const addFiles = useCallback((list: FileList | File[], opts?: { sample?: boolean }) => {
    jobDone("another");
    const incoming = Array.from(list);
    if (!incoming.length) return;
    const prev = tracksRef.current;
    const built: Track[] = [];
    let capped = false;
    for (const file of incoming) {
      if (prev.length + built.length >= MAX_FILES) {
        capped = true;
        break;
      }
      const tooLarge = file.size > MAX_BYTES;
      // Any file the browser's decoder can read is accepted: the extension
      // no longer gates the queue (visitors dropping .mov or wrongly-named
      // files got a false "not audio"). A file the decoder truly cannot read
      // fails with the honest decode error that names the formats.
      built.push({
        id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
        file,
        name: file.name,
        size: file.size,
        isAudio: !tooLarge,
        status: !tooLarge ? "waiting" : "error",
        stage: "decode",
        progress: tooLarge ? 1 : 0,
        provisional: null,
        reason: tooLarge ? "too_large" : null,
        error: tooLarge ? "__tooLarge" : null,
        result: null,
        peaks: null,
        octave: 1,
        candidate: null,
        aborted: false,
        sample: opts?.sample === true,
      });
    }
    const withErrors = built.map((t) =>
      t.error === "__tooLarge"
        ? { ...t, error: strings.errTooLarge.replace("{name}", t.name) }
        : t,
    );
    const next = [...prev, ...withErrors];
    setCapNote((note) => note || capped);
    if (!selectedId) {
      const firstAudio = withErrors.find((t) => t.isAudio);
      if (firstAudio) setSelectedId(firstAudio.id);
    }
    setTracks(next);
  }, [strings, selectedId]);

  const cancelJob = useCallback(() => {
    cancelRef.current = true;
  }, []);

  const resetAll = useCallback(() => {
    cancelRef.current = true;
    stopPlayback(false);
    setTracks([]);
    setSelectedId(null);
    setCapNote(false);
    startRef.current = null;
    setPlayhead(0);
  }, [stopPlayback]);

  const selectTrack = useCallback(
    (id: string) => {
      setSelectedId(id);
      stopPlayback(false);
    },
    [stopPlayback],
  );

  const setOctave = useCallback(
    (oct: 0.5 | 1 | 2) => {
      jobDone("adjust");
      const track = current;
      if (!track?.result) return;
      patchTrack(track.id, { octave: oct, candidate: null });
      if (playing) {
        const cached = decodeCache.current.get(track.id);
        if (cached) void startPlayback(track, cached, playheadRef.current, track.result.bpm * oct);
      }
    },
    [current, playing, patchTrack, startPlayback],
  );

  const pickCandidate = useCallback(
    (value: number) => {
      jobDone("adjust");
      const track = current;
      if (!track?.result) return;
      const already = track.candidate === value;
      patchTrack(track.id, { candidate: already ? null : value, octave: 1 });
      if (playing) {
        const cached = decodeCache.current.get(track.id);
        if (cached) void startPlayback(track, cached, playheadRef.current, already ? track.result.bpm : value);
      }
    },
    [current, playing, patchTrack, startPlayback],
  );

  // ---- exports ------------------------------------------------------------
  const csvRows = useCallback(
    () =>
      doneTracks.map((t) => {
        const r = t.result!;
        const bpm = displayBpm(t);
        return [
          t.name,
          bpm != null ? fmtBpm(bpm) : "",
          r.key,
          r.camelot,
          String(r.confidence),
          String(r.beatClarity),
          String(r.keyMatch),
          r.firstBeatSec.toFixed(2),
          fmtTime(r.durationSec),
        ];
      }),
    [doneTracks, displayBpm],
  );

  const csvText = useCallback(() => {
    const head = "Track,BPM,Key,Camelot,Confidence,Beat clarity,Key match,First beat (s),Length";
    return [head, ...csvRows().map((r) => r.map((cell) => `"${cell.replace(/"/g, '""')}"`).join(","))].join("\n");
  }, [csvRows]);

  const copyResults = useCallback(async () => {
    const n = doneTracks.length;
    try {
      await navigator.clipboard.writeText(csvText());
      setCopiedNote(strings.copied.replace("{n}", String(n)));
    } catch {
      setCopiedNote(strings.copyFailed);
    }
    if (copiedTimer.current) window.clearTimeout(copiedTimer.current);
    copiedTimer.current = window.setTimeout(() => setCopiedNote(null), 2600);
  }, [csvText, doneTracks.length, strings]);

  const downloadBlob = useCallback((name: string, text: string) => {
    const url = URL.createObjectURL(new Blob([text], { type: "text/csv" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 4000);
  }, []);

  const exportCsv = useCallback(() => {
    jobDone("download");
    // Funnel: the visitor exported the results — report it the moment it happens.
    void fetch(EVENTS_URL, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "export", props: { kind: "csv" } }),
      keepalive: true,
    }).catch(() => {});
    downloadBlob("bpm-finder-results.csv", csvText());
  }, [csvText, downloadBlob]);

  const exportBeatGrid = useCallback(() => {
    const track = current;
    if (!track?.result) return;
    const r = track.result;
    const bpm = displayBpm(track) ?? r.bpm;
    const beatSec = 60 / bpm;
    const firstBeat = r.firstBeatSec;
    const startOffset = ((firstBeat % beatSec) + beatSec) % beatSec;
    const lines = ["Bar,Beat,Time (s)"];
    for (let t = startOffset, k = 0; t < r.durationSec; t += beatSec, k++) {
      lines.push(`${Math.floor(k / 4) + 1},${(k % 4) + 1},${t.toFixed(3)}`);
    }
    const base = track.name.replace(/\.[^.]+$/, "").replace(/[^\w-]+/g, "-").slice(0, 40);
    void fetch(EVENTS_URL, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "export", props: { kind: "beat-grid" } }),
      keepalive: true,
    }).catch(() => {});
    downloadBlob(`bpm-finder-beat-grid-${base || "track"}.csv`, lines.join("\n"));
  }, [current, displayBpm, downloadBlob]);

  // ---- rendering ----------------------------------------------------------
  const showChips = tracks.length > 1 || tracks.some((t) => t.error);
  const currentName = current?.name ?? "";
  const stageWord =
    current?.stage === "decode"
      ? strings.stageDecode
      : current?.stage === "key"
        ? strings.stageKey
        : strings.stageBeat;
  const provisionalLine =
    current?.provisional != null ? strings.provisional.replace("{bpm}", fmtBpm(current.provisional)) : null;

  const chipFor = (t: Track) => {
    if (t.status === "done") return { cls: "chip is-done", word: strings.chipDone };
    if (t.status === "error") return { cls: "chip is-error", word: strings.chipError };
    if (t.status === "working") return { cls: "chip is-working", word: strings.chipWorking };
    return { cls: "chip", word: strings.chipQueued };
  };

  const r = current?.result ?? null;
  const displayed = current ? displayBpm(current) : null;

  // Example track control (data-shipsite-example): fetches the bundled
  // example file and feeds it through the same queue as a dropped file.
  const [exampleLoading, setExampleLoading] = useState(false);
  const [picking, setPicking] = useState(false);
  const [hint, setHint] = useState(false);
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    const onCancelPick = () => setPicking(false);
    el.addEventListener("cancel", onCancelPick);
    return () => el.removeEventListener("cancel", onCancelPick);
  }, [inputRef]);
  useEffect(() => {
    if (!picking) return;
    // The file dialog takes focus; when it closes (pick or cancel) focus
    // returns to the window, so end the picking state there too.
    const done = () => setPicking(false);
    window.addEventListener("focus", done);
    return () => window.removeEventListener("focus", done);
  }, [picking]);
  const loadExample = useCallback(async () => {
    if (exampleLoading) return;
    setExampleLoading(true);
    setExampleError(false);
    try {
      const res = await fetch(EXAMPLE_URL);
      if (!res.ok) throw new Error(`example fetch failed: ${res.status}`);
      const bytes = await res.arrayBuffer();
      addFiles([new File([bytes], "kevin-macleod-electrodoodle.mp3", { type: "audio/mpeg" })], { sample: true });
    } catch {
      setExampleError(true);
    } finally {
      setExampleLoading(false);
    }
  }, [addFiles, exampleLoading]);

  return (
    <div className="tool-card">
      <div
        className={variant === "key" ? "tool-analyzer key-variant" : "tool-analyzer"}
        data-capability="bpm-key-analyzer"
        data-operation="tool-spec"
        data-state={state}
        data-error={state === "error" ? errorReason : undefined}
        data-task-reason={state === "error" ? errorReason : undefined}
        data-job-id={state === "error" ? errorJobId : undefined}
      >
      {heading}

      <label
        className={drag ? "drop-pad is-dragover" : picking ? "drop-pad is-picking" : "drop-pad"}
        data-dropzone=""
        htmlFor="bpm-tracks-file"
        onDragOver={(e) => {
          e.preventDefault();
          setDrag(true);
        }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDrag(false);
          addFiles(e.dataTransfer.files);
        }}
      >
        <input
          ref={inputRef}
          id="bpm-tracks-file"
          type="file"
          data-tool-input="audio"
          multiple
          accept="audio/*,.mp3,.wav,.m4a,.flac,.aac,.ogg,.oga,.opus,.aif,.aiff,.webm"
          className="visually-hidden-file"
          onChange={(e) => {
            if (e.target.files) {
              setHint(false);
              addFiles(e.target.files);
            }
          }}
        />
        {hint ? (
          <p className="pick-hint">The file dialog is open — pick a track there.</p>
        ) : null}
        <span className="tick" aria-hidden="true">
          <span />
          <span />
          <span />
          <span />
        </span>
        <strong>{strings.dropTitle}</strong>
        <small>{strings.dropFormats}</small>
        <button
          type="button"
          className="btn btn-secondary choose-file"
          data-jtbd-action=""
          onClick={(e) => {
            e.preventDefault();
            setPicking(true);
            setHint(true);
            inputRef.current?.click();
          }}
        >
          {strings.chooseFile}
        </button>
      </label>

      <div className="example-row">
        <button
          type="button"
          className="link-quiet example-cta"
          data-shipsite-example=""
          aria-describedby="bpm-example-credit"
          onClick={loadExample}
        >
          {exampleLoading ? strings.exampleLoading : strings.exampleCta}
        </button>
        <details className="licence-fold">
          <summary>{strings.licenceLabel}</summary>
          <a
            id="bpm-example-credit"
            className="example-credit"
            data-shipsite-example-credit={strings.exampleCredit}
            href="https://incompetech.com/music/royalty-free/index.html?keywords=Electrodoodle"
            target="_blank"
            rel="noreferrer noopener"
          >
            {strings.exampleCredit}
          </a>
        </details>
        {exampleError ? (
          <span className="example-error" role="status">
            {strings.exampleError}
          </span>
        ) : null}
      </div>

      <div className="readout" data-tool-output="" data-state={state} aria-live="off">
        <div className="grid-lines" aria-hidden="true">
          <i />
          <i />
          <i />
          <i />
          <i />
          <i />
        </div>

        <div data-moment="working">
          {showChips ? (
            <div className="queue-list">
              {tracks.map((t) => {
                const chip = chipFor(t);
                return (
                  <div className="file-chip" key={t.id}>
                    <span className="name">{t.name}</span>
                    <span className={chip.cls}>{chip.word}</span>
                  </div>
                );
              })}
            </div>
          ) : null}
          {capNote ? <p className="stage-line">{strings.queueCap}</p> : null}
          <div className="prog">
            <span className="lbl">{strings.analysing.replace("{name}", currentName)}</span>
            <div
              className="bar"
              role="progressbar"
              aria-label="Analysis progress"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(overallProgress * 100)}
            >
              <i style={{ width: `${Math.max(2, Math.round(overallProgress * 100))}%` }} />
            </div>
          </div>
          <p className="stage-line" aria-live="polite">
            <span className="cue-dot" aria-hidden="true" />
            <span>{stageWord}</span>
            {provisionalLine ? <span> · {provisionalLine}</span> : null}
            <span> · {strings.elapsedSec.replace("{s}", String(Math.floor(elapsed)))}</span>
            {eta != null && eta > 1 ? (
              <span> · {strings.eta.replace("{s}", String(Math.ceil(eta)))}</span>
            ) : null}
          </p>
          <p className="stage-line">
            <button type="button" className="link-quiet" onClick={cancelJob}>
              {strings.cancel}
            </button>
          </p>
        </div>

        <div data-moment="result">
          {r && current && displayed != null ? (
            <>
              {showChips || doneTracks.length > 1 ? (
                <div className="queue-list">
                  <div className="file-chip">
                    <span className="name">{current.name}</span>
                    <span className="chip is-done">{strings.chipDone}</span>
                  </div>
                </div>
              ) : null}

              <div className="result-grid">
                <div>
                  <span className="lbl">{strings.lblBpm}</span>
                  <div>
                    <output className="big bpm-value">
                      {fmtBpm(displayed)}{" "}
                      <sub aria-hidden="true">{strings.lblBpm}</sub>
                    </output>
                  </div>
                  <div className="pills">
                    <button
                      type="button"
                      className="pill"
                      data-octave="half"
                      aria-pressed={current.octave === 0.5}
                      onClick={() => setOctave(0.5)}
                    >
                      {strings.pillHalf}
                    </button>
                    <button
                      type="button"
                      className="pill"
                      data-octave="once"
                      aria-pressed={current.octave === 1 && current.candidate == null}
                      onClick={() => setOctave(1)}
                    >
                      {strings.pillOnce}
                    </button>
                    <button
                      type="button"
                      className="pill"
                      data-octave="double"
                      aria-pressed={current.octave === 2}
                      onClick={() => setOctave(2)}
                    >
                      {strings.pillDouble}
                    </button>
                </div>

              <div className="tool-foot">
                <div className="actions-inline">
                  <button type="button" className="btn-export" onClick={exportCsv}>
                    {strings.exportCsv}
                  </button>
                  {resultActions && current?.result
                    ? resultActions({ track: current, result: current.result, bpm: displayBpm(current) ?? current.result.bpm })
                    : null}
                  <span role="status" aria-live="polite" className="lbl">
                    {copiedNote ?? ""}
                  </span>
                </div>
                {/* Rarely used result controls, folded behind one toggle */}
                <details className="more-options" data-more-options>
                  <summary className="link-quiet">{strings.moreOptions}</summary>
                  <div className="more-body">
                    {r.thirdCandidate != null ? (
                      <button
                        type="button"
                        className="pill"
                        data-candidate=""
                        data-selected={current.candidate != null}
                        aria-current={current.candidate != null ? "true" : undefined}
                        onClick={() => pickCandidate(r.thirdCandidate!)}
                      >
                        {strings.alsoCandidate.replace("{bpm}", fmtBpm(r.thirdCandidate))}
                      </button>
                    ) : null}
                    <button type="button" className="link-quiet" onClick={copyResults}>
                      {strings.copyResults}
                    </button>
                    <button type="button" className="link-quiet" onClick={exportBeatGrid}>
                      {strings.exportBeatGrid}
                    </button>
                  </div>
                </details>
              </div>
              </div>
                <div>
                  <span className="lbl">{strings.lblKeyCamelot}</span>
                  <div className="key-value">
                    {r.key} · {r.camelot}
                  </div>
                  <div className="scores">
                    <span>
                      {strings.lblConfidence} <b>{r.confidence}</b>
                    </span>
                    <span>
                      {strings.lblBeatClarity} <b>{r.beatClarity}</b>
                    </span>
                    <span>
                      {strings.lblKeyMatch} <b>{r.keyMatch}</b>
                    </span>
                    <span>
                      {strings.lblFirstBeat} <b>{r.firstBeatSec.toFixed(2)}s</b>
                    </span>
                  </div>
                </div>
              </div>

              <div className="wave-box">
                <canvas
                  ref={canvasRef}
                  role="slider"
                  tabIndex={0}
                  aria-label={strings.seekLabel.replace("{name}", current.name)}
                  aria-valuemin={0}
                  aria-valuemax={Math.round(r.durationSec)}
                  aria-valuenow={Math.round(playhead)}
                  aria-valuetext={fmtTime(playhead)}
                  onClick={(e) => {
                    const rect = e.currentTarget.getBoundingClientRect();
                    seekTo(((e.clientX - rect.left) / rect.width) * r.durationSec);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "ArrowRight") {
                      e.preventDefault();
                      seekTo(playhead + 5);
                    }
                    if (e.key === "ArrowLeft") {
                      e.preventDefault();
                      seekTo(playhead - 5);
                    }
                  }}
                />
                <div className="wave-times">
                  <button
                    type="button"
                    className="btn btn-secondary metronome"
                    data-play="metronome"
                    aria-pressed={playing}
                    onClick={toggleMetronome}
                  >
                    {playing ? (
                      <svg width="11" height="12" viewBox="0 0 11 12" aria-hidden="true">
                        <rect x="1" y="1" width="3" height="10" fill="currentColor" />
                        <rect x="7" y="1" width="3" height="10" fill="currentColor" />
                      </svg>
                    ) : (
                      <svg width="11" height="12" viewBox="0 0 11 12" aria-hidden="true">
                        <path d="M2 1.5 L10 6 L2 10.5 Z" fill="currentColor" />
                      </svg>
                    )}
                    {playing ? strings.pauseMetronome : strings.playMetronome}
                  </button>
                  <span>
                    {fmtTime(playhead)} / {fmtTime(r.durationSec)}
                  </span>
                  <span className="lbl">{strings.estimateNote}</span>
                </div>
              </div>

              {doneTracks.length > 1 ? (
                <div className="data-table-wrap">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th scope="col">{strings.colTrack}</th>
                        <th scope="col">{strings.colBpm}</th>
                        <th scope="col">{strings.colKey}</th>
                        <th scope="col">{strings.colCamelot}</th>
                        <th scope="col">{strings.colConfidence}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {doneTracks.map((t) => (
                        <tr
                          key={t.id}
                          aria-current={t.id === current.id ? "true" : undefined}
                          tabIndex={0}
                          aria-label={strings.selectRow.replace("{name}", t.name)}
                          onClick={() => selectTrack(t.id)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" || e.key === " ") {
                              e.preventDefault();
                              selectTrack(t.id);
                            }
                          }}
                        >
                          <td className="name-cell">{t.name}</td>
                          <td>
                            <strong>{fmtBpm(displayBpm(t) ?? t.result!.bpm)}</strong>
                          </td>
                          <td>{t.result!.key}</td>
                          <td>{t.result!.camelot}</td>
                          <td>{t.result!.confidence}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : null}
            </>
          ) : null}
        </div>

        <div data-moment="error">
          <p className="error-panel">{strings.errAllFailed}</p>
          {tracks
            .filter((t) => t.error)
            .map((t) => (
              <p className="row-error" key={t.id}>
                {t.error}
              </p>
            ))}
          <p className="stage-line">
            <button type="button" className="link-quiet" onClick={resetAll}>
              {strings.clearList}
            </button>
          </p>
        </div>

        <p className="stage-hint">{strings.readoutHint}</p>
      </div>

      </div>
      <div className="tool-actions">
        <button
          type="button"
          className="btn btn-primary tool-start"
          data-notready={hasWaiting || anyWorking ? undefined : "true"}
          aria-disabled={hasWaiting || anyWorking ? undefined : "true"}
          data-tool-start={hasWaiting && !anyWorking ? "" : undefined}
          onClick={() => {
            if (hasWaiting && !anyWorking) {
              startJob();
              return;
            }
            if (anyWorking) return;
            setHint(true);
            inputRef.current?.click();
          }}
        >
          {hasWaiting || anyWorking ? strings.findBpmCta : strings.addAudioCta}
        </button>
      </div>

      {tapStrip}

      <p className="engine-line">{countLabel ?? strings.engineLineShort}</p>
    </div>
  );
}
