import { test } from "node:test";
import assert from "node:assert/strict";
import { isPSRow } from "@/lib/ps-metrics";
import { isPSOnlyLibraryEntry, toPSPatch, toStrengthPatch, psColumnMissing } from "@/lib/ps-convert";
import { toExerciseRow, toPrescription } from "@/lib/prescription";

test("which rows log as Power/Speed", () => {
  assert.equal(isPSRow({}, "power_speed"), true);
  assert.equal(isPSRow({ is_power_speed: false }, "power_speed"), true);
  assert.equal(isPSRow({ is_power_speed: true }, "strength"), true);
  assert.equal(isPSRow({}, "strength"), false);
  // AI builds left ps_tracked_metrics [] on ordinary lifts - never P/S
  assert.equal(isPSRow({ ps_tracked_metrics: [] } as any, "strength"), false);
});

test("only Power/Speed-only library exercises switch automatically", () => {
  assert.equal(isPSOnlyLibraryEntry({ types: ["Power/Speed"] }), true);
  assert.equal(isPSOnlyLibraryEntry({ types: ["Strength", "Power/Speed"] }), false); // e.g. Jump Squat
  assert.equal(isPSOnlyLibraryEntry({ types: ["Strength"] }), false);
  assert.equal(isPSOnlyLibraryEntry(null), false);
});

test("switching a lift to a box jump sets up P/S logging from the library", () => {
  const p = toPSPatch({ sets: 3, reps: "8-12" }, {
    types: ["Power/Speed"], reps: "3", default_ps_quality: "plyometric", default_ps_metrics: ["box_height", "reps"],
  } as any);
  assert.equal(p.is_power_speed, true);
  assert.equal(p.reps, "3");
  assert.deepEqual(p.ps_tracked_metrics, ["reps", "box_height"]); // canonical order
  assert.equal(p.intensity_label, "plyometric");
  assert.equal(p.use_percent_1rm, false);
  const log = p.log as any[];
  assert.equal(log.length, 3);
  assert.equal(log[0].rep_metrics.length, 3);
  assert.equal("weight" in log[0], false);
});

test("no library entry: 5 reps, nothing tracked; range reps fall back", () => {
  const p = toPSPatch({ sets: 4, reps: "8-12" });
  assert.equal(p.reps, "8"); // parseInt of the range
  assert.deepEqual(p.ps_tracked_metrics, []);
  assert.equal((p.log as any[]).length, 4);
  assert.equal(toPSPatch({ sets: 3, reps: "" }).reps, "5");
});

test("sled sprint keeps its sprint kind", () => {
  const p = toPSPatch({ sets: 3, reps: "3" }, { types: ["Power/Speed"], default_sprint_kind: "resisted" } as any);
  assert.equal(p.sprint_kind, "resisted");
});

test("switching back to a lift resets to kg x reps", () => {
  const p = toStrengthPatch({ sets: 2, sprint_kind: "resisted" });
  assert.equal(p.is_power_speed, false);
  assert.equal(p.ps_tracked_metrics, null);
  assert.equal(p.sprint_kind, null);
  assert.deepEqual(p.log, [{ weight: "", done: false, reps: "" }, { weight: "", done: false, reps: "" }]);
  assert.equal("sprint_kind" in toStrengthPatch({ sets: 2 }), false);
});

test("templates / programmes / copies carry the flag, only when true", () => {
  const ps = toPrescription({ name: "Box Jump", sets: 3, is_power_speed: true, ps_tracked_metrics: ["box_height"] });
  assert.equal((ps as any).is_power_speed, true);
  const row = toExerciseRow(ps as any, "s1", 0);
  assert.equal(row.is_power_speed, true);
  // a lift never sends the column (works before migration 0157)
  const lift = toExerciseRow({ name: "Back Squat", sets: 3, is_power_speed: false }, "s1", 1);
  assert.equal("is_power_speed" in lift, false);
});

test("missing-migration error is recognised", () => {
  assert.equal(psColumnMissing("Could not find the 'is_power_speed' column of 'session_exercises' in the schema cache"), true);
  assert.equal(psColumnMissing("column \"is_power_speed\" of relation \"session_exercises\" does not exist"), true);
  assert.equal(psColumnMissing("duplicate key"), false);
});
