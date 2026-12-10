import { test } from "node:test";
import assert from "node:assert/strict";
import {
  averageVelocity, velocityReductionPct, timeImprovementPct, findBaseline, baselineUpdates, attemptReduction,
  isNewPB, testTable, sprintDays, likelyTestDay, interpolateLoad, testPoints, zoneFor, progressionFlags, buildSprintReport, attemptFeedback,
  DEFAULT_SPRINT_SETTINGS, DEFAULT_SPRINT_ZONES, normaliseSprintSettings, nextAttemptNo,
  type SprintAttempt, type SprintPrescription,
} from "@/lib/sprint";

let n = 0;
function att(p: Partial<SprintAttempt>): SprintAttempt {
  n++;
  const kind = p.kind ?? "resisted";
  const sled = kind === "unresisted" ? 0 : p.sled_mass_kg ?? 15;
  const added = kind === "unresisted" ? 0 : p.added_kg ?? 0;
  return {
    id: `a${n}`, athlete_id: "ath", date: "2026-12-01", session_id: null, session_exercise_id: null,
    kind, context: "training", distance_m: 10, sled_mass_kg: sled, added_kg: added, total_kg: sled + added,
    time_s: 2, attempt_no: 1, competent: true, valid: true, verified: true, entered_by: "coach",
    coach_comment: "", protocol: "", baseline_time_s: null, baseline_date: null,
    created_at: `2026-12-01T10:00:${String(n % 60).padStart(2, "0")}Z`, ...p,
  } as SprintAttempt;
}

test("velocity, reduction and improvement formulas", () => {
  assert.equal(averageVelocity(10, 2), 5);
  assert.equal(averageVelocity(10, 0), null);
  // 100 × (1 − 2.0 / 2.5) = 20%
  assert.equal(velocityReductionPct(2.0, 2.5), 20);
  // same as 100 × (1 − v_res / v_unres): 100 × (1 − 4/5)
  assert.equal(velocityReductionPct(2.0, 2.5), Math.round(100 * (1 - 4 / 5) * 10) / 10);
  assert.equal(timeImprovementPct(2.5, 2.4), 4);
});

test("baseline: latest qualifying unresisted day within the window, fastest that day", () => {
  const list = [
    att({ kind: "unresisted", date: "2026-11-01", time_s: 1.9 }),
    att({ kind: "unresisted", date: "2026-11-20", time_s: 2.1 }),
    att({ kind: "unresisted", date: "2026-11-20", time_s: 2.05 }),
    att({ kind: "unresisted", date: "2026-11-25", time_s: 1.8, competent: false }),
    att({ kind: "unresisted", date: "2026-11-26", time_s: 1.8, distance_m: 20 }),
  ];
  assert.deepEqual(findBaseline(list, { date: "2026-12-01", distance_m: 10 }, 28), { time_s: 2.05, date: "2026-11-20", source: "sprint" });
  assert.equal(findBaseline(list, { date: "2027-01-30", distance_m: 10 }, 28), null);
  assert.equal(findBaseline(list, { date: "2026-10-30", distance_m: 10 }, 28), null); // never from the future
});

test("baseline updates only list resisted attempts whose baseline changed", () => {
  const u = att({ kind: "unresisted", date: "2026-12-01", time_s: 2 });
  const r = att({ date: "2026-12-01", time_s: 2.5 });
  const ok = att({ date: "2026-12-01", time_s: 2.6, baseline_time_s: 2, baseline_date: "2026-12-01", baseline_source: "sprint" });
  const ups = baselineUpdates([u, r, ok], 28);
  assert.deepEqual(ups, [{ id: r.id, baseline_time_s: 2, baseline_date: "2026-12-01", baseline_source: "sprint" }]);
  assert.equal(attemptReduction({ ...r, baseline_time_s: 2 }), 20);
  assert.equal(attemptReduction(r), null); // no baseline -> no reduction
});

test("PBs: valid + competent, beats every earlier comparable attempt; first at a load isn't a PB", () => {
  const a1 = att({ added_kg: 10, time_s: 2.6, created_at: "2026-12-01T10:00:01Z" });
  const a2 = att({ added_kg: 10, time_s: 2.5, created_at: "2026-12-01T10:00:02Z" });
  const a3 = att({ added_kg: 10, time_s: 2.4, competent: false, created_at: "2026-12-01T10:00:03Z" });
  const other = att({ added_kg: 5, time_s: 2.0, created_at: "2026-12-01T10:00:00Z" });
  const all = [a1, a2, a3, other];
  assert.equal(isNewPB(a1, all), false);
  assert.equal(isNewPB(a2, all), true);
  assert.equal(isNewPB(a3, all), false);
  // an assessment rep at the same total mass is comparable
  const lv = att({ kind: "lv_assessment", added_kg: 10, time_s: 2.45, created_at: "2026-12-01T10:00:04Z" });
  assert.equal(isNewPB(lv, [...all, lv]), true);
  assert.equal(nextAttemptNo([{ ...a1, attempt_no: 1 }, { ...a2, attempt_no: 2 }], "ath", "2026-12-01", a1), 3);
});

test("test table + interpolation stays inside the tested range", () => {
  const d = "2026-12-01";
  const list = [
    att({ kind: "unresisted", date: d, time_s: 2.0, context: "testing" }),
    att({ kind: "unresisted", date: d, time_s: 2.1, context: "testing" }),
    att({ date: d, added_kg: 0, time_s: 2.3, context: "testing" }),
    att({ date: d, added_kg: 5, time_s: 2.5, context: "testing" }),
    att({ date: d, added_kg: 5, time_s: 2.4, context: "testing", valid: false }),
    att({ date: d, added_kg: 15, time_s: 3.0, context: "testing" }),
  ];
  const rows = testTable(list, d, 28);
  assert.deepEqual(rows.map((r) => [r.total_kg, r.best.time_s, r.reductionPct]), [[0, 2.0, 0], [15, 2.3, 13], [20, 2.5, 20], [30, 3.0, 33.3]]);
  assert.equal(rows[2].velocity, 4);
  const est = interpolateLoad(testPoints(rows), 25);
  // between 20kg (20%) and 30kg (33.3%): 20 + (5/13.3)×10 ≈ 23.8 -> 24
  assert.equal(est?.total_kg, 24);
  assert.equal(interpolateLoad(testPoints(rows), 45), null); // beyond tested range
});

test("zones: inclusive upper bounds, last zone open", () => {
  assert.equal(zoneFor(10, DEFAULT_SPRINT_ZONES)?.label, "Very light resistance");
  assert.equal(zoneFor(10.1, DEFAULT_SPRINT_ZONES)?.label, "Light resistance");
  assert.equal(zoneFor(25, DEFAULT_SPRINT_ZONES)?.label, "Moderate resistance");
  assert.equal(zoneFor(65, DEFAULT_SPRINT_ZONES)?.label, "Very heavy resistance");
  assert.equal(zoneFor(null, DEFAULT_SPRINT_ZONES), null);
  assert.equal(normaliseSprintSettings({ empty_sled_kg: 12 }).empty_sled_kg, 12);
  assert.equal(normaliseSprintSettings(null).zones.length, 6);
});

test("progression flags: suggest increasing after repeated low reductions with a current baseline", () => {
  const presc: SprintPrescription = {
    id: "p", athlete_id: "ath", created_at: "2026-11-01T00:00:00Z", total_kg: 25, empty_sled_kg: 15, distance_m: 10,
    attempts: 4, target_time_s: null, zone_min_pct: 20, zone_max_pct: 30, decision: "initial", emphasis: "", notes: "",
  };
  const list = [
    att({ kind: "unresisted", date: "2026-11-28", time_s: 2.0 }),
    att({ kind: "unresisted", date: "2026-11-10", time_s: 2.0, context: "testing" }),
    ...["2026-11-20", "2026-11-24", "2026-11-28"].map((date) => att({ date, added_kg: 10, time_s: 2.3, baseline_time_s: 2.0, baseline_date: "2026-11-10" })),
  ];
  const flags = progressionFlags(list, presc, DEFAULT_SPRINT_SETTINGS, "2026-12-01");
  assert.deepEqual(flags.map((f) => f.kind), ["increase"]);
  const none = progressionFlags([], presc, DEFAULT_SPRINT_SETTINGS, "2026-12-01").map((f) => f.kind);
  assert.deepEqual(none, ["baseline", "retest"]);
  // A recent Testing result (e.g. "10m Sprint") is a baseline too.
  const withTesting = progressionFlags([], presc, DEFAULT_SPRINT_SETTINGS, "2026-12-01", { external: [{ date: "2026-11-25", distance_m: 10, time_s: 1.95 }] }).map((f) => f.kind);
  assert.deepEqual(withTesting, ["retest"]);
});

test("sprint days and a training day that looks like a sled test", () => {
  const day = (date: string, context: "training" | "testing") => [
    att({ kind: "unresisted", date, time_s: 1.9, context }),
    att({ date, added_kg: 0, time_s: 2.5, context }),
    att({ date, added_kg: 5, time_s: 2.7, context }),
  ];
  const training = day("2026-12-09", "training");
  const days = sprintDays([...day("2026-11-01", "testing"), ...training]);
  assert.deepEqual(days.map((d) => [d.date, d.isTest, d.loads]), [["2026-12-09", false, 2], ["2026-11-01", true, 2]]);
  assert.equal(likelyTestDay([...day("2026-11-01", "testing"), ...training]), "2026-12-09");
  // Older than the last formal test, or only one sled load: not suggested.
  assert.equal(likelyTestDay([...day("2026-11-01", "training"), ...day("2026-12-09", "testing")]), null);
  assert.equal(likelyTestDay([att({ date: "2026-12-09", added_kg: 0, time_s: 2.5 })]), null);
  const flag = progressionFlags(training, null, DEFAULT_SPRINT_SETTINGS, "2026-12-10").find((f) => f.kind === "retest");
  assert.equal(flag?.date, "2026-12-09");
});

test("feedback after an attempt and the report summary", () => {
  const prev = att({ date: "2026-11-24", added_kg: 10, time_s: 2.6, baseline_time_s: 2, created_at: "2026-11-24T10:00:00Z" });
  const now = att({ date: "2026-12-01", added_kg: 10, time_s: 2.5, baseline_time_s: 2, created_at: "2026-12-01T10:00:00Z" });
  const f = attemptFeedback(now, [prev, now], DEFAULT_SPRINT_SETTINGS);
  assert.equal(f.newPB, true);
  assert.equal(f.vsPreviousS, -0.1);
  assert.equal(f.reductionPct, 20);
  assert.equal(f.zone?.label, "Light resistance");

  const unverified = att({ date: "2026-12-02", added_kg: 10, time_s: 2.2, verified: false, entered_by: "athlete", created_at: "2026-12-02T10:00:00Z" });
  const rep = buildSprintReport([prev, now, unverified], [], "2026-11-01", "2026-12-31");
  assert.equal(rep?.rows.length, 1);
  assert.equal(rep?.rows[0].label, "25kg sled · 10m");
  assert.equal(rep?.rows[0].current.best.time_s, 2.5); // unverified attempt left out
  assert.equal(rep?.rows[0].improvementPct, 3.8);
  assert.deepEqual(rep?.pbs.map((p) => p.time_s), [2.5]);
});

test("Testing results count as a baseline; flying sprints don't", async () => {
  const { sprintDistanceFromName, findBaseline } = await import("@/lib/sprint");
  assert.equal(sprintDistanceFromName("10m Sprint"), 10);
  assert.equal(sprintDistanceFromName("20 m sprint"), 20);
  assert.equal(sprintDistanceFromName("Flying 10m Sprint"), null);
  assert.equal(sprintDistanceFromName("Countermovement Jump"), null);
  const ext = [{ date: "2026-11-25", distance_m: 10, time_s: 1.95 }, { date: "2026-11-25", distance_m: 20, time_s: 3.4 }];
  assert.deepEqual(findBaseline([], { date: "2026-12-01", distance_m: 10 }, 28, ext), { time_s: 1.95, date: "2026-11-25", source: "testing" });
  assert.equal(findBaseline([], { date: "2026-12-01", distance_m: 20 }, 28, ext)?.time_s, 3.4);
  // a more recent logged sprint wins over an older test
  const logged = att({ kind: "unresisted", date: "2026-11-30", time_s: 2.0 });
  assert.equal(findBaseline([logged], { date: "2026-12-01", distance_m: 10 }, 28, ext)?.source, "sprint");
});

test("split times share one attempt number; youth/adult guidelines", async () => {
  const { nextAttemptNo, guidelineFor, defaultZone, cautionPct, DEFAULT_SPRINT_SETTINGS: S } = await import("@/lib/sprint");
  const five = att({ distance_m: 5, added_kg: 10, attempt_no: 1 });
  const ten = att({ distance_m: 10, added_kg: 10, attempt_no: 1 });
  assert.equal(nextAttemptNo([five, ten], "ath", "2026-12-01", { kind: "resisted", total_kg: 25 }), 2);
  assert.equal(nextAttemptNo([five, ten], "ath", "2026-12-01", { kind: "resisted", total_kg: 30 }), 1);
  assert.equal(guidelineFor(null, "2012-05-01", S, "2026-12-01"), "youth");
  assert.equal(guidelineFor(null, "2000-05-01", S, "2026-12-01"), "adult");
  assert.equal(guidelineFor(null, null, S, "2026-12-01"), "youth"); // account default
  assert.equal(guidelineFor({ guideline: "adult" }, "2012-05-01", S, "2026-12-01"), "adult"); // coach's choice wins
  assert.deepEqual(defaultZone("youth", S), [10, 20]);
  assert.deepEqual(defaultZone("adult", S), [20, 30]);
  assert.equal(cautionPct("youth", S), 30);
  assert.equal(cautionPct("adult", S), null);
});

test("yards: stored in metres, shown in yards; labels always name the distance", async () => {
  const { fmtDist, fromUnit, toUnit, sprintDistanceFromName, conditionLabel, reductionLabel, averageVelocity, normaliseSprintSettings } = await import("@/lib/sprint");
  assert.equal(fromUnit(10, "yd"), 9.144);
  assert.equal(toUnit(9.144, "yd"), 10);
  assert.equal(fmtDist(9.144, "yd"), "10yd");
  assert.equal(fmtDist(30, "m"), "30m");
  assert.equal(sprintDistanceFromName("40yd Dash"), 36.576);
  assert.equal(sprintDistanceFromName("40 yard sprint"), 36.576);
  assert.equal(conditionLabel({ kind: "resisted", total_kg: 25, distance_m: 10 }), "25kg sled · 10m");
  assert.equal(conditionLabel({ kind: "unresisted", total_kg: 0, distance_m: 9.144 }, "yd"), "Unresisted · 10yd");
  assert.equal(reductionLabel(10), "10m Average Velocity Reduction");
  assert.equal(averageVelocity(9.144, 1.8), 5.08); // velocity always m/s
  const st = normaliseSprintSettings({ distance_unit: "yd", distances: [4.572, 9.144, 27.432], distance_m: 9.144 });
  assert.equal(st.distance_unit, "yd");
  assert.deepEqual(st.distances, [4.572, 9.144, 27.432]);
});

test("distances written on a programmed sprint", async () => {
  const { parseDistances, formatDistances } = await import("@/lib/sprint");
  assert.deepEqual(parseDistances("20m"), [20]);
  assert.deepEqual(parseDistances("5m, 10m, 20m"), [5, 10, 20]);
  assert.deepEqual(parseDistances("10 / 20"), [10, 20]);
  assert.deepEqual(parseDistances("40yd"), [36.576]);
  assert.deepEqual(parseDistances("10", "yd"), [9.144]);
  assert.deepEqual(parseDistances(""), []);
  assert.equal(formatDistances([20, 5, 10]), "5m, 10m, 20m");
});
