// The site's own API surface (contract: .shipsite/plan/backend-contract.md).
// Everything here runs inside this Worker against the D1 database bound as DB
// (wrangler.toml: [env.preview] / [env.production]). Audio never reaches this
// Worker: the analyzer runs in the visitor's browser, and only its summary
// rows are synced to /api/library for signed-in Pro accounts.
//
// Routes:
//   GET  /api/auth/config            → { sign_in_ready } (exactly this JSON)
//   GET  /api/auth/me                → { signed_in, email, plan }
//   GET  /api/auth/google/start      → 302 to Google, or 409/302 honest state
//   GET  /api/auth/google/callback   → code exchange, session, 302 home
//   POST /api/auth/signout           → { ok: true } (GET redirects)
//   GET  /api/library                → { tracks, limit, plan }
//   POST /api/library                → whole-library replace { saved, limit }
//   DEL  /api/library/:id            → { deleted: true }
//   POST /api/_site/contact          → shipsite_contact_messages, { ok: true }
//   GET  /api/_site/events?metric=x  → { count }; POST bumps the counter
//   GET  /api/pay/plan               → { plans } per the pricing contract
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

const PLANS = [
  { id: "free", label: "Free", price_usd: 0, billing: "none", library_limit: 0,
    bulk_octave_fix: "preview, one track at a time", bulk_fix_tracks_per_batch: 0, saved_settings: false, support: "help pages", renewal: "never, nothing to renew" },
  { id: "pro_monthly", label: "Pro monthly", price_usd: 9, billing: "monthly", library_limit: 500,
    bulk_octave_fix: "500 tracks per batch", bulk_fix_tracks_per_batch: 500, saved_settings: true, support: "priority email", renewal: "monthly, cancel anytime" },
  { id: "pro_annual", label: "Pro yearly", price_usd: 90, billing: "yearly", library_limit: 500,
    bulk_octave_fix: "500 tracks per batch", bulk_fix_tracks_per_batch: 500, saved_settings: true, support: "priority email", renewal: "yearly, cancel anytime" },
  { id: "pro_lifetime", label: "Pro Lifetime", price_usd: 99, billing: "once", library_limit: 1000,
    bulk_octave_fix: "500 tracks per batch", bulk_fix_tracks_per_batch: 500, saved_settings: true, support: "priority email", renewal: "none, ever" },
];

const CHECKOUT_PLAN_IDS = new Map([
  ["pro", "pro_monthly"],
  ["pro_monthly", "pro_monthly"],
  ["pro-annual", "pro_annual"],
  ["pro_annual", "pro_annual"],
  ["pro-lifetime", "pro_lifetime"],
  ["pro_lifetime", "pro_lifetime"],
]);

function planLimit(plan) {
  const found = PLANS.find((p) => p.id === plan);
  return found ? found.library_limit : 0;
}

function googleReady(env) {
  return Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);
}

// The key follows the environment the Worker runs in: preview charges the test
// key, production the live one.
function payKey(env) {
  return env.SHIPSITE_ENVIRONMENT === "production" ? env.PAYMENT_SECRET_KEY : (env.PAYMENT_TEST_SECRET_KEY ?? env.PAYMENT_SECRET_KEY);
}

function payEnabled(env) {
  return String(env.PAYMENT_PROVIDER ?? "").trim().toLowerCase() === "stripe" && Boolean(payKey(env));
}

// ---- sessions ----

async function userFromRequest(env, request) {
  const token = getCookie(request, SESSION_COOKIE);
  if (!token || !env.DB) return null;
  return await env.DB.prepare(
    `SELECT u.id, u.email, u.plan FROM sessions s JOIN users u ON u.id = s.user_id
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
  if (!value || !value.startsWith("/") || value.startsWith("//")) return "/account/";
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
  return clean || null;
}

const optStr = (v) => (typeof v === "string" && v.trim() ? v.trim().slice(0, 120) : null);
const optNum = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);

async function eventLogged(env, metric, eventId) {
  if (!env.DB || !eventId) return false;
  await ensureEventTables(env);
  const row = await env.DB.prepare("SELECT 1 AS hit FROM shipsite_event_log WHERE metric = ?1 AND props LIKE ?2 LIMIT 1")
    .bind(metric, `%"evs_${String(eventId).replace(/[%_]/g, "")}%"`).run();
  return Boolean(row?.results?.[0]?.hit);
}

// Payment events are written only by the Worker's own checkout route and webhook.
const WORKER_ONLY_EVENTS = /^(purchase|refund|checkout_started|checkout_completed|plan_purchased|plan_cancelled)$/;
function recordWorkerEvent(env, metric, props) { return recordEvent(env, metric, props, true); }
async function recordEvent(env, metric, props, trusted = false) {
  if (!env.DB) return;
  if (!trusted && WORKER_ONLY_EVENTS.test(String(metric))) return;
  await ensureEventTables(env);
  const clean = sanitizeMetric(metric);
  if (!clean) return;
  if (WORKER_ONLY_EVENTS.test(clean)) return;
  await env.DB.prepare(
    `INSERT INTO shipsite_events (metric, total, updated_at) VALUES (?1, 1, datetime('now'))
     ON CONFLICT(metric) DO UPDATE SET total = total + 1, updated_at = datetime('now')`,
  ).bind(clean).run();
  if (props && typeof props === "object") {
    await env.DB.prepare(`INSERT INTO shipsite_event_log (metric, props, created_at) VALUES (?1, ?2, ?3)`)
      .bind(clean, JSON.stringify(props), new Date().toISOString()).run();
  }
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
  if (!user) return json({ signed_in: false, email: null, plan: "free" });
  return json({ signed_in: true, email: user.email, plan: user.plan });
}

async function authStart(request, env, url) {
  const isBrowser = (request.headers.get("accept") ?? "").includes("text/html");
  if (!googleReady(env)) {
    const back = new URL("/account/", url.origin);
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
  const back = new URL("/account/", url.origin);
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

  await env.DB.prepare(
    `INSERT INTO users (id, google_sub, email, plan, created_at)
     VALUES (?1, ?2, ?3, 'free', datetime('now'))
     ON CONFLICT(google_sub) DO UPDATE SET email = excluded.email`,
  ).bind(`usr_${hexId(24)}`, info.sub, String(info.email).slice(0, 320)).run();
  const user = await env.DB.prepare(`SELECT id, email, plan FROM users WHERE google_sub = ?1`).bind(info.sub).first();
  if (!user) return fail();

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
      headers: { Location: new URL("/account/", url.origin).toString(), "Set-Cookie": expiredSessionCookie(), "Cache-Control": "no-store" },
    });
  }
  return json({ ok: true }, 200, { "Set-Cookie": expiredSessionCookie() });
}

// ---- library ----

function googleGate(env) {
  return googleReady(env) ? null : json({ error: "google_not_connected" }, 503);
}

async function libraryGet(request, env) {
  const gate = googleGate(env);
  if (gate) return gate;
  const user = await userFromRequest(env, request);
  if (!user) return json({ error: "not_signed_in" }, 401);
  const result = await env.DB.prepare(
    `SELECT id, filename, bpm, octave, "key" AS key, camelot, confidence, first_beat_offset, updated_at
     FROM library_tracks WHERE user_id = ?1 ORDER BY updated_at DESC, id DESC LIMIT 2000`,
  ).bind(user.id).all();
  return json({ tracks: result.results ?? [], limit: planLimit(user.plan), plan: user.plan });
}

async function libraryPost(request, env) {
  const gate = googleGate(env);
  if (gate) return gate;
  const user = await userFromRequest(env, request);
  if (!user) return json({ error: "not_signed_in" }, 401);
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
  if (!user) return json({ error: "not_signed_in" }, 401);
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
  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS shipsite_events (metric TEXT PRIMARY KEY, total INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL DEFAULT (datetime('now')))`,
  ).run();
  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS shipsite_event_log (id INTEGER PRIMARY KEY AUTOINCREMENT, metric TEXT NOT NULL, props TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')))`,
  ).run();
  eventTablesReady = true;
}

async function events(request, env, url, method) {
  if (!env.DB) return json({ error: "storage_unavailable" }, 503);
  await ensureEventTables(env);
  if (method === "GET") {
    const metric = sanitizeMetric(url.searchParams.get("metric") ?? "analysis");
    if (!metric) return json({ count: 0 });
    const row = await env.DB.prepare(`SELECT total FROM shipsite_events WHERE metric = ?1`).bind(metric).first();
    return json({ count: row && typeof row.total === "number" ? row.total : 0 });
  }
  let body = {};
  try { body = await request.json(); } catch { body = {}; }
  const isEvent = body?.type === "task" || body?.type === "event";
  const raw = isEvent ? String(body?.event ?? "task") : (typeof body?.metric === "string" ? body.metric : String(body?.type ?? "event"));
  const metric = sanitizeMetric(raw);
  if (!metric) return json({ error: "invalid_metric" }, 400);
  // The four checkout events are the payment webhook's to record, with its own amounts.
  if (WORKER_ONLY_EVENTS.test(metric)) {
    return json({ error: "checkout_events_come_from_the_webhook" }, 400);
  }
  if (isEvent && typeof body?.props?.path === "string") {
    body.props = { ...body.props, path: String(body.props.path).slice(0, 200).split("?")[0] };
  }
  await recordEvent(env, metric, body?.props);
  const row = await env.DB.prepare(`SELECT total FROM shipsite_events WHERE metric = ?1`).bind(metric).first();
  return json({ ok: true, count: row && typeof row.total === "number" ? row.total : 1 });
}

// ---- pay ----


// The public plan list: one entry per tier under the pricing contract's own
// tier id, each with the allowances it buys (limits), plus the caller's plan.
const CONTRACT_PLAN_IDS = { free: "free", pro_monthly: "pro", pro_annual: "pro-annual", pro_lifetime: "pro-lifetime" };
function planLimits(plan) {
  const { id, label, price_usd, billing, checkout, popular, ...limits } = plan;
  return limits;
}
async function payPlan(request, env) {
  const user = await userFromRequest(env, request).catch(() => null);
  const current = PLANS.find((p) => p.id === user?.plan) ?? PLANS[0];
  const plans = PLANS.map((p) => ({
    id: CONTRACT_PLAN_IDS[p.id] ?? p.id,
    internal_id: p.id,
    name: p.label,
    label: p.label,
    price_usd: p.price_usd,
    currency: "usd",
    billing: p.billing,
    period: p.billing === "monthly" ? "month" : p.billing === "yearly" ? "year" : "once",
    limits: planLimits(p),
  }));
  return json({ plans, plan: CONTRACT_PLAN_IDS[current.id] ?? current.id, internal_plan: current.id, limits: planLimits(current), signed_in: Boolean(user) });
}

// A visitor who opens a checkout link lands on a readable page, never raw JSON.
function payHtmlPage(title, message, status) {
  const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;");
  return new Response(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)} – BPM Finder</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0e1512;color:#e8f2e4;font:16px/1.55 system-ui,-apple-system,sans-serif}main{max-width:32rem;padding:2.5rem}h1{font-size:1.35rem;margin:0 0 .6rem}p{margin:.4rem 0;color:#b9c9bd}a{color:#d9f24d}</style></head><body><main><h1>${esc(title)}</h1><p>${esc(message)}</p><p><a href="/pricing/">Back to pricing</a> · <a href="/">Open the analyzer</a> · <a href="/contact/">Contact us</a></p></main></body></html>`,
    { status, headers: { "content-type": "text/html; charset=utf-8" } },
  );
}

async function payCheckout(request, env, url) {
  if (!payEnabled(env)) return payHtmlPage("Checkout isn't connected yet", "Card payments for BPM Finder Pro are still being switched on, so this checkout isn't live yet. Nothing was charged, and the analyzer itself stays free.", 503);
  const tier = CHECKOUT_PLAN_IDS.get((url.searchParams.get("plan") ?? "").trim());
  const plan = PLANS.find((p) => p.id === tier);
  if (!plan || plan.id === "free") return payHtmlPage("That plan link doesn't exist", "The checkout link you followed doesn't match a plan. Head back to pricing and pick a plan there.", 400);
  const user = await userFromRequest(env, request).catch(() => null);
  if (!user) {
    const back = encodeURIComponent(`/api/pay/checkout?plan=${encodeURIComponent(url.searchParams.get("plan") ?? "")}`);
    return redirect(`/api/auth/google/start?returnTo=${back}`, 302);
  }
  const lifetime = plan.billing === "once";
  const form = new URLSearchParams();
  form.set("mode", lifetime ? "payment" : "subscription");
  form.set("success_url", `${url.origin}/api/pay/return?session_id={CHECKOUT_SESSION_ID}`);
  form.set("cancel_url", `${url.origin}/pricing/?cancelled=1`);
  form.set("line_items[0][quantity]", "1");
  form.set("line_items[0][price_data][currency]", "usd");
  form.set("line_items[0][price_data][unit_amount]", String(plan.price_usd * 100));
  form.set("line_items[0][price_data][product_data][name]", `BPM Finder ${plan.label}`);
  if (!lifetime) form.set("line_items[0][price_data][recurring][interval]", plan.billing === "yearly" ? "year" : "month");
  form.set("metadata[shipsite_project_id]", String(env.SHIPSITE_PROJECT_ID ?? ""));
  form.set("metadata[shipsite_tier_id]", plan.id);
  if (user?.email) form.set("customer_email", user.email);
  const res = await fetch("https://api.stripe.com/v1/checkout/sessions", {
    method: "POST",
    headers: { authorization: `Bearer ${payKey(env)}`, "content-type": "application/x-www-form-urlencoded" },
    body: form,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.url) return json({ error: "checkout_failed" }, 502);
  await recordWorkerEvent(env, "checkout_started", { id: `evs_${String(data.id ?? "")}`, plan: CHECKOUT_PLAN_IDS.get((url.searchParams.get("plan") ?? "").trim()) ?? plan.id, amount_usd: plan.price_usd, currency: "usd" });
  return redirect(data.url, 303);
}

async function setPlan(env, email, planId, processorRef, status) {
  if (!env.DB) return;
  await env.DB.prepare(`UPDATE users SET plan = ?1 WHERE email = ?2`).bind(planId, email).run();
  await env.DB.prepare(
    `INSERT INTO subscriptions (user_id, processor_ref, plan, status, updated_at)
     SELECT id, ?2, ?3, ?4, datetime('now') FROM users WHERE email = ?1
     ON CONFLICT(user_id) DO UPDATE SET processor_ref = excluded.processor_ref, plan = excluded.plan, status = excluded.status, updated_at = datetime('now')`,
  ).bind(email, processorRef, planId, status).run();
}

async function payReturn(request, env, url) {
  if (!payEnabled(env)) return redirect(`${url.origin}/pricing/`, 302);
  const sessionId = url.searchParams.get("session_id");
  if (!sessionId) return redirect(`${url.origin}/pricing/?checkout=error`, 302);
  const res = await fetch(`https://api.stripe.com/v1/checkout/sessions/${encodeURIComponent(sessionId)}`, {
    headers: { authorization: `Bearer ${payKey(env)}` },
  });
  if (!res.ok) return redirect(`${url.origin}/pricing/?checkout=error`, 302);
  const session = await res.json().catch(() => ({}));
  const paid = session?.payment_status === "paid" || session?.status === "complete";
  if (!paid) return redirect(`${url.origin}/pricing/?cancelled=1`, 302);
  const plan = PLANS.find((p) => p.id === session?.metadata?.shipsite_tier_id);
  const email = session?.customer_details?.email ?? session?.customer_email;
  if (plan && email) await setPlan(env, email, plan.id, String(session.id ?? "checkout"), "active");
  return redirect(`${url.origin}/account/?paid=1`, 302);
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
  if (type === "checkout.session.completed" || type === "checkout.session.async_payment_succeeded") {
    const plan = PLANS.find((p) => p.id === obj?.metadata?.shipsite_tier_id);
    const email = obj?.customer_details?.email ?? obj?.customer_email;
    if (plan && obj?.payment_status === "paid" && email) {
      await setPlan(env, email, plan.id, String(obj.id ?? "checkout"), "active");
      const amountUsd = typeof obj.amount_total === "number" ? obj.amount_total / 100 : null;
      await recordWorkerEvent(env, "purchase", { tier: plan.id, plan: plan.id, amount_usd: amountUsd, currency: "usd" });
      // once per checkout: the event id is the checkout session's own
      if (await eventLogged(env, "checkout_completed", String(obj.id ?? ""))) return json({ received: true });
      await recordWorkerEvent(env, "checkout_completed", { id: `evs_${String(obj.id ?? "")}`, plan: plan.id, amount_usd: amountUsd, currency: "usd" });
    }
  } else if (type === "customer.subscription.deleted") {
    if (env.DB) {
      await env.DB.prepare(`UPDATE subscriptions SET status = 'canceled', updated_at = datetime('now') WHERE processor_ref = ?1`)
        .bind(String(obj?.id ?? "")).run();
      const row = await env.DB.prepare(`SELECT user_id FROM subscriptions WHERE processor_ref = ?1`).bind(String(obj?.id ?? "")).first();
      if (row?.user_id) await env.DB.prepare(`UPDATE users SET plan = 'free' WHERE id = ?1`).bind(row.user_id).run();
    }
  } else if (type === "charge.refunded") {
    const email = obj?.customer_email ?? obj?.receipt_email;
    if (email && env.DB) await env.DB.prepare(`UPDATE users SET plan = 'free' WHERE email = ?1`).bind(email).run();
    await recordWorkerEvent(env, "refund", { amount_usd: typeof obj?.amount_refunded === "number" ? obj.amount_refunded / 100 : null });
  }
  return json({ received: true });
}

async function payPortal(request, env, url) {
  if (!payEnabled(env)) return payHtmlPage("The account portal isn't connected yet", "Subscription management is still being switched on. Nothing was charged, and your plan is unaffected. Write to us through the contact page if you need help with a plan.", 503);
  const user = await userFromRequest(env, request);
  if (!user) return redirect(303, `/api/auth/google/start?returnTo=${encodeURIComponent("/api/pay/portal")}`);
  if (!env.DB) return json({ error: "storage_unavailable" }, 503);
  const sub = await env.DB.prepare(`SELECT processor_ref FROM subscriptions WHERE user_id = ?1`).bind(user.id).first();
  if (!sub?.processor_ref) return payHtmlPage("No subscription on this account", "This Google account has no active subscription. If you pay for Pro with another address, sign in with that one; otherwise write to", 404);
  const subRes = await fetch(`https://api.stripe.com/v1/subscriptions/${encodeURIComponent(sub.processor_ref)}`, {
    headers: { authorization: `Bearer ${payKey(env)}` },
  });
  const subData = await subRes.json().catch(() => ({}));
  const customer = subData?.customer;
  if (!customer) return json({ error: "no_subscription" }, 404);
  const form = new URLSearchParams({ customer, return_url: `${url.origin}/account/` });
  const res = await fetch("https://api.stripe.com/v1/billing_portal/sessions", {
    method: "POST",
    headers: { authorization: `Bearer ${payKey(env)}`, "content-type": "application/x-www-form-urlencoded" },
    body: form,
  });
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
  if (path.startsWith("/api/library/") && method === "DELETE") return libraryDelete(request, env, path);

  if (path === "/api/_site/contact" && method === "POST") return contactPost(request, env, url);
  if (path === "/api/_site/contact") return json({ error: "method_not_allowed" }, 405);
  if (path === "/api/_site/events" && (method === "GET" || method === "POST")) return events(request, env, url, method);

  if (path === "/api/pay/status" && method === "GET") {
    const key = String(payKey(env) ?? "");
    return json({
      keysBound: payEnabled(env),
      mode: /^(sk|rk)_live_/.test(key) ? "live" : "test",
    });
  }
  if (path === "/api/pay/plan" && method === "GET") return payPlan(request, env);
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
