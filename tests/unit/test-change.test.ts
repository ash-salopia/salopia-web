import { test } from "node:test";
import assert from "node:assert/strict";
import { testChange, pctText, deltaText, changeColour, typicalVariationPct, CHANGE_COLOUR } from "@/lib/test-change";

const cmj = { name: "Countermovement Jump", unit: "cm", better_direction: "higher" as const };
const sprint = { name: "10m Sprint", unit: "s", better_direction: "lower" as const };
const plank = { name: "Side Plank", unit: "s", better_direction: "higher" as const };
const fms = { name: "FMS Deep Squat", unit: "", better_direction: "higher" as const };

test("% change alongside the raw change", () => {
  const c = testChange(cmj, 41.8, 39.4)!;
  assert.equal(deltaText(c), "▲2.40");
  assert.equal(pctText(cmj, c), "+6.1%");
  assert.equal(changeColour(c), CHANGE_COLOUR.better);
  const d = testChange(cmj, 35, 38)!;
  assert.equal(deltaText(d), "▼3.00");
  assert.equal(pctText(cmj, d), "-7.9%");
  assert.equal(changeColour(d), CHANGE_COLOUR.worse);
  assert.equal(deltaText(d, false), "-3.00", "PDF has no arrows");
});

test("a faster sprint reads as faster, never as a minus", () => {
  const c = testChange(sprint, 1.80, 1.85)!;
  assert.equal(c.improved, true);
  assert.equal(deltaText(c), "▲0.05");
  assert.equal(pctText(sprint, c), "2.7% faster");
  assert.equal(changeColour(c), CHANGE_COLOUR.better);
  assert.equal(pctText(sprint, testChange(sprint, 1.90, 1.85)!), "2.7% slower");
});

test("changes inside a test's normal day-to-day variation are grey", () => {
  assert.equal(typicalVariationPct(sprint), 2);
  assert.equal(typicalVariationPct(cmj), 4);
  assert.equal(typicalVariationPct(plank), 10);
  // +2.5% CMJ is noise (±4%); 2.7% faster on a 10m sprint is real (±2%)
  const small = testChange(cmj, 41, 40)!;
  assert.equal(small.withinNoise, true);
  assert.equal(changeColour(small), CHANGE_COLOUR.neutral);
  assert.equal(testChange(sprint, 1.80, 1.85)!.withinNoise, false);
  // 8% on a plank hold is still noise
  assert.equal(testChange(plank, 54, 50)!.withinNoise, true);
});

test("no % where it means nothing", () => {
  assert.equal(testChange(cmj, 40, null), null);
  assert.equal(testChange(fms, 3, 2)!.pct, null, "FMS 0-3 scores");
  assert.equal(testChange(cmj, 5, 0)!.pct, null, "from zero");
  const same = testChange(cmj, 40, 40)!;
  assert.equal(deltaText(same), "0");
  assert.equal(same.improved, null);
});
