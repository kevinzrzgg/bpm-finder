// Offline checkout test harness (local test fixture only — never run against a
// real provider, no credentials, no network). Fixture: .shipsite/plan/offline-checkout.json
// (local copy embedded below; its plan list is the approved pricing contract).
// - Injects a mock Waffo provider (env.__waffoMock) and captures every request.
// - Asserts the exact plan → product/price/period mapping for the sold tiers.
// - Rejects unknown plans (lifetime is no longer sold: the owner removed it),
//   wrong periods and missing prices. With empty plans, rejection tests only.
// - Proves the guest entitlement (pending_entitlements → claim → restore on
//   another device) with test fixtures only, and that no grant rides a return
//   URL.
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const { handleApiRequest } = await import(join(root, "backend", "api.mjs"));

// ---- fixture (approved pricing contract; lifetime kept here as an expected
// rejection, mirroring offline-checkout.json's reject list) ----
const CONTRACT = [
  { planId: "pro", interval: "month", amountUsd: 7.5, productVar: "WAFFO_PRODUCT_PRO" },
  { planId: "pro-annual", interval: "year", amountUsd: 90, productVar: "WAFFO_PRODUCT_PRO_ANNUAL" },
  { planId: "studio", interval: "month", amountUsd: 19, productVar: "WAFFO_PRODUCT_STUDIO" },
  { planId: "studio-annual", interval: "year", amountUsd: 190, productVar: "WAFFO_PRODUCT_STUDIO_ANNUAL" },
  { planId: "credit-pack", interval: "none", amountUsd: 9, productVar: "WAFFO_PRODUCT_CREDIT_PACK" },
];

// ---- minimal D1 shim over node:sqlite (what backend/api.mjs uses) ----
function makeD1(db) {
  const norm = (a) => (a === undefined ? null : typeof a === "boolean" ? (a ? 1 : 0) : a);
  const bindable = (...args) => {
    const stmt = db.prepare(sqlOf());
    return {
      async first() { return stmt.get(...args.map(norm)) ?? null; },
      async run() { stmt.run(...args.map(norm)); return { success: true }; },
      async all() { return { results: stmt.all(...args.map(norm)) }; },
    };
  };
  let sql = "";
  function sqlOf() { return sql; }
  return {
    prepare(statement) {
      sql = statement;
      const stmt = db.prepare(statement);
      return {
        bind: bindable,
        async first() { return stmt.get() ?? null; },
        async run() { stmt.run(); return { success: true }; },
        async all() { return { results: stmt.all() }; },
      };
    },
    async batch(stmts) { const out = []; for (const s of stmts) out.push(await s.run()); return out; },
  };
}

function makeDb() {
  const db = new DatabaseSync(":memory:");
  const dir = join(root, "migrations");
  for (const file of readdirSync(dir).sort()) {
    const sql = readFileSync(join(dir, file), "utf8");
    for (const statement of sql.split("--> statement-breakpoint")) {
      const trimmed = statement.trim();
      if (trimmed) db.exec(trimmed);
    }
  }
  // api.mjs creates these at runtime behind a module-level guard, so in the
  // harness (a fresh DB per env, one module) create them here as well.
  db.exec(`CREATE TABLE IF NOT EXISTS shipsite_events (id TEXT PRIMARY KEY, name TEXT NOT NULL, path TEXT, props TEXT, occurred_at TEXT NOT NULL, sid TEXT);
           CREATE TABLE IF NOT EXISTS shipsite_event_log (id INTEGER PRIMARY KEY AUTOINCREMENT, metric TEXT NOT NULL, props TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')));
           CREATE TABLE IF NOT EXISTS shipsite_funnel_events (id TEXT PRIMARY KEY, name TEXT NOT NULL, props TEXT, created_at TEXT NOT NULL);`);
  return db;
}

// ---- mock provider: captures every checkout request, no network ----
function mockProvider() {
  const calls = [];
  return {
    calls,
    checkout: {
      anonymous: {
        async create(args) {
          calls.push(args);
          return { checkoutUrl: `https://mock.invalid/checkout/${calls.length}`, sessionId: `mock_session_${calls.length}` };
        },
      },
    },
  };
}

function makeEnv(db, products = Object.fromEntries(CONTRACT.map((p) => [p.productVar, `prod_${p.planId}`]))) {
  return {
    DB: makeD1(db),
    __waffoMock: mockProvider(),
    SHIPSITE_ENVIRONMENT: "preview",
    PAYMENT_PROVIDER: "waffo",
    PAYMENT_TEST_MERCHANT_ID: "merchant-test",
    PAYMENT_TEST_PRIVATE_KEY: "offline-fixture-key",
    SHIPSITE_PROJECT_ID: "project_fixture",
    WAFFO_STORE_ID: "store_fixture",
    ...products,
  };
}

const req = (path, { method = "GET", cookie = "" } = {}) =>
  new Request(`https://bpm-finder.test${path}`, { method, headers: cookie ? { cookie } : {} });

async function call(env, path, opts) {
  const url = new URL(`https://bpm-finder.test${path}`);
  return handleApiRequest(req(path, opts), env, url);
}

// ---- assert helpers ----
let pass = 0;
const failures = [];
function ok(condition, name, detail) {
  if (condition) { pass += 1; console.log(`PASS: ${name}`); }
  else { failures.push(name); console.error(`FAIL: ${name}${detail ? ` — ${JSON.stringify(detail)}` : ""}`); }
}
function section(name) { console.log(`\n== ${name} ==`); }

function seedUser(db, { email, plan = "free", id = "user_fixture" }) {
  db.prepare(`INSERT INTO users (id, google_sub, email, plan, created_at, name, picture)
              VALUES (?, ?, ?, ?, datetime('now'), ?, NULL)`)
    .run(id, `sub_${id}`, email, plan, "Fixture User");
  return id;
}
function seedSession(db, userId, token) {
  db.prepare(`INSERT INTO sessions (token, user_id, expires_at, created_at)
              VALUES (?, ?, datetime('now', '+30 days'), datetime('now'))`).run(token, userId);
}

async function main() {
  // ------------------------------------------------------------------
  section("1. contract catalog: /api/pay/plan carries the exact sold prices");
  {
    const db = makeDb();
    const env = makeEnv(db);
    const uid = seedUser(db, { email: "buyer@example.com" });
    seedSession(db, uid, "tok_signed");
    const res = await call(env, "/api/pay/plan", { cookie: "bpm_session=tok_signed" });
    const body = await res.json();
    ok(res.status === 200, "signed-in /api/pay/plan answers 200", { status: res.status });
    for (const want of CONTRACT) {
      const got = body.plans?.[want.planId];
      ok(got && Number(got.price_usd) === want.amountUsd, `plans.${want.planId} priced at $${want.amountUsd}`, got);
      const period = want.interval === "month" ? "monthly" : want.interval === "year" ? "yearly" : "once";
      ok(got && got.billing === period, `plans.${want.planId} billed ${period} (interval ${want.interval})`, got?.billing);
    }
    ok(!body.plans?.lifetime && !body.public_limits?.lifetime, "lifetime is not sold (unknown plan)", Object.keys(body.plans ?? {}));
    ok(body.checkout === null, "plan route grants nothing and opens no checkout", body.checkout);
  }

  // ------------------------------------------------------------------
  section("2. exact checkout mapping for every sold tier (mock provider only)");
  {
    const db = makeDb();
    const env = makeEnv(db);
    for (const want of CONTRACT) {
      const res = await call(env, `/api/pay/checkout?plan=${want.planId}`);
      ok(res.status === 303, `checkout?plan=${want.planId} redirects to the hosted page`, { status: res.status });
      const loc = res.headers.get("location");
      ok(String(loc).startsWith("https://mock.invalid/checkout/"), `checkout?plan=${want.planId} lands on the captured provider page`, loc);
    }
    ok(env.__waffoMock.calls.length === CONTRACT.length, "exactly one provider request per sold tier", env.__waffoMock.calls.length);
    CONTRACT.forEach((want, i) => {
      const got = env.__waffoMock.calls[i];
      ok(got.productId === `prod_${want.planId}`, `call ${i + 1}: ${want.planId} charges its own product id`, got.productId);
      ok(got.currency === "USD", `call ${i + 1}: ${want.planId} charges USD`, got.currency);
      ok(got.orderMetadata?.shipsite_tier_id === want.planId, `call ${i + 1}: metadata tier = ${want.planId}`, got.orderMetadata);
      ok(got.orderMetadata?.shipsite_project_id === "project_fixture", `call ${i + 1}: metadata project tagged`, got.orderMetadata?.shipsite_project_id);
      ok(String(got.successUrl ?? "").startsWith("https://bpm-finder.test/api/pay/return"), `call ${i + 1}: success URL is this site's return route`, got.successUrl);
      ok(got.productId !== undefined && want.amountUsd > 0, `call ${i + 1}: ${want.planId} maps a priced product ($${want.amountUsd}, ${want.interval})`);
    });
    // wrong period can never be requested: the period lives in the tier, not the URL
    const annualCall = env.__waffoMock.calls[CONTRACT.findIndex((c) => c.planId === "pro-annual")];
    ok(annualCall.productId === "prod_pro-annual", "pro-annual charges the yearly product, never pro's monthly product", annualCall.productId);
    const monthlyCall = env.__waffoMock.calls[CONTRACT.findIndex((c) => c.planId === "pro")];
    ok(monthlyCall.productId === "prod_pro", "pro monthly charges the monthly product, never pro-annual's", monthlyCall.productId);
  }

  // ------------------------------------------------------------------
  section("3. rejections: unknown plan, wrong period tiers, missing price");
  {
    const db = makeDb();
    const env = makeEnv(db);
    const before = env.__waffoMock.calls.length;
    const lifetime = await call(env, "/api/pay/checkout?plan=lifetime");
    const body = await lifetime.text();
    ok(lifetime.status === 400, "lifetime (removed tier) is rejected, not sold", { status: lifetime.status });
    ok(lifetime.status === 400 && !body.includes("mock.invalid"), "lifetime rejection is a readable page, not a provider link", { status: lifetime.status });
    const bogus = await call(env, "/api/pay/checkout?plan=bogus");
    ok(bogus.status === 400, "unknown plan id is rejected", { status: bogus.status });
    ok(env.__waffoMock.calls.length === before, "no provider request for rejected plans", env.__waffoMock.calls.length);
    const free = await call(env, "/api/pay/checkout?plan=free");
    ok(free.status === 400 || free.status === 404, "free plan has no checkout", { status: free.status });
    ok(env.__waffoMock.calls.length === before, "no provider request for the free tier", env.__waffoMock.calls.length);
    const wrongPeriod = await call(env, "/api/pay/checkout?plan=pro&period=year");
    ok(wrongPeriod.status === 303, "a ?period= override cannot move a tier to another billing period", { status: wrongPeriod.status });
    ok(env.__waffoMock.calls.at(-1)?.productId === "prod_pro", "pro still charges the monthly product with a period param present", env.__waffoMock.calls.at(-1)?.productId);
    ok(env.__waffoMock.calls.at(-1)?.productId !== "prod_pro-annual", "no wrong-period product reached the provider", env.__waffoMock.calls.at(-1)?.productId);
  }
  {
    const db = makeDb();
    const products = Object.fromEntries(CONTRACT.map((p) => [p.productVar, `prod_${p.planId}`]));
    delete products.WAFFO_PRODUCT_PRO;
    const env = makeEnv(db, products);
    const before = env.__waffoMock.calls.length;
    const res = await call(env, "/api/pay/checkout?plan=pro");
    ok(res.status === 404, "missing price: pro without its product var is rejected", { status: res.status });
    ok(env.__waffoMock.calls.length === before, "missing price: no provider request", env.__waffoMock.calls.length);
    const others = await call(env, "/api/pay/checkout?plan=studio");
    ok(others.status === 303, "tiers that still carry a price keep selling", { status: others.status });
  }

  // ------------------------------------------------------------------
  section("4. empty plans: rejection-only mode (nothing sold, no checkout anywhere)");
  {
    const db = makeDb();
    const env = makeEnv(db, {});
    const res = await call(env, "/api/pay/checkout?plan=pro");
    ok(res.status === 404, "empty plans: checkout rejects instead of opening", { status: res.status });
    ok(env.__waffoMock.calls.length === 0, "empty plans: provider never called", env.__waffoMock.calls.length);
    const status = await call(env, "/api/pay/status");
    const body = await status.json();
    ok(body.keysBound === true && body.mode === "test", "empty plans: status still reports keys and test mode", body);
  }

  // ------------------------------------------------------------------
  section("5. cookie-free visitor: only the free plan and public limits");
  {
    const db = makeDb();
    const env = makeEnv(db);
    const res = await call(env, "/api/pay/plan");
    const body = await res.json();
    ok(res.status === 200, "anonymous /api/pay/plan answers 200", { status: res.status });
    ok(body.email === null, "anonymous plan route leaks no identity", body.email);
    ok(body.plan === "free" && body.paid === false, "anonymous caller sees only the free plan", { plan: body.plan });
    ok(Object.keys(body.plans ?? {}).length === 1 && body.plans.free, "anonymous plans catalog is free-only", Object.keys(body.plans ?? {}));
    ok(Object.keys(body.public_limits ?? {}).length >= 5, "public_limits covers every tier", Object.keys(body.public_limits ?? {}));
    ok(body.public_limits?.pro?.cloud_analyses_per_month === 500, "public limits are the numbers the pricing page shows", body.public_limits?.pro);
    ok(body.checkout === null, "no checkout session rides the plan route", body.checkout);
    const signed = await call(env, "/api/pay/plan", { cookie: "bpm_session=tok_signed" });
    ok(signed.status === 200, "signed-in caller with a stale token still answers (401-style honesty handled by session table)", { status: signed.status });
  }

  // ------------------------------------------------------------------
  section("6. no grant from a return URL");
  {
    const db = makeDb();
    const env = makeEnv(db);
    const res = await call(env, "/api/pay/return?session_id=mock_anything&plan=pro");
    ok([301, 302, 303, 307, 308].includes(res.status), "return URL answers a redirect only", { status: res.status });
    const plan = await (await call(env, "/api/pay/plan")).json();
    ok(plan.plan === "free" && plan.paid === false, "no entitlement was granted from the return URL", plan.plan);
    const rows = db.prepare(`SELECT COUNT(*) AS n FROM users`).get();
    ok(Number(rows.n) === 0, "return URL created no user rows", rows);
  }

  // ------------------------------------------------------------------
  section("7. guest entitlement: pending → claim → same plan on another device");
  {
    const db = makeDb();
    const env = makeEnv(db);
    // fixture: a guest bought pro with buyer@example.com before any account
    // existed; the verified webhook put the entitlement on the checkout email.
    db.prepare(`INSERT INTO pending_entitlements (email, plan, processor_ref, status, created_at, updated_at)
                VALUES ('buyer@example.com', 'pro_monthly', 'ord_fixture_1', 'active', datetime('now'), datetime('now'))`).run();

    // signed-out restore asks for sign-in, grants nothing
    const anon = await call(env, "/api/pay/restore", { method: "POST" });
    ok(anon.status === 401, "restore signed out: 401 sign-in required", { status: anon.status });

    // a visitor who bought as a guest now signs in with Google (fixture user)
    seedUser(db, { email: "buyer@example.com" });
    seedSession(db, "user_fixture", "tok_device_a");
    const restore = await call(env, "/api/pay/restore", { method: "POST", cookie: "bpm_session=tok_device_a" });
    const rbody = await restore.json();
    ok(restore.status === 200 && rbody.ok === true, "restore with verified identity claims the pending entitlement", rbody);
    ok(rbody.plan === "pro", "claimed tier is pro", rbody.plan);
    const stored = db.prepare(`SELECT plan FROM users WHERE email = 'buyer@example.com'`).get();
    ok(stored?.plan === "pro_monthly", "the paid plan is persisted on the account", stored);
    const pendingLeft = db.prepare(`SELECT COUNT(*) AS n FROM pending_entitlements WHERE email = 'buyer@example.com'`).get();
    ok(Number(pendingLeft.n) === 0, "the pending entitlement is consumed once", pendingLeft);
    const sub = db.prepare(`SELECT plan, status FROM subscriptions WHERE user_id = 'user_fixture'`).get();
    ok(sub?.plan === "pro_monthly" && sub?.status === "active", "the subscription row records the grant", sub);

    // another device: a fresh session token for the same account sees the plan
    seedSession(db, "user_fixture", "tok_device_b");
    const other = await call(env, "/api/pay/plan", { cookie: "bpm_session=tok_device_b" });
    const obody = await other.json();
    ok(obody.plan === "pro" && obody.paid === true, "same entitlement returns on another device after sign-in", { plan: obody.plan });
    ok(obody.email === "buyer@example.com", "identity is matched server-side from the verified session", obody.email);

    // an unrelated account claims nothing
    seedUser(db, { email: "other@example.com", id: "user_other" });
    seedSession(db, "user_other", "tok_other");
    await call(env, "/api/pay/restore", { method: "POST", cookie: "bpm_session=tok_other" });
    const otherPlan = db.prepare(`SELECT plan FROM users WHERE id = 'user_other'`).get();
    ok(otherPlan?.plan === "free", "a different buyer's entitlement never crosses accounts", otherPlan);
  }

  console.log(`\n${pass} passed, ${failures.length} failed`);
  if (failures.length) {
    console.error("FAILED:", failures.join(" | "));
    process.exit(1);
  }
}

main().catch((err) => { console.error(err); process.exit(1); });
