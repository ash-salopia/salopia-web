// Resisted sprint testing and monitoring (0143) - the maths and rules.
//
// Pure (no Supabase, no React) so the coach pages, the athlete API, the
// report and the unit tests all share one copy.
//
//   Average velocity (m/s)   = distance / time
//   Velocity reduction (%)   = 100 × (1 − unresisted time / resisted time)
//                              (same distance, so equal to 100 × (1 − v_res / v_unres))
//   Time improvement (%)     = 100 × (baseline time − current time) / baseline time
//
// "10m Average Velocity Reduction" is an average over the 10m, not a
// maximal sprint velocity reduction - labels must say so.
//
// Only valid, technically competent attempts count for PBs, baselines,
// testing tables and progression. Reports and formal comparisons also
// need the attempt verified (coach-entered attempts are verified as they
// are entered; athlete-entered ones once a coach checks them).

export type SprintKind = "unresisted" | "resisted" | "lv_assessment";
export type SprintContext = "training" | "testing";

export const SPRINT_KIND_LABEL: Record<SprintKind, string> = {
  unresisted: "Unresisted sprint",
  resisted: "Resisted sled sprint",
  lv_assessment: "Sled load-velocity assessment",
};

// Distance-neutral; reductionLabel() puts the main distance in front.
export const REDUCTION_LABEL = "Average Velocity Reduction";

// ── Distances: metres or yards ───────────────────────────────────────────────
// Every distance is stored in metres (sprint_attempts.distance_m), so
// velocity is always m/s and a 10yd sprint is stored as 9.144m. The
// account's unit only changes how distances are typed and shown.

export type DistanceUnit = "m" | "yd";
export const YARD_M = 0.9144;

export function toUnit(metres: number, unit: DistanceUnit): number {
  const v = unit === "yd" ? metres / YARD_M : metres;
  return Math.round(v * 10) / 10;
}

export function fromUnit(value: number, unit: DistanceUnit): number {
  return Math.round((unit === "yd" ? value * YARD_M : value) * 10000) / 10000;
}

export function fmtDist(metres: number, unit: DistanceUnit = "m"): string {
  const v = toUnit(Number(metres), unit);
  return `${Number.isInteger(v) ? v : v.toFixed(1)}${unit}`;
}

// The distances a coach wrote on a programmed sprint, e.g. "20m",
// "5m, 10m, 20m", "10 / 20", "40yd" -> metres. Numbers without a unit use
// the account's unit. Unreadable text -> [] (the caller falls back to the
// main distance).
export function parseDistances(text: string | null | undefined, unit: DistanceUnit = "m"): number[] {
  const out: number[] = [];
  for (const m of String(text ?? "").toLowerCase().matchAll(/(\d+(?:\.\d+)?)\s*(yd|yds|yards?|m|metres?|meters?)?/g)) {
    const v = Number(m[1]);
    if (!(v > 0)) continue;
    const u: DistanceUnit = m[2] ? (m[2].startsWith("y") ? "yd" : "m") : unit;
    const metres = fromUnit(v, u);
    if (metres <= 100 && !out.some((x) => Math.abs(x - metres) < 0.01)) out.push(metres);
  }
  return out.sort((a, b) => a - b).slice(0, 8);
}

export function formatDistances(metres: number[], unit: DistanceUnit = "m"): string {
  return [...metres].sort((a, b) => a - b).map((d) => fmtDist(d, unit)).join(", ");
}

export function reductionLabel(mainMetres: number, unit: DistanceUnit = "m"): string {
  return `${fmtDist(mainMetres, unit)} ${REDUCTION_LABEL}`;
}

export interface SprintAttempt {
  id: string;
  athlete_id: string;
  date: string; // YYYY-MM-DD
  session_id: string | null;
  session_exercise_id: string | null;
  kind: SprintKind;
  context: SprintContext;
  distance_m: number;
  sled_mass_kg: number;
  added_kg: number;
  total_kg: number;
  time_s: number;
  attempt_no: number;
  competent: boolean;
  valid: boolean;
  verified: boolean;
  verified_by?: string | null;
  verified_at?: string | null;
  entered_by: "coach" | "athlete";
  coach_comment: string;
  protocol: string;
  baseline_time_s: number | null;
  baseline_date: string | null;
  baseline_source?: "sprint" | "testing" | null; // 0144
  rep_group?: string | null; // 0144 — split times from the same sprint share this
  created_at: string;
}

export type SprintGuideline = "youth" | "adult";

export interface SprintPrescription {
  id: string;
  athlete_id: string;
  created_at: string;
  created_by?: string | null;
  total_kg: number;
  empty_sled_kg: number;
  distance_m: number;
  attempts: number;
  target_time_s: number | null;
  zone_min_pct: number | null;
  zone_max_pct: number | null;
  decision: SprintDecision;
  emphasis: string;
  notes: string;
  guideline?: SprintGuideline | null; // 0144
}

export type SprintDecision = "initial" | "maintain" | "increase" | "reduce" | "change_emphasis" | "retest";

export const DECISION_LABEL: Record<SprintDecision, string> = {
  initial: "First prescription",
  maintain: "Maintain resistance",
  increase: "Increase resistance",
  reduce: "Reduce resistance",
  change_emphasis: "Change training emphasis",
  retest: "Repeat formal testing",
};

// ── Settings (organisations.settings.sprint) ────────────────────────────────

export interface SprintZone {
  upToPct: number | null; // upper bound (inclusive); null = everything above the previous zone
  label: string;
  color: string;
}

export interface SprintSettings {
  empty_sled_kg: number;    // the usual sled - can be changed per sprint
  distance_unit: DistanceUnit; // how distances are typed and shown (stored in metres)
  distance_m: number;       // main distance in metres (prescriptions, PB cards)
  distances: number[];      // distances offered for timing (split gates), in metres
  test_loads: number[];     // suggested total sled masses for formal testing
  zones: SprintZone[];      // in order, lowest first
  default_zone_min: number; // adult default target zone (% velocity reduction)
  default_zone_max: number;
  youth_zone_min: number;   // youth default target zone - lighter, for safety and technique
  youth_zone_max: number;
  youth_caution_pct: number; // youth: warn above this reduction
  default_guideline: SprintGuideline; // used when an athlete's age isn't known
  baseline_days: number;    // how old an unresisted result can be and still count as the baseline
}

export const DEFAULT_SPRINT_ZONES: SprintZone[] = [
  { upToPct: 10, label: "Very light resistance", color: "#22C55E" },
  { upToPct: 20, label: "Light resistance", color: "#84CC16" },
  { upToPct: 30, label: "Moderate resistance", color: "#EAB308" },
  { upToPct: 40, label: "Greater force emphasis", color: "#F59E0B" },
  { upToPct: 50, label: "Heavy resistance", color: "#EF4444" },
  { upToPct: null, label: "Very heavy resistance", color: "#B91C1C" },
];

export const DEFAULT_SPRINT_SETTINGS: SprintSettings = {
  empty_sled_kg: 15,
  distance_unit: "m",
  distance_m: 10,
  distances: [5, 10, 20],
  test_loads: [15, 20, 25, 30, 35],
  zones: DEFAULT_SPRINT_ZONES,
  default_zone_min: 20,
  default_zone_max: 30,
  youth_zone_min: 10,
  youth_zone_max: 20,
  youth_caution_pct: 30,
  default_guideline: "youth",
  baseline_days: 28,
};

export function normaliseSprintSettings(raw: unknown): SprintSettings {
  const r = (raw ?? {}) as Partial<SprintSettings>;
  const num = (v: unknown, d: number) => (typeof v === "number" && isFinite(v) ? v : d);
  const zones = Array.isArray(r.zones) && r.zones.length
    ? r.zones.map((z) => ({
        upToPct: typeof z?.upToPct === "number" && isFinite(z.upToPct) ? z.upToPct : null,
        label: String(z?.label ?? "").trim() || "Zone",
        color: typeof z?.color === "string" && z.color ? z.color : "#6B7280",
      }))
    : DEFAULT_SPRINT_ZONES;
  const loads = Array.isArray(r.test_loads)
    ? r.test_loads.map(Number).filter((n) => isFinite(n) && n >= 0)
    : DEFAULT_SPRINT_SETTINGS.test_loads;
  const distance = num(r.distance_m, DEFAULT_SPRINT_SETTINGS.distance_m);
  const dists = (Array.isArray(r.distances) ? r.distances.map(Number) : DEFAULT_SPRINT_SETTINGS.distances).filter((n) => isFinite(n) && n > 0 && n <= 100).slice(0, 8);
  return {
    empty_sled_kg: num(r.empty_sled_kg, DEFAULT_SPRINT_SETTINGS.empty_sled_kg),
    distance_unit: r.distance_unit === "yd" ? "yd" : "m",
    distance_m: distance,
    distances: [...new Set([...dists, distance])].sort((a, b) => a - b),
    test_loads: loads.length ? loads : DEFAULT_SPRINT_SETTINGS.test_loads,
    zones,
    default_zone_min: num(r.default_zone_min, DEFAULT_SPRINT_SETTINGS.default_zone_min),
    default_zone_max: num(r.default_zone_max, DEFAULT_SPRINT_SETTINGS.default_zone_max),
    youth_zone_min: num(r.youth_zone_min, DEFAULT_SPRINT_SETTINGS.youth_zone_min),
    youth_zone_max: num(r.youth_zone_max, DEFAULT_SPRINT_SETTINGS.youth_zone_max),
    youth_caution_pct: num(r.youth_caution_pct, DEFAULT_SPRINT_SETTINGS.youth_caution_pct),
    default_guideline: r.default_guideline === "adult" ? "adult" : "youth",
    baseline_days: Math.max(1, num(r.baseline_days, DEFAULT_SPRINT_SETTINGS.baseline_days)),
  };
}

// ── Youth / adult guidelines ─────────────────────────────────────────────────
// The velocity-reduction % already individualises the load (a smaller or
// slower athlete reaches the same % at fewer kg). What changes for youth
// is the target: a lighter default zone, and a caution flag above a set
// reduction, for safety and technique. The coach's choice on the
// prescription wins; otherwise age (under 18 = youth), otherwise the
// account default.

export function ageOn(dob: string | null | undefined, date: string): number | null {
  if (!dob) return null;
  const b = new Date(`${dob}T00:00:00Z`);
  const d = new Date(`${date}T00:00:00Z`);
  if (isNaN(b.getTime()) || isNaN(d.getTime())) return null;
  let age = d.getUTCFullYear() - b.getUTCFullYear();
  if (d.getUTCMonth() < b.getUTCMonth() || (d.getUTCMonth() === b.getUTCMonth() && d.getUTCDate() < b.getUTCDate())) age--;
  return age;
}

export function guidelineFor(prescription: Pick<SprintPrescription, "guideline"> | null, dob: string | null | undefined, settings: SprintSettings, today: string): SprintGuideline {
  if (prescription?.guideline) return prescription.guideline;
  const age = ageOn(dob, today);
  if (age != null) return age < 18 ? "youth" : "adult";
  return settings.default_guideline;
}

export function defaultZone(g: SprintGuideline, settings: SprintSettings): [number, number] {
  return g === "youth" ? [settings.youth_zone_min, settings.youth_zone_max] : [settings.default_zone_min, settings.default_zone_max];
}

// Reduction above which a youth sprint is flagged (null for adults).
export function cautionPct(g: SprintGuideline, settings: SprintSettings): number | null {
  return g === "youth" ? settings.youth_caution_pct : null;
}

export function zoneFor(pct: number | null, zones: SprintZone[]): SprintZone | null {
  if (pct == null || !isFinite(pct)) return null;
  for (const z of zones) if (z.upToPct == null || pct <= z.upToPct) return z;
  return zones[zones.length - 1] ?? null;
}

// ── Basic maths ──────────────────────────────────────────────────────────────

const r2 = (n: number) => Math.round(n * 100) / 100;
const r1 = (n: number) => Math.round(n * 10) / 10;

export function averageVelocity(distanceM: number, timeS: number): number | null {
  if (!(distanceM > 0) || !(timeS > 0)) return null;
  return r2(distanceM / timeS);
}

export function velocityReductionPct(unresistedTimeS: number, resistedTimeS: number): number | null {
  if (!(unresistedTimeS > 0) || !(resistedTimeS > 0)) return null;
  return r1(100 * (1 - unresistedTimeS / resistedTimeS));
}

export function timeImprovementPct(baselineTimeS: number, currentTimeS: number): number | null {
  if (!(baselineTimeS > 0) || !(currentTimeS > 0)) return null;
  return r1((100 * (baselineTimeS - currentTimeS)) / baselineTimeS);
}

export function addedFromTotal(totalKg: number, emptySledKg: number): number {
  return Math.max(0, Math.round((totalKg - emptySledKg) * 100) / 100);
}

export const qualifies = (a: Pick<SprintAttempt, "valid" | "competent">) => a.valid && a.competent;
export const formal = (a: Pick<SprintAttempt, "valid" | "competent" | "verified">) => a.valid && a.competent && a.verified;
const isSled = (k: SprintKind) => k !== "unresisted";

// Comparable = same distance, and either both unresisted or both on the
// sled at the same total mass (a load-velocity assessment rep at 25kg is
// comparable with a training rep at 25kg).
export function comparableKey(a: Pick<SprintAttempt, "kind" | "distance_m" | "total_kg">): string {
  return isSled(a.kind) ? `sled|${Number(a.distance_m)}|${Number(a.total_kg)}` : `free|${Number(a.distance_m)}`;
}

export function loadLabel(a: Pick<SprintAttempt, "kind" | "total_kg">): string {
  return isSled(a.kind) ? `${Number(a.total_kg)}kg sled` : "Unresisted";
}

const byTime = (x: { time_s: number }, y: { time_s: number }) => x.time_s - y.time_s;
const chrono = (x: SprintAttempt, y: SprintAttempt) =>
  x.date.localeCompare(y.date) || x.created_at.localeCompare(y.created_at) || x.attempt_no - y.attempt_no;
const dayNum = (d: string) => Math.round(Date.parse(`${d}T00:00:00Z`) / 86400000);

// ── Baseline ─────────────────────────────────────────────────────────────────

export interface Baseline {
  time_s: number;
  date: string;
  source: "sprint" | "testing";
}

// An unresisted time from outside sprint logging - a Testing result such
// as "10m Sprint" (best trial of that test session).
export interface ExternalBaseline {
  date: string;
  distance_m: number;
  time_s: number;
}

// "10m Sprint" -> 10, "20 m sprint" -> 20, "40yd Sprint" -> 36.576 (metres).
// Flying sprints aren't from a standing start, so they're not a
// comparable baseline.
export function sprintDistanceFromName(name: string): number | null {
  const n = name.toLowerCase();
  if (!/sprint|dash/.test(n) || /flying|resist|sled|split|curve|repeat|rsa/.test(n)) return null;
  const yd = n.match(/(\d+(?:\.\d+)?)\s*(yd|yds|yard|yards)\b/);
  if (yd) return fromUnit(Number(yd[1]), "yd");
  const m = n.match(/(\d+(?:\.\d+)?)\s*(m|metre|metres|meter|meters)\b/);
  return m ? Number(m[1]) : null;
}

// The unresisted result a resisted attempt is compared with: from the
// most recent day (on or before the attempt, within baselineDays) with a
// qualifying unresisted sprint - logged here or a Testing result - over
// the same distance, the fastest one that day.
export function findBaseline(
  attempts: SprintAttempt[],
  at: { date: string; distance_m: number },
  baselineDays: number,
  external: ExternalBaseline[] = []
): Baseline | null {
  const target = dayNum(at.date);
  const inWindow = (d: string) => dayNum(d) <= target && target - dayNum(d) <= baselineDays;
  const pool: { date: string; time_s: number; source: "sprint" | "testing" }[] = [
    ...attempts
      .filter((a) => a.kind === "unresisted" && qualifies(a) && Number(a.distance_m) === Number(at.distance_m) && inWindow(a.date))
      .map((a) => ({ date: a.date, time_s: Number(a.time_s), source: "sprint" as const })),
    ...external
      .filter((e) => Number(e.distance_m) === Number(at.distance_m) && e.time_s > 0 && inWindow(e.date))
      .map((e) => ({ date: e.date, time_s: Number(e.time_s), source: "testing" as const })),
  ];
  if (!pool.length) return null;
  const latest = pool.reduce((d, a) => (a.date > d ? a.date : d), pool[0].date);
  const best = pool.filter((a) => a.date === latest).sort(byTime)[0];
  return { time_s: best.time_s, date: latest, source: best.source };
}

// The resisted attempts whose stored baseline is now different (so the
// caller can save just those).
export function baselineUpdates(attempts: SprintAttempt[], baselineDays: number, external: ExternalBaseline[] = []) {
  const out: { id: string; baseline_time_s: number | null; baseline_date: string | null; baseline_source: "sprint" | "testing" | null }[] = [];
  for (const a of attempts) {
    if (!isSled(a.kind)) continue;
    const b = findBaseline(attempts, a, baselineDays, external);
    const t = b?.time_s ?? null;
    const d = b?.date ?? null;
    const src = b?.source ?? null;
    const same = Number(a.baseline_time_s ?? NaN) === Number(t ?? NaN) || (a.baseline_time_s == null && t == null);
    if (!same || (a.baseline_date ?? null) !== d || (a.baseline_source ?? null) !== src) {
      out.push({ id: a.id, baseline_time_s: t, baseline_date: d, baseline_source: src });
    }
  }
  return out;
}

// Velocity reduction for one attempt, from its stored baseline. null when
// there was no comparable baseline - never estimated.
export function attemptReduction(a: SprintAttempt): number | null {
  if (!isSled(a.kind) || a.baseline_time_s == null) return null;
  return velocityReductionPct(Number(a.baseline_time_s), Number(a.time_s));
}

// ── PBs ──────────────────────────────────────────────────────────────────────

export function personalBest(attempts: SprintAttempt[], like: Pick<SprintAttempt, "kind" | "distance_m" | "total_kg">, opts: { formalOnly?: boolean; excludeId?: string } = {}): SprintAttempt | null {
  const key = comparableKey(like);
  const pool = attempts.filter((a) => a.id !== opts.excludeId && comparableKey(a) === key && (opts.formalOnly ? formal(a) : qualifies(a)));
  return pool.sort(byTime)[0] ?? null;
}

// A new PB: qualifies, and faster than every earlier qualifying attempt at
// the same comparable condition. The first attempt at a load has no
// record to beat, so it isn't a PB - it sets the first mark.
export function isNewPB(attempt: SprintAttempt, history: SprintAttempt[]): boolean {
  if (!qualifies(attempt)) return false;
  const key = comparableKey(attempt);
  const earlier = history.filter((a) => a.id !== attempt.id && comparableKey(a) === key && qualifies(a) && chrono(a, attempt) < 0);
  if (!earlier.length) return false;
  return earlier.every((a) => Number(attempt.time_s) < Number(a.time_s));
}

// ── Formal testing ───────────────────────────────────────────────────────────

export interface TestRow {
  total_kg: number;           // 0 = unresisted baseline
  added_kg: number;
  best: SprintAttempt;
  velocity: number | null;
  reductionPct: number | null;
  attempts: number;           // attempts at this condition that day
}

// The testing table for one day: the fastest valid, competent attempt at
// each condition, with velocity and reduction against that day's (or the
// latest in-window) unresisted best.
export function testTable(attempts: SprintAttempt[], date: string, baselineDays: number, distanceM = 10, external: ExternalBaseline[] = []): TestRow[] {
  const day = attempts.filter((a) => a.date === date && Number(a.distance_m) === Number(distanceM));
  const groups = new Map<string, SprintAttempt[]>();
  for (const a of day) {
    const k = comparableKey(a);
    groups.set(k, [...(groups.get(k) ?? []), a]);
  }
  const baseline = findBaseline(attempts, { date, distance_m: distanceM }, baselineDays, external);
  const rows: TestRow[] = [];
  for (const list of groups.values()) {
    const ok = list.filter(qualifies).sort(byTime);
    if (!ok.length) continue;
    const best = ok[0];
    const sled = isSled(best.kind);
    rows.push({
      total_kg: sled ? Number(best.total_kg) : 0,
      added_kg: sled ? Number(best.added_kg) : 0,
      best,
      velocity: averageVelocity(Number(best.distance_m), Number(best.time_s)),
      reductionPct: sled && baseline ? velocityReductionPct(baseline.time_s, Number(best.time_s)) : sled ? null : 0,
      attempts: list.length,
    });
  }
  // No unresisted sprint that day but a recent one (or a Testing result)
  // is the baseline: show it as the 0kg row so the profile is complete.
  if (baseline && !rows.some((r) => r.total_kg === 0) && rows.length) {
    rows.push({
      total_kg: 0, added_kg: 0, attempts: 0, reductionPct: 0,
      velocity: averageVelocity(distanceM, baseline.time_s),
      best: {
        id: `baseline-${baseline.date}`, athlete_id: "", date: baseline.date, session_id: null, session_exercise_id: null,
        kind: "unresisted", context: "testing", distance_m: distanceM, sled_mass_kg: 0, added_kg: 0, total_kg: 0,
        time_s: baseline.time_s, attempt_no: 0, competent: true, valid: true, verified: true, entered_by: "coach",
        coach_comment: "", protocol: baseline.source, baseline_time_s: null, baseline_date: null, created_at: "",
      },
    });
  }
  return rows.sort((a, b) => a.total_kg - b.total_kg);
}

// ── Load-velocity: interpolation for a target reduction ──────────────────────

export interface LoadPoint {
  total_kg: number;
  reductionPct: number;
}

// The total sled mass expected to give targetPct velocity reduction,
// interpolated in a straight line between the two measured loads either
// side of it. null when the target is outside the tested range - never
// extrapolated.
export function interpolateLoad(points: LoadPoint[], targetPct: number): { total_kg: number; from: LoadPoint; to: LoadPoint } | null {
  const pts = [...points].filter((p) => isFinite(p.total_kg) && isFinite(p.reductionPct)).sort((a, b) => a.total_kg - b.total_kg);
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const lo = Math.min(a.reductionPct, b.reductionPct);
    const hi = Math.max(a.reductionPct, b.reductionPct);
    if (targetPct < lo || targetPct > hi) continue;
    if (b.reductionPct === a.reductionPct) return { total_kg: a.total_kg, from: a, to: b };
    const t = (targetPct - a.reductionPct) / (b.reductionPct - a.reductionPct);
    return { total_kg: Math.round((a.total_kg + t * (b.total_kg - a.total_kg)) * 2) / 2, from: a, to: b };
  }
  return null;
}

export function testPoints(rows: TestRow[]): LoadPoint[] {
  return rows.filter((r) => r.reductionPct != null).map((r) => ({ total_kg: r.total_kg, reductionPct: r.reductionPct as number }));
}

// Dates with any testing-context attempts, newest first.
export function testDates(attempts: SprintAttempt[]): string[] {
  return [...new Set(attempts.filter((a) => a.context === "testing").map((a) => a.date))].sort().reverse();
}

// Every day with sprints, newest first, for picking a day on the profile.
// `loads` = how many different sled loads had a valid, competent sprint.
export interface SprintDay {
  date: string;
  isTest: boolean;
  loads: number;
  attempts: number;
}

export function sprintDays(attempts: SprintAttempt[]): SprintDay[] {
  const byDate = new Map<string, SprintAttempt[]>();
  for (const a of attempts) byDate.set(a.date, [...(byDate.get(a.date) ?? []), a]);
  return [...byDate.entries()]
    .map(([date, list]) => ({
      date,
      isTest: list.some((a) => a.context === "testing"),
      loads: new Set(list.filter((a) => isSled(a.kind) && qualifies(a)).map((a) => Number(a.total_kg))).size,
      attempts: new Set(list.map((a) => `${a.kind}|${a.total_kg}|${a.attempt_no}`)).size,
    }))
    .sort((x, y) => (x.date < y.date ? 1 : -1));
}

// A training day that looks like a sled test (sprints at 2+ sled loads),
// newer than the last formal test - suggested so it can be counted as one.
export function likelyTestDay(attempts: SprintAttempt[]): string | null {
  const lastTest = testDates(attempts)[0] ?? "";
  return sprintDays(attempts).find((d) => !d.isTest && d.loads >= 2 && d.date > lastTest)?.date ?? null;
}

// ── Training view ────────────────────────────────────────────────────────────

export interface DayBest {
  date: string;
  best: SprintAttempt;
}

// Best qualifying attempt per day at one comparable condition, oldest first.
export function dailyBests(attempts: SprintAttempt[], like: Pick<SprintAttempt, "kind" | "distance_m" | "total_kg">, opts: { formalOnly?: boolean } = {}): DayBest[] {
  const key = comparableKey(like);
  const byDay = new Map<string, SprintAttempt>();
  for (const a of attempts) {
    if (comparableKey(a) !== key || !(opts.formalOnly ? formal(a) : qualifies(a))) continue;
    const cur = byDay.get(a.date);
    if (!cur || Number(a.time_s) < Number(cur.time_s)) byDay.set(a.date, a);
  }
  return [...byDay.entries()].sort(([x], [y]) => x.localeCompare(y)).map(([date, best]) => ({ date, best }));
}

export interface AttemptFeedback {
  velocity: number | null;
  reductionPct: number | null;
  zone: SprintZone | null;
  vsPreviousS: number | null; // negative = faster than the previous session's best
  vsPBS: number | null;       // negative = faster than the PB before this attempt
  newPB: boolean;
  firstAtLoad: boolean;
}

// What to show straight after an attempt is saved.
export function attemptFeedback(attempt: SprintAttempt, all: SprintAttempt[], settings: SprintSettings): AttemptFeedback {
  const others = all.filter((a) => a.id !== attempt.id);
  const before = others.filter((a) => chrono(a, attempt) < 0);
  const pb = personalBest(before, attempt);
  const prevDays = dailyBests(before.filter((a) => a.date < attempt.date), attempt);
  const prev = prevDays[prevDays.length - 1]?.best ?? null;
  const reduction = attemptReduction(attempt);
  return {
    velocity: averageVelocity(Number(attempt.distance_m), Number(attempt.time_s)),
    reductionPct: reduction,
    zone: zoneFor(reduction, settings.zones),
    vsPreviousS: prev ? r2(Number(attempt.time_s) - Number(prev.time_s)) : null,
    vsPBS: pb ? r2(Number(attempt.time_s) - Number(pb.time_s)) : null,
    newPB: isNewPB(attempt, all),
    firstAtLoad: !pb && qualifies(attempt),
  };
}

// ── Progression flags (suggestions for the coach - never applied) ────────────

export type FlagKind = "increase" | "reduce" | "baseline" | "retest";

export interface ProgressionFlag {
  kind: FlagKind;
  text: string;
  /** A day to open (a training day that looks like a sled test). */
  date?: string;
}

export function progressionFlags(
  attempts: SprintAttempt[],
  prescription: SprintPrescription | null,
  settings: SprintSettings,
  today: string,
  opts: { retestWeeks?: number; external?: ExternalBaseline[] } = {}
): ProgressionFlag[] {
  const flags: ProgressionFlag[] = [];
  const distance = prescription?.distance_m ?? settings.distance_m;
  // Testing results (e.g. "10m Sprint") count as a baseline here too, as
  // they do in the formal test table.
  const baseline = findBaseline(attempts, { date: today, distance_m: distance }, settings.baseline_days, opts.external ?? []);
  if (!baseline) {
    flags.push({ kind: "baseline", text: `No unresisted ${fmtDist(distance, settings.distance_unit)} sprint in the last ${settings.baseline_days} days - record one so velocity reduction can be worked out.` });
  }
  const tests = testDates(attempts);
  const retestWeeks = opts.retestWeeks ?? 12;
  const likely = likelyTestDay(attempts);
  if (likely) {
    flags.push({ kind: "retest", date: likely, text: `Sprints on ${likely} were at several sled loads but logged as training. If that was a sled test, open the day and count it as one.` });
  } else if (!tests.length) {
    flags.push({ kind: "retest", text: "No formal sled test yet - a load-velocity test shows which loads suit this athlete." });
  } else if (dayNum(today) - dayNum(tests[0]) > retestWeeks * 7) {
    flags.push({ kind: "retest", text: `Last formal sled test was ${Math.floor((dayNum(today) - dayNum(tests[0])) / 7)} weeks ago - consider repeating it.` });
  }
  if (!prescription || !baseline) return flags;

  const min = prescription.zone_min_pct ?? settings.default_zone_min;
  const max = prescription.zone_max_pct ?? settings.default_zone_max;
  const since = prescription.created_at.slice(0, 10);
  const days = dailyBests(
    attempts.filter((a) => a.date >= since && a.baseline_time_s != null),
    { kind: "resisted", distance_m: distance, total_kg: prescription.total_kg }
  ).slice(-3);
  const qualifyingAttempts = attempts.filter(
    (a) => a.date >= since && isSled(a.kind) && Number(a.total_kg) === Number(prescription.total_kg) && qualifies(a)
  ).length;
  if (days.length < 2 || qualifyingAttempts < 3) return flags;
  const reductions = days.map((d) => attemptReduction(d.best)).filter((x): x is number => x != null);
  const below = reductions.filter((x) => x < min).length;
  const above = reductions.filter((x) => x > max).length;
  if (below >= 2) {
    flags.push({ kind: "increase", text: `Velocity reduction at ${prescription.total_kg}kg has been below the ${min}-${max}% target on ${below} of the last ${reductions.length} sessions, with competent sprints - the athlete may be ready for more resistance.` });
  } else if (above >= 2) {
    flags.push({ kind: "reduce", text: `Velocity reduction at ${prescription.total_kg}kg has been above the ${min}-${max}% target on ${above} of the last ${reductions.length} sessions - consider less resistance.` });
  }
  return flags;
}

// ── Report summary ───────────────────────────────────────────────────────────

export interface SprintProgressRow {
  label: string;            // "Unresisted" / "25kg sled"
  total_kg: number;
  distance_m: number;
  start: DayBest;
  current: DayBest;
  best: DayBest;
  improvementPct: number | null; // start -> current
  points: { date: string; value: number }[];
}

export interface SprintReport {
  rows: SprintProgressRow[]; // unresisted first, then sled loads; each distance its own row
  pbs: { date: string; label: string; time_s: number }[];
  prescriptions: { date: string; total_kg: number; decision: SprintDecision; emphasis: string; notes: string }[];
  competencies: { date: string; label: string }[];
  comments: { date: string; label: string; text: string }[];
  priorities: string;
}

// Built from verified, valid, competent attempts only. Start/current are
// the first and last session bests in the range; PBs and competencies are
// judged against the athlete's whole history (attempts may start before
// the range).
export function buildSprintReport(
  attempts: SprintAttempt[],
  prescriptions: SprintPrescription[],
  start: string | null,
  end: string | null,
  unit: DistanceUnit = "m"
): SprintReport | null {
  const inRange = (d: string) => (!start || d >= start) && (!end || d <= end);
  const history = attempts.filter((a) => !end || a.date <= end).sort(chrono);
  const counted = history.filter(formal);
  const rangeCounted = counted.filter((a) => inRange(a.date));

  const row = (like: SprintAttempt): SprintProgressRow | null => {
    const days = dailyBests(rangeCounted, like, { formalOnly: true });
    if (!days.length) return null;
    const best = [...days].sort((a, b) => Number(a.best.time_s) - Number(b.best.time_s))[0];
    return {
      label: conditionLabel(like, unit),
      total_kg: isSled(like.kind) ? Number(like.total_kg) : 0,
      distance_m: Number(like.distance_m),
      start: days[0],
      current: days[days.length - 1],
      best,
      improvementPct: days.length > 1 ? timeImprovementPct(Number(days[0].best.time_s), Number(days[days.length - 1].best.time_s)) : null,
      points: days.map((d) => ({ date: d.date, value: Number(d.best.time_s) })),
    };
  };

  const seen = new Map<string, SprintAttempt>();
  for (const a of rangeCounted) if (!seen.has(comparableKey(a))) seen.set(comparableKey(a), a);
  const rows = [...seen.values()].map(row).filter((r): r is SprintProgressRow => !!r)
    .sort((a, b) => a.total_kg - b.total_kg || a.distance_m - b.distance_m);

  const pbs: SprintReport["pbs"] = [];
  for (const a of counted) {
    if (inRange(a.date) && isNewPB(a, counted)) pbs.push({ date: a.date, label: conditionLabel(a, unit), time_s: Number(a.time_s) });
  }

  const competencies: SprintReport["competencies"] = [];
  const firstCompetent = new Map<string, SprintAttempt>();
  for (const a of history.filter((x) => x.valid && x.competent && x.verified)) {
    if (!firstCompetent.has(comparableKey(a))) firstCompetent.set(comparableKey(a), a);
  }
  for (const a of firstCompetent.values()) {
    const hadNotYet = history.some((x) => comparableKey(x) === comparableKey(a) && !x.competent && chrono(x, a) < 0);
    if (inRange(a.date) && hadNotYet) competencies.push({ date: a.date, label: `Competent at ${loadLabel(a).toLowerCase()} (${fmtDist(Number(a.distance_m), unit)})` });
  }

  const presc = [...prescriptions].sort((a, b) => a.created_at.localeCompare(b.created_at));
  const prescInRange = presc.filter((p) => inRange(p.created_at.slice(0, 10)));
  const comments: SprintReport["comments"] = [
    ...history.filter((a) => inRange(a.date) && a.coach_comment.trim()).map((a) => ({ date: a.date, label: conditionLabel(a, unit), text: a.coach_comment.trim() })),
    ...prescInRange.filter((p) => p.notes.trim()).map((p) => ({ date: p.created_at.slice(0, 10), label: DECISION_LABEL[p.decision] ?? "Review", text: p.notes.trim() })),
  ].sort((a, b) => a.date.localeCompare(b.date));

  const latest = presc.filter((p) => !end || p.created_at.slice(0, 10) <= end).pop();
  const priorities = latest ? [latest.emphasis.trim()].filter(Boolean).join(" ") : "";

  if (!rows.length && !prescInRange.length && !comments.length) return null;
  return {
    rows,
    pbs,
    prescriptions: prescInRange.map((p) => ({ date: p.created_at.slice(0, 10), total_kg: Number(p.total_kg), decision: p.decision, emphasis: p.emphasis, notes: p.notes })),
    competencies: competencies.sort((a, b) => a.date.localeCompare(b.date)),
    comments,
    priorities,
  };
}

// Next attempt (rep) number for an athlete / day / load - shared by every
// split distance timed in the same sprint.
export function nextAttemptNo(attempts: SprintAttempt[], athleteId: string, date: string, like: Pick<SprintAttempt, "kind" | "total_kg">): number {
  const load = (a: Pick<SprintAttempt, "kind" | "total_kg">) => (isSled(a.kind) ? `sled|${Number(a.total_kg)}` : "free");
  const same = attempts.filter((a) => a.athlete_id === athleteId && a.date === date && load(a) === load(like));
  return same.reduce((n, a) => Math.max(n, a.attempt_no), 0) + 1;
}

// Distances timed on a day (for the testing results view).
export function distancesOn(attempts: SprintAttempt[], date: string): number[] {
  return [...new Set(attempts.filter((a) => a.date === date).map((a) => Number(a.distance_m)))].sort((a, b) => a - b);
}

export function conditionLabel(a: Pick<SprintAttempt, "kind" | "total_kg" | "distance_m">, unit: DistanceUnit = "m"): string {
  return `${loadLabel(a)} · ${fmtDist(Number(a.distance_m), unit)}`;
}
