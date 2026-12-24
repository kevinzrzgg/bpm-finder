// Offline checkout harness (contract: .shipsite/plan/offline-checkout.json —
// {"offlineOnly":true,"plans":[],"reject":["missing_price","unknown_plan","wrong_interval"]}).
//
// Plans is empty, so this harness runs rejection tests only, plus fixtures for
// the guest entitlement match (finding 1). It imports the site's real mapping
// functions from backend/api.mjs, stubs globalThis.fetch so any network call
// throws, and runs against an in-memory D1 stub. No credentials, no provider,
// no hosted checkout, no network. Run: node scripts/offline-checkout-test.mjs
import assert from "node:assert/strict";
import { planByTier, payPriceId, CHECKOUT_PLAN_IDS, claimPendingEntitlement, setPlan } from "../backend/api.mjs";

let fetchCalls = 0;
globalThis.fetch = async (...args) => {
  fetchCalls += 1;
  throw new Error(`offline harness: fetch must never be called (${args[0]})`);
};

const PAID_PLANS = ["pro", "pro-annual", "studio", "studio-annual", "credit-pack"];

// --- in-memory D1 stub, just enough SQL for setPlan / claimPendingEntitlement
function makeDb() {
  const users = [];
  const pending = new Map(); // email(lower) -> {plan, processor_ref, status}
  const subs = new Map(); // user_id -> {processor_ref, plan, status}
  const prepared = [];
  const db = {
    users,
    pending,
    subs,
    prepared,
    prepare(sql) {
      const stmt = {
        sql,
        bind(...args) {
          prepared.push({ sql: sql.replace(/\s+/g, " ").trim(), args });
          return {
            async first() {
              if (sql.includes("FROM pending_entitlements WHERE email")) {
                return pending.get(args[0]) ?? null;
              }
              if (sql.includes("SELECT id FROM users WHERE lower(email)")) {
                return users.find((u) => u.email.toLowerCase() === args[0]) ?? null;
              }
              return null;
            },
            async run() {
              if (sql.includes("UPDATE users SET plan = ?1 WHERE lower(email)")) {
                const u = users.find((x) => x.email.toLowerCase() === args[1]);
                if (u) u.plan = args[0];
              } else if (sql.includes("UPDATE users SET plan = ?1 WHERE id = ?2")) {
                const u = users.find((x) => x.id === args[1]);
                if (u) u.plan = args[0];
              } else if (sql.includes("INSERT INTO subscriptions")) {
                if (sql.includes("VALUES (?1")) {
                  subs.set(args[0], { processor_ref: args[1], plan: args[2], status: "active" });
                } else {
                  const u = users.find((x) => x.email.toLowerCase() === args[0]);
                  if (u) subs.set(u.id, { processor_ref: args[1], plan: args[2], status: args[3] });
                }
              } else if (sql.includes("INSERT INTO pending_entitlements")) {
                pending.set(args[0], {
                  plan: args[1],
                  processor_ref: args[2],
                  status: args[3],
                });
              } else if (sql.includes("UPDATE pending_entitlements SET status = 'refunded'")) {
                const p = pending.get(args[0]);
                if (p) p.status = "refunded";
              } else if (sql.includes("DELETE FROM pending_entitlements")) {
                pending.delete(args[0]);
              }
            },
            async all() {
              return { results: [] };
            },
          };
        },
      };
      return stmt;
    },
  };
  return db;
}

let passed = 0;
function ok(name) {
  passed += 1;
  console.log(`PASS ${name}`);
}

// ---- 1. unknown_plan: nothing outside the sold tier ids maps anywhere
for (const tier of ["nope", "", "pro-lifetime", "free-annual", "PRO", "studio-lifetime"]) {
  assert.equal(planByTier(tier), null, `planByTier("${tier}") must not resolve`);
  assert.equal(CHECKOUT_PLAN_IDS.get(tier), undefined, `checkout tier "${tier}" must be unknown`);
}
ok("unknown_plan: unknown tiers (incl. removed pro-lifetime) resolve to nothing");

// every sold tier id maps to exactly one row; the legacy storage ids stay
// accepted aliases of the same tier (an old saved link must keep working)
for (const tier of PAID_PLANS) {
  assert.equal(planByTier(tier)?.id, tier, `sold tier ${tier} must resolve to itself`);
  assert.equal(typeof CHECKOUT_PLAN_IDS.get(tier), "string", `${tier} must map to a product var name`);
}
for (const [storage, tier] of [["credit_pack", "credit-pack"], ["pro_monthly", "pro"], ["studio_annual", "studio-annual"]]) {
  assert.equal(CHECKOUT_PLAN_IDS.get(storage), tier, `legacy storage ${storage} must alias ${tier}`);
}
ok("legacy storage ids alias the same tier");
ok("sold tiers each map to exactly one product var");

// ---- 2. missing_price: no product vars configured -> no price for any tier
const emptyEnv = {};
for (const tier of PAID_PLANS) {
  assert.equal(payPriceId(emptyEnv, planByTier(tier)), "", `${tier} with no configured price must be price_missing`);
}
ok("missing_price: empty env yields no price for any paid tier");

// ---- 3. wrong_interval: a monthly-only product must never satisfy the yearly
// tier and vice versa — each period has its own var, no cross-charge.
const monthlyOnly = { WAFFO_PRODUCT_PRO: "prod_pro_monthly" };
assert.equal(payPriceId(monthlyOnly, planByTier("pro")), "prod_pro_monthly");
assert.equal(payPriceId(monthlyOnly, planByTier("pro-annual")), "", "pro-annual must never charge the monthly product");
const annualOnly = { WAFFO_PRODUCT_PRO_ANNUAL: "prod_pro_yearly" };
assert.equal(payPriceId(annualOnly, planByTier("pro-annual")), "prod_pro_yearly");
assert.equal(payPriceId(annualOnly, planByTier("pro")), "", "pro monthly must never charge the yearly product");
const packOnly = { WAFFO_PRODUCT_CREDIT_PACK: "prod_pack" };
assert.equal(payPriceId(packOnly, planByTier("credit-pack")), "prod_pack");
assert.equal(payPriceId(packOnly, planByTier("pro")), "", "credit-pack price must not leak into subscriptions");
ok("wrong_interval: monthly/yearly/one-off price vars never cross-charge another tier");

assert.equal(fetchCalls, 0, "the mapping tests must not touch the network");
ok("offlineOnly: no network call was made");

// ---- 4. guest entitlement: paid before sign-in, matched server-side by email
// (the Google callback path: claimPendingEntitlement(user)), proven across a
// different device/account id with fixtures only.
{
  const db = makeDb();
  const yearly = planByTier("pro-annual");
  // Guest buys with email buyer@example.com — no users row exists yet.
  await setPlan({ DB: db }, "buyer@example.com", yearly, "wfo_ref_guest_1", "active");
  assert.ok(db.pending.get("buyer@example.com"), "guest purchase must be held as a pending entitlement");
  assert.equal(db.pending.get("buyer@example.com").plan, yearly.storage);
  assert.equal(db.pending.get("buyer@example.com").status, "active");
  assert.equal(db.users.length, 0, "no user row was touched before sign-in");
  ok("guest purchase without a users row is held as a pending entitlement, grants nobody");

  // The buyer signs in on another device (different user id, same verified email).
  db.users.push({ id: "u-device-2", email: "Buyer@Example.com", plan: "free" });
  await claimPendingEntitlement({ DB: db }, db.users[0]);
  assert.equal(db.users[0].plan, yearly.storage, "verified email match applies the entitlement to the new device");
  assert.deepEqual(db.subs.get("u-device-2"), {
    processor_ref: "wfo_ref_guest_1",
    plan: yearly.storage,
    status: "active",
  });
  assert.equal(db.pending.has("buyer@example.com"), false, "claimed entitlement is consumed");
  ok("cross-device: same verified email on a new user id receives the paid entitlement");

  // Wrong buyer: a different verified email must receive nothing.
  const db2 = makeDb();
  db2.users.push({ id: "u-a", email: "a@example.com", plan: "free" });
  db2.users.push({ id: "u-b", email: "b@example.com", plan: "free" });
  await setPlan({ DB: db2 }, "b@example.com", yearly, "wfo_ref_2", "active");
  await claimPendingEntitlement({ DB: db2 }, db2.users[0]); // user a != paid email b
  assert.equal(db2.users[0].plan, "free", "a different email must never be granted");
  assert.equal(db2.subs.has("u-a"), false);
  await claimPendingEntitlement({ DB: db2 }, db2.users[1]);
  assert.equal(db2.users[1].plan, yearly.storage, "the paid email itself is granted");
  ok("wrong buyer: entitlement applies only to the paid email's own account");

  // Refunded / non-active pending rows never grant. Real refund path
  // (payWebhook): users.plan -> 'free', pending_entitlements.status -> 'refunded'.
  const db3 = makeDb();
  await setPlan({ DB: db3 }, "c@example.com", yearly, "wfo_ref_3", "active");
  assert.equal(db3.pending.get("c@example.com")?.plan, yearly.storage);
  await db3.prepare(`UPDATE pending_entitlements SET status = 'refunded', updated_at = datetime('now') WHERE email = ?1`).bind("c@example.com").run();
  db3.users.push({ id: "u-c", email: "c@example.com", plan: "free" });
  await claimPendingEntitlement({ DB: db3 }, db3.users[0]);
  assert.equal(db3.users[0].plan, "free", "a refunded pending entitlement grants nothing");
  assert.equal(db3.subs.has("u-c"), false);
  assert.equal(db3.pending.has("c@example.com"), false);
  ok("non-active (refunded) pending entitlement is dropped without granting");

  // Signed-out user / no DB: no-op, no throw.
  await claimPendingEntitlement({}, { id: "u-x", email: "x@example.com" });
  await claimPendingEntitlement(makeDb(), { id: "u-x" });
  await claimPendingEntitlement(makeDb(), null);
  ok("defensive: missing user, email or DB are safe no-ops");
}

console.log(`\n${passed} checks passed — offline only (plans=[], rejections + fixtures, fetch never called).`);
