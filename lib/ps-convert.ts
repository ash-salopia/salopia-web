// Switching one exercise in a Strength session between a kg x reps lift
// and a Power/Speed exercise (0157 is_power_speed) - contrast pairs and
// quad sets like Back Squat + Box Jump, or RDL + Sled Sprint.
//
// Pure (no Supabase) so the session builder, the AI builds and tests can
// all use it.

import type { LibraryEntry, SessionExercise } from "@/types";
import { buildPSLog, isPSMetricKey, normalizePSLog, resolveTrackedMetrics, PS_METRIC_ORDER, type PSExercise, type PSMetricKey } from "@/lib/ps-metrics";

/** A library exercise that is Power/Speed only (Box Jump, CMJ, sled sprint) - not one also tagged Strength (Jump Squat, Power Clean). */
export function isPSOnlyLibraryEntry(entry: Pick<LibraryEntry, "types"> | null | undefined): boolean {
  const t = entry?.types ?? [];
  return t.includes("Power/Speed") && !t.includes("Strength");
}

function libraryMetrics(entry: Partial<LibraryEntry> | null | undefined): PSMetricKey[] {
  const raw = Array.isArray(entry?.default_ps_metrics) ? entry!.default_ps_metrics : [];
  const clean = raw.filter(isPSMetricKey);
  if (clean.length) return PS_METRIC_ORDER.filter((k) => clean.includes(k));
  const legacy: Record<string, PSMetricKey | null> = {
    time_s: "time", height_cm: "height", distance_m: "distance", rsi: "rsi", power_w: "power", velocity_ms: "velocity", none: null,
  };
  const m = entry?.default_measurement_type ? legacy[entry.default_measurement_type] : null;
  return m ? [m] : [];
}

/** Fields that turn an exercise into a Power/Speed one, set up from its library entry when there is one. */
export function toPSPatch(
  ex: Pick<SessionExercise, "sets" | "reps">,
  entry?: Partial<LibraryEntry> | null,
): Partial<SessionExercise> & Record<string, unknown> {
  const sets = Math.max(1, ex.sets || 3);
  const repsNum = parseInt(String(entry?.reps || ex.reps || ""), 10);
  const reps = isFinite(repsNum) && repsNum > 0 && repsNum <= 20 ? repsNum : 5;
  const patch: Record<string, unknown> = {
    is_power_speed: true,
    reps: String(reps),
    tempo: "",
    use_percent_1rm: false,
    use_rir: false,
    is_bodyweight: false,
    track_velocity: false,
    track_pause: false,
    intensity_label: entry?.default_ps_quality ?? null,
    ps_tracked_metrics: libraryMetrics(entry),
    completion_only: !!entry?.default_completion_only,
    count_contacts: entry?.default_count_contacts !== false,
    log: buildPSLog(sets, reps),
  };
  if (entry?.default_sprint_kind) patch.sprint_kind = entry.default_sprint_kind;
  return patch as Partial<SessionExercise> & Record<string, unknown>;
}

/** Fields that turn a Power/Speed exercise back into a kg x reps lift. */
export function toStrengthPatch(
  ex: Pick<SessionExercise, "sets"> & { sprint_kind?: unknown },
): Partial<SessionExercise> & Record<string, unknown> {
  const sets = Math.max(1, ex.sets || 3);
  const patch: Record<string, unknown> = {
    is_power_speed: false,
    tempo: "2-0-2",
    intensity_label: null,
    ps_tracked_metrics: null,
    completion_only: false,
    distance: null,
    contacts: null,
    count_contacts: true,
    log: Array.from({ length: sets }, () => ({ weight: "", done: false, reps: "" })),
  };
  if (ex.sprint_kind) patch.sprint_kind = null;
  return patch as Partial<SessionExercise> & Record<string, unknown>;
}

/** Message for a save that failed because migration 0157 hasn't been run. */
export function psColumnMissing(message: string): boolean {
  return /is_power_speed/.test(message) && /(column|schema cache)/i.test(message);
}
export const PS_MIGRATION_HINT = "Power/Speed exercises in a Strength session need database update 0157 - run supabase/migrations/0157_power_speed_exercise_flag.sql in the Supabase SQL editor.";

/** A prescribed exercise (session row or programme snapshot) as the Power/Speed card's shape. */
export function asPSExercise(ex: Record<string, any>): PSExercise {
  const reps = parseInt(String(ex.reps ?? "")) || 4;
  const tracked = resolveTrackedMetrics(ex.ps_tracked_metrics, ex.tempo, ex.intensity_label);
  return {
    id: ex.id,
    name: ex.name ?? "",
    order: ex.order ?? "",
    quality: ex.intensity_label ?? "",
    tracked_metrics: tracked,
    completion_only: !!ex.completion_only,
    sets: ex.sets ?? 3,
    reps,
    distance: ex.distance ?? "",
    rest: ex.rest ?? "",
    contacts: ex.contacts ?? null,
    count_contacts: ex.count_contacts ?? true,
    surface: ex.target_load ?? "",
    notes: ex.notes ?? "",
    video_url: ex.video_url ?? "",
    sprint_kind: ex.sprint_kind,
    log: normalizePSLog(ex.log, reps, tracked),
    sort_order: ex.sort_order ?? 0,
  };
}

/** The prescription fields the Power/Speed card edits, back in column names (no log). */
export function psPrescriptionPatch(u: PSExercise): Record<string, unknown> {
  return {
    name: u.name,
    order: u.order,
    sets: u.sets,
    reps: String(u.reps),
    rest: u.rest,
    notes: u.notes,
    distance: u.distance,
    contacts: u.contacts ?? null,
    count_contacts: u.count_contacts,
    intensity_label: u.quality,
    ps_tracked_metrics: u.tracked_metrics,
    completion_only: u.completion_only,
    target_load: u.surface,
    video_url: u.video_url,
    ...(u.sprint_kind !== undefined ? { sprint_kind: u.sprint_kind } : {}),
  };
}
