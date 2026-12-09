// Side Plank and Grip Strength recorded per side (0150).
import { test } from "node:test";
import assert from "node:assert/strict";
import { looksOneSided } from "@/lib/test-sides";
import { leaderboardMetricAllowed, buildLeaderboards, type LbAthlete } from "@/lib/leaderboards";
import { buildTestReportView, hasSideAsymmetry } from "@/lib/data/testing";
import type { TestMetric, TestSession } from "@/types";

test("one-sided test names are spotted", () => {
  for (const n of ["Single Leg CMJ", "Single-arm DB row", "SL Broad Jump", "Side Plank", "Grip Strength", "Copenhagen each side"]) assert.equal(looksOneSided(n), true, n);
  for (const n of ["Countermovement Jump", "10m Sprint", "Back Squat 1RM", "Bleep Test"]) assert.equal(looksOneSided(n), false, n);
});

test("leaderboards and goals keep Side Plank / Grip, still skip 505 and FMS", () => {
  assert.equal(leaderboardMetricAllowed({ name: "Side Plank", is_bilateral: true }), true);
  assert.equal(leaderboardMetricAllowed({ name: "Grip Strength", is_bilateral: true }), true);
  assert.equal(leaderboardMetricAllowed({ name: "505 Change of Direction", is_bilateral: true }), false);
  assert.equal(leaderboardMetricAllowed({ name: "FMS Hurdle Step", is_bilateral: true }), false);
  assert.equal(leaderboardMetricAllowed({ name: "10m Sprint", is_bilateral: false }), true);
});

// Minimal stand-in for a Supabase client: every chain resolves to the table's rows.
function fakeDb(tables: Record<string, unknown[]>) {
  return {
    from(table: string) {
      const q: Record<string, unknown> = {};
      for (const m of ["select", "eq", "not", "in", "gte", "lte", "order", "limit", "range"]) q[m] = () => q;
      q.then = (res: (v: { data: unknown[] }) => unknown) => res({ data: tables[table] ?? [] });
      return q;
    },
  };
}

test("leaderboard ranks Side Plank on each athlete's better side; 505 stays off", async () => {
  const athletes: LbAthlete[] = [
    { id: "a", name: "Jake Morrison", sex: "male", age: 20, bodyweightKg: 80, hideFromFeed: false, firstNameOnly: false },
    { id: "b", name: "Tom Reid", sex: "male", age: 21, bodyweightKg: 82, hideFromFeed: false, firstNameOnly: false },
  ];
  const plank = { name: "Side Plank", unit: "s", better_direction: "higher", is_bilateral: true };
  const cod = { name: "505 Change of Direction", unit: "s", better_direction: "lower", is_bilateral: true };
  const db = fakeDb({
    personal_bests: [],
    test_sessions: [{ id: "s1", athlete_id: "a" }, { id: "s2", athlete_id: "b" }],
    test_results: [
      { value: 80, side: "left", test_metric_id: "plank", test_session_id: "s1", test_metrics: plank },
      { value: 95, side: "right", test_metric_id: "plank", test_session_id: "s1", test_metrics: plank },
      { value: 88, side: null, test_metric_id: "plank", test_session_id: "s2", test_metrics: plank }, // saved before 0150
      { value: 2.3, side: "left", test_metric_id: "cod", test_session_id: "s1", test_metrics: cod },
    ],
    test_benchmarks: [],
  });
  const { boards } = await buildLeaderboards(db, { strengthExercises: [] }, athletes);
  assert.deepEqual(boards.map((b) => b.title), ["Side Plank"]);
  const ranked = boards[0].entries.sort((x, y) => x.rank - y.rank).map((e) => [e.firstName, e.value]);
  assert.deepEqual(ranked, [["Jake", 95], ["Tom", 88]]);
});

test("report rates each side of Side Plank separately, adds the left/right check, and keeps old no-side results", () => {
  const plank = { id: "p", name: "Side Plank", unit: "s", better_direction: "higher", screening_only: false, is_bilateral: true } as unknown as TestMetric;
  assert.equal(hasSideAsymmetry(plank), true);
  const s = (id: string, date: string, results: { side: string | null; value: number }[]) =>
    ({ id, date, bodyweight_kg: null, results: results.map((r, i) => ({ test_metric_id: "p", trial_number: i + 1, ...r })) }) as unknown as TestSession;
  const view = buildTestReportView(
    { sex: "male", date_of_birth: "2006-01-01" },
    [s("new", "2026-12-01", [{ side: "left", value: 70 }, { side: "right", value: 90 }]), s("old", "2026-09-01", [{ side: null, value: 80 }])],
    [plank],
    {},
  );
  const rows = view.ratedRows.filter((r) => r.metric.id === "p");
  assert.deepEqual(rows.map((r) => [r.label, r.latest, r.prev]), [["Side Plank - Left", 70, 80], ["Side Plank - Right", 90, 80]]);
  assert.notEqual(rows[0].key, rows[1].key);
  const asym = view.asymmetryRows.find((r) => r.metric.id === "p")!;
  assert.deepEqual([asym.left, asym.right], [70, 90]);
  assert.equal(asym.status, "concern"); // 22% difference
});

test("a session saved before the split keeps one Side Plank row", () => {
  const plank = { id: "p", name: "Side Plank", unit: "s", better_direction: "higher", screening_only: false, is_bilateral: true } as unknown as TestMetric;
  const view = buildTestReportView(
    { sex: "female", date_of_birth: "2010-01-01" },
    [{ id: "old", date: "2026-09-01", bodyweight_kg: null, results: [{ test_metric_id: "p", trial_number: 1, side: null, value: 75 }] } as unknown as TestSession],
    [plank],
    {},
  );
  assert.deepEqual(view.ratedRows.map((r) => [r.label, r.latest]), [["Side Plank", 75]]);
  assert.equal(view.asymmetryRows.length, 0);
});
