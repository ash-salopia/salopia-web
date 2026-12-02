// Norm matching and the 5-tier rating (lib/data/testing.ts) - the testing
// system is VIS BUILD's differentiator, so these pin its behaviour down.
import { test } from "node:test";
import assert from "node:assert/strict";
import { matchBenchmark, ragStatus, ageInYears, asymmetryIndex } from "@/lib/data/testing";
import type { TestBenchmark, TestMetric } from "@/types";

const bm = (o: Partial<TestBenchmark>): TestBenchmark => ({
  id: Math.random().toString(36), test_metric_id: "m", benchmark_type: "elite_youth", sex: null, age_min: null, age_max: null,
  average_threshold: 0, good_threshold: 0, excellent_threshold: 0, elite_threshold: null, created_at: "", ...o,
});
const metric = (better: "higher" | "lower") => ({ better_direction: better } as TestMetric);

test("the most specific norm wins (sex + age over age only over everyone)", () => {
  const all = bm({});
  const age = bm({ age_min: 12, age_max: 13 });
  const sexAge = bm({ sex: "female", age_min: 12, age_max: 13 });
  const list = [all, age, sexAge];
  assert.equal(matchBenchmark(list, "elite_youth", "female", 13), sexAge);
  assert.equal(matchBenchmark(list, "elite_youth", "male", 13), age);
  assert.equal(matchBenchmark(list, "elite_youth", null, null), all, "missing sex/age falls back to everyone");
  assert.equal(matchBenchmark(list, "elite_youth", "female", 16), all);
  assert.equal(matchBenchmark(list, "general_population", "female", 13), null);
});

test("ratings for higher-is-better (jump) and lower-is-better (sprint)", () => {
  const jump = bm({ average_threshold: 30, good_threshold: 35, excellent_threshold: 40, elite_threshold: 45 });
  assert.equal(ragStatus(46, metric("higher"), jump), "elite");
  assert.equal(ragStatus(40, metric("higher"), jump), "excellent");
  assert.equal(ragStatus(36, metric("higher"), jump), "good");
  assert.equal(ragStatus(30, metric("higher"), jump), "average");
  assert.equal(ragStatus(29.9, metric("higher"), jump), "needs_work");

  const sprint = bm({ average_threshold: 2.1, good_threshold: 2.0, excellent_threshold: 1.9, elite_threshold: null });
  assert.equal(ragStatus(1.85, metric("lower"), sprint), "excellent", "no elite tier without an elite threshold");
  assert.equal(ragStatus(2.05, metric("lower"), sprint), "average");
  assert.equal(ragStatus(2.2, metric("lower"), sprint), "needs_work");
});

test("age is counted on the test date, birthday-aware", () => {
  assert.equal(ageInYears("2012-06-15", "2026-06-14"), 13);
  assert.equal(ageInYears("2012-06-15", "2026-06-15"), 14);
  assert.equal(ageInYears(null, "2026-06-15"), null);
});

test("asymmetry is symmetric in left/right", () => {
  assert.equal(asymmetryIndex(100, 90).pct, asymmetryIndex(90, 100).pct);
});
