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
  unresisted: "10m unresisted sprint",
  resisted: "10m resisted sled sprint",
  lv_assessment: "10m sled load-velocity assessment",
};

export const REDUCTION_LABEL = "10m Average Velocity Reduction";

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
  created_at: string;
}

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
  empty_sled_kg: number;
  distance_m: number;
  test_loads: number[];     // suggested total sled masses for formal testing
  zones: SprintZone[];      // in order, lowest first
  default_zone_min: number; // default target zone (% velocity reduction)
  default_zone_max: number;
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
  distance_m: 10,
  test_loads: [15, 20, 25, 30, 35],
  zones: DEFAULT_SPRINT_ZONES,
  default_zone_min: 20,
  default_zone_max: 30,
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
  return {
    empty_sled_kg: num(r.empty_sled_kg, DEFAULT_SPRINT_SETTINGS.empty_sled_kg),
    distance_m: num(r.distance_m, DEFAULT_SPRINT_SETTINGS.distance_m),
    test_loads: loads.length ? loads : DEFAULT_SPRINT_SETTINGS.test_loads,
    zones,
    default_zone_min: num(r.default_zone_min, DEFAULT_SPRINT_SETTINGS.default_zone_min),
    default_zone_max: num(r.default_zone_max, DEFAULT_SPRINT_SETTINGS.default_zone_max),
    baseline_days: Math.max(1, num(r.baseline_days, DEFAULT_SPRINT_SETTINGS.baseline_days)),
  };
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
}

// The unresisted result a resisted attempt is compared with: from the
// most recent day (on or before the attempt, within baselineDays) with a
// qualifying unresisted sprint over the same distance, the fastest one.
export function findBaseline(
  attempts: SprintAttempt[],
  at: { date: string; distance_m: number },
  baselineDays: number
): Baseline | null {
  const target = dayNum(at.date);
  const pool = attempts.filter(
    (a) => a.kind === "unresisted" && qualifies(a) && Number(a.distance_m) === Number(at.distance_m) &&
      dayNum(a.date) <= target && target - dayNum(a.date) <= baselineDays
  );
  if (!pool.length) return null;
  const latest = pool.reduce((d, a) => (a.date > d ? a.date : d), pool[0].date);
  const best = pool.filter((a) => a.date === latest).sort(byTime)[0];
  return { time_s: Number(best.time_s), date: latest };
}

// After unresisted sprints change, the resisted attempts whose stored
// baseline is now different (so the caller can save just those).
export function baselineUpdates(attempts: SprintAttempt[], baselineDays: number) {
  const out: { id: string; baseline_time_s: number | null; baseline_date: string | null }[] = [];
  for (const a of attempts) {
    if (!isSled(a.kind)) continue;
    const b = findBaseline(attempts, a, baselineDays);
    const t = b?.time_s ?? null;
    const d = b?.date ?? null;
    if (Number(a.baseline_time_s ?? NaN) !== Number(t ?? NaN) || (a.baseline_date ?? null) !== d) {
      if (!(a.baseline_time_s == null && t == null && a.baseline_date == null && d == null)) {
        out.push({ id: a.id, baseline_time_s: t, baseline_date: d });
      }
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
export function testTable(attempts: SprintAttempt[], date: string, baselineDays: number, distanceM = 10): TestRow[] {
  const day = attempts.filter((a) => a.date === date && Number(a.distance_m) === Number(distanceM));
  const groups = new Map<string, SprintAttempt[]>();
  for (const a of day) {
    const k = comparableKey(a);
    groups.set(k, [...(groups.get(k) ?? []), a]);
  }
  const baseline = findBaseline(attempts, { date, distance_m: distanceM }, baselineDays);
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
}

export function progressionFlags(
  attempts: SprintAttempt[],
  prescription: SprintPrescription | null,
  settings: SprintSettings,
  today: string,
  opts: { retestWeeks?: number } = {}
): ProgressionFlag[] {
  const flags: ProgressionFlag[] = [];
  const distance = prescription?.distance_m ?? settings.distance_m;
  const baseline = findBaseline(attempts, { date: today, distance_m: distance }, settings.baseline_days);
  if (!baseline) {
    flags.push({ kind: "baseline", text: `No unresisted ${distance}m sprint in the last ${settings.baseline_days} days - record one so velocity reduction can be worked out.` });
  }
  const tests = testDates(attempts);
  const retestWeeks = opts.retestWeeks ?? 12;
  if (!tests.length) {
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
  unresisted: SprintProgressRow | null;
  resisted: SprintProgressRow[];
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
  end: string | null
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
      label: loadLabel(like),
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
  const rows = [...seen.values()].map(row).filter((r): r is SprintProgressRow => !!r);
  const unresisted = rows.filter((r) => r.total_kg === 0 && r.label === "Unresisted").sort((a, b) => a.distance_m - b.distance_m)[0] ?? null;
  const resisted = rows.filter((r) => r.label !== "Unresisted").sort((a, b) => a.total_kg - b.total_kg);

  const pbs: SprintReport["pbs"] = [];
  for (const a of counted) {
    if (inRange(a.date) && isNewPB(a, counted)) pbs.push({ date: a.date, label: loadLabel(a), time_s: Number(a.time_s) });
  }

  const competencies: SprintReport["competencies"] = [];
  const firstCompetent = new Map<string, SprintAttempt>();
  for (const a of history.filter((x) => x.valid && x.competent && x.verified)) {
    if (!firstCompetent.has(comparableKey(a))) firstCompetent.set(comparableKey(a), a);
  }
  for (const a of firstCompetent.values()) {
    const hadNotYet = history.some((x) => comparableKey(x) === comparableKey(a) && !x.competent && chrono(x, a) < 0);
    if (inRange(a.date) && hadNotYet) competencies.push({ date: a.date, label: `Competent at ${loadLabel(a).toLowerCase()}` });
  }

  const presc = [...prescriptions].sort((a, b) => a.created_at.localeCompare(b.created_at));
  const prescInRange = presc.filter((p) => inRange(p.created_at.slice(0, 10)));
  const comments: SprintReport["comments"] = [
    ...history.filter((a) => inRange(a.date) && a.coach_comment.trim()).map((a) => ({ date: a.date, label: loadLabel(a), text: a.coach_comment.trim() })),
    ...prescInRange.filter((p) => p.notes.trim()).map((p) => ({ date: p.created_at.slice(0, 10), label: DECISION_LABEL[p.decision] ?? "Review", text: p.notes.trim() })),
  ].sort((a, b) => a.date.localeCompare(b.date));

  const latest = presc.filter((p) => !end || p.created_at.slice(0, 10) <= end).pop();
  const priorities = latest ? [latest.emphasis.trim()].filter(Boolean).join(" ") : "";

  if (!unresisted && !resisted.length && !prescInRange.length && !comments.length) return null;
  return {
    unresisted,
    resisted,
    pbs,
    prescriptions: prescInRange.map((p) => ({ date: p.created_at.slice(0, 10), total_kg: Number(p.total_kg), decision: p.decision, emphasis: p.emphasis, notes: p.notes })),
    competencies: competencies.sort((a, b) => a.date.localeCompare(b.date)),
    comments,
    priorities,
  };
}

// Next attempt number for an athlete / day / condition.
export function nextAttemptNo(attempts: SprintAttempt[], athleteId: string, date: string, like: Pick<SprintAttempt, "kind" | "distance_m" | "total_kg">): number {
  const key = comparableKey(like);
  const same = attempts.filter((a) => a.athlete_id === athleteId && a.date === date && comparableKey(a) === key);
  return same.reduce((n, a) => Math.max(n, a.attempt_no), 0) + 1;
}
