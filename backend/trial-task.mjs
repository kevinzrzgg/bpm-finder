// Call from the server's final settlement, never the browser event handler.
// Use only verified server facts, never payload claims. production, realVisitor
// and analyticsAllowed must all be true. Exclude own use, probes and tests.
// jobId is the unique logical job across retries. completedAt is ISO UTC.
// outcome is ok for a usable result, error for terminal failure.
// allowance is the free 30-day limit or null for incompatible policies.
// access is the entitlement actually consumed (or reserved on failure).
// costMicros is total actual USD millionths, including failed attempts.
// coveredFrom is the start of continuous, complete accounting for this policy.
// hit is true once per free account reaching the limit in the 30-day period.
// Leave unknown fields null. Do not substitute a price estimate.
export function deriveTrialTask(input) {
  if (!input || typeof input.jobId !== "string") return null;
  const jobId = input.jobId.trim();
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(jobId)) return null;
  // Only the tool's own completion metrics settle a job; task_complete (the
  // observer's success ping) carries no job id and would double-count.
  if (input.metric !== "result" && input.metric !== "task_error") return null;
  const failure = input.metric === "task_error";
  return {
    projectId: typeof input.projectId === "string" ? input.projectId : "",
    production: input.production === true,
    // Probes (QA visits) and unattributed calls never settle; the page's own
    // consent gate decided to send the event, so arriving events are consented.
    realVisitor: input.probe !== true && input.visitor !== "anon" && input.visitor != null,
    analyticsAllowed: true,
    probe: input.probe === true,
    test: input.test === true,
    sample: input.sample === true,
    jobId,
    // ok only for a usable delivery; a terminal tool failure is error.
    outcome: failure ? "error" : "ok",
    // The entitlement actually behind the session (packs included); a
    // signed-out completion has no entitlement to name.
    access: typeof input.plan === "string" && input.plan
      ? (input.plan === "free" ? "free" : "paid")
      : null,
    // No free 30-day allowance exists for this product, so the limit is
    // never reached — hit is 0, a fact, not an unknown.
    costMicros: null,
    allowance: null,
    hit: false,
    coveredFrom: typeof input.coveredFrom === "string" ? input.coveredFrom : null,
    completedAt: input.completedAt,
  };
}

export async function recordTrialTask(db, task) {
  if (!task || task.analyticsAllowed !== true || task.production !== true ||
      task.realVisitor !== true || task.probe || task.test || task.sample ||
      !task.projectId || typeof task.jobId !== "string" || !task.jobId.trim() ||
      !["ok","error"].includes(task.outcome)) return false;
  const time = Date.parse(task.completedAt);
  if (!Number.isFinite(time)) return false;
  const bytes = new TextEncoder().encode(JSON.stringify(["trial_task",task.projectId,task.jobId]));
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256",bytes));
  const id = "evs_" + Array.from(digest.slice(0,8),n=>n.toString(16).padStart(2,"0")).join("");
  const valid = n => Number.isSafeInteger(n) && n >= 0 && n <= 1000000000000;
  const props = {
    shipsite_project_id: task.projectId,
    // Unknowns stay null (no entitlement reserved → no free/paid claim).
    access: ["free","paid"].includes(task.access) ? task.access : null,
    outcome: task.outcome,
    cost_micros: valid(task.costMicros) ? task.costMicros : null,
    allowance: valid(task.allowance) ? task.allowance : null,
    hit: typeof task.hit === "boolean" ? Number(task.hit) : null,
    covered_from: typeof task.coveredFrom === "string" && Date.parse(task.coveredFrom) <= time ? new Date(task.coveredFrom).toISOString() : null
  };
  await db.prepare("INSERT INTO shipsite_events(id,name,path,props,occurred_at,sid) VALUES (?,'trial_task','/',?,?,'') ON CONFLICT(id) DO NOTHING")
    .bind(id,JSON.stringify(props),new Date(time).toISOString()).run();
  return true;
}
