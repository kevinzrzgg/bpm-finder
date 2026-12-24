// The site's own API surface (contract: .shipsite/plan/backend-contract.md).
import { recordTrialTask, deriveTrialTask } from "./trial-task.mjs";
// Everything here runs inside this Worker against the D1 database bound as DB
// (wrangler.toml: [env.preview] / [env.production]). Audio never reaches this
// Worker: the analyzer runs in the visitor's browser, and only its summary
// rows are synced to /api/library for signed-in Pro accounts.
//
// Routes:
//   GET  /api/auth/config            → { sign_in_ready } (exactly this JSON)
//   GET  /api/auth/me                → { signed_in, email, name, picture, plan }
//   GET  /api/auth/google/start      → 302 to Google, or 409/302 honest state
//   GET  /api/auth/google/callback   → code exchange, session, 302 home
//   POST /api/auth/signout           → { ok: true } (GET redirects)
//   GET  /api/library                → { tracks, limit, plan }
//   POST /api/library                → whole-library replace { saved, limit }
//   POST /api/library/track          → save one result { ok, id, limit } (Pro)
//   POST /api/library/octave         → { ids, factor: 0.5 | 2 } bulk halve/double (Pro)
//   DEL  /api/library/:id            → { deleted: true }
//   (every library route: 401 signed out, 402 pro_required on a free plan)
//   POST /api/_site/contact          → shipsite_contact_messages, { ok: true }
//   GET  /api/_site/events?metric=x  → { count }; POST bumps the counter
//   GET  /api/pay/status             → { keysBound, mode }
//   GET  /api/pay/plan               → caller's plan, limits, plans per tier
//   GET  /api/pay/checkout?plan=x    → 303 to the Waffo hosted page (404: nothing sold)
//   GET  /api/pay/return             → back from checkout, 302 to /pricing/ (grants ride the webhook)
//   POST /api/pay/webhook            → Waffo webhook (SDK signature check), plan updates
//   GET  /api/pay/portal             → 303 to the Waffo customer portal

const SESSION_COOKIE = "bpm_session";
const OAUTH_STATE_COOKIE = "bpm_oauth_state";
const SESSION_TTL_SECONDS = 30 * 24 * 60 * 60;

function json(data, status = 200, extra = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...extra },
  });
}

function redirect(location, status = 302) {
  return new Response(null, { status, headers: { Location: location, "cache-control": "no-store" } });
}

function getCookie(request, name) {
  const header = request.headers.get("cookie") || "";
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx > 0 && part.slice(0, idx).trim() === name) {
      const value = part.slice(idx + 1).trim();
      try { return decodeURIComponent(value); } catch { return value; }
    }
  }
  return null;
}

function sessionCookie(token) {
  return `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${SESSION_TTL_SECONDS}`;
}
function expiredSessionCookie() {
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;
}
function stateCookie(nonce) {
  return `${OAUTH_STATE_COOKIE}=${encodeURIComponent(nonce)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=600`;
}
function expiredStateCookie() {
  return `${OAUTH_STATE_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;
}
// A readable marker (it carries no data, only "1") that tells the header a
// session may exist, so the page asks /api/auth/me once instead of every
// visit. Without it the callback's HttpOnly session cookie is invisible to
// the page: the owner picked an account on Google, landed home and the header
// still said "Sign in" (2026-12-23). The header's AccountArea reads exactly
// this name.
function sessionHintCookie(maxAge) {
  return `shipsite_session_hint=1; Path=/; Secure; SameSite=Lax; Max-Age=${maxAge}`;
}
function expiredHintCookie() {
  return `shipsite_session_hint=1; Path=/; Secure; Max-Age=0`;
}

// Waffo (the payment platform): the SDK signs merchant requests and verifies
// webhooks with its built-in public keys.
import { WaffoPancake, verifyWebhook } from "@waffo/pancake-ts";

// ---- plans (pricing contract; /api/pay/plan answers these per tier) ----

// Tier ids are the pricing contract's. The database stores a plan under its
// older storage id (users.plan's CHECK constraint), so each tier names it.
const FREE_LIMITS = Object.freeze({
  synced_tracks_per_library: 0,
  bulk_fix_tracks_per_batch: 1,
  saved_analysis_settings: false,
  priority_email_support: false,
});

const PLANS = [
  { id: "free", label: "Free", storage: "free", price_usd: 0, billing: "none", price_var: "",
    limits: { ...FREE_LIMITS, cloud_analyses_per_month: 0, cloud_credits_once: 0, batch_tracks: 1, max_track_minutes: 10, max_file_mb: 100, csv_export: false, processing_queue: "local" },
    benefits: ["Unlimited local analysis", "Batch queue and CSV export", "Confidence and half/double-time candidates", "Tap tempo"] },
  { id: "pro", label: "Pro", storage: "pro_monthly", price_usd: 7.5, first_month_usd: 2, billing: "monthly", price_var: "WAFFO_PRODUCT_PRO",
    limits: { synced_tracks_per_library: 500, bulk_fix_tracks_per_batch: 500, saved_analysis_settings: true, priority_email_support: true, cloud_analyses_per_month: 500, cloud_credits_once: 0, batch_tracks: 20, max_track_minutes: 60, max_file_mb: 300, csv_export: true, processing_queue: "priority" },
    benefits: ["Everything in Free", "500 cloud analyses a month", "Cross-device library sync, up to 500 tracks", "Bulk octave fix: select every double-time track and halve them all at once", "Saved analysis settings applied to every new batch", "Priority email support"] },
  { id: "pro-annual", label: "Pro yearly", storage: "pro_annual", price_usd: 90, billing: "yearly", price_var: "WAFFO_PRODUCT_PRO_ANNUAL",
    limits: { synced_tracks_per_library: 500, bulk_fix_tracks_per_batch: 500, saved_analysis_settings: true, priority_email_support: true, cloud_analyses_per_month: 500, cloud_credits_once: 0, batch_tracks: 20, max_track_minutes: 60, max_file_mb: 300, csv_export: true, processing_queue: "priority" },
    benefits: ["Everything in Pro, billed once a year", "500 cloud analyses a month"] },
  { id: "studio", label: "Studio", storage: "studio_monthly", price_usd: 19, billing: "monthly", price_var: "WAFFO_PRODUCT_STUDIO",
    limits: { synced_tracks_per_library: 1000, bulk_fix_tracks_per_batch: 500, saved_analysis_settings: true, priority_email_support: true, cloud_analyses_per_month: 2500, cloud_credits_once: 0, batch_tracks: 100, max_track_minutes: 60, max_file_mb: 300, csv_export: true, processing_queue: "highest" },
    benefits: ["Everything in Pro", "2,500 cloud analyses a month for heavy batch work", "Library sync up to 1,000 tracks", "Priority email support"] },
  { id: "studio-annual", label: "Studio yearly", storage: "studio_annual", price_usd: 190, billing: "yearly", price_var: "WAFFO_PRODUCT_STUDIO_ANNUAL",
    limits: { synced_tracks_per_library: 1000, bulk_fix_tracks_per_batch: 500, saved_analysis_settings: true, priority_email_support: true, cloud_analyses_per_month: 2500, cloud_credits_once: 0, batch_tracks: 100, max_track_minutes: 60, max_file_mb: 300, csv_export: true, processing_queue: "highest" },
    benefits: ["Everything in Studio, billed once a year — 17% less than the regular $19 monthly price", "2,500 cloud analyses a month"] },
  { id: "credit-pack", label: "Credit Pack", storage: "credit_pack", price_usd: 9, billing: "once", price_var: "WAFFO_PRODUCT_CREDIT_PACK",
    limits: { synced_tracks_per_library: 0, bulk_fix_tracks_per_batch: 1, saved_analysis_settings: false, priority_email_support: false, cloud_analyses_per_month: 0, cloud_credits_once: 400, batch_tracks: 20, max_track_minutes: 60, max_file_mb: 300, csv_export: true, processing_queue: "standard" },
    benefits: ["400 cloud analyses that never expire", "One payment, no subscription to cancel", "About $0.022 per analysis"] },
];

// The checkout link's ?plan= takes a tier id; the older storage ids still work.
const CHECKOUT_PLAN_IDS = new Map([
  ...PLANS.map((p) => [p.id, p.id]),
  ...PLANS.map((p) => [p.storage, p.id]),
]);

const planByTier = (tier) => PLANS.find((p) => p.id === tier) ?? null;
const planByStorage = (storage) => PLANS.find((p) => p.storage === storage) ?? PLANS[0];
const tierOfStorage = (storage) => planByStorage(storage).id;

function planLimit(storage) {
  return planByStorage(storage).limits.synced_tracks_per_library;
}

function googleReady(env) {
  return Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);
}

// The Worker picks its credentials by the environment it runs in, never by the
// keys it finds: production charges with the live merchant key, the preview
// with the test one. Waffo derives the environment from the key itself.
function payMerchantId(env) {
  const id = env.SHIPSITE_ENVIRONMENT === "production" ? env.PAYMENT_MERCHANT_ID : env.PAYMENT_TEST_MERCHANT_ID;
  return String(id ?? "").trim();
}

function payPrivateKeyPem(env) {
  const raw = env.SHIPSITE_ENVIRONMENT === "production" ? env.PAYMENT_PRIVATE_KEY : env.PAYMENT_TEST_PRIVATE_KEY;
  return String(raw ?? "").replace(/\\n/g, "\n").trim();
}

function payMode(env) {
  return env.SHIPSITE_ENVIRONMENT === "production" ? "live" : "test";
}

function payEnabled(env) {
  return String(env.PAYMENT_PROVIDER ?? "").trim().toLowerCase() === "waffo" && payMerchantId(env).length > 0 && payPrivateKeyPem(env).length > 0;
}

function payPriceId(env, plan) {
  return plan.price_var ? String(env[plan.price_var] ?? "").trim() : "";
}

// A tier is sellable only when the contract prices it with a Waffo product id
// (a WAFFO_PRODUCT_* var in wrangler.toml). Pro, Studio and the one-time packs
// carry one. A price change means a NEW product — prices are never edited on
// Waffo — and the intro amount (Pro's first month) is set on the product.
function hasSellablePlans(env) {
  return PLANS.some((p) => p.id !== "free" && payPriceId(env, p));
}

function waffoClient(env) {
  // Offline test harness only: scripts/offline-checkout.mjs injects a mock
  // provider here and captures every request; never set in the deployed Worker.
  if (env.__waffoMock) return env.__waffoMock;
  return new WaffoPancake({ merchantId: payMerchantId(env), privateKey: payPrivateKeyPem(env) });
}

// ---- sessions ----

async function userFromRequest(env, request) {
  const token = getCookie(request, SESSION_COOKIE);
  if (!token || !env.DB) return null;
  return await env.DB.prepare(
    `SELECT u.id, u.email, u.plan, u.name, u.picture FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token = ?1 AND s.expires_at > datetime('now')`,
  ).bind(token).first();
}

// ---- small helpers ----

function hexId(len) {
  const bytes = new Uint8Array(Math.ceil(len / 2));
  crypto.getRandomValues(bytes);
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, len);
}
const trkId = () => `trk_${hexId(16)}`;
const msgId = () => `msg_${hexId(16)}`;

function safeReturnTo(value) {
  if (!value || !value.startsWith("/") || value.startsWith("//")) return "/";
  return value;
}

// Best-effort in-process sliding window (per isolate). The contact form's
// durable limit is enforced against the D1 table itself.
const rateBuckets = new Map();
function rateLimit(key, max, windowMs) {
  const now = Date.now();
  let bucket = rateBuckets.get(key);
  if (!bucket) { bucket = []; rateBuckets.set(key, bucket); }
  while (bucket.length && now - bucket[0] > windowMs) bucket.shift();
  if (bucket.length >= max) return false;
  bucket.push(now);
  return true;
}

function sanitizeMetric(value) {
  const clean = String(value).toLowerCase().replace(/[^a-z0-9_]/g, "_").replace(/_+/g, "_").replace(/^_+|_+$/g, "").slice(0, 64);
  // The event record's contract: name matches ^[a-z][a-z0-9_]{1,39}$.
  return /^[a-z][a-z0-9_]{1,39}$/.test(clean) ? clean : null;
}

// task_error must carry a short site code (too_large, no_audio, decode_failed).
// A missing reason, the error's own text, or a bare "error" cannot tell
// failures apart, so it is never stored.
function taskErrorReason(props) {
  const raw = props && typeof props === "object" ? props.reason : null;
  if (typeof raw !== "string") return null;
  const clean = raw.trim().toLowerCase().replace(/[^a-z0-9_]/g, "_").replace(/_+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40);
  if (clean === "error" || clean === "unknown") return null;
  return /^[a-z][a-z0-9_]{1,39}$/.test(clean) ? clean : null;
}

const optStr = (v) => (typeof v === "string" && v.trim() ? v.trim().slice(0, 120) : null);
const optNum = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);

async function recordEvent(env, metric, props, sid = null) {
  if (!env.DB) return;
  await ensureEventTables(env);
  const clean = sanitizeMetric(metric);
  if (!clean) return;
  let path = null;
  let storedProps = null;
  if (props && typeof props === "object") {
    storedProps = JSON.stringify(props);
    if (typeof props.path === "string" && props.path.trim()) path = String(props.path).slice(0, 200).split("?")[0] || null;
    if (typeof props.sid === "string" && props.sid.trim()) sid = props.sid.trim().slice(0, 64);
  }
  await env.DB.prepare(
    `INSERT INTO shipsite_events (id, name, path, props, occurred_at, sid) VALUES (?1, ?2, ?3, ?4, ?5, ?6)`,
  ).bind(`evt_${hexId(16)}`, clean, path, storedProps, new Date().toISOString(), sid).run();
}

// ---- auth ----

function authConfig(env) {
  return json({ sign_in_ready: googleReady(env) });
}

async function authMe(request, env) {
  const ip = request.headers.get("cf-connecting-ip") ?? "unknown";
  if (!rateLimit(`me:${ip}`, 60, 60_000)) return json({ error: "rate_limited" }, 429);
  const user = await userFromRequest(env, request);
  if (!user) return json({ error: "not_signed_in" }, 401);
  let subscription = false;
  try {
    const row = await env.DB.prepare(`SELECT 1 AS active FROM subscriptions WHERE user_id = ?1 AND status = 'active'`).bind(user.id).first();
    subscription = Boolean(row?.active);
  } catch { subscription = false; }
  const flat = {
    signed_in: true,
    email: user.email,
    name: user.name ?? null,
    picture: user.picture ?? null,
    plan: tierOfStorage(user.plan),
  };
  return json({
    ...flat,
    // The shape the header's AccountArea documents: signedIn plus a user object.
    signedIn: true,
    user: { email: user.email, name: user.name ?? null, picture: user.picture ?? null },
    subscription,
  });
}

async function authStart(request, env, url) {
  const isBrowser = (request.headers.get("accept") ?? "").includes("text/html");
  if (!googleReady(env)) {
    const back = new URL("/", url.origin);
    back.searchParams.set("signin", "unavailable");
    return isBrowser ? redirect(back.toString(), 302) : json({ error: "google_auth_not_configured" }, 409);
  }
  const nonce = hexId(32);
  const returnTo = safeReturnTo(url.searchParams.get("returnTo"));
  const params = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID,
    redirect_uri: `${url.origin}/api/auth/google/callback`,
    response_type: "code",
    scope: "openid email profile",
    state: `${nonce}.${returnTo}`,
    prompt: "select_account",
  });
  return new Response(null, {
    status: 302,
    headers: {
      Location: `https://accounts.google.com/o/oauth2/v2/auth?${params}`,
      "Set-Cookie": stateCookie(nonce),
      "Cache-Control": "no-store",
    },
  });
}

async function authCallback(request, env, url) {
  const isBrowser = (request.headers.get("accept") ?? "").includes("text/html");
  const back = new URL("/", url.origin);
  if (!googleReady(env)) {
    back.searchParams.set("signin", "unavailable");
    return isBrowser ? redirect(back.toString(), 302) : json({ error: "google_auth_not_configured" }, 409);
  }
  // Every failure answers the same redirect home; the fixed stage code goes to
  // the site's own event log so a failed sign-in is diagnosable (the owner's
  // chooser loop, 2026-12-23, recorded nothing). No account data, no provider
  // detail — only the stage.
  const fail = (stage) => {
    if (env.DB) { try { recordEvent(env, "sign_in_failed", { stage: stage ?? "unknown" }); } catch { /* best effort */ } }
    back.searchParams.set("error", "signin_failed");
    return redirect(back.toString(), 302);
  };
  if (!env.DB) return fail("no_db");
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state") ?? "";
  const nonce = getCookie(request, OAUTH_STATE_COOKIE);
  const dot = state.indexOf(".");
  if (!code || dot < 1 || state.slice(0, dot) !== (nonce ?? "")) return fail("state");
  const returnTo = safeReturnTo(state.slice(dot + 1));

  let tokens;
  try {
    const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: env.GOOGLE_CLIENT_ID,
        client_secret: env.GOOGLE_CLIENT_SECRET,
        redirect_uri: `${url.origin}/api/auth/google/callback`,
        grant_type: "authorization_code",
      }),
    });
    if (!tokenRes.ok) return fail("token");
    tokens = await tokenRes.json();
  } catch { return fail("token"); }

  let info;
  try {
    const infoRes = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
      headers: { authorization: `Bearer ${tokens.access_token}` },
    });
    if (!infoRes.ok) return fail("userinfo");
    info = await infoRes.json();
  } catch { return fail("userinfo"); }
  if (!info?.sub || !info?.email) return fail("profile");
  // Only a name Google actually returned. Never invent one from the email.
  const profileName = typeof info.name === "string" && info.name.trim() ? info.name.trim().slice(0, 120) : null;
  const picture = typeof info.picture === "string" && /^https:\/\//.test(info.picture) ? info.picture.slice(0, 500) : null;

  const email = String(info.email).slice(0, 320).toLowerCase();
  try {
    await env.DB.prepare(
      `INSERT INTO users (id, google_sub, email, plan, created_at, name, picture)
       VALUES (?1, ?2, ?3, 'free', datetime('now'), ?4, ?5)
       ON CONFLICT(google_sub) DO UPDATE SET
         email = excluded.email,
         name = COALESCE(excluded.name, users.name),
         picture = COALESCE(excluded.picture, users.picture)`,
    ).bind(`usr_${hexId(24)}`, info.sub, email, profileName, picture).run();
  } catch { return fail("user_insert"); }
  const user = await env.DB.prepare(`SELECT id, email, name, picture, plan FROM users WHERE google_sub = ?1`).bind(info.sub).first();
  if (!user) return fail("missing_user");
  // A checkout that finished before this Google account existed is applied now.
  // Best effort: an entitlement claim that throws must not eat the sign-in.
  try {
    await claimPendingEntitlement(env, user);
  } catch {
    try { await recordEvent(env, "entitlement_claim_failed", { stage: "callback" }); } catch { /* best effort */ }
  }

  const token = `${hexId(32)}${hexId(32)}`;
  await env.DB.prepare(
    `INSERT INTO sessions (token, user_id, expires_at, created_at) VALUES (?1, ?2, datetime('now', '+30 days'), datetime('now'))`,
  ).bind(token, user.id).run();

  const headers = new Headers({
    Location: new URL(returnTo, url.origin).toString(),
    "Set-Cookie": sessionCookie(token),
    "Cache-Control": "no-store",
  });
  headers.append("Set-Cookie", expiredStateCookie());
  // The readable marker the header looks for; without it the page never asks
  // /api/auth/me and the visitor comes home looking signed out.
  headers.append("Set-Cookie", sessionHintCookie(SESSION_TTL_SECONDS));
  return new Response(null, { status: 302, headers });
}

async function authSignout(request, env, url, method) {
  const token = getCookie(request, SESSION_COOKIE);
  if (token && env.DB) {
    await env.DB.prepare(`DELETE FROM sessions WHERE token = ?1`).bind(token).run();
  }
  if (method === "GET") {
    const headers = new Headers({ Location: new URL("/", url.origin).toString(), "Cache-Control": "no-store" });
    headers.append("Set-Cookie", expiredSessionCookie());
    headers.append("Set-Cookie", expiredHintCookie());
    return new Response(null, { status: 302, headers });
  }
  // Both sign-out buttons are plain form posts that navigate. Answering the
  // navigation with JSON left the visitor on a page of raw JSON, unable to
  // leave. Every form sign-out gets a redirect to a normal site page instead
  // (303: the browser follows it with GET); only an API-style caller
  // (Sec-Fetch-Mode: cors) keeps the JSON answer.
  const redirectHome = (() => {
    const headers = new Headers({ Location: new URL("/", url.origin).toString(), "Cache-Control": "no-store" });
    headers.append("Set-Cookie", expiredSessionCookie());
    headers.append("Set-Cookie", expiredHintCookie());
    return new Response(null, { status: 303, headers });
  })();
  const mode = request.headers.get("sec-fetch-mode");
  if (mode && mode !== "cors") return redirectHome;
  return json({ ok: true }, 200, { "Set-Cookie": expiredSessionCookie() });
}

// ---- library ----

function googleGate(env) {
  return googleReady(env) ? null : json({ error: "google_not_connected" }, 503);
}

// The synced library is a Pro feature: a free account is refused with a clear
// reason, and the plan's track limit is enforced here, not on the page.
function proGate(user) {
  if (!user) return json({ error: "not_signed_in" }, 401);
  const limit = planLimit(user.plan);
  if (limit <= 0) return json({ error: "pro_required", reason: "The synced library is a Pro feature.", upgrade: "/pricing/" }, 402);
  return null;
}

function cleanTrack(t) {
  if (!t || typeof t.filename !== "string" || !t.filename.trim() || typeof t.bpm !== "number" || !Number.isFinite(t.bpm)) return null;
  return {
    filename: t.filename.trim().slice(0, 500),
    bpm: t.bpm,
    octave: optStr(t.octave),
    key: optStr(t.key),
    camelot: optStr(t.camelot),
    confidence: optNum(t.confidence),
    first_beat_offset: optNum(t.first_beat_offset),
  };
}

async function libraryCount(env, userId) {
  const row = await env.DB.prepare(`SELECT COUNT(*) AS n FROM library_tracks WHERE user_id = ?1`).bind(userId).first();
  return (row && Number(row.n)) || 0;
}

// POST /api/library/track — save one result.
async function libraryAdd(request, env) {
  const gate = googleGate(env);
  if (gate) return gate;
  const user = await userFromRequest(env, request);
  const blocked = proGate(user);
  if (blocked) return blocked;
  let body;
  try { body = await request.json(); } catch { return json({ error: "invalid_json" }, 400); }
  const clean = cleanTrack(body?.track ?? body);
  if (!clean) return json({ error: "invalid_track" }, 400);
  const limit = planLimit(user.plan);
  if ((await libraryCount(env, user.id)) >= limit) return json({ error: "library_limit_reached", limit }, 409);
  const id = trkId();
  await env.DB.prepare(
    `INSERT INTO library_tracks (id, user_id, filename, bpm, octave, "key", camelot, confidence, first_beat_offset, updated_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, datetime('now'))`,
  ).bind(id, user.id, clean.filename, clean.bpm, clean.octave, clean.key, clean.camelot, clean.confidence, clean.first_beat_offset).run();
  return json({ ok: true, id, limit });
}

// POST /api/library/octave — halve or double the selected tracks' BPM in one request.
async function libraryOctave(request, env) {
  const gate = googleGate(env);
  if (gate) return gate;
  const user = await userFromRequest(env, request);
  const blocked = proGate(user);
  if (blocked) return blocked;
  let body;
  try { body = await request.json(); } catch { return json({ error: "invalid_json" }, 400); }
  const factor = body?.factor;
  if (factor !== 0.5 && factor !== 2) return json({ error: "invalid_factor" }, 400);
  const ids = Array.isArray(body?.ids) ? body.ids.filter((x) => typeof x === "string").slice(0, 2000) : [];
  if (!ids.length) return json({ error: "invalid_ids" }, 400);
  const stmts = ids.map((id) =>
    env.DB.prepare(
      `UPDATE library_tracks SET bpm = ROUND(bpm * ?3, 2), octave = ?4, updated_at = datetime('now') WHERE id = ?1 AND user_id = ?2 AND bpm > 0`,
    ).bind(id, user.id, factor, factor === 0.5 ? "half" : "double"),
  );
  const out = await env.DB.batch(stmts);
  const changed = out.reduce((n, r) => n + (Number(r?.meta?.changes) || 0), 0);
  return json({ ok: true, updated: changed, factor });
}

async function libraryGet(request, env) {
  const gate = googleGate(env);
  if (gate) return gate;
  const user = await userFromRequest(env, request);
  const blocked = proGate(user);
  if (blocked) return blocked;
  const result = await env.DB.prepare(
    `SELECT id, filename, bpm, octave, "key" AS key, camelot, confidence, first_beat_offset, updated_at
     FROM library_tracks WHERE user_id = ?1 ORDER BY updated_at DESC, id DESC LIMIT 2000`,
  ).bind(user.id).all();
  return json({ tracks: result.results ?? [], limit: planLimit(user.plan), plan: tierOfStorage(user.plan) });
}

async function libraryPost(request, env) {
  const gate = googleGate(env);
  if (gate) return gate;
  const user = await userFromRequest(env, request);
  const blocked = proGate(user);
  if (blocked) return blocked;
  let body;
  try { body = await request.json(); } catch { return json({ error: "invalid_json" }, 400); }
  const tracks = body?.tracks;
  if (!Array.isArray(tracks)) return json({ error: "invalid_tracks" }, 400);
  for (const t of tracks) {
    if (!t || typeof t.filename !== "string" || !t.filename.trim() || typeof t.bpm !== "number" || !Number.isFinite(t.bpm)) {
      return json({ error: "invalid_track" }, 400);
    }
  }
  const limit = planLimit(user.plan);
  if (tracks.length > limit) return json({ error: "library_limit_reached", limit }, 409);
  const statements = [
    env.DB.prepare(`DELETE FROM library_tracks WHERE user_id = ?1`).bind(user.id),
    ...tracks.map((t) =>
      env.DB.prepare(
        `INSERT INTO library_tracks (id, user_id, filename, bpm, octave, "key", camelot, confidence, first_beat_offset, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, datetime('now'))`,
      ).bind(
        trkId(),
        user.id,
        t.filename.trim().slice(0, 500),
        t.bpm,
        optStr(t.octave),
        optStr(t.key),
        optStr(t.camelot),
        optNum(t.confidence),
        optNum(t.first_beat_offset),
      ),
    ),
  ];
  await env.DB.batch(statements);
  return json({ saved: tracks.length, limit });
}

async function libraryDelete(request, env, path) {
  const gate = googleGate(env);
  if (gate) return gate;
  const user = await userFromRequest(env, request);
  const blocked = proGate(user);
  if (blocked) return blocked;
  let id;
  try { id = decodeURIComponent(path.slice("/api/library/".length)); } catch { id = ""; }
  if (!id) return json({ error: "not_found" }, 404);
  const result = await env.DB.prepare(`DELETE FROM library_tracks WHERE id = ?1 AND user_id = ?2`).bind(id, user.id).run();
  if (!result.meta || result.meta.changes === 0) return json({ error: "not_found" }, 404);
  return json({ deleted: true });
}

// ---- contact ----

async function contactPost(request, env, url) {
  if (!env.DB) return json({ error: "storage_unavailable" }, 503);
  let body;
  try { body = await request.json(); } catch { return json({ error: "invalid_request" }, 400); }
  const name = typeof body?.name === "string" ? body.name.trim() : "";
  const email = typeof body?.email === "string" ? body.email.trim() : "";
  const message = typeof body?.message === "string" ? body.message.trim() : "";
  if (!email || !message || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json({ error: "invalid_request" }, 400);
  // Rate-limit: per visitor on a preview key (QA's header), per address otherwise.
  const qaVisit = request.headers.get("x-shipsite-qa-visit");
  const ip = request.headers.get("cf-connecting-ip") ?? "unknown";
  if (!rateLimit(qaVisit ? `contact:qa:${qaVisit}` : `contact:ip:${ip}`, 5, 3_600_000)) {
    return json({ error: "rate_limited" }, 429);
  }
  let path = "/";
  try { path = new URL(request.headers.get("referer") ?? url).pathname || "/"; } catch { /* keep "/" */ }
  await env.DB.prepare(
    `INSERT INTO shipsite_contact_messages (id, path, payload, created_at) VALUES (?1, ?2, ?3, ?4)`,
  ).bind(
    msgId(),
    path.slice(0, 300),
    JSON.stringify({ name: name.slice(0, 500), email: email.slice(0, 320), message: message.slice(0, 5000) }),
    new Date().toISOString(),
  ).run();
  // Forward to the owner's inbox; the stored row above is the record, so a
  // mail that cannot go out never fails the visitor's send.
  let mailed = false;
  if (env.SEND_EMAIL && env.CONTACT_MAIL_TO) {
    try {
      await env.SEND_EMAIL.send({
        from: `BPM Finder contact <hello@bpmfindertool.com>`,
        to: [env.CONTACT_MAIL_TO],
        subject: `Contact form: ${name || email}${path && path !== "/" ? ` (${path})` : ""}`,
        text: `From: ${name || "(no name)"} <${email}>\nPage: ${path}\nSent: ${new Date().toISOString()}\n\n${message}`,
        replyTo: email,
      });
      mailed = true;
    } catch (err) {
      console.error("contact mail failed", err?.message ?? err);
    }
  }
  return json({ ok: true, mailed });
}

// ---- events (the site's own counters; no platform involvement) ----

// The event counters are the site's own advisory data, so their schema is
// ensured on first use: a freshly bound database works on the very first
// request instead of erroring while a deployment is still warming up.
let eventTablesReady = false;
async function ensureEventTables(env) {
  if (eventTablesReady || !env.DB) return;
  // A database created by an older build holds shipsite_events in the old
  // per-metric counter shape (metric/created_at, no name column); every
  // contract-shaped insert then failed with "no such column: name". Rebuild
  // it in place: rename the old table, create the contract shape, copy what
  // the old rows carried. migrations/0002_events_contract.sql does the same
  // thing permanently; this keeps a database that never got the migration
  // working too.
  try {
    const info = await env.DB.prepare(`PRAGMA table_info(shipsite_events)`).all();
    const cols = (info.results ?? []).map((c) => String(c.name));
    if (cols.length && !cols.includes("name")) {
      await env.DB.prepare(`ALTER TABLE shipsite_events RENAME TO shipsite_events_old_shape`).run();
      await env.DB.prepare(
        `CREATE TABLE shipsite_events (id TEXT PRIMARY KEY, name TEXT NOT NULL, path TEXT, props TEXT, occurred_at TEXT NOT NULL, sid TEXT)`,
      ).run();
      try {
        await env.DB.prepare(
          `INSERT OR IGNORE INTO shipsite_events (id, name, path, props, occurred_at, sid)
           SELECT 'evt_legacy_' || rowid, metric, NULL, props, created_at, NULL FROM shipsite_events_old_shape`,
        ).run();
        await env.DB.prepare(`DROP TABLE shipsite_events_old_shape`).run();
      } catch { /* keep the rebuilt table even if the copy fails */ }
    }
  } catch { /* a missing table just falls through to CREATE IF NOT EXISTS */ }
  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS shipsite_events (id TEXT PRIMARY KEY, name TEXT NOT NULL, path TEXT, props TEXT, occurred_at TEXT NOT NULL, sid TEXT)`,
  ).run();
  await env.DB.prepare(
    `CREATE INDEX IF NOT EXISTS shipsite_events_name_idx ON shipsite_events (name)`,
  ).run();
  await env.DB.prepare(
    `CREATE INDEX IF NOT EXISTS shipsite_events_occurred_idx ON shipsite_events (occurred_at)`,
  ).run();
  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS shipsite_event_log (id INTEGER PRIMARY KEY AUTOINCREMENT, metric TEXT NOT NULL, props TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')))`,
  ).run();
  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS shipsite_funnel_events (id TEXT PRIMARY KEY, name TEXT NOT NULL, props TEXT, created_at TEXT NOT NULL)`,
  ).run();
  eventTablesReady = true;
}

// A checkout, purchase, cancellation or refund event: once per order, with its
// own evs_ id, written by the Worker alone (never by a page).
async function recordPayEvent(env, name, props) {
  if (!env.DB) return;
  await ensureEventTables(env);
  await env.DB.prepare(`INSERT INTO shipsite_funnel_events (id, name, props, created_at) VALUES (?1, ?2, ?3, ?4)`)
    .bind(`evs_${hexId(16)}`, name, JSON.stringify({ ...(props ?? {}), test: payMode(env) === "test" }), new Date().toISOString())
    .run();
  await recordEvent(env, name, props);
}

async function events(request, env, url, method) {
  if (!env.DB) return json({ error: "storage_unavailable" }, 503);
  await ensureEventTables(env);
  if (method === "GET") {
    const metric = sanitizeMetric(url.searchParams.get("metric") ?? "analysis");
    if (!metric) return json({ count: 0 });
    const row = await env.DB.prepare(`SELECT COUNT(*) AS n FROM shipsite_events WHERE name = ?1`).bind(metric).first();
    // Weekly window: ?days=7 counts only the events of the last 7 days (the
    // trust note reads it; the site's own record, never an invented number).
    const days = Number(url.searchParams.get("days") ?? "0");
    if (!Number.isFinite(days) || days <= 0 || days > 90) {
      return json({ count: row && typeof row.n === "number" ? row.n : 0 });
    }
    const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
    const week = await env.DB.prepare(
      `SELECT COUNT(*) AS n FROM shipsite_events WHERE name = ?1 AND occurred_at >= ?2`,
    ).bind(metric, since).first();
    return json({ count: week && typeof week.n === "number" ? week.n : 0, days });
  }
  let body = {};
  try { body = await request.json(); } catch { body = {}; }
  const isEvent = body?.type === "task" || body?.type === "event";
  const candidates = isEvent
    ? [String(body?.event ?? "task"), typeof body?.metric === "string" ? body.metric : ""].filter(Boolean)
    : [body?.metric, body?.name, body?.type].filter((v) => typeof v === "string").map(String);
  if (!candidates.length) candidates.push("event");
  const metric = sanitizeMetric(candidates[0]);
  if (!metric) return json({ error: "invalid_metric" }, 400);
  // The checkout and purchase events are the payment flow's to record, with its own amounts.
  if (candidates.some((c) => /^checkout_(started|completed)$|^plan_(purchased|cancelled)$|^purchase$|^refund$/.test(sanitizeMetric(c) ?? ""))) {
    return json({ error: "checkout_events_come_from_the_webhook" }, 400);
  }
  // trial_task rows are the server's own settlement (below); a page may never
  // write one, so a posted metric of that name is refused outright.
  if (candidates.some((c) => sanitizeMetric(c) === "trial_task")) {
    return json({ error: "trial_task_is_server_only" }, 400);
  }
  if (metric === "task_error") {
    const reason = taskErrorReason(body?.props);
    if (!reason) return json({ error: "task_error_needs_reason" }, 400);
    body.props = { ...(body?.props && typeof body.props === "object" ? body.props : {}), reason };
  }
  if (isEvent && typeof body?.props?.path === "string") {
    body.props = { ...body.props, path: String(body.props.path).slice(0, 200).split("?")[0] };
  }
  // Rate-limit per visitor (QA sends x-shipsite-qa-visit so it is exempt from
  // per-session effects); and prune the record to the contract's 90 days.
  const visitor = request.headers.get("x-shipsite-qa-visit") || request.headers.get("cf-connecting-ip") || "anon";
  if (!request.headers.get("x-shipsite-qa-visit")) {
    const limited = rateLimit(`evt:${visitor}`, 120, 60_000);
    if (!limited) return json({ error: "rate_limited" }, 429);
  }
  await recordEvent(env, metric, body?.props, typeof body?.sid === "string" ? body.sid : null);
  // Paid use: the first event a paying account sends is the funnel's last step
  // (first_paid_use), recorded once per account from the site's own session —
  // never invented on the page.
  try {
    const user = await userFromRequest(env, request);
    if (user && user.plan && tierOfStorage(user.plan) !== (PLANS[0] && PLANS[0].id)) {
      await env.DB.prepare(
        `INSERT OR IGNORE INTO shipsite_events (id, name, path, props, occurred_at, sid) VALUES (?1, 'first_paid_use', NULL, ?2, ?3, NULL)`,
      ).bind(`first_paid_use_${user.id}`, JSON.stringify({ plan: tierOfStorage(user.plan) }), new Date().toISOString()).run();
    }
    // trial_task settlement: one server-only row per logical analysis job,
    // written here at the job's final settlement. Device work reuses the
    // page's existing completion events as the server receipt (`result` for a
    // usable delivery, `task_error` for a failure) — the row's facts come from
    // the session's own entitlement (packs included) and the metric, never
    // from page claims, lane, price or plan copy. On-device analysis has no
    // metered cost, so cost_micros stays null; the free plan has no 30-day
    // limit, so allowance is null and hit 0. covered_from marks where this
    // policy's continuous measurement starts (first settled job onward).
    // recordTrialTask writes nothing outside production, and a QA visit or
    // probe never settles; replaying the same job keeps one row (INSERT OR
    // IGNORE on the evs_ hash id).
    if (metric === "result" || metric === "task_error") {
      const jobId = body?.props && typeof body.props.jobId === "string" ? body.props.jobId : "";
      // deriveTrialTask re-validates the shape; this gate only spares the
      // policy marker a write for events that carry no job id at all.
      if (/^[A-Za-z0-9_-]{8,64}$/.test(jobId)) {
        const now = new Date().toISOString();
        await env.DB.prepare(
          `INSERT OR IGNORE INTO shipsite_funnel_events (id, name, props, created_at) VALUES ('trial_task_policy_start', 'trial_task_policy', '{}', ?1)`,
        ).bind(now).run();
        const marker = await env.DB.prepare(
          `SELECT created_at FROM shipsite_funnel_events WHERE id = 'trial_task_policy_start'`,
        ).first();
        const settled = deriveTrialTask({
          metric,
          jobId,
          projectId: env.SHIPSITE_PROJECT_ID,
          production: payMode(env) === "live",
          probe: Boolean(request.headers.get("x-shipsite-qa-visit")),
          visitor: request.headers.get("cf-connecting-ip") || "anon",
          plan: user && user.plan ? tierOfStorage(user.plan) : null,
          sample: body?.props?.sample === true,
          coveredFrom: marker && typeof marker.created_at === "string" ? marker.created_at : null,
          completedAt: now,
        });
        if (settled) await recordTrialTask(env.DB, settled);
      }
    }
  } catch {}
  if (Math.random() < 0.05) {
    await env.DB.prepare(
      // trial_task rows are the usage ledger continuous measurement is judged
      // on; the 90-day prune never takes them.
      `DELETE FROM shipsite_events WHERE occurred_at < ?1 AND name != 'trial_task'`,
    ).bind(new Date(Date.now() - 90 * 24 * 60 * 60 * 1000).toISOString()).run();
  }
  const row = await env.DB.prepare(`SELECT COUNT(*) AS n FROM shipsite_events WHERE name = ?1`).bind(metric).first();
  return json({ ok: true, count: row && typeof row.n === "number" ? row.n : 1 });
}

// ---- pay ----

function payStatus(env) {
  return json({
    keysBound: payEnabled(env),
    mode: payMode(env),
    project: String(env.SHIPSITE_PROJECT_ID ?? ""),
    products: productsAnswer(env),
  });
}

// The product ids this environment's checkout charges with, read from the same
// plan table the checkout reads. Every sold tier carries a WAFFO_PRODUCT_* var
// in wrangler.toml, so the catalog lists all three here.
function productsAnswer(env) {
  return Object.fromEntries(
    PLANS.filter((p) => p.id !== "free" && payPriceId(env, p)).map((p) => [p.id, payPriceId(env, p)]),
  );
}

async function libraryUsed(env, userId) {
  if (!env.DB || !userId) return 0;
  const row = await env.DB.prepare(`SELECT COUNT(*) AS n FROM library_tracks WHERE user_id = ?1`).bind(userId).first();
  return Number(row?.n ?? 0);
}

// A cookie-free visitor gets only the free plan and its public limits; the
// full per-tier catalog answers only to a verified session, and a caller's own
// plan and grants never leave the verified path either.
function plansAnswer(full) {
  const tiers = full ? PLANS : PLANS.filter((p) => p.id === "free");
  return Object.fromEntries(tiers.map((p) => [p.id, {
    label: p.label, price_usd: p.price_usd, billing: p.billing, limits: p.limits, benefits: p.benefits,
  }]));
}

// The per-tier limit numbers are public marketing facts (the pricing page
// shows the same ones); a visitor's own plan, email, usage and grants stay
// behind the verified session.
function publicLimits() {
  return Object.fromEntries(PLANS.map((p) => [p.id, p.limits]));
}

// Every caller gets the limits of their own plan, the free one included, and
// the numbers the Worker enforces for each tier under "plans".
async function payPlan(request, env, url) {
  // Grants never ride a redirect: only the verified webhook changes a plan,
  // so checkout stays null here and a ?session_id link grants nothing.
  const user = await userFromRequest(env, request);
  const plan = user ? planByStorage(user.plan) : PLANS[0];
  const paid = plan.id !== "free";
  const used = { synced_tracks_per_library: await libraryUsed(env, user?.id) };
  const remaining = { synced_tracks_per_library: paid ? Math.max(0, plan.limits.synced_tracks_per_library - used.synced_tracks_per_library) : 0 };
  return json({
    paid, plan: plan.id, email: user ? user.email : null, limits: plan.limits, used, remaining,
    plans: plansAnswer(Boolean(user)), public_limits: publicLimits(),
    checkout_available: payEnabled(env) && hasSellablePlans(env), checkout: null,
  });
}

function safeTag(value) {
  const v = String(value ?? "");
  return /^[a-z0-9][a-z0-9_.-]{0,39}$/.test(v) ? v : "";
}

// A visitor who opens a checkout link lands on a readable page, never raw JSON.
function payHtmlPage(title, message, status, extra) {
  const esc = (x) => String(x).replace(/&/g, "&amp;").replace(/</g, "&lt;");
  return new Response(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)} – BPM Finder</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#14110b;color:#efe9dc;font:16px/1.55 system-ui,-apple-system,sans-serif}main{max-width:32rem;padding:2.5rem}h1{font-size:1.35rem;margin:0 0 .6rem}p{margin:.4rem 0;color:#c9bfa8}a{color:#f2a71b}</style></head><body><main><h1>${esc(title)}</h1><p>${esc(message)}</p>${extra ?? `<p><a href="/pricing/">Back to pricing</a> · <a href="/">Open the analyzer</a> · <a href="/contact/">Contact us</a></p>`}</main></body></html>`,
    { status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } },
  );
}

async function payCheckout(request, env, url) {
  // A tier without its WAFFO_PRODUCT_* var (or payments not wired) answers a
  // readable 404 page instead of a payment page; all three sold tiers carry
  // their WAFFO_PRODUCT_* var, so the Waffo path below is the one that runs.
  if (!payEnabled(env) || !hasSellablePlans(env)) {
    await recordEvent(env, "checkout_error", { path: url.pathname, error: "nothing_sold" });
    return payHtmlPage("Nothing is sold here", "BPM Finder's analyzer, tap tempo, key finder and calculator all run free — there is no paid plan, so this checkout link has nothing to open. Nothing was charged.", 404);
  }
  const tier = CHECKOUT_PLAN_IDS.get((url.searchParams.get("plan") ?? "").trim());
  const plan = planByTier(tier);
  if (!plan || plan.id === "free") return payHtmlPage("That plan link doesn't exist", "The checkout link you followed doesn't match a plan. Head back to pricing and pick a plan there.", 400);
  const priceId = payPriceId(env, plan);
  if (!priceId) {
    await recordEvent(env, "checkout_error", { path: url.pathname, error: "price_missing", tier: plan.id });
    return payHtmlPage("Nothing is sold here", "BPM Finder's analyzer, tap tempo, key finder and calculator all run free — there is no paid plan, so this checkout link has nothing to open. Nothing was charged.", 404);
  }
  const ref = (url.searchParams.get("sfr") ?? "").trim();
  const tag = (name) => safeTag(url.searchParams.get(name));
  const moment = tag("moment");
  const meta = {
    shipsite_project_id: String(env.SHIPSITE_PROJECT_ID ?? ""),
    shipsite_tier_id: plan.id,
    shipsite_plan: plan.id,
    ...(env.SHIPSITE_ENVIRONMENT === "production" ? {} : { shipsite_env: "preview" }),
  };
  if (/^[0-9a-f]{16}$/.test(ref)) meta.shipsite_ref = ref;
  if (tag("offer")) meta.shipsite_offer = tag("offer");
  if (tag("variant")) meta.shipsite_variant = tag("variant");
  if (moment) meta.shipsite_moment = moment;
  // Recovery (conversion step 8): the visitor's own id rides on the checkout
  // link. One abandonment row per visitor; the deadline is set once and a
  // repeat checkout never resets it, so the countdown really expires.
  const vid = (url.searchParams.get("vid") ?? "").trim();
  if (/^[0-9a-f]{8,64}$/.test(vid)) meta.shipsite_vid = vid;

  // Waffo creates the hosted checkout session; the shipsite_* funnel tags ride
  // in orderMetadata, so the webhook reads them without any redirect round trip.
  const user = await userFromRequest(env, request);
  const successUrl = new URL(`${url.origin}/api/pay/return`);
  if (meta.shipsite_ref) successUrl.searchParams.set("sfr", meta.shipsite_ref);
  if (moment) successUrl.searchParams.set("moment", moment);
  let data;
  try {
    data = await waffoClient(env).checkout.anonymous.create({
      productId: priceId,
      currency: "USD",
      ...(user?.email ? { buyerEmail: user.email } : {}),
      ...(meta.shipsite_ref ? { orderMerchantExternalId: meta.shipsite_ref } : {}),
      successUrl: successUrl.toString(),
      orderMetadata: meta,
    });
  } catch (err) {
    console.error(`checkout-failed:${err?.message ?? err}`);
    await recordEvent(env, "checkout_error", { path: url.pathname, error: "checkout_failed", tier: plan.id });
    return payHtmlPage("The checkout could not start", "The payment page did not open just now. Nothing was charged. Try the plan's button again in a moment, or write to us through the contact page.", 502);
  }
  if (!data?.checkoutUrl) {
    console.error("checkout-failed:no_url");
    await recordEvent(env, "checkout_error", { path: url.pathname, error: "checkout_failed", tier: plan.id });
    return payHtmlPage("The checkout could not start", "The payment page did not open just now. Nothing was charged. Try the plan's button again in a moment, or write to us through the contact page.", 502);
  }
  await recordPayEvent(env, "checkout_started", { plan_id: plan.id, offer_id: meta.shipsite_offer ?? null, variant: meta.shipsite_variant ?? null, moment: moment || null, ref: ref || null, session_id: data.sessionId ?? null });
  // Hosted page is about to open. Count every open so the gap between a buy
  // click and a payment is visible (conversion check step 7).
  await recordEvent(env, "checkout_open", {
    path: url.pathname,
    tier: plan.id,
    plan: plan.id,
    plan_id: plan.id,
    session_id: data.sessionId ?? null,
    ...(meta.shipsite_offer ? { offer: meta.shipsite_offer } : {}),
    ...(meta.shipsite_variant ? { variant: meta.shipsite_variant } : {}),
    ...(moment ? { moment } : {}),
  });
  return redirect(data.checkoutUrl, 303);
}

async function setPlan(env, email, plan, processorRef, status) {
  if (!env.DB) return;
  const addr = String(email).slice(0, 320).toLowerCase();
  await env.DB.prepare(`UPDATE users SET plan = ?1 WHERE lower(email) = ?2`).bind(plan.storage, addr).run();
  await env.DB.prepare(
    `INSERT INTO subscriptions (user_id, processor_ref, plan, status, updated_at)
     SELECT id, ?2, ?3, ?4, datetime('now') FROM users WHERE lower(email) = ?1
     ON CONFLICT(user_id) DO UPDATE SET processor_ref = excluded.processor_ref, plan = excluded.plan, status = excluded.status, updated_at = datetime('now')`,
  ).bind(addr, processorRef, plan.storage, status).run();
  // No users row yet: keep the paid entitlement until that email signs in.
  const applied = await env.DB.prepare(`SELECT id FROM users WHERE lower(email) = ?1`).bind(addr).first();
  if (!applied) {
    await env.DB.prepare(
      `INSERT INTO pending_entitlements (email, plan, processor_ref, status, created_at, updated_at)
       VALUES (?1, ?2, ?3, ?4, datetime('now'), datetime('now'))
       ON CONFLICT(email) DO UPDATE SET plan = excluded.plan, processor_ref = excluded.processor_ref, status = excluded.status, updated_at = datetime('now')`,
    ).bind(addr, plan.storage, processorRef, status).run();
  } else {
    await env.DB.prepare(`DELETE FROM pending_entitlements WHERE email = ?1`).bind(addr).run();
  }
}

async function claimPendingEntitlement(env, user) {
  if (!env.DB || !user?.id || !user?.email) return;
  const addr = String(user.email).toLowerCase();
  const pending = await env.DB.prepare(
    `SELECT plan, processor_ref, status FROM pending_entitlements WHERE email = ?1`,
  ).bind(addr).first();
  if (!pending) return;
  if (pending.status === "active") {
    await env.DB.prepare(`UPDATE users SET plan = ?1 WHERE id = ?2`).bind(pending.plan, user.id).run();
    await env.DB.prepare(
      `INSERT INTO subscriptions (user_id, processor_ref, plan, status, updated_at)
       VALUES (?1, ?2, ?3, 'active', datetime('now'))
       ON CONFLICT(user_id) DO UPDATE SET processor_ref = excluded.processor_ref, plan = excluded.plan, status = excluded.status, updated_at = datetime('now')`,
    ).bind(user.id, pending.processor_ref, pending.plan).run();
  }
  await env.DB.prepare(`DELETE FROM pending_entitlements WHERE email = ?1`).bind(addr).run();
}

async function payReturn(request, env, url) {
  // Entitlements are granted only by the verified webhook (payment events, not
  // redirects), so the return link reads the same to every visitor. Nothing is
  // sold in this version, so in practice only a stray link lands here.
  return redirect(`${url.origin}/pricing/?checkout=return`, 302);
}

async function payWebhook(request, env) {
  // Waffo signs its webhooks with its own key pair; the SDK verifies the
  // signature and hands back the event. Nothing is sold in this version, so a
  // store sends no events today — the route stays correct for the day a tier
  // goes on sale, with no rewrite of the worker.
  const payload = await request.text();
  let event;
  try {
    event = verifyWebhook(payload, request.headers.get("x-waffo-signature") ?? "");
  } catch (err) {
    console.error(`webhook-signature:${err?.message ?? err}`);
    return json({ error: "invalid_signature" }, 400);
  }
  const data = event?.data ?? {};
  const meta = data.orderMetadata ?? {};
  const plan = planByTier(meta.shipsite_tier_id ?? meta.shipsite_plan);
  const email = data.buyerEmail ?? data.email ?? null;
  const amount = Number.parseFloat(data.chargedAmount ?? data.amount ?? "");
  if (/refund/i.test(String(event?.eventType ?? ""))) {
    if (email && env.DB) {
      const addr = String(email).slice(0, 320).toLowerCase();
      await env.DB.prepare(`UPDATE users SET plan = 'free' WHERE lower(email) = ?1`).bind(addr).run();
      await env.DB.prepare(`UPDATE pending_entitlements SET status = 'refunded', updated_at = datetime('now') WHERE email = ?1`).bind(addr).run();
    }
    await recordPayEvent(env, "refund", { amount_usd: Number.isFinite(amount) ? amount : null, plan_id: plan ? plan.id : null });
    return json({ received: true });
  }
  if (/completed|succeeded/i.test(String(event?.eventType ?? "")) && plan && email) {
    await setPlan(env, email, plan, String(data.orderId ?? data.subscriptionId ?? event.eventId ?? "checkout"), "active");
    const props = { plan_id: plan.id, plan: plan.id, amount_usd: Number.isFinite(amount) ? amount : null, offer: meta.shipsite_offer ?? undefined, moment: meta.shipsite_moment ?? undefined, ref: meta.shipsite_ref ?? undefined };
    await recordPayEvent(env, "checkout_completed", props);
    await recordPayEvent(env, "purchase", props);
  }
  return json({ received: true });
}

async function payPortal(request, env, url) {
  // Sales are live: this page must say the same thing the pricing page says
  // ("Cancels anytime", "14-day refund") — not that there is nothing to manage.
  return payHtmlPage(
    "Manage or cancel your plan",
    "Pro and Studio subscriptions can be cancelled any time: sign in with the email you paid with, or write to us through the contact page and we will cancel within 1 business day. Refunds within 14 days of a charge per our refund policy.",
    200,
    `<p><a href="/refund-policy/">Read the refund &amp; cancellation policy</a> · <a href="/contact/">Contact us</a> · <a href="/pricing/">Back to pricing</a></p>`,
  );
}

// Purchase recovery (post-launch finding 1): a guest buyer's entitlement sits
// on the checkout email in pending_entitlements and is claimed onto the
// account when that email signs in with Google (authCallback). This action
// re-reads the plan from the verified session only — never from a return URL,
// query parameter or stored checkout reference — so the same entitlement
// comes back on any device after signing in there. A signed-out visitor is
// asked to sign in; nobody is granted from an unverified request.
async function payRestore(request, env) {
  const user = await userFromRequest(env, request);
  if (!user) return json({ error: "sign_in_required" }, 401);
  await claimPendingEntitlement(env, user);
  const fresh = await env.DB.prepare(`SELECT plan FROM users WHERE id = ?1`)
    .bind(user.id)
    .first()
    .catch(() => null);
  const plan = planByStorage(String(fresh?.plan ?? user.plan ?? ""));
  if (!plan || plan.id === "free") return json({ ok: false, error: "no_plan" }, 404);
  return json({ ok: true, plan: plan.id, label: plan.label });
}

// ---- router ----

async function route(request, env, url) {
  const path = url.pathname.replace(/\/+$/, "") || url.pathname;
  const method = request.method.toUpperCase();

  if (path === "/api/auth/config" && method === "GET") return authConfig(env);
  if (path === "/api/auth/me" && method === "GET") return authMe(request, env);
  if (path === "/api/auth/google/start" && (method === "GET" || method === "HEAD")) return authStart(request, env, url);
  if (path === "/api/auth/google/callback" && method === "GET") return authCallback(request, env, url);
  if (path === "/api/auth/signout" && (method === "POST" || method === "GET")) return authSignout(request, env, url, method);

  if (path === "/api/library" && method === "GET") return libraryGet(request, env);
  if (path === "/api/library" && method === "POST") return libraryPost(request, env);
  if (path === "/api/library/track" && method === "POST") return libraryAdd(request, env);
  if (path === "/api/library/octave" && method === "POST") return libraryOctave(request, env);
  if (path.startsWith("/api/library/") && method === "DELETE") return libraryDelete(request, env, path);

  if (path === "/api/_site/contact" && method === "POST") return contactPost(request, env, url);
  if (path === "/api/_site/contact") return json({ error: "method_not_allowed" }, 405);
  if (path === "/api/_site/events" && (method === "GET" || method === "POST")) return events(request, env, url, method);

  if (path === "/api/pay/status" && method === "GET") return payStatus(env);
  if (path === "/api/pay/plan" && method === "GET") return payPlan(request, env, url);
  if (path === "/api/pay/restore" && method === "POST") return payRestore(request, env);
  if (path === "/api/pay/restore") return json({ error: "method_not_allowed" }, 405);
  if (path === "/api/pay/checkout" && method === "GET") return payCheckout(request, env, url);
  if (path === "/api/pay/return" && method === "GET") return payReturn(request, env, url);
  if (path === "/api/pay/webhook" && method === "POST") return payWebhook(request, env);
  if (path === "/api/pay/portal" && (method === "GET" || method === "POST")) return payPortal(request, env, url);

  return json({ error: "not_found" }, 404);
}

export async function handleApiRequest(request, env, url) {
  let response;
  try {
    response = await route(request, env, url);
  } catch (err) {
    console.error(`api-error:${url.pathname}: ${err?.message ?? err}`);
    response = json({ error: "internal_error" }, 500);
  }
  const headers = new Headers(response.headers);
  headers.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains; preload");
  headers.set("X-Content-Type-Options", "nosniff");
  if (env.SHIPSITE_ENVIRONMENT === "preview") headers.set("X-Robots-Tag", "noindex, nofollow");
  return new Response(response.body, { status: response.status, headers });
}
