// The site's own API surface (contract: .shipsite/plan/backend-contract.md).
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
//   GET  /api/pay/checkout?plan=x    → 303 to Stripe (503 until keys land)
//   GET  /api/pay/return             → verify session, 302 to the site
//   POST /api/pay/webhook            → Stripe signature check, plan updates
//   GET  /api/pay/portal             → 303 to Stripe billing portal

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
    limits: FREE_LIMITS,
    benefits: ["Unlimited local analysis", "Batch queue and CSV export", "Confidence and half/double-time candidates", "Tap tempo"] },
  { id: "pro", label: "Pro", storage: "pro_monthly", price_usd: 9, billing: "monthly", price_var: "STRIPE_PRICE_PRO",
    limits: { synced_tracks_per_library: 500, bulk_fix_tracks_per_batch: 500, saved_analysis_settings: true, priority_email_support: true },
    benefits: ["Everything in Free", "Cross-device library sync, up to 500 tracks", "Bulk octave fix: select every double-time track and halve them all at once", "Saved analysis settings applied to every new batch", "Priority email support"] },
  { id: "pro-annual", label: "Pro yearly", storage: "pro_annual", price_usd: 90, billing: "yearly", price_var: "STRIPE_PRICE_PRO_ANNUAL",
    limits: { synced_tracks_per_library: 500, bulk_fix_tracks_per_batch: 500, saved_analysis_settings: true, priority_email_support: true },
    benefits: ["Everything in Pro, billed once a year"] },
  { id: "pro-lifetime", label: "Pro Lifetime", storage: "pro_lifetime", price_usd: 99, billing: "once", price_var: "STRIPE_PRICE_PRO_LIFETIME",
    limits: { synced_tracks_per_library: 1000, bulk_fix_tracks_per_batch: 500, saved_analysis_settings: true, priority_email_support: true },
    benefits: ["One payment, Pro for good — no renewal, ever", "Library sync up to 1000 tracks", "Bulk octave fix and saved settings, like Pro"] },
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

// The Worker picks its key by the environment it runs in, never by the keys it
// finds: production charges with the live key, the preview with the test one.
function payKey(env) {
  const name = env.SHIPSITE_ENVIRONMENT === "production" ? "PAYMENT_SECRET_KEY" : "PAYMENT_TEST_SECRET_KEY";
  return String(env[name] ?? "").trim();
}

function payMode(env) {
  return /^(sk|rk)_live_/.test(payKey(env)) ? "live" : "test";
}

function payEnabled(env) {
  return String(env.PAYMENT_PROVIDER ?? "").trim().toLowerCase() === "stripe" && payKey(env).length > 0;
}

function payPriceId(env, plan) {
  return plan.price_var ? String(env[plan.price_var] ?? "").trim() : "";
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

async function hmacHex(secret, message) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function timingSafeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// ---- auth ----

function authConfig(env) {
  return json({ sign_in_ready: googleReady(env) });
}

async function authMe(request, env) {
  const ip = request.headers.get("cf-connecting-ip") ?? "unknown";
  if (!rateLimit(`me:${ip}`, 60, 60_000)) return json({ error: "rate_limited" }, 429);
  const user = await userFromRequest(env, request);
  if (!user) return json({ signed_in: false, email: null, name: null, picture: null, plan: "free" });
  return json({
    signed_in: true,
    email: user.email,
    name: user.name ?? null,
    picture: user.picture ?? null,
    plan: tierOfStorage(user.plan),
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
  const fail = () => {
    back.searchParams.set("error", "signin_failed");
    return redirect(back.toString(), 302);
  };
  if (!env.DB) return fail();
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state") ?? "";
  const nonce = getCookie(request, OAUTH_STATE_COOKIE);
  const dot = state.indexOf(".");
  if (!code || dot < 1 || state.slice(0, dot) !== (nonce ?? "")) return fail();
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
    if (!tokenRes.ok) return fail();
    tokens = await tokenRes.json();
  } catch { return fail(); }

  let info;
  try {
    const infoRes = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
      headers: { authorization: `Bearer ${tokens.access_token}` },
    });
    if (!infoRes.ok) return fail();
    info = await infoRes.json();
  } catch { return fail(); }
  if (!info?.sub || !info?.email) return fail();
  // Only a name Google actually returned. Never invent one from the email.
  const profileName = typeof info.name === "string" && info.name.trim() ? info.name.trim().slice(0, 120) : null;
  const picture = typeof info.picture === "string" && /^https:\/\//.test(info.picture) ? info.picture.slice(0, 500) : null;

  const email = String(info.email).slice(0, 320).toLowerCase();
  await env.DB.prepare(
    `INSERT INTO users (id, google_sub, email, plan, created_at, name, picture)
     VALUES (?1, ?2, ?3, 'free', datetime('now'), ?4, ?5)
     ON CONFLICT(google_sub) DO UPDATE SET
       email = excluded.email,
       name = COALESCE(excluded.name, users.name),
       picture = COALESCE(excluded.picture, users.picture)`,
  ).bind(`usr_${hexId(24)}`, info.sub, email, profileName, picture).run();
  const user = await env.DB.prepare(`SELECT id, email, name, picture, plan FROM users WHERE google_sub = ?1`).bind(info.sub).first();
  if (!user) return fail();
  // A checkout that finished before this Google account existed is applied now.
  await claimPendingEntitlement(env, user);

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
  return new Response(null, { status: 302, headers });
}

async function authSignout(request, env, url, method) {
  const token = getCookie(request, SESSION_COOKIE);
  if (token && env.DB) {
    await env.DB.prepare(`DELETE FROM sessions WHERE token = ?1`).bind(token).run();
  }
  if (method === "GET") {
    return new Response(null, {
      status: 302,
      headers: { Location: new URL("/", url.origin).toString(), "Set-Cookie": expiredSessionCookie(), "Cache-Control": "no-store" },
    });
  }
  // Both sign-out buttons are plain form posts that navigate. Answering the
  // navigation with JSON left the visitor on a page of raw JSON, unable to
  // leave. Every form sign-out gets a redirect to a normal site page instead
  // (303: the browser follows it with GET); only an API-style caller
  // (Sec-Fetch-Mode: cors) keeps the JSON answer.
  const redirectHome = new Response(null, {
    status: 303,
    headers: {
      Location: new URL("/", url.origin).toString(),
      "Set-Cookie": expiredSessionCookie(),
      "Cache-Control": "no-store",
    },
  });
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
    ? [String(body?.event ?? "task")]
    : [body?.metric, body?.name, body?.type].filter((v) => typeof v === "string").map(String);
  if (!candidates.length) candidates.push("event");
  const metric = sanitizeMetric(candidates[0]);
  if (!metric) return json({ error: "invalid_metric" }, 400);
  // The checkout and purchase events are the payment flow's to record, with its own amounts.
  if (candidates.some((c) => /^checkout_(started|completed)$|^plan_(purchased|cancelled)$|^purchase$|^refund$/.test(sanitizeMetric(c) ?? ""))) {
    return json({ error: "checkout_events_come_from_the_webhook" }, 400);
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
  } catch {}
  if (Math.random() < 0.05) {
    await env.DB.prepare(
      `DELETE FROM shipsite_events WHERE occurred_at < ?1`,
    ).bind(new Date(Date.now() - 90 * 24 * 60 * 60 * 1000).toISOString()).run();
  }
  const row = await env.DB.prepare(`SELECT COUNT(*) AS n FROM shipsite_events WHERE name = ?1`).bind(metric).first();
  return json({ ok: true, count: row && typeof row.n === "number" ? row.n : 1 });
}

// ---- pay ----

function payStatus(env) {
  return json({ keysBound: payEnabled(env), mode: payMode(env) });
}

async function libraryUsed(env, userId) {
  if (!env.DB || !userId) return 0;
  const row = await env.DB.prepare(`SELECT COUNT(*) AS n FROM library_tracks WHERE user_id = ?1`).bind(userId).first();
  return Number(row?.n ?? 0);
}

function plansAnswer() {
  return Object.fromEntries(PLANS.map((p) => [p.id, {
    label: p.label, price_usd: p.price_usd, billing: p.billing, limits: p.limits, benefits: p.benefits,
  }]));
}

// Every caller gets the limits of their own plan, the free one included, and
// the numbers the Worker enforces for each tier under "plans".
async function payPlan(request, env, url) {
  const sessionId = (url.searchParams.get("session_id") ?? "").trim();
  const user = await userFromRequest(env, request);
  const plan = user ? planByStorage(user.plan) : PLANS[0];
  const paid = plan.id !== "free";
  const used = { synced_tracks_per_library: await libraryUsed(env, user?.id) };
  const remaining = { synced_tracks_per_library: paid ? Math.max(0, plan.limits.synced_tracks_per_library - used.synced_tracks_per_library) : 0 };
  let checkout = null;
  if (sessionId && payEnabled(env)) {
    const granted = await grantFromSession(env, sessionId);
    checkout = granted ? { status: "paid", plan: granted.plan.id } : { status: "unknown" };
  }
  return json({
    paid, plan: plan.id, email: user ? user.email : null, limits: plan.limits, used, remaining,
    plans: plansAnswer(), checkout_available: payEnabled(env), checkout,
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
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)} – BPM Finder</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0e1512;color:#e8f2e4;font:16px/1.55 system-ui,-apple-system,sans-serif}main{max-width:32rem;padding:2.5rem}h1{font-size:1.35rem;margin:0 0 .6rem}p{margin:.4rem 0;color:#b9c9bd}a{color:#d9f24d}</style></head><body><main><h1>${esc(title)}</h1><p>${esc(message)}</p>${extra ?? `<p><a href="/pricing/">Back to pricing</a> · <a href="/">Open the analyzer</a> · <a href="/contact/">Contact us</a></p>`}</main></body></html>`,
    { status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } },
  );
}

async function stripe(path, key, form) {
  return fetch(`https://api.stripe.com/v1/${path}`, {
    method: "POST",
    headers: { authorization: `Bearer ${key}`, "content-type": "application/x-www-form-urlencoded" },
    body: form,
  });
}

async function payCheckout(request, env, url) {
  if (!payEnabled(env)) {
    await recordEvent(env, "checkout_error", { path: url.pathname, error: "payment_not_configured" });
    return payHtmlPage("Checkout isn't connected yet", "Card payments for BPM Finder Pro are still being switched on, so this checkout isn't live yet. Nothing was charged, and the analyzer itself stays free.", 503);
  }
  const tier = CHECKOUT_PLAN_IDS.get((url.searchParams.get("plan") ?? "").trim());
  const plan = planByTier(tier);
  if (!plan || plan.id === "free") return payHtmlPage("That plan link doesn't exist", "The checkout link you followed doesn't match a plan. Head back to pricing and pick a plan there.", 400);
  const priceId = payPriceId(env, plan);
  if (!priceId) {
    await recordEvent(env, "checkout_error", { path: url.pathname, error: "price_missing", tier: plan.id });
    return payHtmlPage("Checkout isn't connected yet", "Card payments for BPM Finder Pro are still being switched on, so this checkout isn't live yet. Nothing was charged, and the analyzer itself stays free.", 503);
  }
  const lifetime = plan.billing === "once";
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

  const form = new URLSearchParams();
  form.set("mode", lifetime ? "payment" : "subscription");
  form.set("success_url", `${url.origin}/api/pay/return?session_id={CHECKOUT_SESSION_ID}`);
  form.set("cancel_url", `${url.origin}/pricing/?cancelled=1`);
  form.set("line_items[0][quantity]", "1");
  form.set("line_items[0][price]", priceId);
  if (!lifetime) {
    form.set("subscription_data[metadata][shipsite_tier_id]", plan.id);
    // Lets customer.subscription.deleted find a row recorded from the checkout session.
    form.set("subscription_data[metadata][shipsite_checkout_session]", "{CHECKOUT_SESSION_ID}");
    if (meta.shipsite_vid) form.set("subscription_data[metadata][shipsite_vid]", meta.shipsite_vid);
  }
  // Pro monthly's first month for $1: a Stripe promotion code (once, $8 off,
  // first-time customers only). STRIPE_INTRO_PROMO is set per environment.
  if (plan.id === "pro" && env.STRIPE_INTRO_PROMO) form.set("discounts[0][promotion_code]", env.STRIPE_INTRO_PROMO);
  for (const [k, v] of Object.entries(meta)) form.set(`metadata[${k}]`, v);
  // Guest checkout: a signed-out visitor opens Stripe with no Google wall.
  // customer_email and client_reference_id are set only when a session exists.
  const user = await userFromRequest(env, request);
  if (user?.email) form.set("customer_email", user.email);
  if (user?.id) form.set("client_reference_id", user.id);
  const res = await stripe("checkout/sessions", payKey(env), form);
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.url) {
    console.error(`checkout-failed:${data?.error?.code ?? res.status}`);
    await recordEvent(env, "checkout_error", { path: url.pathname, error: "checkout_failed", tier: plan.id });
    return payHtmlPage("The checkout could not start", "Stripe did not open the payment page just now. Nothing was charged. Try the plan's button again in a moment, or write to us through the contact page.", 502);
  }
  await recordPayEvent(env, "checkout_started", { plan_id: plan.id, offer_id: meta.shipsite_offer ?? null, variant: meta.shipsite_variant ?? null, moment: moment || null, ref: ref || null, session_id: data.id });
  // Hosted page is about to open. Count every open so the gap between a buy
  // click and a payment is visible (conversion check step 7).
  await recordEvent(env, "checkout_open", {
    path: url.pathname,
    tier: plan.id,
    plan: plan.id,
    plan_id: plan.id,
    session_id: data.id,
    ...(meta.shipsite_offer ? { offer: meta.shipsite_offer } : {}),
    ...(meta.shipsite_variant ? { variant: meta.shipsite_variant } : {}),
    ...(moment ? { moment } : {}),
  });
  // The hosted page opened, so this checkout can now be abandoned: record it
  // against the visitor id (recovery step 8). On conflict the original
  // deadline_at stands — a second checkout attempt never resets the timer —
  // and recovered/dismissed are left alone: a dismissed visitor is never
  // reminded again.
  if (env.DB && meta.shipsite_vid) {
    try {
      await env.DB.prepare(
        `INSERT INTO abandoned_checkouts (vid, tier, price_usd, billing, created_at, deadline_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)
         ON CONFLICT(vid) DO UPDATE SET tier = excluded.tier, price_usd = excluded.price_usd,
           billing = excluded.billing, created_at = excluded.created_at`,
      ).bind(
        meta.shipsite_vid,
        plan.id,
        plan.price_usd,
        plan.billing,
        new Date().toISOString(),
        new Date(Date.now() + 72 * 60 * 60 * 1000).toISOString(),
      ).run();
    } catch (err) {
      console.error(`abandonment-record:${err?.message ?? err}`);
    }
  }
  return redirect(data.url, 303);
}

// ---- abandoned-checkout recovery (conversion step 8) -----------------------
// One payment recovered, once, with the visitor's consent: the reminder
// appears only while the offer is really live (not recovered, not dismissed,
// deadline in the future), and "No thanks" (POST dismiss) ends it for good.
// The price shown comes from this site's own plan table — nothing invented.
async function markAbandonRecovered(env, vid) {
  if (!env.DB) return;
  const id = String(vid ?? "");
  if (!/^[0-9a-f]{8,64}$/.test(id)) return;
  try {
    await env.DB.prepare(`UPDATE abandoned_checkouts SET recovered = 1 WHERE vid = ?1`).bind(id).run();
  } catch (err) {
    console.error(`abandonment-recovered:${err?.message ?? err}`);
  }
}

async function payAbandonment(request, env, url) {
  if (!env.DB) return json({ active: false });
  if (request.method === "POST") {
    // The page sends vid and dismiss in the JSON body; the query string is
    // accepted too so the endpoint reads either way.
    const body = await request.json().catch(() => ({}));
    const vid = String(body?.vid ?? url.searchParams.get("vid") ?? "").trim();
    if (!/^[0-9a-f]{8,64}$/.test(vid)) return json({ active: false });
    if (body && body.dismiss === true) {
      await env.DB.prepare(`UPDATE abandoned_checkouts SET dismissed = 1 WHERE vid = ?1`).bind(vid).run();
      await recordEvent(env, "recovery_dismissed", { path: url.pathname, tier: body.tier ?? null });
    }
    return json({ ok: true });
  }
  const vid = (url.searchParams.get("vid") ?? "").trim();
  if (!/^[0-9a-f]{8,64}$/.test(vid)) return json({ active: false });
  const row = await env.DB.prepare(
    `SELECT tier, price_usd, billing, deadline_at, recovered, dismissed FROM abandoned_checkouts WHERE vid = ?1`,
  ).bind(vid).first();
  const plan = CHECKOUT_PLAN_IDS.has(String(row?.tier)) ? PLANS.find((p) => p.id === row.tier) : null;
  if (!row || !plan || row.recovered || row.dismissed) return json({ active: false });
  if (!row.deadline_at || new Date(String(row.deadline_at)).getTime() <= Date.now()) return json({ active: false });
  return json({
    active: true,
    tier: plan.id,
    label: plan.label,
    price_usd: row.price_usd,
    billing: row.billing,
    deadline_at: row.deadline_at,
  });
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

async function readSession(env, sessionId) {
  const res = await fetch(`https://api.stripe.com/v1/checkout/sessions/${encodeURIComponent(sessionId)}`, {
    headers: { authorization: `Bearer ${payKey(env)}` },
  });
  if (!res.ok) return null;
  const session = await res.json().catch(() => null);
  if (!session || !(session.payment_status === "paid" || session.status === "complete")) return null;
  const plan = planByTier(session?.metadata?.shipsite_tier_id ?? session?.metadata?.shipsite_plan);
  const email = session?.customer_details?.email ?? session?.customer_email;
  if (!plan || plan.id === "free" || !email) return null;
  // A subscription is referred to by its subscription id (sub_…) so the portal and the cancel webhook can find it.
  const subId = typeof session.subscription === "string" ? session.subscription : session.subscription?.id;
  const ref = String(session.mode === "subscription" && subId ? subId : (session.id ?? "checkout"));
  await setPlan(env, email, plan, ref, "active");
  // Recovery step 8: a paid session closes the abandoned-checkout record.
  await markAbandonRecovered(env, session?.metadata?.shipsite_vid);
  return { plan, session, email };
}

async function grantFromSession(env, sessionId) {
  try { return await readSession(env, sessionId); } catch { return null; }
}

async function payReturn(request, env, url) {
  if (!payEnabled(env)) return redirect(`${url.origin}/pricing/`, 302);
  const sessionId = url.searchParams.get("session_id");
  if (!sessionId) return redirect(`${url.origin}/pricing/?checkout=error`, 302);
  const granted = await grantFromSession(env, sessionId);
  if (!granted) return redirect(`${url.origin}/pricing/?cancelled=1`, 302);
  // Payment is in. Sign-in is offered only now, never before Stripe opened.
  const me = await userFromRequest(env, request);
  if (me) return redirect(`${url.origin}/account/?paid=1&plan=${encodeURIComponent(granted.plan.id)}`, 302);
  const checkoutEmail = String(granted.email ?? "").replace(/[<>"&]/g, "");
  return payHtmlPage(
    "Payment received",
    checkoutEmail
      ? `Your payment was received and held for ${checkoutEmail}. Sign in with that same email and the plan moves onto the account, on this device or any other.`
      : "Your payment was received. Sign in with the email you used at checkout and the plan moves onto the account, on this device or any other.",
    200,
    `<p><a href="/api/auth/google/start?returnTo=${encodeURIComponent("/account/")}">Sign in</a></p><p>Already on another device? Open the pricing page and sign in with the checkout email to get the plan back.</p>`,
  );
}

async function payWebhook(request, env) {
  const secret = env.PAYMENT_WEBHOOK_SECRET;
  if (!secret) return json({ error: "webhook_not_configured" }, 400);
  const payload = await request.text();
  const sig = Object.fromEntries(
    (request.headers.get("stripe-signature") ?? "")
      .split(",")
      .map((part) => {
        const idx = part.indexOf("=");
        return idx > 0 ? [part.slice(0, idx).trim(), part.slice(idx + 1).trim()] : ["", ""];
      })
      .filter(([k]) => k),
  );
  const ts = sig.t;
  const expected = sig.v1 ? await hmacHex(secret, `${ts}.${payload}`) : "";
  if (!ts || !sig.v1 || !timingSafeEqual(expected, sig.v1)) return json({ error: "invalid_signature" }, 400);
  if (Math.abs(Date.now() / 1000 - Number(ts)) > 300) return json({ error: "stamped_too_old" }, 400);
  let event;
  try { event = JSON.parse(payload); } catch { return json({ error: "invalid_payload" }, 400); }
  const type = event?.type ?? "";
  const obj = event?.data?.object ?? {};
  const meta = obj?.metadata ?? obj?.subscription?.metadata ?? {};
  const plan = planByTier(meta.shipsite_tier_id ?? meta.shipsite_plan);
  const amount = typeof obj?.amount_total === "number" ? obj.amount_total / 100 : null;
  if (type === "checkout.session.completed" || type === "checkout.session.async_payment_succeeded") {
    const email = obj?.customer_details?.email ?? obj?.customer_email;
    if (plan && obj?.payment_status === "paid" && email) {
      // A subscription is managed by its subscription id (sub_…), not its checkout session (cs_…):
      // the portal and the cancel webhook both look the plan up by it.
      const subId = typeof obj.subscription === "string" ? obj.subscription : obj.subscription?.id;
      const ref = String(obj.mode === "subscription" && subId ? subId : (subId || obj.id || "checkout"));
      await setPlan(env, email, plan, ref, "active");
      const props = { plan_id: plan.id, plan: plan.id, amount_usd: amount, offer: meta.shipsite_offer ?? undefined, moment: meta.shipsite_moment ?? undefined, ref: meta.shipsite_ref ?? undefined, session_id: obj.id ?? null };
      await recordPayEvent(env, "checkout_completed", props);
      await recordPayEvent(env, "purchase", props);
      // Conversion step 8: the payment closes the abandoned-checkout record,
      // so this visitor is never reminded about that checkout again.
      await markAbandonRecovered(env, meta?.shipsite_vid);
    }
  } else if (type === "customer.subscription.deleted") {
    const ref = String(obj?.id ?? "");
    // Older rows may hold the checkout session id; match on either.
    const sessionRef = typeof obj?.metadata?.shipsite_checkout_session === "string" ? obj.metadata.shipsite_checkout_session : "";
    if (env.DB && ref) {
      await env.DB.prepare(`UPDATE subscriptions SET status = 'canceled', updated_at = datetime('now') WHERE processor_ref = ?1`).bind(ref).run();
      if (sessionRef) await env.DB.prepare(`UPDATE subscriptions SET status = 'canceled', updated_at = datetime('now') WHERE processor_ref = ?1`).bind(sessionRef).run();
      await env.DB.prepare(`UPDATE pending_entitlements SET status = 'canceled', updated_at = datetime('now') WHERE processor_ref = ?1 OR (?2 != '' AND processor_ref = ?2)`).bind(ref, sessionRef).run();
      const row = await env.DB.prepare(`SELECT user_id FROM subscriptions WHERE processor_ref = ?1 OR (?2 != '' AND processor_ref = ?2)`).bind(ref, sessionRef).first();
      if (row?.user_id) await env.DB.prepare(`UPDATE users SET plan = 'free' WHERE id = ?1`).bind(row.user_id).run();
    }
    if (plan || ref) await recordPayEvent(env, "plan_cancelled", { plan_id: plan ? plan.id : null, subscription_id: ref });
  } else if (type === "charge.refunded") {
    const email = obj?.customer_email ?? obj?.receipt_email;
    if (email && env.DB) {
      const addr = String(email).slice(0, 320).toLowerCase();
      await env.DB.prepare(`UPDATE users SET plan = 'free' WHERE lower(email) = ?1`).bind(addr).run();
      await env.DB.prepare(`UPDATE pending_entitlements SET status = 'refunded', updated_at = datetime('now') WHERE email = ?1`).bind(addr).run();
    }
    const refunded = typeof obj?.amount_refunded === "number" ? obj.amount_refunded / 100 : null;
    await recordPayEvent(env, "refund", { amount_usd: refunded, plan_id: plan ? plan.id : null });
  }
  return json({ received: true });
}

function isBrowser(request) {
  return (request.headers.get("accept") ?? "").includes("text/html");
}

async function payPortal(request, env, url) {
  const signIn = new URL("/api/auth/google/start", url.origin);
  signIn.searchParams.set("returnTo", "/pricing/");
  const user = await userFromRequest(env, request);
  if (!user) {
    await recordEvent(env, "sign_in_required", { path: url.pathname, returnTo: "/pricing/" });
    return isBrowser(request) ? redirect(signIn.toString(), 302) : json({ error: "not_signed_in" }, 401);
  }
  if (!payEnabled(env)) {
    return payHtmlPage("The account portal isn't connected yet", "Subscription management is still being switched on. Nothing was charged, and your plan is unaffected. Write to us through the contact page if you need help with a plan.", 503);
  }
  if (!env.DB) return json({ error: "storage_unavailable" }, 503);
  const sub = await env.DB.prepare(`SELECT processor_ref FROM subscriptions WHERE user_id = ?1 AND processor_ref LIKE 'sub_%'`).bind(user.id).first();
  if (!sub?.processor_ref) {
    return isBrowser(request)
      ? redirect(`${url.origin}/pricing/?portal=none`, 302)
      : json({ error: "no_subscription" }, 404);
  }
  const subRes = await fetch(`https://api.stripe.com/v1/subscriptions/${encodeURIComponent(sub.processor_ref)}`, {
    headers: { authorization: `Bearer ${payKey(env)}` },
  });
  const subData = await subRes.json().catch(() => ({}));
  const customer = typeof subData?.customer === "string" ? subData.customer : subData?.customer?.id;
  if (!customer) return json({ error: "no_subscription" }, 404);
  const form = new URLSearchParams({ customer, return_url: `${url.origin}/pricing/` });
  if (env.STRIPE_PORTAL_CONFIG_ID) form.set("configuration", String(env.STRIPE_PORTAL_CONFIG_ID));
  const res = await stripe("billing_portal/sessions", payKey(env), form);
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.url) return json({ error: "portal_failed" }, 502);
  return redirect(data.url, 303);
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
  if (path === "/api/pay/checkout" && method === "GET") return payCheckout(request, env, url);
  if (path === "/api/pay/return" && method === "GET") return payReturn(request, env, url);
  if (path === "/api/pay/webhook" && method === "POST") return payWebhook(request, env);
  if (path === "/api/pay/portal" && (method === "GET" || method === "POST")) return payPortal(request, env, url);
  if (path === "/api/pay/abandonment" && (method === "GET" || method === "POST")) return payAbandonment(request, env, url);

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
