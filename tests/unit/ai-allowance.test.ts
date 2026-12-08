// Organisation-wide monthly AI allowance (0151).
import { test } from "node:test";
import assert from "node:assert/strict";
import { aiMonthlyAllowance, PLAN_TIERS, TRIAL_AI_MONTHLY_ALLOWANCE } from "@/lib/billing/plans";
import { monthStartUtc, allowanceResetLabel } from "@/lib/ai/allowance";

test("each plan has an allowance and it grows with the plan", () => {
  const vals = PLAN_TIERS.map((t) => t.aiMonthlyAllowance);
  assert.ok(vals.every((v) => v > 0));
  assert.deepEqual([...vals].sort((a, b) => a - b), vals);
  assert.equal(aiMonthlyAllowance("performance"), 3000);
});

test("beta accounts get the trial allowance; an admin override wins (even 0)", () => {
  assert.equal(aiMonthlyAllowance("trial"), TRIAL_AI_MONTHLY_ALLOWANCE);
  assert.equal(aiMonthlyAllowance("founder"), TRIAL_AI_MONTHLY_ALLOWANCE);
  assert.equal(aiMonthlyAllowance("performance", 500), 500);
  assert.equal(aiMonthlyAllowance("performance", 0), 0);
  assert.equal(aiMonthlyAllowance("performance", null), 3000);
});

test("the month starts on the 1st (UTC) and resets on the next 1st", () => {
  assert.equal(monthStartUtc(new Date("2026-12-08T10:00:00Z")).toISOString(), "2026-12-01T00:00:00.000Z");
  assert.equal(allowanceResetLabel(new Date("2026-12-08T10:00:00Z")), "1 January");
  assert.equal(allowanceResetLabel(new Date("2026-02-28T23:00:00Z")), "1 March");
});
