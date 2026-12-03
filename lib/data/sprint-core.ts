import type { SupabaseClient } from "@supabase/supabase-js";
import { baselineUpdates, findBaseline, type SprintAttempt, type SprintKind, type SprintSettings } from "@/lib/sprint";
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

export const ATTEMPT_COLUMNS =
  "id, athlete_id, date, session_id, session_exercise_id, kind, context, distance_m, sled_mass_kg, added_kg, total_kg, time_s, attempt_no, competent, valid, verified, verified_by, verified_at, entered_by, coach_comment, protocol, baseline_time_s, baseline_date, created_at";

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

export async function insertAttempt(sb: SupabaseClient, a: NewAttempt, settings: SprintSettings): Promise<SprintAttempt> {
  const sled = a.kind === "unresisted" ? 0 : a.sled_mass_kg;
  const added = a.kind === "unresisted" ? 0 : a.added_kg;
  const problem = checkAttempt({ ...a, sled_mass_kg: sled, added_kg: added });
  if (problem) throw new Error(problem);
  const history = await listAthleteAttempts(sb, a.athlete_id);
  const baseline = a.kind === "unresisted" ? null : findBaseline(history, a, settings.baseline_days);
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
    })
    .select(ATTEMPT_COLUMNS)
    .single();
  if (error) throw error;
  const saved = toNum(data);
  if (saved.kind === "unresisted") await refreshBaselines(sb, saved.athlete_id, settings);
  if (saved.session_exercise_id) await syncExerciseLog(sb, saved.session_exercise_id);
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
  if (saved.session_exercise_id) await syncExerciseLog(sb, saved.session_exercise_id);
  return saved;
}

export async function deleteAttempt(sb: SupabaseClient, id: string, settings: SprintSettings): Promise<void> {
  const { data: before, error: bErr } = await sb.from("sprint_attempts").select("athlete_id, kind, session_exercise_id").eq("id", id).single();
  if (bErr) throw bErr;
  const { error } = await sb.from("sprint_attempts").delete().eq("id", id);
  if (error) throw error;
  if (before.kind === "unresisted") await refreshBaselines(sb, before.athlete_id, settings);
  if (before.session_exercise_id) await syncExerciseLog(sb, before.session_exercise_id);
}

export async function refreshBaselines(sb: SupabaseClient, athleteId: string, settings: SprintSettings): Promise<void> {
  const all = await listAthleteAttempts(sb, athleteId);
  for (const u of baselineUpdates(all, settings.baseline_days)) {
    const { error } = await sb.from("sprint_attempts").update({ baseline_time_s: u.baseline_time_s, baseline_date: u.baseline_date }).eq("id", u.id);
    if (error) throw error;
  }
}

// The exercise's log, rebuilt from its attempts: one done set per attempt
// (attempt order), padded with empty sets up to what was prescribed.
// Invalid attempts still count as done sprints (they were run).
export async function syncExerciseLog(sb: SupabaseClient, sessionExerciseId: string): Promise<void> {
  const [{ data: ex }, { data: rows }] = await Promise.all([
    sb.from("session_exercises").select("sets, reps").eq("id", sessionExerciseId).maybeSingle(),
    sb.from("sprint_attempts").select("kind, total_kg, time_s, attempt_no, created_at").eq("session_exercise_id", sessionExerciseId)
      .order("created_at", { ascending: true }),
  ]);
  if (!ex) return;
  const reps = parseInt(String(ex.reps ?? "")) || 1;
  const log: PSSetLog[] = (rows ?? []).map((r: any) => {
    const set = emptyPSSetLog(reps);
    set.done = true;
    set.single_value = true;
    set.rep_metrics = set.rep_metrics.map(() => ({ time: String(Number(r.time_s)) }));
    if (r.kind !== "unresisted") set.set_metrics = { load: String(Number(r.total_kg)) };
    return set;
  });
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
