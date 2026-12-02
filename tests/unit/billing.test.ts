// Plans, feature locks and the end-of-beta rules (lib/billing/*).
import { test } from "node:test";
import assert from "node:assert/strict";
import { planAllows, planIncludes } from "@/lib/billing/features";
import { resolvePlan, PLAN_TIERS } from "@/lib/billing/plans";
import { isReadOnlyRestricted, freeAccessEnds } from "@/lib/billing/access";
import { liveGroupLimits } from "@/lib/billing/live-group-limits";
import { planReportCapabilities } from "@/lib/billing/entitlements";

const withBetaEnd = (date: string | undefined, fn: () => void) => {
  const before = process.env.NEXT_PUBLIC_BETA_END_DATE;
  if (date) process.env.NEXT_PUBLIC_BETA_END_DATE = date;
  else delete process.env.NEXT_PUBLIC_BETA_END_DATE;
  try { fn(); } finally {
    if (before === undefined) delete process.env.NEXT_PUBLIC_BETA_END_DATE;
    else process.env.NEXT_PUBLIC_BETA_END_DATE = before;
  }
};
const daysAgo = (n: number) => new Date(Date.now() - n * 86400000).toISOString();
const daysAhead = (n: number) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
const noPlan = { subscription_status: null, past_due_since: null };

test("plan limits match the pricing PDF", () => {
  const byId = Object.fromEntries(PLAN_TIERS.map((t) => [t.id, t]));
  assert.deepEqual([byId.student.seatLimit, byId.student.coachLimit, byId.student.priceGBP.month], [5, 1, 8]);
  assert.deepEqual([byId.coach.seatLimit, byId.coach.coachLimit, byId.coach.priceGBP.year], [20, 2, 240]);
  assert.deepEqual([byId.squad.seatLimit, byId.squad.coachLimit], [75, 5]);
  assert.equal(byId.performance.coachLimit, null);
  assert.equal(byId.network.seatLimit, 1000);
  for (const t of PLAN_TIERS) assert.equal(t.priceGBP.year, t.priceGBP.month * 10, `${t.id}: annual = 10 months`);
  assert.deepEqual(PLAN_TIERS.filter((t) => t.foundingEligible).map((t) => t.id), ["student", "coach", "squad"]);
});

test("the beta and unknown plans get everything; real plans get what they pay for", () => {
  for (const p of ["trial", null, undefined, "founder"]) assert.equal(planAllows(p, "norms"), true, String(p));
  assert.equal(planAllows("coach", "leaderboards"), false);
  assert.equal(planAllows("squad", "leaderboards"), true);
  assert.equal(planAllows("squad", "vbt"), false);
  assert.equal(planAllows("performance", "vbt"), true);
  assert.equal(planAllows("pro", "leaderboards"), true, "old 'pro' id maps to Squad");
  assert.equal(resolvePlan("starter")?.id, "coach");
});

test("full white-label needs a real Organisation+ plan, never the beta", () => {
  assert.equal(planIncludes("trial", "white_label"), false);
  assert.equal(planIncludes("performance", "white_label"), false);
  assert.equal(planIncludes("organisation", "white_label"), true);
});

test("report and Live Group limits follow the plan", () => {
  assert.deepEqual([...planReportCapabilities("coach")], ["athlete_reports"]);
  assert.deepEqual([...planReportCapabilities("trial")].sort(), ["athlete_reports", "batch_reports", "squad_summary"]);
  assert.equal(liveGroupLimits("coach").maxAthletes, 6);
  assert.equal(liveGroupLimits("trial").maxAthletes, null);
});

test("no beta end date = nobody is ever locked", () => {
  withBetaEnd(undefined, () => {
    assert.equal(freeAccessEnds({ ...noPlan, created_at: daysAgo(400) }), null);
    assert.equal(isReadOnlyRestricted({ ...noPlan, created_at: daysAgo(400) }), false);
  });
});

test("beta accounts go read-only 14 days after the beta ends, not before", () => {
  withBetaEnd(daysAhead(-15), () => {
    assert.equal(isReadOnlyRestricted({ ...noPlan, created_at: daysAgo(100) }), true);
  });
  withBetaEnd(daysAhead(-13), () => {
    assert.equal(isReadOnlyRestricted({ ...noPlan, created_at: daysAgo(100) }), false);
  });
});

test("exempt, paying and brand-new accounts aren't locked", () => {
  withBetaEnd(daysAhead(-60), () => {
    assert.equal(isReadOnlyRestricted({ ...noPlan, created_at: daysAgo(100), billing_exempt: true }), false);
    assert.equal(isReadOnlyRestricted({ subscription_status: "active", past_due_since: null, created_at: daysAgo(100) }), false);
    assert.equal(isReadOnlyRestricted({ ...noPlan, created_at: daysAgo(3) }), false, "new accounts get 14 days");
    assert.equal(isReadOnlyRestricted({ ...noPlan, created_at: daysAgo(20) }), true);
  });
});

test("failed payments: 7 days' grace, then read-only; cancelled = read-only", () => {
  assert.equal(isReadOnlyRestricted({ subscription_status: "past_due", past_due_since: daysAgo(6) }), false);
  assert.equal(isReadOnlyRestricted({ subscription_status: "past_due", past_due_since: daysAgo(8) }), true);
  assert.equal(isReadOnlyRestricted({ subscription_status: "canceled", past_due_since: null }), true);
});
