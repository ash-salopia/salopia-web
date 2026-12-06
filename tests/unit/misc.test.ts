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

test("leaderboard age bands: a 15-year-old always has a band", async () => {
  const { leaderboardAgeBands, bandForAge } = await import("@/lib/leaderboards");
  // The built-in norms' ranges: 8-10, 11-12, 13-14, 15-16, 17-18, 19+.
  const bands = leaderboardAgeBands([
    { age_min: 8, age_max: 10 }, { age_min: 11, age_max: 12 }, { age_min: 13, age_max: 14 },
    { age_min: 15, age_max: 16 }, { age_min: 17, age_max: 18 }, { age_min: 19, age_max: null },
  ]);
  assert.deepEqual(bands.map((b) => b.label), ["8–10", "11–12", "13–14", "15", "16–17", "18+"]);
  for (let age = 8; age <= 30; age++) assert.ok(bandForAge(age, bands), `age ${age}`);
  // An org whose youth norms already reach 15 gets no extra band.
  assert.deepEqual(leaderboardAgeBands([{ age_min: 12, age_max: 15 }]).map((b) => b.label), ["12–15", "16–17", "18+"]);
});
