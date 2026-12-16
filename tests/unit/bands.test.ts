import { test } from "node:test";
import assert from "node:assert/strict";
import { isBandExercise, isMiniBandExercise, DEFAULT_BANDS } from "@/lib/bands";

const band = (name: string, target_load = "") => isBandExercise({ name, target_load }, DEFAULT_BANDS);

test("mini band work isn't tracked by band", () => {
  for (const n of ["Mini Band Lateral Walk", "Lateral Walk", "Monster Walk", "Crab Walk", "Banded Lateral Walk", "Clamshell", "Banded Clam Shells", "Fire Hydrant", "Glute Band Squat", "Loop Band Glute Bridge", "Mini-band Squat Walk"]) {
    assert.equal(isMiniBandExercise(n), true, n);
    assert.equal(band(n), false, n);
    assert.equal(band(n, "Red band"), false, `${n} with a band load`);
  }
});

test("other band work still logs by band; walks and lifts aren't mini band", () => {
  assert.equal(band("Band Pull-Apart"), true);
  assert.equal(band("Band Assisted Pull-up"), true);
  assert.equal(band("Face Pull", "Green band"), true);
  for (const n of ["Walking Lunge", "Farmers Walk", "Suitcase Walk", "Banded Hip Thrust", "Back Squat", "Band Pull-Apart"]) {
    assert.equal(isMiniBandExercise(n), false, n);
  }
});
