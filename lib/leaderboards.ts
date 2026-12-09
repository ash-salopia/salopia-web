// Community leaderboards — pure compute. Age-banded, sex-split rankings for
// coach-picked strength lifts (relative ÷BW and/or absolute kg) and testing
// metrics (best recorded value). No Supabase here — the data-fetch layers
// (lib/data/leaderboards.ts for the coach, the athlete-link route for the
// athlete app) hand this the rows it needs.

export interface AgeBand {
  label: string;
  min: number;
  max: number | null; // null = open-ended top band
}

// Youth bands mirror the org's testing benchmarks (any range topping out at
// 15 or below); 16–17 and 18+ are always added on top. Falls back to a
// standard youth set when the org has no benchmarks.
export function leaderboardAgeBands(
  benchmarkRanges: { age_min: number | null; age_max: number | null }[]
): AgeBand[] {
  const youth = new Map<string, AgeBand>();
  for (const r of benchmarkRanges) {
    if (r.age_min == null || r.age_max == null || r.age_max > 15) continue;
    youth.set(`${r.age_min}-${r.age_max}`, { label: "", min: r.age_min, max: r.age_max });
  }
  let bands = Array.from(youth.values()).sort((a, b) => a.min - b.min);
  if (bands.length === 0) {
    bands = [
      { label: "", min: 8, max: 9 }, { label: "", min: 10, max: 11 },
      { label: "", min: 12, max: 13 }, { label: "", min: 14, max: 15 },
    ];
  }
  // Close any gap below 16, so every youth age has a band. The built-in
  // norms run 13-14 then 15-16 (skipped above, as it reaches past 15), which
  // used to leave 15-year-olds on no leaderboard at all.
  const lastMax = bands.length ? Math.max(...bands.map((b) => b.max ?? 0)) : null;
  if (lastMax != null && lastMax < 15) bands.push({ label: "", min: lastMax + 1, max: 15 });
  return [
    ...bands.map((b) => ({ ...b, label: b.min === b.max ? `${b.min}` : `${b.min}–${b.max}` })),
    { label: "16–17", min: 16, max: 17 },
    { label: "18+", min: 18, max: null },
  ];
}

// Left/right tests that still rank on one number - the better side
// (Side Plank and Grip Strength, recorded per side since 0150). Other
// left/right tests (505, Single Leg CMJ, FMS) stay off leaderboards and
// test goals, as before.
export function rankedOnBestSide(name: string): boolean {
  return /side\s*plank|grip/i.test(name);
}

/** Can this test metric have a leaderboard / test goal? */
export function leaderboardMetricAllowed(m: { name: string; is_bilateral: boolean }): boolean {
  return !m.is_bilateral || rankedOnBestSide(m.name);
}

export function bandForAge(age: number | null, bands: AgeBand[]): AgeBand | null {
  if (age == null) return null;
  return bands.find((b) => age >= b.min && (b.max == null || age <= b.max)) ?? null;
}

// Same as lib/data/testing.ts's ageInYears — duplicated here so this pure
// module (and the athlete-link route) doesn't import the client testing lib.
export function ageInYears(dateOfBirth: string | null, onDate: string): number | null {
  if (!dateOfBirth) return null;
  const dob = new Date(dateOfBirth + "T00:00:00Z");
  const on = new Date(onDate + "T00:00:00Z");
  let age = on.getUTCFullYear() - dob.getUTCFullYear();
  const m = on.getUTCMonth() - dob.getUTCMonth();
  if (m < 0 || (m === 0 && on.getUTCDate() < dob.getUTCDate())) age--;
  return age;
}

// ── Inputs ────────────────────────────────────────────────────────────────────

export interface LbAthlete {
  id: string;
  name: string; // full name; firstNameOnly is applied here
  sex: "male" | "female" | null;
  age: number | null;
  bodyweightKg: number | null;
  hideFromFeed: boolean;
  firstNameOnly: boolean;
}

export interface LbStrengthPB {
  athleteId: string;
  exerciseName: string;
  weightKg: number | null;
}

export interface LbTestBest {
  athleteId: string;
  metricId: string;
  metricName: string;
  unit: string;
  lowerIsBetter: boolean;
  value: number;
}

export interface LbStrengthPick {
  name: string;
  relative: boolean;
  absolute: boolean;
}

// A group/squad the viewer can filter the boards to. `athleteIds` is the
// group's full membership; the view intersects it with each board's entries.
export interface LbSquad {
  id: string;
  name: string;
  athleteIds: string[];
}

export interface LbConfig {
  strengthExercises: LbStrengthPick[];
  // null = every eligible testing metric; an array = only those metric ids.
  testMetrics?: string[] | null;
}

// ── Output ────────────────────────────────────────────────────────────────────

export interface LeaderboardEntry {
  athleteId: string;
  name: string;        // display name, honouring the athlete's first-name-only preference
  firstName: string;   // for compact table/cell display
  lastInitial: string | null; // surname initial, for disambiguating a shared first name (null if first-name-only)
  age: number | null;
  sex: "male" | "female";
  bandLabel: string;
  value: number;
  displayValue: string;
  rank: number;
}

export interface LeaderboardBoard {
  id: string;
  title: string;
  source: "strength" | "testing";
  mode: "relative" | "absolute" | "value";
  unit: string;
  lowerIsBetter: boolean;
  entries: LeaderboardEntry[];
}

// ── Compute ───────────────────────────────────────────────────────────────────

function nameBits(a: LbAthlete): { name: string; firstName: string; lastInitial: string | null } {
  const parts = a.name.trim().split(/\s+/);
  const first = parts[0] ?? a.name;
  const last = parts.length > 1 ? parts[parts.length - 1] : "";
  return {
    name: a.firstNameOnly ? first : a.name,
    firstName: first,
    lastInitial: a.firstNameOnly || !last ? null : last[0].toUpperCase(),
  };
}

function fmt(n: number, unit: string): string {
  const abs = Math.abs(n);
  const dp = abs >= 100 ? 0 : abs >= 10 ? 1 : 2;
  return `${n.toFixed(dp)}${unit ? (unit.startsWith("×") || unit === "%" ? unit : ` ${unit}`) : ""}`;
}

// Rank a board's raw rows within each (sex, age band) group.
function rankGroups(
  rows: { athleteId: string; name: string; firstName: string; lastInitial: string | null; age: number | null; sex: "male" | "female"; bandLabel: string; value: number; displayValue: string }[],
  lowerIsBetter: boolean
): LeaderboardEntry[] {
  const byGroup = new Map<string, typeof rows>();
  for (const r of rows) {
    const k = `${r.sex}:${r.bandLabel}`;
    if (!byGroup.has(k)) byGroup.set(k, []);
    byGroup.get(k)!.push(r);
  }
  const out: LeaderboardEntry[] = [];
  for (const group of byGroup.values()) {
    group.sort((a, b) => (lowerIsBetter ? a.value - b.value : b.value - a.value));
    group.forEach((r, i) => out.push({ ...r, rank: i + 1 }));
  }
  return out;
}

export function computeLeaderboards(
  athletes: LbAthlete[],
  strengthPBs: LbStrengthPB[],
  testBests: LbTestBest[],
  config: LbConfig,
  bands: AgeBand[]
): LeaderboardBoard[] {
  const byId = new Map(athletes.map((a) => [a.id, a]));
  const eligible = (a: LbAthlete | undefined): a is LbAthlete =>
    !!a && !a.hideFromFeed && (a.sex === "male" || a.sex === "female") && bandForAge(a.age, bands) != null;

  const boards: LeaderboardBoard[] = [];

  // Best PB weight per (athlete, exercise-name-lowercased)
  const bestPB = new Map<string, number>();
  for (const pb of strengthPBs) {
    if (pb.weightKg == null || pb.weightKg <= 0) continue;
    const k = `${pb.athleteId}::${pb.exerciseName.toLowerCase()}`;
    if (!bestPB.has(k) || pb.weightKg > bestPB.get(k)!) bestPB.set(k, pb.weightKg);
  }

  for (const pick of config.strengthExercises) {
    const exName = pick.name;
    const lower = exName.toLowerCase();
    const modes: ("relative" | "absolute")[] = [
      ...(pick.relative ? ["relative" as const] : []),
      ...(pick.absolute ? ["absolute" as const] : []),
    ];
    for (const mode of modes) {
      const rows = [];
      for (const a of athletes) {
        if (!eligible(a)) continue;
        const w = bestPB.get(`${a.id}::${lower}`);
        if (w == null) continue;
        if (mode === "relative" && (a.bodyweightKg == null || a.bodyweightKg <= 0)) continue;
        const value = mode === "relative" ? w / (a.bodyweightKg as number) : w;
        rows.push({
          athleteId: a.id, ...nameBits(a), age: a.age,
          sex: a.sex as "male" | "female", bandLabel: bandForAge(a.age, bands)!.label,
          value,
          displayValue: mode === "relative" ? `${value.toFixed(2)}×BW` : fmt(value, "kg"),
        });
      }
      if (rows.length === 0) continue;
      boards.push({
        id: `strength:${lower}:${mode}`,
        title: exName,
        source: "strength",
        mode,
        unit: mode === "relative" ? "×BW" : "kg",
        lowerIsBetter: false,
        entries: rankGroups(rows, false),
      });
    }
  }

  // Testing: best recorded value per (athlete, metric)
  const bestTest = new Map<string, LbTestBest>();
  for (const t of testBests) {
    const k = `${t.athleteId}::${t.metricId}`;
    const cur = bestTest.get(k);
    if (!cur || (t.lowerIsBetter ? t.value < cur.value : t.value > cur.value)) bestTest.set(k, t);
  }
  const metrics = new Map<string, { name: string; unit: string; lowerIsBetter: boolean }>();
  for (const t of testBests) metrics.set(t.metricId, { name: t.metricName, unit: t.unit, lowerIsBetter: t.lowerIsBetter });

  const metricAllow = config.testMetrics ? new Set(config.testMetrics) : null;
  for (const [metricId, meta] of metrics) {
    if (metricAllow && !metricAllow.has(metricId)) continue;
    const rows = [];
    for (const a of athletes) {
      if (!eligible(a)) continue;
      const best = bestTest.get(`${a.id}::${metricId}`);
      if (!best) continue;
      rows.push({
        athleteId: a.id, ...nameBits(a), age: a.age,
        sex: a.sex as "male" | "female", bandLabel: bandForAge(a.age, bands)!.label,
        value: best.value,
        displayValue: fmt(best.value, meta.unit),
      });
    }
    if (rows.length === 0) continue;
    boards.push({
      id: `testing:${metricId}`,
      title: meta.name,
      source: "testing",
      mode: "value",
      unit: meta.unit,
      lowerIsBetter: meta.lowerIsBetter,
      entries: rankGroups(rows, meta.lowerIsBetter),
    });
  }

  return boards.sort((a, b) => a.source.localeCompare(b.source) || a.title.localeCompare(b.title) || a.mode.localeCompare(b.mode));
}

/** Estimated 1RM from a PB row: the e1rm lane as stored, or Epley on a heaviest-weight set of 1-12 reps. */
export function e1rmOfPB(p: Record<string, unknown>): number | null {
  if (p.pb_type === "e1rm") return p.e1rm_kg == null ? null : Number(p.e1rm_kg);
  const w = p.weight_kg == null ? null : Number(p.weight_kg);
  if (w == null || !(w > 0)) return null;
  const reps = p.reps == null ? 1 : Number(p.reps);
  if (!(reps >= 1) || reps > 12) return null;
  return Math.round(w * (1 + reps / 30) * 10) / 10; // Epley, as lib/pb-detect.ts
}

// ── Data assembly (client-agnostic) ──────────────────────────────────────────
// Runs the four reads and hands the rows to computeLeaderboards. `supabase`
// is any Supabase client (browser or service-role) — this module stays free
// of client/server imports so the athlete-link route can use it too.

// Any Supabase client — typed loosely so this module has no client/server
// import (the athlete-link route uses it with a service-role client).
type QueryClient = { from: (table: string) => any }; // eslint-disable-line @typescript-eslint/no-explicit-any

// opts scope the reads for the service-role (RLS-less) caller. The coach
// client omits them — its RLS already limits every read to the org.
export async function buildLeaderboards(
  supabase: QueryClient,
  config: LbConfig,
  athletes: LbAthlete[],
  opts: { athleteIds?: string[]; metricIds?: string[]; strengthBasis?: "heaviest" | "e1rm" } = {}
): Promise<{ boards: LeaderboardBoard[]; bands: AgeBand[] }> {
  // pb_type='weight' explicitly (0110 added 'e1rm'/'volume' lanes that
  // also carry a non-null weight_kg for display elsewhere) - the
  // leaderboard is specifically about heaviest weight ever lifted. The Gym
  // Screen's lift boards rank estimated 1RM instead, so a heavy single
  // doesn't beat a strong set of five: the best of the e1rm lane (e1rm_kg)
  // and Epley on each heaviest-weight PB (weight x reps, up to 12 reps -
  // the e1rm lane only exists from 0110, so older lifts come from here).
  const e1rm = opts.strengthBasis === "e1rm";
  const pbQ = () => {
    let q = e1rm
      ? supabase.from("personal_bests").select("id, athlete_id, exercise_name, pb_type, weight_kg, reps, e1rm_kg").in("pb_type", ["e1rm", "weight"])
      : supabase.from("personal_bests").select("athlete_id, exercise_name, weight_kg").eq("pb_type", "weight").not("weight_kg", "is", null);
    if (opts.athleteIds) q = q.in("athlete_id", opts.athleteIds);
    return q.order("id");
  };
  const sessQ = () => {
    let q = supabase.from("test_sessions").select("id, athlete_id");
    if (opts.athleteIds) q = q.in("athlete_id", opts.athleteIds);
    return q.order("id");
  };
  const resultQ = () => {
    let q = supabase.from("test_results").select("id, value, side, test_metric_id, test_session_id, test_metrics(name, unit, better_direction, is_bilateral)");
    if (opts.metricIds) q = q.in("test_metric_id", opts.metricIds);
    return q.order("id");
  };
  let benchQ = supabase.from("test_benchmarks").select("age_min, age_max");
  if (opts.metricIds) benchQ = benchQ.in("test_metric_id", opts.metricIds);
  // Paged: Supabase returns at most 1,000 rows per request.
  const all = async (make: () => any): Promise<{ data: Record<string, unknown>[] }> => { // eslint-disable-line @typescript-eslint/no-explicit-any
    const out: Record<string, unknown>[] = [];
    for (let p = 0; p < 50; p++) {
      const { data, error } = await make().range(p * 1000, p * 1000 + 999);
      if (error || !data) break;
      out.push(...data);
      if (data.length < 1000) break;
    }
    return { data: out };
  };
  const [pbRes, sessRes, resultRes, benchRes] = await Promise.all([all(pbQ), all(sessQ), all(resultQ), benchQ]);

  const bands = leaderboardAgeBands((benchRes.data ?? []) as { age_min: number | null; age_max: number | null }[]);

  const strengthPBs: LbStrengthPB[] = ((pbRes.data ?? []) as Record<string, unknown>[]).map((p) => ({
    athleteId: p.athlete_id as string,
    exerciseName: p.exercise_name as string,
    weightKg: e1rm ? e1rmOfPB(p) : (p.weight_kg as number | null),
  }));

  const sessById = new Map<string, string>(
    ((sessRes.data ?? []) as Record<string, unknown>[]).map((s) => [s.id as string, s.athlete_id as string])
  );
  const testBests: LbTestBest[] = [];
  for (const r of (resultRes.data ?? []) as Record<string, unknown>[]) {
    const m = (Array.isArray(r.test_metrics) ? r.test_metrics[0] : r.test_metrics) as
      | { name: string; unit: string | null; better_direction: string; is_bilateral: boolean }
      | undefined;
    if (!m) continue;
    // One number per athlete: single-sided tests, plus the better side of
    // Side Plank / Grip (bestTest below keeps the best value).
    if ((m.is_bilateral || r.side != null) && !rankedOnBestSide(m.name)) continue;
    const athleteId = sessById.get(r.test_session_id as string);
    if (!athleteId) continue;
    testBests.push({
      athleteId,
      metricId: r.test_metric_id as string,
      metricName: m.name,
      unit: m.unit ?? "",
      lowerIsBetter: m.better_direction === "lower",
      value: Number(r.value),
    });
  }

  return { boards: computeLeaderboards(athletes, strengthPBs, testBests, config, bands), bands };
}
