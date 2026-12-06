// Plan placement agreed with Ash on 6 Dec 2026 (website pricing review).
import { test } from "node:test";
import assert from "node:assert/strict";
import { planAllows } from "@/lib/billing/features";
import { liveGroupLimits } from "@/lib/billing/live-group-limits";

test("force plate / CSV / PDF test import is Performance and up", () => {
  assert.equal(planAllows("squad", "force_plate_import"), false);
  assert.equal(planAllows("performance", "force_plate_import"), true);
  assert.equal(planAllows("network", "force_plate_import"), true);
});

test("resisted-sprint load-velocity profile is Squad and up", () => {
  assert.equal(planAllows("coach", "sprint_lv_profile"), false);
  assert.equal(planAllows("squad", "sprint_lv_profile"), true);
});

test("scheduled reports are Performance and up", () => {
  assert.equal(planAllows("squad", "scheduled_reports"), false);
  assert.equal(planAllows("performance", "scheduled_reports"), true);
});

test("Squad Report and batch downloads keep their plans", () => {
  assert.equal(planAllows("coach", "squad_reports"), false);
  assert.equal(planAllows("squad", "squad_reports"), true);
  assert.equal(planAllows("squad", "batch_reports"), false);
  assert.equal(planAllows("performance", "batch_reports"), true);
});

test("the beta keeps everything", () => {
  for (const f of ["force_plate_import", "sprint_lv_profile", "scheduled_reports", "squad_reports", "batch_reports"] as const) {
    assert.equal(planAllows("trial", f), true);
    assert.equal(planAllows(null, f), true);
  }
});

test("Student and Coach get a 6-athlete Live Group; Squad has no athlete limit", () => {
  assert.equal(liveGroupLimits("student").maxAthletes, 6);
  assert.equal(liveGroupLimits("coach").maxAthletes, 6);
  assert.equal(liveGroupLimits("squad").maxAthletes, null);
});
