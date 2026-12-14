import { test } from "node:test";
import assert from "node:assert/strict";
import { guessLoads } from "@/lib/quick-loads";
import { kitFor, neighbourLoads, DEFAULT_INCREMENTS } from "@/lib/load-increments";

const inc = DEFAULT_INCREMENTS; // dumbbells 1kg to 10kg, then 2kg
const twoHalf = { ...DEFAULT_INCREMENTS, dumbbell: "2.5" as const };

test("dumbbell moves are recognised even when the name doesn't say dumbbell", () => {
  for (const n of ["Lat Raise", "Lateral Raise", "Lat Raises", "Front Raise", "Rear Delt Fly", "Hammer Curl", "Bicep Curl", "Arnold Press"]) {
    assert.equal(kitFor(n), "dumbbell", n);
  }
  assert.equal(kitFor("Cable Lateral Raise"), "machine");
  assert.equal(kitFor("Barbell Curl"), "barbell");
  assert.equal(kitFor("Lat Pulldown"), "machine");
});

test("a weight they lifted stays in the middle, real weights either side", () => {
  // 7.5kg lat raise logged last time - never 6.5 / 7.5 / 8.5, never 6 / 7 / 8
  assert.deepEqual(guessLoads({ name: "Lat Raise" }, 0, [7.5, 7.5], inc), [7, 7.5, 8]);
  assert.deepEqual(guessLoads({ name: "Lat Raise" }, 0, [7.5], twoHalf), [5, 7.5, 10]);
  assert.deepEqual(guessLoads({ name: "DB Lateral Raise", log: [{ weight: "7.5" }, { weight: "" }] }, 1, [], inc), [7, 7.5, 8]);
  // the coach's typed load counts as a real weight too
  assert.deepEqual(guessLoads({ name: "Lat Raise", target_load: "7.5kg" }, 0, [], inc), [7, 7.5, 8]);
  // on-ladder weights: one step each side
  assert.deepEqual(guessLoads({ name: "Lat Raise" }, 0, [8], inc), [7, 8, 9]);
  assert.deepEqual(guessLoads({ name: "Goblet Squat" }, 0, [12], inc), [10, 12, 14]);
  // barbell / kettlebell
  assert.deepEqual(neighbourLoads("Back Squat", 61, inc, true), [60, 61, 62.5]);
  assert.deepEqual(neighbourLoads("Kettlebell Swing", 16, inc, true), [12, 16, 20]);
});

test("a worked-out %1RM target is snapped to a weight that exists", () => {
  assert.deepEqual(guessLoads({ name: "DB Bench Press", computed_targets: [10.4] }, 0, [], { ...inc, dumbbell: "1-2.5" }), [9, 10, 12.5]);
  assert.deepEqual(guessLoads({ name: "Back Squat", computed_targets: [81.3] }, 0, [], inc), [80, 82.5, 85]);
});
