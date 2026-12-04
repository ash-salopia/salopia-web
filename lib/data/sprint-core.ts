import type { SupabaseClient } from "@supabase/supabase-js";
import { baselineUpdates, findBaseline, sprintDistanceFromName, type ExternalBaseline, type SprintAttempt, type SprintKind, type SprintSettings } from "@/lib/sprint";
import { emptyPSSetLog, type PSSetLog } from "@/lib/ps-metrics";

// Saving side of resisted sprints (0143), shared by the coach screens
// (browser client, RLS) and the athlete link API (service role - callers
// there must have checked the athlete owns what they're writing). Takes
// the client as a parameter so both can use it.
//
// Every write keeps two things in step:
//  1. stored baselines - a resisted attempt's velocity reduction is
//     worked out from the unresisted result current on its date, so
//     adding/changing an unresisted sprint updates the resisted ones it
//     is the baseline for;
//  2. the programmed exercise's normal log - one done set per attempt
//     (time, and sled load), so session completion, the athlete's history
//     and the existing Power/Speed charts see sprint attempts too.

// "*" so reads keep working whichever later columns (0144 rep_group,
// baseline_source) are present.
export const ATTEMPT_COLUMNS = "*";

export interface NewAttempt {
  athlete_id: string;
  date: string;
  session_id?: string | null;
  session_exercise_id?: string | null;
  kind: SprintKind;
  context?: "training" | "testing";
  distance_m: number;
  sled_mass_kg: number;
  added_kg: number;
  time_s: number;
  attempt_no: number;
  competent?: boolean;
  valid?: boolean;
  verified?: boolean;
  verified_by?: string | null;
  entered_by: "coach" | "athlete";
  coach_comment?: string;
  protocol?: string;
}

const toNum = (a: any): SprintAttempt => ({
  ...a,
  distance_m: Number(a.distance_m),
  sled_mass_kg: Number(a.sled_mass_kg),
  added_kg: Number(a.added_kg),
  total_kg: Number(a.total_kg),
  time_s: Number(a.time_s),
  baseline_time_s: a.baseline_time_s == null ? null : Number(a.baseline_time_s),
  coach_comment: a.coach_comment ?? "",
  protocol: a.protocol ?? "",
});

export async function listAthleteAttempts(sb: SupabaseClient, athleteId: string): Promise<SprintAttempt[]> {
  const { data, error } = await sb
    .from("sprint_attempts")
    .select(ATTEMPT_COLUMNS)
    .eq("athlete_id", athleteId)
    .order("date", { ascending: true })
    .order("created_at", { ascending: true });
  if (error) throw error;
  return (data ?? []).map(toNum);
}

export function checkAttempt(a: Pick<NewAttempt, "kind" | "time_s" | "distance_m" | "sled_mass_kg" | "added_kg">): string | null {
  if (!(a.time_s > 0) || a.time_s >= 60) return "Enter a sprint time in seconds.";
  if (!(a.distance_m > 0) || a.distance_m > 100) return "Enter a sprint distance in metres.";
  if (a.kind !== "unresisted" && (!(a.sled_mass_kg >= 0) || !(a.added_kg >= 0))) return "Sled and added mass can't be negative.";
  return null;
}

export async function insertAttempt(
  sb: SupabaseClient,
  a: NewAttempt,
  settings: SprintSettings,
  opts: { repGroup?: string | null; skipSync?: boolean } = {}
): Promise<SprintAttempt> {
  const sled = a.kind === "unresisted" ? 0 : a.sled_mass_kg;
  const added = a.kind === "unresisted" ? 0 : a.added_kg;
  const problem = checkAttempt({ ...a, sled_mass_kg: sled, added_kg: added });
  if (problem) throw new Error(problem);
  const [history, external] = await Promise.all([listAthleteAttempts(sb, a.athlete_id), listExternalBaselines(sb, a.athlete_id)]);
  const baseline = a.kind === "unresisted" ? null : findBaseline(history, a, settings.baseline_days, external);
  const verified = a.verified ?? a.entered_by === "coach";
  const { data, error } = await sb
    .from("sprint_attempts")
    .insert({
      athlete_id: a.athlete_id,
      date: a.date,
      session_id: a.session_id ?? null,
      session_exercise_id: a.session_exercise_id ?? null,
      kind: a.kind,
      context: a.context ?? "training",
      distance_m: a.distance_m,
      sled_mass_kg: sled,
      added_kg: added,
      time_s: a.time_s,
      attempt_no: a.attempt_no,
      competent: a.competent ?? true,
      valid: a.valid ?? true,
      verified,
      verified_by: verified ? a.verified_by ?? null : null,
      verified_at: verified ? new Date().toISOString() : null,
      entered_by: a.entered_by,
      coach_comment: a.coach_comment ?? "",
      protocol: a.protocol ?? "",
      baseline_time_s: baseline?.time_s ?? null,
      baseline_date: baseline?.date ?? null,
      ...(baseline ? { baseline_source: baseline.source } : {}),
      ...(opts.repGroup ? { rep_group: opts.repGroup } : {}),
    })
    .select(ATTEMPT_COLUMNS)
    .single();
  if (error) throw error;
  const saved = toNum(data);
  if (opts.skipSync) return saved;
  await refreshBaselines(sb, saved.athlete_id, settings);
  if (saved.session_exercise_id) await syncExerciseLog(sb, saved.session_exercise_id, settings.distance_m);
  return saved;
}

export type AttemptPatch = Partial<Pick<SprintAttempt,
  "time_s" | "added_kg" | "sled_mass_kg" | "competent" | "valid" | "verified" | "coach_comment" | "protocol" | "context" | "distance_m" | "attempt_no" | "date"
>> & { verified_by?: string | null };

export async function updateAttempt(sb: SupabaseClient, id: string, patch: AttemptPatch, settings: SprintSettings): Promise<SprintAttempt> {
  const { data: before, error: bErr } = await sb.from("sprint_attempts").select(ATTEMPT_COLUMNS).eq("id", id).single();
  if (bErr) throw bErr;
  const prev = toNum(before);
  const next = { ...prev, ...patch };
  if (next.kind === "unresisted") { next.sled_mass_kg = 0; next.added_kg = 0; }
  const problem = checkAttempt(next);
  if (problem) throw new Error(problem);
  const row: Record<string, unknown> = { ...patch };
  if (prev.kind === "unresisted") { delete row.sled_mass_kg; delete row.added_kg; }
  if (patch.verified === true && !prev.verified) row.verified_at = new Date().toISOString();
  if (patch.verified === false) { row.verified_at = null; row.verified_by = null; }
  const { data, error } = await sb.from("sprint_attempts").update(row).eq("id", id).select(ATTEMPT_COLUMNS).single();
  if (error) throw error;
  const saved = toNum(data);
  await refreshBaselines(sb, saved.athlete_id, settings);
  if (saved.session_exercise_id) await syncExerciseLog(sb, saved.session_exercise_id, settings.distance_m);
  return saved;
}

export async function deleteAttempt(sb: SupabaseClient, id: string, settings: SprintSettings): Promise<void> {
  const { data: before, error: bErr } = await sb.from("sprint_attempts").select("athlete_id, kind, session_exercise_id").eq("id", id).single();
  if (bErr) throw bErr;
  const { error } = await sb.from("sprint_attempts").delete().eq("id", id);
  if (error) throw error;
  if (before.kind === "unresisted") await refreshBaselines(sb, before.athlete_id, settings);
  if (before.session_exercise_id) await syncExerciseLog(sb, before.session_exercise_id, settings.distance_m);
}

// Re-checks every sled sprint's stored baseline (logged unresisted sprints
// and Testing results), saving only the ones that changed. Returns how
// many changed.
export async function refreshBaselines(sb: SupabaseClient, athleteId: string, settings: SprintSettings): Promise<number> {
  const [all, external] = await Promise.all([listAthleteAttempts(sb, athleteId), listExternalBaselines(sb, athleteId)]);
  const updates = baselineUpdates(all, settings.baseline_days, external);
  for (const u of updates) {
    const { error } = await sb.from("sprint_attempts").update({ baseline_time_s: u.baseline_time_s, baseline_date: u.baseline_date, baseline_source: u.baseline_source }).eq("id", u.id);
    if (error) throw error;
  }
  return updates.length;
}

// Unresisted times from Testing (e.g. a "10m Sprint" test): the best
// trial per test session, for metrics whose name gives a distance.
export async function listExternalBaselines(sb: SupabaseClient, athleteId: string): Promise<ExternalBaseline[]> {
  const { data, error } = await sb
    .from("test_sessions")
    .select("date, test_results(value, test_metrics(name, unit))")
    .eq("athlete_id", athleteId);
  if (error) return [];
  const best = new Map<string, ExternalBaseline>();
  for (const ts of (data ?? []) as any[]) {
    for (const r of ts.test_results ?? []) {
      const m = r.test_metrics;
      const distance = m ? sprintDistanceFromName(String(m.name ?? "")) : null;
      const unit = String(m?.unit ?? "").trim().toLowerCase();
      const v = Number(r.value);
      if (distance == null || !(v > 0) || (unit && unit !== "s" && unit !== "sec" && unit !== "secs")) continue;
      const k = `${ts.date}|${distance}`;
      const cur = best.get(k);
      if (!cur || v < cur.time_s) best.set(k, { date: ts.date, distance_m: distance, time_s: v });
    }
  }
  return [...best.values()];
}

// Saves one sprint: a row per distance timed (split gates), sharing an
// attempt number and rep_group. Blank distances are simply not timed.
export async function insertSprint(
  sb: SupabaseClient,
  base: Omit<NewAttempt, "distance_m" | "time_s">,
  times: { distance_m: number; time_s: number }[],
  settings: SprintSettings
): Promise<SprintAttempt[]> {
  const list = times.filter((t) => t.time_s > 0);
  if (!list.length) throw new Error("Enter at least one time.");
  const group = list.length > 1 ? crypto.randomUUID() : null;
  const out: SprintAttempt[] = [];
  for (const t of list) {
    out.push(await insertAttempt(sb, { ...base, ...t }, settings, { repGroup: group, skipSync: true }));
  }
  await refreshBaselines(sb, base.athlete_id, settings);
  if (base.session_exercise_id) await syncExerciseLog(sb, base.session_exercise_id, settings.distance_m);
  const ids = new Set(out.map((a) => a.id));
  return (await listAthleteAttempts(sb, base.athlete_id)).filter((a) => ids.has(a.id));
}

// The exercise's log, rebuilt from its attempts: one done set per sprint
// (split times of one sprint are one set; the main distance's time is
// shown), padded with empty sets up to what was prescribed. Invalid
// attempts still count as done sprints (they were run).
export async function syncExerciseLog(sb: SupabaseClient, sessionExerciseId: string, mainDistance = 10): Promise<void> {
  const [{ data: ex }, { data: all }] = await Promise.all([
    sb.from("session_exercises").select("sets, reps").eq("id", sessionExerciseId).maybeSingle(),
    sb.from("sprint_attempts").select("*").eq("session_exercise_id", sessionExerciseId)
      .order("created_at", { ascending: true }),
  ]);
  if (!ex) return;
  const reps = parseInt(String(ex.reps ?? "")) || 1;
  const byRep = new Map<string, any[]>();
  for (const r of (all ?? []) as any[]) {
    const k = r.rep_group ?? r.id;
    byRep.set(k, [...(byRep.get(k) ?? []), r]);
  }
  // One time per sprint (the main distance if it was timed, else the
  // longest split), filled into the prescribed sets × reps in order: with
  // 3 × 4, sprints 1-4 are set 1, 5-8 set 2... A set counts as done once
  // it has a sprint in it.
  const rows = [...byRep.values()].map((g) => g.find((r) => Number(r.distance_m) === mainDistance) ?? g[g.length - 1]);
  const log: PSSetLog[] = [];
  for (let i = 0; i < rows.length; i += reps) {
    const chunk = rows.slice(i, i + reps);
    const set = emptyPSSetLog(reps);
    set.done = true;
    set.rep_metrics = set.rep_metrics.map((_, j) => (chunk[j] ? { time: String(Number(chunk[j].time_s)) } : {}));
    const sled = chunk.find((r: any) => r.kind !== "unresisted");
    if (sled) set.set_metrics = { load: String(Number(sled.total_kg)) };
    log.push(set);
  }
  while (log.length < (ex.sets ?? 1)) log.push(emptyPSSetLog(reps));
  const { error } = await sb.from("session_exercises").update({ log }).eq("id", sessionExerciseId);
  if (error) throw error;
}

export async function latestPrescription(sb: SupabaseClient, athleteId: string) {
  const { data, error } = await sb
    .from("sprint_prescriptions")
    .select("*")
    .eq("athlete_id", athleteId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  return data ? normPrescription(data) : null;
}

export function normPrescription(p: any) {
  return {
    ...p,
    total_kg: Number(p.total_kg),
    empty_sled_kg: Number(p.empty_sled_kg),
    distance_m: Number(p.distance_m),
    target_time_s: p.target_time_s == null ? null : Number(p.target_time_s),
    zone_min_pct: p.zone_min_pct == null ? null : Number(p.zone_min_pct),
    zone_max_pct: p.zone_max_pct == null ? null : Number(p.zone_max_pct),
    emphasis: p.emphasis ?? "",
    notes: p.notes ?? "",
  };
}
