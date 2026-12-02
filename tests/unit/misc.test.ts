import { test } from "node:test";
import assert from "node:assert/strict";
import { estimateOneRM, percentForReps } from "@/lib/one-rm";
import { scoreCheckIn } from "@/lib/checkin";
import { searchAthleteHelp, ATHLETE_HELP } from "@/lib/athlete-help";

test("1RM estimates", () => {
  assert.equal(estimateOneRM(100, 1), 100);
  assert.equal(estimateOneRM(0, 5), null);
  assert.equal(estimateOneRM(100, 5, "epley"), 116.5);
  assert.ok(Math.abs(percentForReps(3) - 93.29) < 0.1);
  assert.equal(estimateOneRM(100, 12, "epley"), estimateOneRM(100, 10, "epley"), "reps capped at 10");
});

test("a great check-in gets no warnings, a bad one does", () => {
  const good = scoreCheckIn({ energy: 5, sleep: 5, soreness: 1, volume: 3 });
  assert.equal(good.suggestions.some((s) => s.type === "warn"), false);
  const bad = scoreCheckIn({ energy: 1, sleep: 1, soreness: 5, volume: 5 });
  assert.ok(bad.suggestions.length > 0);
});

test("athlete Help search", () => {
  assert.equal(searchAthleteHelp("").length, ATHLETE_HELP.length);
  assert.equal(searchAthleteHelp("home screen")[0]?.id, "home-screen");
  assert.ok(searchAthleteHelp("locked").some((h) => h.id === "checkin"));
  assert.equal(searchAthleteHelp("zzzz qqqq").length, 0);
});
