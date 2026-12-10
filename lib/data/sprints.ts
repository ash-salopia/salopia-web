import { createClient } from "@/lib/supabase-browser";
import { getOrgSettings, updateOrgSettings } from "@/lib/data/settings";
import { getMyOrganisationId } from "@/lib/data/athletes";
import {
  ATTEMPT_COLUMNS, insertSprint, updateAttempt, deleteAttempt, listAthleteAttempts, normPrescription, refreshBaselines, listExternalBaselines,
  type NewAttempt, type AttemptPatch,
} from "@/lib/data/sprint-core";
import type { SprintAttempt, SprintKind, SprintPrescription, SprintSettings, SprintDecision, ExternalBaseline } from "@/lib/sprint";
import { SPRINT_KIND_LABEL } from "@/lib/sprint";

// Coach side of resisted sprints (0143). RLS scopes every table here to
// the coach's organisation (via the athlete). Coach-entered attempts are
// verified as they're entered; athlete-entered ones wait for a check.

async function myCoachId(): Promise<string | null> {
  const { data: { user } } = await createClient().auth.getUser();
  return user?.id ?? null;
}

export async function getSprintSettings(): Promise<SprintSettings> {
  return (await getOrgSettings()).sprint;
}

export async function saveSprintSettings(sprint: SprintSettings): Promise<void> {
  await updateOrgSettings({ sprint });
}

// Sprint settings are the account owner's to change (same as on the Settings page).
export async function canEditSprintSettings(): Promise<boolean> {
  const supabase = createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return false;
  const { data } = await supabase.from("coaches").select("role").eq("id", user.id).maybeSingle();
  return data?.role === "owner";
}

export async function listSprintAttempts(athleteId: string): Promise<SprintAttempt[]> {
  return listAthleteAttempts(createClient(), athleteId);
}

// Several athletes at once (Sprint Station).
export async function listSprintAttemptsFor(athleteIds: string[]): Promise<SprintAttempt[]> {
  if (!athleteIds.length) return [];
  const { data, error } = await createClient()
    .from("sprint_attempts")
    .select(ATTEMPT_COLUMNS)
    .in("athlete_id", athleteIds)
    .order("date", { ascending: true })
    .order("created_at", { ascending: true });
  if (error) throw error;
  return (data ?? []).map((a: any) => ({
    ...a,
    distance_m: Number(a.distance_m), sled_mass_kg: Number(a.sled_mass_kg), added_kg: Number(a.added_kg),
    total_kg: Number(a.total_kg), time_s: Number(a.time_s),
    baseline_time_s: a.baseline_time_s == null ? null : Number(a.baseline_time_s),
  }));
}

// One sprint: a row per distance timed (split gates).
export async function addSprint(
  base: Omit<NewAttempt, "entered_by" | "verified_by" | "distance_m" | "time_s">,
  times: { distance_m: number; time_s: number }[],
  settings: SprintSettings
): Promise<SprintAttempt[]> {
  return insertSprint(createClient(), { ...base, entered_by: "coach", verified: true, verified_by: await myCoachId() }, times, settings);
}

// Unresisted times from Testing (e.g. "10m Sprint"), used as baselines.
export async function listSprintExternal(athleteId: string): Promise<ExternalBaseline[]> {
  return listExternalBaselines(createClient(), athleteId);
}

// Picks up Testing results (e.g. a new "10m Sprint" test) as baselines for
// sled sprints logged before them. Returns how many changed.
export async function refreshSprintBaselines(athleteId: string, settings: SprintSettings): Promise<number> {
  return refreshBaselines(createClient(), athleteId, settings);
}

export async function editSprintAttempt(id: string, patch: AttemptPatch, settings: SprintSettings): Promise<SprintAttempt> {
  const extra = patch.verified ? { verified_by: await myCoachId() } : {};
  return updateAttempt(createClient(), id, { ...patch, ...extra }, settings);
}

// "Count this day as a formal test": relabels sprints already logged
// (e.g. on the Sprint Station as training) as testing, or back again for
// Undo. Only the label changes - times, checks and baselines stay as they
// are. Returns the ids changed.
export async function setSprintContext(ids: string[], context: "training" | "testing"): Promise<string[]> {
  if (!ids.length) return [];
  const { data, error } = await createClient()
    .from("sprint_attempts")
    .update({ context })
    .in("id", ids)
    .select("id");
  if (error) throw error;
  return (data ?? []).map((r: { id: string }) => r.id);
}

export async function removeSprintAttempt(id: string, settings: SprintSettings): Promise<void> {
  return deleteAttempt(createClient(), id, settings);
}

// Athlete-entered attempts waiting for a coach check, across the account.
export interface UnverifiedAttempt extends SprintAttempt {
  athlete_name: string;
}

export async function listUnverifiedAttempts(): Promise<UnverifiedAttempt[]> {
  const { data, error } = await createClient()
    .from("sprint_attempts")
    .select(`${ATTEMPT_COLUMNS}, athletes(name)`)
    .eq("verified", false)
    .order("date", { ascending: false })
    .order("created_at", { ascending: true })
    .limit(300);
  if (error) {
    if (/sprint_attempts/.test(error.message)) return []; // 0143 not run yet
    throw error;
  }
  return (data ?? []).map((a: any) => ({
    ...a,
    athlete_name: a.athletes?.name ?? "Athlete",
    distance_m: Number(a.distance_m), sled_mass_kg: Number(a.sled_mass_kg), added_kg: Number(a.added_kg),
    total_kg: Number(a.total_kg), time_s: Number(a.time_s),
    baseline_time_s: a.baseline_time_s == null ? null : Number(a.baseline_time_s),
  }));
}

// ── Prescriptions (coach-approved sled loads; history kept) ───────────────

export async function listSprintPrescriptions(athleteId: string): Promise<SprintPrescription[]> {
  const { data, error } = await createClient()
    .from("sprint_prescriptions")
    .select("*")
    .eq("athlete_id", athleteId)
    .order("created_at", { ascending: true });
  if (error) throw error;
  return (data ?? []).map(normPrescription);
}

export async function listCurrentPrescriptions(athleteIds: string[]): Promise<Map<string, SprintPrescription>> {
  const out = new Map<string, SprintPrescription>();
  if (!athleteIds.length) return out;
  const { data, error } = await createClient()
    .from("sprint_prescriptions")
    .select("*")
    .in("athlete_id", athleteIds)
    .order("created_at", { ascending: true });
  if (error) throw error;
  for (const p of data ?? []) out.set(p.athlete_id, normPrescription(p)); // last one wins
  return out;
}

export async function addSprintPrescription(p: {
  athlete_id: string;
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
  guideline: "youth" | "adult";
}): Promise<SprintPrescription> {
  if (!(p.total_kg >= 0)) throw new Error("Enter the total sled mass.");
  if (p.total_kg > 0 && p.total_kg < p.empty_sled_kg) throw new Error("Total sled mass can't be less than the empty sled.");
  const { data, error } = await createClient()
    .from("sprint_prescriptions")
    .insert({ ...p, created_by: await myCoachId() })
    .select("*")
    .single();
  if (error) throw error;
  return normPrescription(data);
}

// ── Sprint Station: who's sprinting on a day ──────────────────────────────

export interface StationAthlete {
  id: string;
  name: string;
  group: string;
  date_of_birth: string | null;
  // Today's programmed sprint exercises, if any.
  exercises: { id: string; session_id: string; name: string; sprint_kind: SprintKind; sets: number; reps: number; distance: string }[];
}

export async function listStationAthletes(date: string): Promise<{ scheduled: StationAthlete[]; all: Omit<StationAthlete, "exercises">[]; logged: string[] }> {
  const supabase = createClient();
  const [{ data: athletes, error: aErr }, { data: sessions, error: sErr }, { data: loggedRows }] = await Promise.all([
    supabase.from("athletes").select("id, name, \"group\", date_of_birth").eq("archived", false).order("name"),
    supabase.from("sessions").select("id, athlete_id, session_exercises(id, name, sprint_kind, sets, reps, distance, opted_out)").eq("date", date),
    // Anyone with sprints already logged on this date (added by hand on a
    // tablet, or self-logged) - so going back to a day shows them again.
    supabase.from("sprint_attempts").select("athlete_id").eq("date", date),
  ]);
  if (aErr) throw aErr;
  if (sErr && !/sprint_kind/.test(sErr.message)) throw sErr;
  const all = (athletes ?? []).map((a: any) => ({ id: a.id, name: a.name, group: a.group ?? "", date_of_birth: a.date_of_birth ?? null }));
  const byId = new Map<string, StationAthlete>();
  for (const s of (sessions ?? []) as any[]) {
    for (const e of s.session_exercises ?? []) {
      if (!e.sprint_kind || e.opted_out) continue;
      const a = all.find((x) => x.id === s.athlete_id);
      if (!a) continue;
      const row: StationAthlete = byId.get(a.id) ?? { ...a, exercises: [] };
      row.exercises.push({
        id: e.id, session_id: s.id, name: e.name, sprint_kind: e.sprint_kind, sets: e.sets ?? 1,
        reps: parseInt(String(e.reps ?? "")) || 1, distance: e.distance ?? "",
      });
      byId.set(a.id, row);
    }
  }
  const logged = [...new Set(((loggedRows ?? []) as { athlete_id: string }[]).map((r) => r.athlete_id))]
    .filter((id) => all.some((a) => a.id === id));
  return { scheduled: [...byId.values()].sort((x, y) => x.name.localeCompare(y.name)), all, logged };
}

// ── Library: the three sprint exercises ───────────────────────────────────

export const SPRINT_LIBRARY: { name: string; kind: SprintKind; notes: string }[] = [
  { name: "10m Sprint (Unresisted)", kind: "unresisted", notes: "Timed 10m sprint, no sled. Maximal intent, full recovery between attempts." },
  { name: "10m Resisted Sled Sprint", kind: "resisted", notes: "Timed 10m sled sprint at the athlete's prescribed total sled mass. Technique first - stop the set if form breaks down." },
  { name: "10m Sled Load-Velocity Assessment", kind: "lv_assessment", notes: "Formal test: unresisted 10m, then the empty sled, then progressively heavier sled loads as competency allows." },
];

// Adds whichever of the three aren't in the library yet. Returns how many were added.
export async function addSprintLibraryEntries(): Promise<number> {
  const supabase = createClient();
  const organisation_id = await getMyOrganisationId();
  const { data: existing, error } = await supabase.from("library_entries").select("name");
  if (error) throw error;
  const have = new Set((existing ?? []).map((e: any) => String(e.name).trim().toLowerCase()));
  const rows = SPRINT_LIBRARY.filter((e) => !have.has(e.name.toLowerCase())).map((e) => ({
    organisation_id,
    name: e.name,
    types: ["Power/Speed"],
    video_url: "",
    sets: "4",
    reps: "1",
    time: "",
    rest: "2-3 min",
    target_load: "",
    tempo: "",
    notes: e.notes,
    default_ps_quality: "acceleration",
    default_ps_metrics: e.kind === "unresisted" ? ["time"] : ["load", "time"],
    default_sprint_kind: e.kind,
  }));
  if (!rows.length) return 0;
  const { error: insErr } = await supabase.from("library_entries").insert(rows);
  if (insErr) throw insErr;
  return rows.length;
}

export const sprintKindOptions = (Object.keys(SPRINT_KIND_LABEL) as SprintKind[]).map((k) => ({ value: k, label: SPRINT_KIND_LABEL[k] }));
