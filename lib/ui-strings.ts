// Every word the site's own code writes for a visitor comes from here by key,
// never as a literal in a component. Pages pass uiStringsFor(language) to
// client tools as props; a client component never imports site-config.
// The site ships English only; the translations map stays empty until a
// second language is planned.

const primaryStrings = {
  // Chrome
  brandName: "BPM Finder",
  skipToContent: "Skip to content",
  mainNavLabel: "Main navigation",
  menuOpen: "Open menu",
  signInGoogle: "Sign in with Google",
  signOut: "Sign out",
  menuClose: "Close menu",
  headerCta: "Analyze a file",
  handBackTitle: "Settle a tempo now",
  handBackBody: "Drop a file on the analyzer above — the reading lands in seconds, on your device.",
  handBackCta: "Choose a file and analyze it now",
  displayLine: "BPM Finder — built for the crate, not the cloud",
  stageFigureAlt: "A DJ cueing a track on a mixer in a dim booth",
  stageFigureCaption: "Cueing the next track — the moment this tool is built for.",
  privacyLine: "Free, no account, no upload — analysis runs on your device.",
  meterDominance: "Tempo dominance",
  meterClarity: "Beat clarity",
  meterFormula: "confidence = 0.55 × dominance^0.6 + 0.45 × clarity",
  meterAria: "How the confidence score is built: tempo dominance weighted 55 percent and beat clarity weighted 45 percent; this reading combines to 90 out of 100.",
  meterCap: "Weights from the engine itself — dominance is how far the winning tempo stands above rival tempos; clarity, how tightly the onsets land on the grid.",
  footerCopyright: "© {year} BPM Finder",
  clearList: "Clear list",

  // BPM & key analyzer
  cardLabel: "BPM & key analyzer",
  dropTitle: "Drop an audio file here",
  dropFormats: "mp3, wav, m4a, flac · up to 100 MB",
  chooseFile: "Choose file",
  exampleCta: "Load the example track",
  exampleLoading: "Loading example…",
  exampleError: "The example could not load — check your connection and try again.",
  exampleCredit: "\"Electrodoodle\" by Kevin MacLeod (incompetech.com), licensed under Creative Commons: By Attribution 4.0 (CC BY 4.0)",
  readoutHint: "Your result lights up here — BPM, key, Camelot and confidence.",
  tapHint: "No file handy? The tap pad below counts your taps — Tap to start.",
  stageDecode: "Decoding audio",
  stageBeat: "Reading the beat grid",
  stageKey: "Listening for key",
  analysing: "Analysing {name}",
  elapsedSec: "{s}s",
  eta: "About {s}s left",
  cancel: "Cancel",
  provisional: "Provisional {bpm} BPM — refining",
  lblBpm: "BPM",
  lblKeyCamelot: "Key · Camelot",
  lblConfidence: "Confidence",
  lblBeatClarity: "Beat clarity",
  lblKeyMatch: "Key match",
  lblFirstBeat: "First beat",
  pillHalf: "÷2 half",
  pillOnce: "1×",
  pillDouble: "2× double",
  alsoCandidate: "Also {bpm}",
  applyAllPro: "Apply to every track — Pro",
  playMetronome: "Play metronome",
  pauseMetronome: "Pause metronome",
  estimateNote: "Estimate — verify by ear before your set.",
  copyResults: "Copy results",
  copied: "Copied {n} results",
  copyFailed: "Copy failed — select the text instead.",
  exportCsv: "Export CSV",
  exportBeatGrid: "Beat grid CSV",
  moreOptions: "More options",
  errNotAudio: "{name} is not an audio file — the rest of the queue still runs.",
  errDecode: "{name} could not be decoded — it may be damaged or in a format this browser cannot read.",
  errTooLarge: "{name} is over 100 MB — trim it or pick a smaller file.",
  errAllFailed: "No audio in this drop — nothing could be analysed.",
  queueCap: "First 20 files analysed — drop the rest in a second batch.",
  chipQueued: "Queued",
  chipWorking: "Analysing",
  chipDone: "Done",
  chipError: "Skipped",
  colTrack: "Track",
  colBpm: "BPM",
  colKey: "Key",
  colCamelot: "Camelot",
  colConfidence: "Confidence",
  seekLabel: "Seek in {name}",
  selectRow: "Show {name} in the readout",
  engineLine: "Engine 2.1 (November 2026): {count} analyses completed on this site",
  engineLineShort: "Engine 2.1 (November 2026)",

  // Tap tempo counter
  tapPad: "TAP the beat",
  tapToStart: "Tap to start",
  tapReset: "Reset taps",
  tapReadout: "{bpm} BPM · {n} taps",
  tapKeep: "Keep tapping…",
  tapExampleCta: "Try a 120 BPM example",
  tapExampleRunning: "Playing the example…",
  tapExampleCredit: "\"Electrodoodle\" by Kevin MacLeod (incompetech.com), licensed under Creative Commons: By Attribution 4.0 (CC BY 4.0)",
  tapOnce: "1 tap — tap again for the BPM",
  tapSlowWarn: " — slower than any playable tempo; keep tapping on the beat and the average settles.",
  tapFastWarn: " — faster than any playable tempo; check that each tap is a new beat.",

  // Contact form
  contactName: "Your name",
  contactNamePh: "Robin Tanaka",
  contactEmail: "Your email",
  contactEmailPh: "you@example.com",
  contactMessage: "Your message",
  contactMessagePh: "What happened, and what did you expect?",
  contactSend: "Send message",
  contactSending: "Sending…",
  contactSent: "Sent — we read everything and reply within two working days.",
  contactError: "That did not go through — check the fields and try again.",
  contactEmailRule: "Add a working email so we can reply.",

  // Pricing page
  billingLabel: "Billing period",
  billingMonthly: "Monthly",
  billingAnnual: "Yearly",
  planNoteFree: "free forever — no account, no limits on the analyzer",
  planNoteMonthly: "billed monthly, cancel anytime",
  planSaveBadge: "save 17%",
  planNoteAnnual: "billed $90 yearly",
  planNoteLifetime: "one payment, nothing to renew",
  planActive: "You are on {plan}.",
  planFreeAccount: "You are signed in on the free plan.",
  managePlan: "Manage or cancel your plan",
  checkedPrefix: "Prices checked against the billing contract on",

  // Account page
  accountPanelTitle: "Your session",
  accountFaqTitle: "Account questions",
  notSignedIn: "You are not signed in. The free tools work without an account.",
  signedInAs: "Signed in as",
  yourPlan: "Plan",
  accountLoading: "Checking your session…",
  manageBilling: "Manage billing",
} as const;

export type UiStrings = { readonly [K in keyof typeof primaryStrings]: string };

const translations: Record<string, Partial<Record<keyof typeof primaryStrings, string>>> = {};

export function uiStringsFor(language: string): UiStrings {
  if (language === "en" || language.startsWith("en-")) return primaryStrings;
  return { ...primaryStrings, ...translations[language] };
}

export const defaultStrings: UiStrings = primaryStrings;
