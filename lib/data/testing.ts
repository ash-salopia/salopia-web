import { typicalVariationPct } from "@/lib/test-change";
import { createClient } from "@/lib/supabase-browser";
import type {
  TestBattery, TestMetric, TestBenchmark, TestSession, TestResult, RagStatus, GroupTestSession,
} from "@/types";

async function myOrganisationId(): Promise<string> {
  const supabase = createClient();
  const { data: { user } } = await supabase.auth.getUser();
  const { data: coach, error } = await supabase
    .from("coaches").select("organisation_id").eq("id", user?.id).single();
  if (error) throw error;
  return coach.organisation_id;
}

// ── Batteries ─────────────────────────────────────────────────────────────────

export async function listTestBatteries(): Promise<TestBattery[]> {
  const supabase = createClient();
  const { data, error } = await supabase
    .from("test_batteries")
    .select("*, test_battery_metrics(sort_order, test_metric_id, test_metrics(*))")
    .order("name");
  if (error) throw error;
  return (data ?? []).map((b: any) => ({
    ...b,
    metrics: (b.test_battery_metrics ?? [])
      .sort((a: any, c: any) => a.sort_order - c.sort_order)
      .map((bm: any) => bm.test_metrics)
      .filter(Boolean),
  }));
}

export async function createTestBattery(name: string, description = ""): Promise<TestBattery> {
  const supabase = createClient();
  const { data: { user } } = await supabase.auth.getUser();
  const { data: coach } = await supabase.from("coaches").select("organisation_id").eq("id", user?.id).single();
  const { data, error } = await supabase
    .from("test_batteries")
    .insert({ organisation_id: coach?.organisation_id, name, description })
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function updateTestBattery(id: string, patch: { name?: string; description?: string }): Promise<void> {
  const supabase = createClient();
  const { error } = await supabase.from("test_batteries").update(patch).eq("id", id);
  if (error) throw error;
}

export async function deleteTestBattery(id: string): Promise<void> {
  const supabase = createClient();
  const { error } = await supabase.from("test_batteries").delete().eq("id", id);
  if (error) throw error;
}

export async function setBatteryMetrics(batteryId: string, metricIds: string[]): Promise<void> {
  const supabase = createClient();
  await supabase.from("test_battery_metrics").delete().eq("test_battery_id", batteryId);
  if (metricIds.length === 0) return;
  const rows = metricIds.map((test_metric_id, i) => ({ test_battery_id: batteryId, test_metric_id, sort_order: i }));
  const { error } = await supabase.from("test_battery_metrics").insert(rows);
  if (error) throw error;
}

// ── Metrics ───────────────────────────────────────────────────────────────────

export async function listTestMetrics(): Promise<TestMetric[]> {
  const supabase = createClient();
  const { data, error } = await supabase.from("test_metrics").select("*").order("name");
  if (error) throw error;
  return data ?? [];
}

export async function createTestMetric(metric: {
  name: string; unit: string; better_direction: "higher" | "lower";
  requires_bodyweight?: boolean; is_bilateral?: boolean; screening_only?: boolean;
  what_it_measures?: string; why_it_matters?: string;
  commentary_excellent?: string; commentary_good?: string;
  commentary_average?: string; commentary_needs_work?: string;
  notes?: string;
}): Promise<TestMetric> {
  const supabase = createClient();
  const { data: { user } } = await supabase.auth.getUser();
  const { data: coach } = await supabase.from("coaches").select("organisation_id").eq("id", user?.id).single();
  const { data, error } = await supabase
    .from("test_metrics")
    .insert({ organisation_id: coach?.organisation_id, ...metric })
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function updateTestMetric(id: string, patch: Partial<TestMetric>): Promise<void> {
  const supabase = createClient();
  const { error } = await supabase.from("test_metrics").update(patch).eq("id", id);
  if (error) throw error;
}

export async function deleteTestMetric(id: string): Promise<void> {
  const supabase = createClient();
  const { error } = await supabase.from("test_metrics").delete().eq("id", id);
  if (error) throw error;
}

// ── Benchmarks ────────────────────────────────────────────────────────────────

export async function listBenchmarksForMetric(metricId: string): Promise<TestBenchmark[]> {
  const supabase = createClient();
  const { data, error } = await supabase
    .from("test_benchmarks")
    .select("*")
    .eq("test_metric_id", metricId);
  if (error) throw error;
  return data ?? [];
}

export async function upsertBenchmark(benchmark: {
  id?: string; test_metric_id: string; benchmark_type: "elite_youth" | "general_population";
  sex: "male" | "female" | null; age_min: number | null; age_max: number | null;
  average_threshold: number; good_threshold: number; excellent_threshold: number;
  elite_threshold?: number | null; // 0130 - optional fifth tier
}): Promise<void> {
  const supabase = createClient();
  if (benchmark.id) {
    const { error } = await supabase.from("test_benchmarks").update(benchmark).eq("id", benchmark.id);
    if (error) throw error;
  } else {
    const { error } = await supabase.from("test_benchmarks").insert(benchmark);
    if (error) throw error;
  }
}

export async function deleteBenchmark(id: string): Promise<void> {
  const supabase = createClient();
  const { error } = await supabase.from("test_benchmarks").delete().eq("id", id);
  if (error) throw error;
}

// ── Test sessions + results ──────────────────────────────────────────────────

export async function listTestSessions(athleteId: string): Promise<TestSession[]> {
  const supabase = createClient();
  const { data, error } = await supabase
    .from("test_sessions")
    .select("*, results:test_results(*)")
    .eq("athlete_id", athleteId)
    .order("date", { ascending: false })
    // Two tests on the same day: the one entered last counts as the latest.
    .order("created_at", { ascending: false });
  if (error) throw error;
  return data ?? [];
}

// The most recent recorded best value per metric for one athlete — walks
// test sessions newest-first and takes the first session that has a trial
// for each metric. Powers the "set a goal off this test result" pickers
// (coach GoalsManager, athlete goals page). `bestTrialAnySide` applies the
// metric's better_direction, so this is the same number a report shows.
export async function latestTestValues(
  athleteId: string,
): Promise<Record<string, { value: number; date: string }>> {
  const [sessions, metrics] = await Promise.all([listTestSessions(athleteId), listTestMetrics()]);
  const out: Record<string, { value: number; date: string }> = {};
  for (const sess of sessions) {
    for (const metric of metrics) {
      if (out[metric.id]) continue;
      const v = bestTrialAnySide(sess.results ?? [], metric);
      if (v != null) out[metric.id] = { value: v, date: sess.date };
    }
  }
  return out;
}

export async function createTestSession(params: {
  athleteId: string; testBatteryId: string | null; date: string;
  bodyweightKg: number | null; ageYears?: number | null; notes?: string;
}): Promise<TestSession> {
  const supabase = createClient();
  const { data, error } = await supabase
    .from("test_sessions")
    .insert({
      athlete_id: params.athleteId,
      test_battery_id: params.testBatteryId,
      date: params.date,
      bodyweight_kg: params.bodyweightKg,
      age_years: params.ageYears ?? null,
      notes: params.notes ?? "",
    })
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function updateTestSession(id: string, params: {
  testBatteryId: string | null; date: string;
  bodyweightKg: number | null; ageYears?: number | null; notes?: string;
}): Promise<void> {
  const supabase = createClient();
  const { error } = await supabase
    .from("test_sessions")
    .update({
      test_battery_id: params.testBatteryId,
      date: params.date,
      bodyweight_kg: params.bodyweightKg,
      age_years: params.ageYears ?? null,
      notes: params.notes ?? "",
    })
    .eq("id", id);
  if (error) throw error;
}

export async function deleteTestSession(id: string): Promise<void> {
  const supabase = createClient();
  const { error } = await supabase.from("test_sessions").delete().eq("id", id);
  if (error) throw error;
}

// Bulk-save trial results for one metric within a session — replaces any
// existing trials for that metric+side combo so re-saving from the logging
// UI is idempotent rather than appending duplicates.
export async function saveTrials(params: {
  testSessionId: string; testMetricId: string; side: "left" | "right" | null;
  values: number[]; // one row per trial, in trial order
}): Promise<void> {
  const supabase = createClient();
  let del = supabase
    .from("test_results")
    .delete()
    .eq("test_session_id", params.testSessionId)
    .eq("test_metric_id", params.testMetricId);
  del = params.side ? del.eq("side", params.side) : del.is("side", null);
  const { error: delErr } = await del;
  if (delErr) throw delErr;

  const rows = params.values
    .map((value, i) => ({ value, trial_number: i + 1 }))
    .filter((r) => !isNaN(r.value) && r.value !== null);
  if (rows.length === 0) return;

  const { error } = await supabase.from("test_results").insert(
    rows.map((r) => ({
      test_session_id: params.testSessionId,
      test_metric_id: params.testMetricId,
      side: params.side,
      trial_number: r.trial_number,
      value: r.value,
    }))
  );
  if (error) throw error;
}

// Targeted bodyweight update — the general updateTestSession above also
// needs battery/date/notes, which the group grid doesn't have to hand.
export async function setTestSessionBodyweight(testSessionId: string, kg: number | null): Promise<void> {
  const supabase = createClient();
  const { error } = await supabase
    .from("test_sessions")
    .update({ bodyweight_kg: kg })
    .eq("id", testSessionId);
  if (error) throw error;
}

// ── Group test sessions (0080) ───────────────────────────────────────────────
// A thin named parent over per-athlete test_sessions. See the migration
// for why this doesn't touch test_results at all.

export interface GroupTestSessionSummary extends GroupTestSession {
  battery_name: string | null;
  athlete_count: number;
  filled_count: number; // # of (athlete, metric+side) cells with at least one trial
}

export async function listGroupTestSessions(): Promise<GroupTestSessionSummary[]> {
  const supabase = createClient();
  const { data, error } = await supabase
    .from("group_test_sessions")
    .select("*, test_batteries(name), test_sessions(id, results:test_results(test_metric_id, side))")
    .order("date", { ascending: false })
    .order("created_at", { ascending: false });
  if (error) throw error;
  return (data ?? []).map((g: any) => {
    const sessions = g.test_sessions ?? [];
    let filled = 0;
    for (const s of sessions) {
      const seen = new Set<string>();
      for (const r of s.results ?? []) seen.add(`${r.test_metric_id}:${r.side ?? ""}`);
      filled += seen.size;
    }
    return {
      id: g.id,
      organisation_id: g.organisation_id,
      name: g.name,
      test_battery_id: g.test_battery_id,
      date: g.date,
      created_at: g.created_at,
      battery_name: g.test_batteries?.name ?? null,
      athlete_count: sessions.length,
      filled_count: filled,
    };
  });
}

export interface GroupTestAthlete {
  id: string;
  name: string;
  sex: "male" | "female" | null;
  date_of_birth: string | null;
  bodyweight_kg: number | null;
  group: string;
}

export interface GroupTestSessionDetail {
  groupSession: GroupTestSession;
  battery: TestBattery | null;
  sessions: TestSession[];   // one per athlete, with results
  athletes: GroupTestAthlete[];
}

export async function getGroupTestSession(id: string): Promise<GroupTestSessionDetail> {
  const supabase = createClient();

  const { data: g, error: gErr } = await supabase
    .from("group_test_sessions").select("*").eq("id", id).single();
  if (gErr) throw gErr;

  let battery: TestBattery | null = null;
  if (g.test_battery_id) {
    const { data: b } = await supabase
      .from("test_batteries")
      .select("*, test_battery_metrics(sort_order, test_metric_id, test_metrics(*))")
      .eq("id", g.test_battery_id)
      .maybeSingle();
    if (b) {
      battery = {
        ...b,
        metrics: (b.test_battery_metrics ?? [])
          .sort((a: any, c: any) => a.sort_order - c.sort_order)
          .map((bm: any) => bm.test_metrics)
          .filter(Boolean),
      } as TestBattery;
    }
  }

  const { data: sessions, error: sErr } = await supabase
    .from("test_sessions")
    .select("*, results:test_results(*), athletes(id, name, sex, date_of_birth, bodyweight_kg, \"group\")")
    .eq("group_test_session_id", id);
  if (sErr) throw sErr;

  const rows = (sessions ?? []) as any[];
  const athletes: GroupTestAthlete[] = rows
    .map((s) => s.athletes)
    .filter(Boolean)
    .map((a: any) => ({
      id: a.id, name: a.name, sex: a.sex, date_of_birth: a.date_of_birth,
      bodyweight_kg: a.bodyweight_kg, group: a.group ?? "",
    }))
    .sort((a, b) => a.name.localeCompare(b.name));

  const cleanSessions: TestSession[] = rows
    .map(({ athletes: _a, ...s }) => s as TestSession)
    .sort((a, b) => {
      const na = athletes.find((x) => x.id === a.athlete_id)?.name ?? "";
      const nb = athletes.find((x) => x.id === b.athlete_id)?.name ?? "";
      return na.localeCompare(nb);
    });

  return { groupSession: g as GroupTestSession, battery, sessions: cleanSessions, athletes };
}

// Inserts the wrapper + one test_sessions row per athlete (result-less
// is a valid state — same as a "Log Session" with nothing filled in).
export async function createGroupTestSession(params: {
  name: string;
  testBatteryId: string | null;
  date: string;
  athletes: { id: string; bodyweightKg: number | null }[];
}): Promise<string> {
  const supabase = createClient();
  const organisation_id = await myOrganisationId();

  const { data: g, error } = await supabase
    .from("group_test_sessions")
    .insert({ organisation_id, name: params.name, test_battery_id: params.testBatteryId, date: params.date })
    .select()
    .single();
  if (error) throw error;

  if (params.athletes.length) {
    const { error: sErr } = await supabase.from("test_sessions").insert(
      params.athletes.map((a) => ({
        athlete_id: a.id,
        test_battery_id: params.testBatteryId,
        date: params.date,
        bodyweight_kg: a.bodyweightKg,
        notes: "",
        group_test_session_id: g.id,
      }))
    );
    if (sErr) throw sErr;
  }
  return g.id;
}

export async function addAthletesToGroupTestSession(
  id: string,
  athletes: { id: string; bodyweightKg: number | null }[]
): Promise<void> {
  if (!athletes.length) return;
  const supabase = createClient();
  const { data: g, error: gErr } = await supabase
    .from("group_test_sessions").select("test_battery_id, date").eq("id", id).single();
  if (gErr) throw gErr;
  const { error } = await supabase.from("test_sessions").insert(
    athletes.map((a) => ({
      athlete_id: a.id,
      test_battery_id: g.test_battery_id,
      date: g.date,
      bodyweight_kg: a.bodyweightKg,
      notes: "",
      group_test_session_id: id,
    }))
  );
  if (error) throw error;
}

// Removes one athlete from the group session — deletes their
// test_sessions row (test_results cascade). Only ever called on a
// group-created session.
export async function removeGroupTestAthlete(testSessionId: string): Promise<void> {
  const supabase = createClient();
  const { error } = await supabase.from("test_sessions").delete().eq("id", testSessionId);
  if (error) throw error;
}

export async function updateGroupTestSession(
  id: string,
  patch: { name?: string; date?: string }
): Promise<void> {
  const supabase = createClient();
  const { error } = await supabase.from("group_test_sessions").update(patch).eq("id", id);
  if (error) throw error;
  // Keep the child sessions' date in step with the parent.
  if (patch.date) {
    const { error: sErr } = await supabase
      .from("test_sessions").update({ date: patch.date }).eq("group_test_session_id", id);
    if (sErr) throw sErr;
  }
}

// Deletes the wrapper only. Child test_sessions survive (FK is
// ON DELETE SET NULL) as ordinary individual sessions.
export async function deleteGroupTestSession(id: string): Promise<void> {
  const supabase = createClient();
  const { error } = await supabase.from("group_test_sessions").delete().eq("id", id);
  if (error) throw error;
}

// ── Scoring helpers ───────────────────────────────────────────────────────────

// Best trial from a set of results for one metric (+ optional side),
// using the metric's better_direction — not an average, matching the
// original tool's approach.
// Report display grouping. test_metrics has no category column, so this
// is a display-only heuristic on the metric name -- the same approach
// TestReportModal already uses to split IMTP abs/relative. Falls back to
// "Other" (sorted last) for custom coach-created metrics that don't match
// any keyword, so nothing silently disappears from the report.
const METRIC_GROUP_ORDER = ["Jumps & RSI", "Sprint & Agility", "Strength", "Core", "Fitness & Conditioning", "Other"] as const;
export type MetricGroup = (typeof METRIC_GROUP_ORDER)[number];

export function metricGroup(name: string): MetricGroup {
  const key = name.toLowerCase();
  if (key.includes("jump") || key.includes("cmj") || key.includes("reactive strength") || key.includes("rsi")) return "Jumps & RSI";
  if (key.includes("sprint") || key.includes("agility") || key.includes("change of direction") || key.includes("505")) return "Sprint & Agility";
  if (key.includes("imtp") || key.includes("force") || key.includes("grip") || key.includes("dsi") || key.includes("dynamic strength")) return "Strength";
  if (key.includes("plank") || key.includes("hold") || key.includes("core")) return "Core";
  if (
    key.includes("ftp") || key.includes("cooper") || key.includes("yo-yo") || key.includes("yoyo") ||
    key.includes("beep test") || key.includes("bleep test") || key.includes("vo2") || key.includes("vo₂") ||
    key.includes("aerobic") || key.includes("endurance") || key.includes("cardio") || key.includes("conditioning") ||
    key.includes("mile") || key.includes("time trial") || key.includes("timed run")
  ) return "Fitness & Conditioning";
  return "Other";
}

export function sortByMetricGroup<T>(items: T[], getName: (item: T) => string): T[] {
  return [...items].sort((a, b) => {
    const groupDiff = METRIC_GROUP_ORDER.indexOf(metricGroup(getName(a))) - METRIC_GROUP_ORDER.indexOf(metricGroup(getName(b)));
    return groupDiff !== 0 ? groupDiff : getName(a).localeCompare(getName(b));
  });
}

export function bestTrial(
  results: TestResult[],
  metric: TestMetric,
  side: "left" | "right" | null = null
): number | null {
  const matching = results.filter((r) => r.test_metric_id === metric.id && (r.side ?? null) === side);
  if (matching.length === 0) return null;
  const values = matching.map((r) => r.value);
  return metric.better_direction === "lower" ? Math.min(...values) : Math.max(...values);
}

// For the rated-metrics table: most metrics only ever have side=null
// trials, so this is equivalent to bestTrial(..., null) for them. The
// one exception is a metric that is both bilateral AND rated (currently
// only "505 Change of Direction") -- its trials are saved under
// side="left"/"right" (see the testing entry page), never null, so a
// side-agnostic lookup is required or its rated score is silently empty.
export function bestTrialAnySide(results: TestResult[], metric: TestMetric): number | null {
  const matching = results.filter((r) => r.test_metric_id === metric.id);
  if (matching.length === 0) return null;
  const values = matching.map((r) => r.value);
  return metric.better_direction === "lower" ? Math.min(...values) : Math.max(...values);
}

// IMTP is logged as absolute peak force in kg. With a bodyweight on the
// session, relative force is kg x g / bodyweight (N/kg). Reports show
// both rows: the kg result, and N/kg worked out from it - or, if no kg
// was logged, an N/kg value the coach entered directly.
export const GRAVITY = 9.81;
const isImtpKg = (m: TestMetric) => m.name.toLowerCase().includes("imtp") && m.unit.toLowerCase() === "kg";
const isImtpRel = (m: TestMetric) => m.name.toLowerCase().includes("imtp") && m.unit.toLowerCase() === "n/kg";

export function imtpRelative(kg: number | null, bodyweightKg: number | null): number | null {
  if (kg === null || !bodyweightKg || bodyweightKg <= 0) return null;
  return Math.round((kg * GRAVITY / bodyweightKg) * 10) / 10;
}

// DSI (Dynamic Strength Index, 0130) = CMJ peak propulsive force / IMTP
// peak force, both in kg from the force plate, so bodyweight cancels out.
// Zoned rather than rated - there's no published normative database.
// Zones: Suchomel et al. (2015); Balsalobre-Fernandez et al. (2019).
export const isSingleLeg = (m: TestMetric) => /single[\s-]*leg|\bsl\b/i.test(m.name);
// Left/right tests that get the left-vs-right difference check on the
// report: single-leg and single-arm tests, Side Plank and Grip (0150).
// 505 and the FMS sided tests keep their own handling.
export const hasSideAsymmetry = (m: TestMetric) =>
  m.is_bilateral && (isSingleLeg(m) || /single[\s-]*arm|side\s*plank|grip/i.test(m.name));
export const isDsi = (m: TestMetric) => /\bdsi\b|dynamic strength index/i.test(m.name);
export const isCmjForce = (m: TestMetric) =>
  /\bcmj\b|countermovement/i.test(m.name) && /force/i.test(m.name) && m.unit.toLowerCase() === "kg";

export function dsiRatio(cmjForceKg: number | null, imtpKg: number | null): number | null {
  if (cmjForceKg === null || imtpKg === null || imtpKg <= 0) return null;
  return Math.round((cmjForceKg / imtpKg) * 100) / 100;
}

export interface DsiZone {
  label: "Strength Focus" | "Balanced" | "Power Focus";
  colour: string;
  commentary: string;
}

export function dsiZone(dsi: number): DsiZone {
  if (dsi < 0.6) return {
    label: "Strength Focus", colour: "#DC2626",
    commentary: "Maximum strength is the limiter - the strength base is well ahead of what the athlete can express in the jump. Prioritise maximum strength work, then convert it with power training.",
  };
  if (dsi <= 0.8) return {
    label: "Balanced", colour: "#16A34A",
    commentary: "Strength and power are developing in proportion. Continue the current balance of strength and power work.",
  };
  return {
    label: "Power Focus", colour: "#2563EB",
    commentary: "Dynamic output is near or beyond what the strength base predicts. Power and plyometric work have done their job - building maximum strength will raise the ceiling for further power gains.",
  };
}

// A session's best value for a metric, deriving IMTP N/kg from the kg
// trials + bodyweight, and DSI from CMJ peak force + IMTP kg, when
// they're there (see above). Otherwise whatever the coach entered.
export function sessionMetricValue(session: TestSession, metric: TestMetric, metrics: TestMetric[]): number | null {
  const results = session.results ?? [];
  const derived = derivedMetricValue(metric, metrics, (m) => bestTrialAnySide(results, m), session.bodyweight_kg);
  return derived ?? bestTrialAnySide(results, metric);
}

/** Whether a metric is worked out from others (IMTP N/kg, DSI). */
export const isDerivedMetric = (m: TestMetric) => isImtpRel(m) || isDsi(m);

/** What it's worked out from, for a hint under the entry box. */
export function derivedMetricHint(m: TestMetric): string | null {
  if (isImtpRel(m)) return "Worked out from IMTP peak force (kg) and bodyweight";
  if (isDsi(m)) return "Worked out from CMJ peak force ÷ IMTP peak force";
  return null;
}

// The value IMTP N/kg / DSI works out to from the other results in the
// same test (bestOf gives a metric's best trial there), or null if they
// aren't all there - then a value typed in for the metric itself is used.
// Shared by the reports and the entry screens so they always agree.
export function derivedMetricValue(
  metric: TestMetric,
  metrics: TestMetric[],
  bestOf: (m: TestMetric) => number | null,
  bodyweightKg: number | null
): number | null {
  if (isImtpRel(metric)) {
    const kgMetric = metrics.find(isImtpKg);
    return kgMetric ? imtpRelative(bestOf(kgMetric), bodyweightKg) : null;
  }
  if (isDsi(metric)) {
    const cmj = metrics.find(isCmjForce);
    const imtp = metrics.find(isImtpKg);
    return cmj && imtp ? dsiRatio(bestOf(cmj), bestOf(imtp)) : null;
  }
  return null;
}

// A result with its unit: "1.91s", "31cm", but "22 reps" / "8.4 level"
// for word units.
export function formatTestValue(value: number, unit: string): string {
  return /^[a-z]{3,}$/i.test(unit) && !/^n\/kg$/i.test(unit) ? `${value} ${unit}` : `${value}${unit}`;
}

export function ageInYears(dateOfBirth: string | null, onDate: string): number | null {
  if (!dateOfBirth) return null;
  const dob = new Date(dateOfBirth + "T00:00:00Z");
  const on = new Date(onDate + "T00:00:00Z");
  let age = on.getUTCFullYear() - dob.getUTCFullYear();
  const m = on.getUTCMonth() - dob.getUTCMonth();
  if (m < 0 || (m === 0 && on.getUTCDate() < dob.getUTCDate())) age--;
  return age;
}

// Age to rate a test session against norms: from the profile DOB when
// there is one (so correcting a DOB later fixes old sessions too),
// otherwise the age the coach typed in for that session (0128).
export function sessionAge(
  dateOfBirth: string | null,
  session: { date: string; age_years?: number | null }
): number | null {
  return ageInYears(dateOfBirth, session.date) ?? session.age_years ?? null;
}

// Picks the most specific matching benchmark for an athlete: prefers a
// benchmark with a matching sex AND age band over a looser one, but falls
// back to "applies to everyone" benchmarks when athlete sex/DOB is missing.
export function matchBenchmark(
  benchmarks: TestBenchmark[],
  benchmarkType: "elite_youth" | "general_population",
  athleteSex: "male" | "female" | null,
  athleteAge: number | null
): TestBenchmark | null {
  const candidates = benchmarks.filter((b) => b.benchmark_type === benchmarkType);
  if (candidates.length === 0) return null;

  const scored = candidates
    .map((b) => {
      let score = 0;
      let eligible = true;
      if (b.sex !== null) {
        if (athleteSex === null || b.sex !== athleteSex) eligible = false;
        else score += 2;
      }
      if (b.age_min !== null || b.age_max !== null) {
        if (athleteAge === null) eligible = false;
        else if ((b.age_min !== null && athleteAge < b.age_min) || (b.age_max !== null && athleteAge > b.age_max)) eligible = false;
        else score += 1;
      }
      return { b, score, eligible };
    })
    .filter((x) => x.eligible)
    .sort((a, c) => c.score - a.score);

  return scored[0]?.b ?? null;
}

// The real report always shows BOTH ratings side by side, never just one —
// a single scale either looks discouraging (elite-only) or meaninglessly
// easy (population-only) on its own. This is the standard lookup used by
// the report: returns both matched benchmarks (either may be null if no
// data exists for that age/sex combination).
export function matchBothBenchmarks(
  benchmarks: TestBenchmark[],
  athleteSex: "male" | "female" | null,
  athleteAge: number | null
): { elite: TestBenchmark | null; population: TestBenchmark | null } {
  return {
    elite: matchBenchmark(benchmarks, "elite_youth", athleteSex, athleteAge),
    population: matchBenchmark(benchmarks, "general_population", athleteSex, athleteAge),
  };
}

// 5-tier rating (report engine v2): a result worse than average_threshold
// is "needs_work" by elimination. Elite only exists where the norm has an
// elite_threshold (0130); without one the top tier is Excellent, as
// before. The same function and thresholds are used for both
// elite_youth and general_population benchmark rows; only the
// thresholds differ, never the comparison logic.
export function ragStatus(value: number, metric: TestMetric, benchmark: TestBenchmark): RagStatus {
  const { excellent_threshold, good_threshold, average_threshold } = benchmark;
  const elite = benchmark.elite_threshold ?? null;
  if (metric.better_direction === "lower") {
    if (elite !== null && value <= elite) return "elite";
    if (value <= excellent_threshold) return "excellent";
    if (value <= good_threshold) return "good";
    if (value <= average_threshold) return "average";
    return "needs_work";
  }
  if (elite !== null && value >= elite) return "elite";
  if (value >= excellent_threshold) return "excellent";
  if (value >= good_threshold) return "good";
  if (value >= average_threshold) return "average";
  return "needs_work";
}

// Same colour scale for both Elite and Population ratings. Elite (purple)
// matches the report engine v2.
export const RAG_COLOR: Record<RagStatus, string> = {
  elite:       "#7C3AED",
  excellent:   "#2E9E5B",
  good:        "#57B87A",
  average:     "#FB8C00",
  needs_work:  "#E53935",
};

export const RAG_LABEL: Record<RagStatus, string> = {
  elite: "Elite", excellent: "Excellent", good: "Good", average: "Average", needs_work: "Needs Work",
};

export const RAG_ORDER: RagStatus[] = ["elite", "excellent", "good", "average", "needs_work"];

// The stock commentary line for a rating. Elite falls back to the
// Excellent line for metrics without Elite commentary.
export function ragCommentary(metric: TestMetric, rag: RagStatus | null): string {
  if (rag === "elite") return metric.commentary_elite || metric.commentary_excellent;
  if (rag === "excellent") return metric.commentary_excellent;
  if (rag === "good") return metric.commentary_good;
  if (rag === "average") return metric.commentary_average;
  if (rag === "needs_work") return metric.commentary_needs_work;
  return "";
}

// Single Leg CMJ-style left/right asymmetry index — a property of the PAIR
// of results, not either leg individually. <10% normal, 10-15% monitor,
// >15% clinical concern (Donskov et al. 2021).
/** Rated rows grouped by test, in order - a per-side test's two rows together. */
export function groupRowsByMetric(rows: TestReportRatedRow[]): TestReportRatedRow[][] {
  const groups = new Map<string, TestReportRatedRow[]>();
  for (const r of rows) {
    if (!groups.has(r.metric.id)) groups.set(r.metric.id, []);
    groups.get(r.metric.id)!.push(r);
  }
  return [...groups.values()];
}

export function asymmetryIndex(left: number, right: number): { pct: number; status: "normal" | "monitor" | "concern" } {
  const larger = Math.max(left, right);
  const smaller = Math.min(left, right);
  const pct = larger === 0 ? 0 : ((larger - smaller) / larger) * 100;
  const status = pct > 15 ? "concern" : pct > 10 ? "monitor" : "normal";
  return { pct, status };
}

// ── Report view builder ──────────────────────────────────────────────────────
// The derivation behind a single athlete's Test Report — extracted from
// TestReportModal so the modal, the sequential viewer, the combined
// print page and the PDF all show identical numbers. `sessions` must be
// newest-first (same as listTestSessions returns).

export interface TestReportRatedRow {
  metric: TestMetric;
  /** Unique per row: the metric id, plus the side for per-side rows. */
  key: string;
  /** Row name: "Side Plank", or "Side Plank - Left" for a per-side row. */
  label: string;
  /** Left/right tests with a left-vs-right check get one row per side (0150). */
  side?: "left" | "right";
  latest: number;
  prev: number | null;
  elite: TestBenchmark | null;
  population: TestBenchmark | null;
  eliteRag: RagStatus | null;
  popRag: RagStatus | null;
  // Shown in place of a rating when a row is deliberately left unrated
  // (IMTP kg once N/kg is available - see buildTestReportView).
  unratedNote?: string;
  // DSI rows are zoned, not rated - one badge across both rating columns.
  zone?: DsiZone;
  // The matched norm is flagged "sparse" (estimated / extrapolated) in
  // the report engine - the report marks the rating as a guide.
  sparse?: boolean;
}

export interface TestReportAsymRow {
  metric: TestMetric;
  left: number;
  right: number;
  pct: number;
  status: "normal" | "monitor" | "concern";
  prevAsym: { pct: number; status: "normal" | "monitor" | "concern" } | null;
}

// What a result's "Change" column is measured against. Defaults to the
// session immediately before the latest (the long-standing behaviour).
export type CompareBasis =
  | { kind: "previous" }
  | { kind: "best" }                        // best across ALL previous sessions, per better_direction
  | { kind: "first" }                       // earliest session — baseline
  | { kind: "session"; sessionId: string }; // one specific earlier session

// Which norm set(s) a Test Report rates against. Reports default to
// showing both side by side (the deliberate original-tool design — a
// single scale reads as either discouraging or meaninglessly easy on
// its own), but a coach can narrow to just one.
export type RatingScope = "both" | "elite" | "population";

export const RATING_SCOPE_LABEL: Record<RatingScope, string> = {
  both: "Elite + Population",
  elite: "Elite youth only",
  population: "General population only",
};

export interface TestReportView {
  athleteAge: number | null;
  latestSession: TestSession | null;
  hasBodyweight: boolean;
  visibleMetrics: TestMetric[];
  ratedRows: TestReportRatedRow[];
  asymmetryRows: TestReportAsymRow[];
  // null when there's nothing to compare against (< 2 sessions).
  // label — full prose ("vs previous test (12 Aug 2026)")
  // shortLabel — column header ("Prev" / "Best" / "First" / "12 Aug")
  compare: { label: string; shortLabel: string } | null;
  // Sessions before the latest, newest-first — for a "compare to a
  // specific date" picker.
  priorSessions: { id: string; date: string }[];
  // Research behind the norms used on this report (0130), for the
  // report's references.
  sources: string[];
  // True when the organisation's plan doesn't include norm ratings
  // (lib/billing/features.ts "norms") - rows carry no elite/population
  // rating, and reports explain each result by its progress instead.
  normsLocked?: boolean;
}

function fmtTestDate(iso: string): string {
  return new Date(iso + "T12:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

export function buildTestReportView(
  athlete: { sex: "male" | "female" | null; date_of_birth: string | null },
  sessions: TestSession[],
  metrics: TestMetric[],
  benchmarksByMetric: Record<string, TestBenchmark[]>,
  compareTo: CompareBasis = { kind: "previous" },
  opts: { norms?: boolean } = {}
): TestReportView {
  const normsLocked = opts.norms === false;
  const latestSession = sessions[0] ?? null;
  const priors = sessions.slice(1); // everything before the latest, newest-first
  const athleteAge = latestSession ? sessionAge(athlete.date_of_birth, latestSession) : null;
  const hasBodyweight = latestSession?.bodyweight_kg != null;

  // The single comparison session (for "previous"/"first"/"session" and
  // for asymmetry deltas). "best" isn't a single session, so it's null.
  const compareSession: TestSession | null =
    compareTo.kind === "previous" ? priors[0] ?? null
    : compareTo.kind === "first" ? priors[priors.length - 1] ?? null
    : compareTo.kind === "session" ? priors.find((s) => s.id === compareTo.sessionId) ?? null
    : null;

  // Per-metric comparison value.
  const compareValue = (metric: TestMetric): number | null => {
    if (compareTo.kind === "best") {
      const vals = priors
        .map((s) => sessionMetricValue(s, metric, metrics))
        .filter((v): v is number => v !== null);
      if (!vals.length) return null;
      return metric.better_direction === "lower" ? Math.min(...vals) : Math.max(...vals);
    }
    return compareSession ? sessionMetricValue(compareSession, metric, metrics) : null;
  };

  const fmtShort = (iso: string) => new Date(iso + "T12:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "short" });
  let compare: { label: string; shortLabel: string } | null = null;
  if (priors.length > 0) {
    compare =
      compareTo.kind === "best" ? { label: "vs best previous result", shortLabel: "Best" }
      : compareTo.kind === "first" ? { label: `vs first test${compareSession ? ` (${fmtTestDate(compareSession.date)})` : ""}`, shortLabel: "First" }
      : compareTo.kind === "session" ? { label: compareSession ? `vs ${fmtTestDate(compareSession.date)}` : "vs previous test", shortLabel: compareSession ? fmtShort(compareSession.date) : "Prev" }
      : { label: `vs previous test${compareSession ? ` (${fmtTestDate(compareSession.date)})` : ""}`, shortLabel: "Prev" };
  }

  // IMTP shows both rows: absolute kg, and N/kg (worked out from kg +
  // bodyweight - see sessionMetricValue). Without a bodyweight there's no
  // N/kg value, so that row simply drops out.
  const visibleMetrics = sortByMetricGroup(metrics, (m) => m.name);

  // A side's value in a session; results saved before the test was split
  // by side (no side) stand in for both sides.
  const sideValue = (session: TestSession, metric: TestMetric, side: "left" | "right"): number | null =>
    bestTrial(session.results ?? [], metric, side) ?? bestTrial(session.results ?? [], metric, null);
  const compareSideValue = (metric: TestMetric, side: "left" | "right"): number | null => {
    if (compareTo.kind === "best") {
      const vals = priors.map((s) => sideValue(s, metric, side)).filter((v): v is number => v !== null);
      if (!vals.length) return null;
      return metric.better_direction === "lower" ? Math.min(...vals) : Math.max(...vals);
    }
    return compareSession ? sideValue(compareSession, metric, side) : null;
  };

  const rateRow = (metric: TestMetric, latest: number, prev: number | null, side?: "left" | "right"): TestReportRatedRow => {
    const key = side ? `${metric.id}:${side}` : metric.id;
    const label = side ? `${metric.name} - ${side === "left" ? "Left" : "Right"}` : metric.name;
    if (isDsi(metric)) {
      return { metric, key, label, latest, prev, elite: null, population: null, eliteRag: null, popRag: null, zone: dsiZone(latest) };
    }
    const { elite, population } = normsLocked
      ? { elite: null, population: null }
      : matchBothBenchmarks(benchmarksByMetric[metric.id] ?? [], athlete.sex, athleteAge);
    return {
      metric, key, label, side, latest, prev, elite, population,
      eliteRag: elite ? ragStatus(latest, metric, elite) : null,
      popRag: population ? ragStatus(latest, metric, population) : null,
      sparse: elite?.quality === "sparse" || population?.quality === "sparse",
      // CMJ peak force has no norms - it's there for DSI.
      unratedNote: !normsLocked && isCmjForce(metric) && !elite && !population ? "Used for DSI" : undefined,
    };
  };

  const ratedRows: TestReportRatedRow[] = visibleMetrics
    .filter((m) => !m.screening_only)
    .flatMap((metric): TestReportRatedRow[] => {
      if (!latestSession) return [];
      // Side Plank, Grip, single-leg / single-arm tests: one rated row per
      // side, each against the same norm (Ash, 7 Dec 2026). A session
      // saved before the split (no side) keeps a single row.
      if (hasSideAsymmetry(metric)) {
        const results = latestSession.results ?? [];
        const sides = (["left", "right"] as const).filter((side) => bestTrial(results, metric, side) !== null);
        if (sides.length) {
          return sides.map((side) => rateRow(metric, bestTrial(results, metric, side)!, compareSideValue(metric, side), side));
        }
      }
      const latest = sessionMetricValue(latestSession, metric, metrics);
      if (latest === null) return [];
      return [rateRow(metric, latest, compareValue(metric))];
    });

  // Absolute IMTP (kg) ignores body size, so a light athlete pulling a lot
  // reads as merely "Good". Once there's an N/kg value, that row carries
  // the rating and the kg row is shown as a number only (the original
  // engine's "kg ratings are indicative, only without bodyweight" rule).
  if (!normsLocked && ratedRows.some((r) => isImtpRel(r.metric))) {
    for (const r of ratedRows) {
      if (!isImtpKg(r.metric)) continue;
      r.elite = r.population = r.eliteRag = r.popRag = null;
      r.unratedNote = "See N/kg";
    }
  }

  // Asymmetry screen: screening-only tests, plus the rated left/right
  // tests (Single Leg CMJ, Side Plank, Grip...) - rated on the better side
  // but each keeps its left/right screen.
  const asymmetryRows: TestReportAsymRow[] = visibleMetrics
    .filter((m) => m.screening_only || hasSideAsymmetry(m))
    .map((metric) => {
      if (!latestSession) return null;
      const left = bestTrial(latestSession.results ?? [], metric, "left");
      const right = bestTrial(latestSession.results ?? [], metric, "right");
      if (left === null || right === null) return null;
      const { pct, status } = asymmetryIndex(left, right);
      // Asymmetry is a paired measure — "vs best" has no sensible meaning
      // here, so fall back to the immediately-previous session for it.
      const asymSession = compareSession ?? priors[0] ?? null;
      const prevLeft = asymSession ? bestTrial(asymSession.results ?? [], metric, "left") : null;
      const prevRight = asymSession ? bestTrial(asymSession.results ?? [], metric, "right") : null;
      const prevAsym = prevLeft !== null && prevRight !== null ? asymmetryIndex(prevLeft, prevRight) : null;
      return { metric, left, right, pct, status, prevAsym };
    })
    .filter(Boolean) as TestReportAsymRow[];

  const priorSessions = priors.map((s) => ({ id: s.id, date: s.date }));

  // Each norm's sources string lists several studies ("A (2010); B (2021)"),
  // and neighbouring norms share most of them - list each study once.
  const sources = Array.from(new Set(
    ratedRows
      .flatMap((r) => [r.elite?.sources, r.population?.sources])
      .filter((x): x is string => !!x)
      .flatMap((x) => x.split(";").map((part) => part.trim()))
      .filter(Boolean)
  ));
  if (ratedRows.some((r) => r.zone)) sources.push("DSI zones: Suchomel et al. (2015); Balsalobre-Fernandez et al. (2019)");

  return { athleteAge, latestSession, hasBodyweight, visibleMetrics, ratedRows, asymmetryRows, compare, priorSessions, sources, normsLocked };
}

// Plans without norm ratings explain a result by how it has moved
// instead. Changes under 2% are treated as day-to-day variation rather
// than a real change, in line with the report's "single testing day"
// disclaimer.
export function progressCommentary(
  metric: TestMetric,
  latest: number,
  prev: number | null,
  compareLabel: string | null
): string {
  if (prev === null || prev === 0) {
    return "First recorded result - this is the baseline future tests will be compared against.";
  }
  const pct = ((latest - prev) / Math.abs(prev)) * 100;
  const better = metric.better_direction === "lower" ? pct < 0 : pct > 0;
  const size = Math.abs(pct);
  const against = compareLabel ? ` ${compareLabel}` : "";
  const amount = `${size < 10 ? size.toFixed(1) : Math.round(size)}%`;
  // Each test's own normal day-to-day variation (lib/test-change.ts) -
  // a 3% change is noise on a plank hold but real on a 10m sprint.
  const noise = typicalVariationPct(metric) ?? 2;
  if (size < noise) {
    return `About the same${against} (${pct >= 0 ? "+" : "-"}${amount}) - within normal day-to-day variation for this test (about ±${noise}%), so performance is holding steady.`;
  }
  if (better) {
    return `Improved by ${amount}${against}${size >= 5 ? " - a clear improvement" : " - a small but positive change"}. Keep building on the current training.`;
  }
  return `Dropped off by ${amount}${against}. ${size >= 5 ? "Worth looking at" : "This may simply be"} ${size >= 5 ? "fatigue, sleep, recent training load or technique on the day before reading too much into it" : "day-to-day variation (fatigue, sleep, time of day)"}.`;
}

// ── CSV export ────────────────────────────────────────────────────────────────

function csvEscape(v: string | number | null | undefined): string {
  if (v === null || v === undefined) return "";
  const s = String(v);
  if (s.includes(",") || s.includes('"') || s.includes("\n")) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

export function testResultsToCSV(
  sessions: TestSession[],
  metrics: TestMetric[],
  athleteName: string
): string {
  const metricById = new Map(metrics.map((m) => [m.id, m]));
  const rows: string[] = [
    ["Athlete", "Date", "Metric", "Unit", "Side", "Trial", "Value", "Bodyweight (kg)", "Notes"].join(","),
  ];

  for (const session of sessions) {
    for (const result of session.results ?? []) {
      const metric = metricById.get(result.test_metric_id);
      rows.push(
        [
          csvEscape(athleteName),
          csvEscape(session.date),
          csvEscape(metric?.name ?? result.test_metric_id),
          csvEscape(metric?.unit ?? ""),
          csvEscape(result.side ?? ""),
          csvEscape(result.trial_number),
          csvEscape(result.value),
          csvEscape(session.bodyweight_kg ?? ""),
          csvEscape(session.notes ?? ""),
        ].join(",")
      );
    }
  }
  return rows.join("\n");
}

export function downloadCSV(csv: string, filename: string): void {
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
