// Norm ratings on test reports are Squad and up (Ash, 5 Dec 2026); every
// plan keeps progress and the per-test explanations.
import { test } from "node:test";
import assert from "node:assert/strict";
import { planAllows } from "@/lib/billing/features";
import { buildTestReportView, progressCommentary } from "@/lib/data/testing";
import type { TestBenchmark, TestMetric, TestSession } from "@/types";

const cmj = { id: "m", name: "Countermovement Jump", unit: "cm", better_direction: "higher", screening_only: false, is_bilateral: false } as unknown as TestMetric;
const sprint = { ...cmj, id: "s", name: "10m Sprint", unit: "s", better_direction: "lower" } as TestMetric;
const session = (id: string, date: string, v: number) =>
  ({ id, date, bodyweight_kg: null, results: [{ test_metric_id: "m", value: v, side: null }] }) as unknown as TestSession;
const norm: TestBenchmark = {
  id: "b", test_metric_id: "m", benchmark_type: "elite_youth", sex: null, age_min: null, age_max: null,
  average_threshold: 30, good_threshold: 35, excellent_threshold: 40, elite_threshold: 45, created_at: "",
} as TestBenchmark;
const athlete = { sex: "male" as const, date_of_birth: "2012-01-01" };

test("norm ratings: Squad and up; Student and Coach don't; the beta keeps everything", () => {
  assert.equal(planAllows("student", "norms"), false);
  assert.equal(planAllows("coach", "norms"), false);
  for (const p of ["squad", "performance", "organisation", "network"]) assert.equal(planAllows(p, "norms"), true, p);
  assert.equal(planAllows(null, "norms"), true);
});

test("a report without norms has no ratings but keeps progress", () => {
  const sessions = [session("2", "2026-12-01", 42), session("1", "2026-10-01", 38)];
  const on = buildTestReportView(athlete, sessions, [cmj], { m: [norm] });
  assert.equal(on.ratedRows[0].eliteRag, "excellent");
  assert.ok(!on.normsLocked);
  const off = buildTestReportView(athlete, sessions, [cmj], { m: [norm] }, { kind: "previous" }, { norms: false });
  assert.equal(off.normsLocked, true);
  assert.equal(off.ratedRows[0].eliteRag, null);
  assert.equal(off.ratedRows[0].elite, null);
  assert.equal(off.ratedRows[0].latest, 42);
  assert.equal(off.ratedRows[0].prev, 38);
  assert.deepEqual(off.sources, []);
});

test("progress commentary reads the right way for jumps and sprints", () => {
  assert.match(progressCommentary(cmj, 42, null, null), /First recorded result/);
  assert.match(progressCommentary(cmj, 42, 38, "vs previous test"), /^Improved by 11% vs previous test - a clear improvement/);
  assert.match(progressCommentary(cmj, 38.4, 38, null), /^About the same \(\+1\.1%\)/);
  assert.match(progressCommentary(cmj, 35, 38, null), /^Dropped off by 7\.9%\. Worth looking at fatigue/);
  assert.match(progressCommentary(sprint, 1.9, 2.0, null), /^Improved by 5\.0%/, "a faster sprint is an improvement");
  assert.match(progressCommentary(sprint, 2.06, 2.0, null), /^Dropped off by 3\.0%\. This may simply be day-to-day variation/);
});
