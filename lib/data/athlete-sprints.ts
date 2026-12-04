import "server-only";
import { unstable_noStore as noStore } from "next/cache";
import { createServiceRoleClient } from "@/lib/supabase-service";
import { getOrgSettingsForAthlete } from "@/lib/data/athlete-share-link";
import {
  insertSprint, updateAttempt, deleteAttempt, listAthleteAttempts, latestPrescription, listExternalBaselines,
} from "@/lib/data/sprint-core";
import { nextAttemptNo, guidelineFor, type ExternalBaseline, type SprintAttempt, type SprintGuideline, type SprintKind, type SprintPrescription, type SprintSettings } from "@/lib/sprint";

// Athlete-link side of resisted sprints (0143). Service role bypasses RLS,
// so every function takes the athlete id resolved from the share token
// and checks ownership itself: the exercise must sit in one of this
// athlete's sessions, and an athlete may only change or delete their own
// attempts that a coach hasn't checked yet.

export interface SprintExerciseInfo {
  id: string;
  session_id: string;
  name: string;
  sprint_kind: SprintKind;
  sets: number;
  reps: number;
  distance: string; // as the coach wrote it, e.g. "20m" or "5m, 10m, 20m"
  date: string;
}

async function ownedSprintExercise(athleteId: string, exerciseId: string): Promise<SprintExerciseInfo | null> {
  const sb = createServiceRoleClient();
  const { data: ex, error } = await sb
    .from("session_exercises")
    .select("id, session_id, name, sprint_kind, sets, reps, distance")
    .eq("id", exerciseId)
    .maybeSingle();
  if (error || !ex?.sprint_kind) return null;
  const { data: session } = await sb.from("sessions").select("athlete_id, date").eq("id", ex.session_id).maybeSingle();
  if (!session || session.athlete_id !== athleteId) return null;
  return {
    id: ex.id, session_id: ex.session_id, name: ex.name, sprint_kind: ex.sprint_kind, sets: ex.sets ?? 1,
    reps: parseInt(String(ex.reps ?? "")) || 1, distance: ex.distance ?? "", date: session.date,
  };
}

export interface SprintContext {
  exercise: SprintExerciseInfo;
  settings: SprintSettings;
  prescription: SprintPrescription | null;
  guideline: SprintGuideline;
  external: ExternalBaseline[]; // their unresisted Testing results (baselines)
  attempts: SprintAttempt[]; // this athlete's own history (for PBs, previous, feedback)
}

export async function getSprintContext(athleteId: string, exerciseId: string): Promise<SprintContext | null> {
  noStore();
  const exercise = await ownedSprintExercise(athleteId, exerciseId);
  if (!exercise) return null;
  const sb = createServiceRoleClient();
  const [settings, prescription, attempts, ath, external] = await Promise.all([
    getOrgSettingsForAthlete(athleteId).then((s) => s.sprint),
    latestPrescription(sb, athleteId),
    listAthleteAttempts(sb, athleteId),
    sb.from("athletes").select("date_of_birth").eq("id", athleteId).maybeSingle(),
    listExternalBaselines(sb, athleteId),
  ]);
  const guideline = guidelineFor(prescription, ath.data?.date_of_birth ?? null, settings, exercise.date);
  return { exercise, settings, prescription, guideline, external, attempts };
}

export async function addAthleteSprint(
  athleteId: string,
  exerciseId: string,
  input: { times: { distance_m: number; time_s: number }[]; added_kg?: number; sled_mass_kg?: number }
): Promise<SprintAttempt[] | null> {
  const ctx = await getSprintContext(athleteId, exerciseId);
  if (!ctx) return null;
  const { exercise, settings, prescription, attempts } = ctx;
  const sled = exercise.sprint_kind === "unresisted" ? 0 : Number(input.sled_mass_kg ?? prescription?.empty_sled_kg ?? settings.empty_sled_kg);
  const added = exercise.sprint_kind === "unresisted" ? 0 : Number(input.added_kg ?? 0);
  const times = input.times
    .map((t) => ({ distance_m: Number(t.distance_m), time_s: Number(t.time_s) }))
    .filter((t) => t.distance_m > 0 && t.distance_m <= 100 && t.time_s > 0)
    .slice(0, 6);
  if (!times.length) throw new Error("Enter a sprint time.");
  const like = { kind: exercise.sprint_kind, total_kg: sled + added };
  return insertSprint(createServiceRoleClient(), {
    athlete_id: athleteId,
    date: exercise.date,
    session_id: exercise.session_id,
    session_exercise_id: exercise.id,
    kind: exercise.sprint_kind,
    context: exercise.sprint_kind === "lv_assessment" ? "testing" : "training",
    sled_mass_kg: sled,
    added_kg: added,
    attempt_no: nextAttemptNo(attempts, athleteId, exercise.date, like),
    entered_by: "athlete",
    verified: false,
  }, times, settings);
}

async function ownUnverified(athleteId: string, attemptId: string): Promise<boolean> {
  const { data } = await createServiceRoleClient()
    .from("sprint_attempts")
    .select("athlete_id, entered_by, verified")
    .eq("id", attemptId)
    .maybeSingle();
  return !!data && data.athlete_id === athleteId && data.entered_by === "athlete" && !data.verified;
}

export async function editAthleteAttempt(athleteId: string, attemptId: string, patch: { time_s?: number; added_kg?: number }): Promise<SprintAttempt | null> {
  if (!(await ownUnverified(athleteId, attemptId))) return null;
  const settings = (await getOrgSettingsForAthlete(athleteId)).sprint;
  const clean: { time_s?: number; added_kg?: number } = {};
  if (patch.time_s != null) clean.time_s = Number(patch.time_s);
  if (patch.added_kg != null) clean.added_kg = Number(patch.added_kg);
  return updateAttempt(createServiceRoleClient(), attemptId, clean, settings);
}

export async function deleteAthleteAttempt(athleteId: string, attemptId: string): Promise<boolean> {
  if (!(await ownUnverified(athleteId, attemptId))) return false;
  const settings = (await getOrgSettingsForAthlete(athleteId)).sprint;
  await deleteAttempt(createServiceRoleClient(), attemptId, settings);
  return true;
}
