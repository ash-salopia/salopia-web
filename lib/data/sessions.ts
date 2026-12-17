import { toExerciseRow } from "@/lib/prescription";
import { buildPSLog } from "@/lib/ps-metrics";
import { createClient } from "@/lib/supabase-browser";
import { todayISO, addDaysISO } from "@/lib/date-utils";
import type { Session, SessionExercise, SessionType, SetLog } from "@/types";

// ------------------------------------------------------------
// Reading
// ------------------------------------------------------------

export async function listAllSessionDates(): Promise<{ athlete_id: string; date: string }[]> {
  const supabase = createClient();
  // Only the columns the dashboard's expiry calculation actually
  // needs - athlete_id and date - rather than fetching every
  // session's full exercise list, which the dashboard never reads.
  const { data, error } = await supabase.from("sessions").select("athlete_id, date");
  if (error) throw error;
  return data ?? [];
}

export interface SessionNoteAlert {
  sessionId: string;
  athleteId: string;
  athleteName: string;
  sessionName: string;
  date: string;
  note: string;
}

// Athlete session notes the coach hasn't acknowledged yet, for the
// dashboard's "Session comments" panel — org-wide via RLS, not scoped
// to a single athlete. Inner join on athletes with an archived filter
// so an archived athlete's outstanding notes drop off the dashboard,
// same as listAthletes() excludes them everywhere else.
export async function listUnacknowledgedSessionNotes(): Promise<SessionNoteAlert[]> {
  const supabase = createClient();
  const { data, error } = await supabase
    .from("sessions")
    .select("id, name, date, athlete_notes, athlete:athletes!inner(id, name)")
    .eq("athlete_notes_acknowledged", false)
    .not("athlete_notes", "is", null)
    .neq("athlete_notes", "")
    .eq("athlete.archived", false)
    .order("date", { ascending: false });
  if (error) throw error;
  return (data ?? []).map((s: any) => {
    const athlete = Array.isArray(s.athlete) ? s.athlete[0] : s.athlete;
    return {
      sessionId: s.id,
      athleteId: athlete?.id ?? "",
      athleteName: athlete?.name ?? "Athlete",
      sessionName: s.name,
      date: s.date,
      note: s.athlete_notes ?? "",
    };
  });
}

// Coach 👍/👎 on an athlete's session comment (0120), or null to clear.
// Reacting counts as reading it, so it also leaves the Dashboard panel.
// Pushes the athlete, best-effort.
export async function reactToSessionNote(
  sessionId: string,
  reaction: "up" | "down" | null,
  coachName: string
): Promise<void> {
  const supabase = createClient();
  const { error } = await supabase
    .from("sessions")
    .update(
      reaction
        ? { athlete_notes_reaction: reaction, athlete_notes_reaction_by: coachName, athlete_notes_reacted_at: new Date().toISOString(), athlete_notes_acknowledged: true }
        : { athlete_notes_reaction: null, athlete_notes_reaction_by: null, athlete_notes_reacted_at: null }
    )
    .eq("id", sessionId);
  if (error) throw error;
  if (reaction) {
    fetch("/api/session-comments/notify", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sessionId }),
    }).catch(() => {});
  }
}

export async function acknowledgeSessionNote(sessionId: string): Promise<void> {
  const supabase = createClient();
  const { error } = await supabase
    .from("sessions")
    .update({ athlete_notes_acknowledged: true })
    .eq("id", sessionId);
  if (error) throw error;
}

export async function listSessionsForAthlete(athleteId: string): Promise<Session[]> {
  const supabase = createClient();
  const { data, error } = await supabase
    .from("sessions")
    .select("*, session_exercises(*)")
    .eq("athlete_id", athleteId)
    .order("date", { ascending: true })
    // Same-day tiebreak the athlete app's getAthleteSessions already
    // applies (added there in 0049) - without it, two sessions sharing a
    // date have no defined order and different queries/query plans can
    // legitimately return them in different orders, which is exactly
    // what was reported live: a PDF-imported Plyo/Speed + Strength pair
    // on the same day showed Plyo-first here but Strength-first on the
    // athlete app (0104).
    .order("sort_order", { ascending: true })
    .order("created_at", { ascending: true });
  if (error) throw error;
  // Supabase returns the joined rows under the relation name —
  // normalise to the `exercises` field our types/UI expect.
  return (data ?? []).map((s) => ({
    ...s,
    exercises: (s.session_exercises ?? []).sort(
      (a: SessionExercise, b: SessionExercise) => a.sort_order - b.sort_order
    ),
  }));
}

// Same as listSessionsForAthlete but scoped to a date range (inclusive)
// - used by "Save as programme" in the session builder to gather the
// real sessions a coach wants to snapshot, without pulling the
// athlete's entire history. Excludes session_source "library" (the
// athlete's own informal, self-started sessions) since those were
// never coach-built and don't belong in a programme, same exclusion
// the Training Load Report already applies.
export async function listSessionsForAthleteInRange(
  athleteId: string,
  start: string,
  end: string
): Promise<Session[]> {
  const supabase = createClient();
  const { data, error } = await supabase
    .from("sessions")
    .select("*, session_exercises(*)")
    .eq("athlete_id", athleteId)
    .neq("session_source", "library")
    .gte("date", start)
    .lte("date", end)
    .order("date", { ascending: true });
  if (error) throw error;
  return (data ?? []).map((s) => ({
    ...s,
    exercises: (s.session_exercises ?? []).sort(
      (a: SessionExercise, b: SessionExercise) => a.sort_order - b.sort_order
    ),
  }));
}

// Same as listSessionsForAthlete but for several athletes in one
// query — used by the Live Group view, which needs every starred
// athlete's sessions (with exercises, for the tappable set dots) at
// once rather than fetching one athlete at a time.
// Supabase returns at most 1,000 rows per request, so this pages through
// them - a squad with a long history (or months booked ahead) otherwise
// silently loses everything after the first 1,000 sessions, oldest first,
// and Live Group shows "No upcoming sessions" (found 9 Dec 2026 on the
// demo: 1,814 sessions, cut off at 13 Nov). `from` / `to` limit the dates.
export async function listSessionsForAthletes(
  athleteIds: string[],
  range: { from?: string; to?: string } = {}
): Promise<Session[]> {
  if (!athleteIds.length) return [];
  const supabase = createClient();
  const PAGE = 1000;
  const rows: any[] = [];
  for (let start = 0; ; start += PAGE) {
    let q = supabase
      .from("sessions")
      .select("*, session_exercises(*)")
      .in("athlete_id", athleteIds);
    if (range.from) q = q.gte("date", range.from);
    if (range.to) q = q.lte("date", range.to);
    const { data, error } = await q
      .order("date", { ascending: true })
      .order("id", { ascending: true })
      .range(start, start + PAGE - 1);
    if (error) throw error;
    rows.push(...(data ?? []));
    if (!data || data.length < PAGE) break;
  }
  return rows.map((s) => ({
    ...s,
    exercises: (s.session_exercises ?? []).sort(
      (a: SessionExercise, b: SessionExercise) => a.sort_order - b.sort_order
    ),
  }));
}

export async function getSession(sessionId: string): Promise<Session | null> {
  const supabase = createClient();
  const { data, error } = await supabase
    .from("sessions")
    .select("*, session_exercises(*)")
    .eq("id", sessionId)
    .single();
  if (error) {
    if (error.code === "PGRST116") return null; // no rows
    throw error;
  }
  return {
    ...data,
    exercises: (data.session_exercises ?? []).sort(
      (a: SessionExercise, b: SessionExercise) => a.sort_order - b.sort_order
    ),
  };
}

// ------------------------------------------------------------
// Creating
// ------------------------------------------------------------

export interface NewExerciseInput {
  name: string;
  order?: string;
  sets?: number;
  reps?: string;
  time?: string;
  rest?: string;
  target_load?: string;
  tempo?: string;
  each_side?: boolean;
  is_bodyweight?: boolean;
  use_percent_1rm?: boolean;
  is_primer?: boolean;
  notes?: string;
  video_url?: string;
  // Power/Speed-specific — all optional, and every non-P/S caller leaves
  // them undefined so the columns stay null/false exactly as before
  // these existed. Lets a "power_speed" session built by the AI parse
  // pipeline (NotesSessionModal) arrive already configured — quality set,
  // metrics ticked, contacts filled in — instead of every exercise
  // needing that set up by hand after import, which is why a freshly
  // imported plyo session's "Plyo contacts" total previously always read
  // "-": nothing ever populated intensity_label/contacts on creation, so
  // PowerSpeedSummaryBar's `ex.quality === "plyometric"` check never
  // matched (0104).
  quality?: string;            // -> intensity_label column
  distance?: string;           // prescribed distance e.g. "20m"
  // Plyometric contacts-per-rep multiplier only - total contacts is
  // calculated automatically from sets × reps (PowerSpeedSummaryBar).
  // Omit/leave undefined for the normal one-contact-per-rep case.
  contacts?: number;
  tracked_metrics?: string[];  // -> ps_tracked_metrics column
  // Pause (s) box on each set (0090): from "5s pause" in voice / notes builds.
  track_pause?: boolean;
  target_pause?: string;
  completion_only?: boolean;
  // From the voice / notes builds ("@70/75/80%", "2 RIR", "VBT 0.8") -
  // ticks Use %1RM / Use Target RIR / Bar speed with the per-set values.
  set_percents?: string[];
  use_rir?: boolean;
  set_rir?: string[];
  track_velocity?: boolean;
  target_velocity?: string;
  // Whether this exercise's reps should count toward the session's
  // "Plyo contacts" total (plyometric quality only) - undefined defaults
  // to true (the column default) since most plyometric exercises
  // genuinely are ground contacts; only false for a movement like a med
  // ball throw that has no landing impact.
  count_contacts?: boolean;
  // A Power/Speed exercise inside a Strength session (0157) - a box jump
  // or sled sprint in a contrast pair. Logs P/S metrics, not kg x reps.
  is_power_speed?: boolean;
  sprint_kind?: import("@/lib/sprint").SprintKind | null;
}

// Default new-exercise prescription, overridable per call (0110: 3x8-12
// rather than a flat "8" - a hypertrophy rep range, not a single number,
// is the sensible blank-slate default a coach actually wants to adjust
// from rather than retype entirely).
export function exerciseDefaults(over: NewExerciseInput) {
  const sets = over.sets ?? 3;
  return {
    name: over.name ?? "",
    order: over.order ?? "",
    sets,
    reps: over.reps ?? "8-12",
    time: over.time ?? "",
    rest: over.rest ?? "",
    target_load: over.target_load ?? "",
    tempo: over.tempo ?? "2-0-2",
    each_side: over.each_side ?? false,
    is_bodyweight: over.is_bodyweight ?? false,
    use_percent_1rm: over.use_percent_1rm ?? false,
    is_primer: over.is_primer ?? false,
    notes: over.notes ?? "",
    video_url: over.video_url ?? "",
    session_notes: "",
    progress: "" as const,
    progress_reminder: false,
    log: Array.from({ length: sets }, () => ({ weight: "", done: false, reps: "" })) as SetLog[],
    distance: over.distance ?? null,
    contacts: over.contacts ?? null,
    intensity_label: over.quality ?? null,
    ps_tracked_metrics: over.tracked_metrics ?? null,
    completion_only: over.completion_only ?? false,
    count_contacts: over.count_contacts ?? true,
    // Always every key: several rows go in one insert, and PostgREST sends
    // null for a key some rows have and others don't - which breaks these
    // NOT NULL columns (one paused exercise among unpaused ones failed the
    // whole save).
    track_pause: !!over.track_pause,
    target_pause: over.track_pause ? over.target_pause ?? "" : "",
    set_percents: over.set_percents ?? [],
    use_rir: !!over.use_rir,
    set_rir: over.use_rir ? over.set_rir ?? [] : [],
    track_velocity: !!over.track_velocity,
    target_velocity: over.track_velocity ? over.target_velocity ?? "" : "",
    // Only when set, so builds keep working on a database without 0157 /
    // 0143 (see withPSFlagOnEveryRow for multi-row inserts).
    ...(over.is_power_speed ? {
      is_power_speed: true,
      tempo: over.tempo ?? "",
      log: buildPSLog(sets, parseInt(String(over.reps ?? ""), 10) || 5) as unknown as SetLog[],
    } : {}),
    ...(over.sprint_kind ? { sprint_kind: over.sprint_kind } : {}),
  };
}

// PostgREST fills a key missing from some rows of a multi-row insert with
// null, which a NOT NULL column rejects - so once any row is a P/S
// exercise, every row says true/false explicitly.
function withPSFlagOnEveryRow<T extends Record<string, unknown>>(rows: T[]): T[] {
  if (!rows.some((r) => "is_power_speed" in r)) return rows;
  return rows.map((r) => ({ ...r, is_power_speed: !!r.is_power_speed }));
}

export async function createSession(
  athleteId: string,
  type: SessionType,
  date: string,
  name: string,
  exercises: NewExerciseInput[],
  // Optional — populated when building from a parsed PDF/notes programme
  // whose warm-up/cool-down sections collapsed into free text rather than
  // individual exercises (see NotesSessionModal). Omitted by every other
  // caller, which is why this stays a trailing optional param rather than
  // widening every existing call site. `sessionNotes` is the general
  // notes box — the AI parse doesn't generate these, only warmupNotes/
  // cooldownNotes, so it's realistically always undefined here (0105 —
  // warmupNotes used to be saved into session_notes before warm-up got
  // its own column).
  notes?: { sessionNotes?: string; warmupNotes?: string; cooldownNotes?: string }
): Promise<Session> {
  const supabase = createClient();

  // Same-day sessions are ordered by sort_order (0049), which defaults
  // to 0 for every row - so without this, two sessions created back to
  // back for the same athlete+date (e.g. the PDF-import flow creating a
  // Power/Speed session then a Strength session) would both sit at 0,
  // leaving their relative order undefined/query-plan-dependent instead
  // of preserving creation order (0104). Mirrors addExercisesToSession's
  // max+1 pattern below.
  const { data: existingOnDay } = await supabase
    .from("sessions")
    .select("sort_order")
    .eq("athlete_id", athleteId)
    .eq("date", date)
    .order("sort_order", { ascending: false })
    .limit(1);
  const nextSortOrder = ((existingOnDay?.[0] as any)?.sort_order ?? -1) + 1;

  const { data: session, error: sessionError } = await supabase
    .from("sessions")
    .insert({
      athlete_id: athleteId,
      type,
      date,
      name,
      sort_order: nextSortOrder,
      session_notes: notes?.sessionNotes?.trim() || null,
      warmup_notes: notes?.warmupNotes?.trim() || null,
      cooldown_notes: notes?.cooldownNotes?.trim() || null,
    })
    .select()
    .single();
  if (sessionError) throw sessionError;

  // No fallback blank exercise — a session created with none should
  // land on the "+ Add exercise" empty state, same as after deleting
  // the last exercise, rather than always carrying a stray empty row
  // (which used to linger even after building the rest via notes/voice).
  if (!exercises.length) {
    return { ...session, exercises: [] };
  }

  const rows = withPSFlagOnEveryRow(exercises.map((e, i) => ({
    session_id: session.id,
    ...exerciseDefaults(e),
    sort_order: i,
  })));

  const { data: insertedExercises, error: exError } = await supabase
    .from("session_exercises")
    .insert(rows)
    .select();
  if (exError) throw exError;

  return { ...session, exercises: insertedExercises };
}

// ------------------------------------------------------------
// Updating
// ------------------------------------------------------------

export async function addExercisesToSession(
  sessionId: string,
  exercises: NewExerciseInput[]
): Promise<SessionExercise[]> {
  const supabase = createClient();

  // Find current max sort_order
  const { data: existing } = await supabase
    .from("session_exercises")
    .select("sort_order")
    .eq("session_id", sessionId)
    .order("sort_order", { ascending: false })
    .limit(1);

  const startOrder = ((existing?.[0] as any)?.sort_order ?? -1) + 1;

  const rows = withPSFlagOnEveryRow(exercises.map((e, i) => ({
    session_id: sessionId,
    ...exerciseDefaults(e),
    sort_order: startOrder + i,
  })));

  const { data, error } = await supabase
    .from("session_exercises")
    .insert(rows)
    .select();
  if (error) throw error;
  return data ?? [];
}

export async function updateSession(
  sessionId: string,
  patch: Partial<Pick<Session, "name" | "date" | "type" | "hyrox_type" | "hyrox_config" | "cardio_type" | "cardio_config" | "recovery_category" | "recovery_format" | "recovery_config" | "is_primer" | "session_notes" | "warmup_notes" | "cooldown_notes" | "session_notes_video_url" | "warmup_video_url" | "cooldown_video_url" | "session_notes_template_id" | "warmup_notes_template_id" | "cooldown_notes_template_id" | "duration_min" | "rpe" | "sport_config" | "time_of_day">>
): Promise<void> {
  const supabase = createClient();
  const { error } = await supabase.from("sessions").update(patch).eq("id", sessionId);
  if (error) throw error;
}

export async function updateExercise(
  exerciseId: string,
  patch: Partial<SessionExercise>
): Promise<void> {
  const supabase = createClient();
  const { error } = await supabase.from("session_exercises").update(patch).eq("id", exerciseId);
  if (error) throw error;
}

export async function deleteExercise(exerciseId: string): Promise<void> {
  const supabase = createClient();
  const { error } = await supabase.from("session_exercises").delete().eq("id", exerciseId);
  if (error) throw error;
}

// Re-inserts a full exercise snapshot verbatim (same id, same
// created_at, every logged set intact) - the undo path for
// deleteExercise. Nothing else has a foreign key into
// session_exercises, so this is a complete, self-contained restore;
// the caller is responsible for re-opening a gap in sort_order first
// if it wants the exercise back at its original position rather than
// wherever this insert's sort_order value happens to land it.
export async function restoreExercise(exercise: SessionExercise): Promise<SessionExercise> {
  const supabase = createClient();
  const { computed_targets, ...row } = exercise;
  const { data, error } = await supabase.from("session_exercises").insert(row).select().single();
  if (error) throw error;
  return data;
}

// Relocates an exercise to a different session (e.g. Tuesday's session
// to Monday's) instead of the delete-and-recreate a coach previously
// had to do — a true move, in place, so the athlete's logged sets/
// weights on it carry over untouched. Appended to the end of the
// target session (one extra read for its current max sort_order)
// rather than any specific position, since the coach can reorder it
// there afterwards same as any other exercise.
export async function moveExerciseToSession(
  exerciseId: string,
  targetSessionId: string
): Promise<void> {
  const supabase = createClient();
  const { data: existing, error: sortErr } = await supabase
    .from("session_exercises")
    .select("sort_order")
    .eq("session_id", targetSessionId)
    .order("sort_order", { ascending: false })
    .limit(1);
  if (sortErr) throw sortErr;
  const nextSortOrder = existing?.length ? existing[0].sort_order + 1 : 0;

  const { error } = await supabase
    .from("session_exercises")
    .update({ session_id: targetSessionId, sort_order: nextSortOrder })
    .eq("id", exerciseId);
  if (error) throw error;
}

export async function deleteSession(sessionId: string): Promise<void> {
  const supabase = createClient();
  // session_exercises cascade-delete with the session.
  const { error } = await supabase.from("sessions").delete().eq("id", sessionId);
  if (error) throw error;
}

// ------------------------------------------------------------
// Copy sessions / delete range
// ------------------------------------------------------------
// Ported from the prototype's copySessions/deleteRange. Copy takes
// every session for an athlete within a date range and duplicates it
// `weeks` times, each copy landing exactly 7×k days later than the
// original — e.g. copying a Mon/Wed/Fri week forward 3 times
// recreates that same week's structure for the next 3 weeks.
export interface CopySessionsResult {
  sourceCount: number;
  createdCount: number;
}

export async function copySessionsRange(
  athleteId: string,
  start: string,
  end: string,
  weeks: number
): Promise<CopySessionsResult> {
  const sourceSessions = await listSessionsForAthlete(athleteId);
  const src = sourceSessions.filter((s) => s.date >= start && s.date <= end);
  if (!src.length) return { sourceCount: 0, createdCount: 0 };

  const supabase = createClient();
  const newSessionRows = src.flatMap((s) =>
    Array.from({ length: weeks }, (_, k) => ({
      athlete_id: athleteId,
      name: s.name,
      date: addDaysISO(s.date, 7 * (k + 1)),
      type: s.type,
      hyrox_type: s.hyrox_type,
      hyrox_config: s.hyrox_config,
      cardio_type: s.cardio_type,
      cardio_config: s.cardio_config,
      recovery_category: s.recovery_category,
      recovery_format: s.recovery_format,
      recovery_config: s.recovery_config,
      // Track the original session so the coach can propagate exercise
      // changes to all future copies. Carry forward existing source if
      // these source sessions were themselves copies.
      source_session_id: s.source_session_id ?? s.id,
      _sourceSessionId: s.id,
    }))
  );

  // Insert sessions in one batch, then map the returned rows back to
  // their source by array position (Supabase preserves insert order).
  const rowsForInsert = newSessionRows.map(({ _sourceSessionId, ...rest }) => rest);
  const { data: createdSessions, error: sessErr } = await supabase
    .from("sessions")
    .insert(rowsForInsert)
    .select();
  if (sessErr) throw sessErr;

  const exerciseRows = createdSessions.flatMap((sess, i) => {
    const sourceId = newSessionRows[i]._sourceSessionId;
    const sourceSession = src.find((s) => s.id === sourceId);
    // Every prescribed field (Power/Speed set-up included) via the shared
    // list; the log starts fresh - copies are not-yet-trained sessions.
    return (sourceSession?.exercises ?? []).map((e, sortIdx) =>
      toExerciseRow(e as unknown as Record<string, unknown>, sess.id, sortIdx));
  });

  if (exerciseRows.length) {
    const { error: exErr } = await supabase.from("session_exercises").insert(exerciseRows);
    if (exErr) throw exErr;
  }

  return { sourceCount: src.length, createdCount: createdSessions.length };
}

export async function deleteSessionsRange(athleteId: string, start: string, end: string): Promise<number> {
  const supabase = createClient();
  const { data, error } = await supabase
    .from("sessions")
    .delete()
    .eq("athlete_id", athleteId)
    .gte("date", start)
    .lte("date", end)
    .select("id");
  if (error) throw error;
  return data?.length ?? 0;
}

// ------------------------------------------------------------
// Apply to future sessions
// ------------------------------------------------------------
// Ported from the prototype's applyToFutureSessions. With a real
// database this is actually simpler than the React-state version we
// had to debug carefully there (see build history — React 18 batches
// setState calls, which caused a counting bug we had to work around).
// Here it's a straightforward two-step: count matches, then update them.
export async function applyToFutureSessions(
  athleteId: string,
  exerciseName: string,
  fromDate: string,
  patch: Partial<Pick<SessionExercise, "sets" | "reps" | "time" | "rest" | "target_load" | "tempo" | "each_side">>
): Promise<number> {
  const supabase = createClient();
  const targetName = exerciseName.trim().toLowerCase();

  // Find every future session for this athlete, then the matching
  // exercise rows within them, in one query using a join.
  const { data: matches, error: findError } = await supabase
    .from("session_exercises")
    .select("id, sessions!inner(athlete_id, date)")
    .eq("sessions.athlete_id", athleteId)
    .gt("sessions.date", fromDate)
    .ilike("name", targetName);
  if (findError) throw findError;
  if (!matches || matches.length === 0) return 0;

  const ids = matches.map((m) => m.id);
  const { error: updateError } = await supabase
    .from("session_exercises")
    .update(patch)
    .in("id", ids);
  if (updateError) throw updateError;

  return ids.length;
}

// ------------------------------------------------------------
// Propagate all exercise changes to future copies of a session
// ------------------------------------------------------------
// Used by the "Update future occurrences" feature on the session
// editor. Finds future sessions that share the same source as the
// current session, then syncs:
//   NOTES — session_notes (coach's own notes) filled in from the
//           source session's current value, but only on targets that
//           don't already have their own notes (never overwrites a
//           note the coach has customized on that occurrence)
//   ADD  — exercises in source not yet in target
//   UPDATE — prescription fields (sets/reps/etc.) for matching exercises
//            leaving any logged weight/reps data untouched
//   DELETE — exercises in target but not source, only if no sets logged

export type PropagateScope = "all" | "same_day";

export async function propagateFutureOccurrences(
  session: Session,        // current (already-saved) session
  scope: PropagateScope
): Promise<number> {
  const supabase = createClient();
  const sourceId = session.source_session_id ?? session.id;
  const sessionDayOfWeek = new Date(session.date + "T12:00:00Z").getDay();

  // Find future sessions that share this source
  const { data: futures, error: findErr } = await supabase
    .from("sessions")
    .select("id, date, session_notes, warmup_notes, cooldown_notes, session_exercises(*)")
    .eq("source_session_id", sourceId)
    .gt("date", session.date)
    .order("date", { ascending: true });
  if (findErr) throw findErr;
  if (!futures || futures.length === 0) return 0;

  const targets = scope === "same_day"
    ? futures.filter((s: any) => new Date(s.date + "T12:00:00Z").getDay() === sessionDayOfWeek)
    : futures;

  if (!targets.length) return 0;

  const sourceExercises = (session.exercises ?? []) as SessionExercise[];

  for (const target of targets) {
    // Only fill in notes if the target doesn't already have its own —
    // never clobber a note the coach has customized on that occurrence.
    if (!(target as any).session_notes?.trim()) {
      const { error: notesError } = await supabase
        .from("sessions")
        .update({ session_notes: session.session_notes ?? "", session_notes_template_id: (session as any).session_notes_template_id ?? null })
        .eq("id", target.id);
      if (notesError) throw notesError;
    }
    if (!(target as any).warmup_notes?.trim()) {
      const { error: warmupError } = await supabase
        .from("sessions")
        .update({ warmup_notes: (session as any).warmup_notes ?? "", warmup_notes_template_id: (session as any).warmup_notes_template_id ?? null })
        .eq("id", target.id);
      if (warmupError) throw warmupError;
    }
    if (!(target as any).cooldown_notes?.trim()) {
      const { error: cooldownError } = await supabase
        .from("sessions")
        .update({ cooldown_notes: (session as any).cooldown_notes ?? "", cooldown_notes_template_id: (session as any).cooldown_notes_template_id ?? null })
        .eq("id", target.id);
      if (cooldownError) throw cooldownError;
    }

    const targetExercises: any[] = target.session_exercises ?? [];
    const targetByName = new Map(targetExercises.map((e: any) => [e.name.toLowerCase().trim(), e]));
    const sourceByName = new Map(sourceExercises.map((e) => [e.name.toLowerCase().trim(), e]));

    // ADD: in source, not in target
    const toAdd = sourceExercises.filter((e) => !targetByName.has(e.name.toLowerCase().trim()));
    if (toAdd.length) {
      const maxSort = targetExercises.length
        ? Math.max(...targetExercises.map((e: any) => e.sort_order ?? 0))
        : -1;
      const rows = toAdd.map((e, i) =>
        toExerciseRow(e as unknown as Record<string, unknown>, target.id, maxSort + i + 1));
      const { error } = await supabase.from("session_exercises").insert(rows);
      if (error) throw error;
    }

    // UPDATE: in both — update prescription, leave log alone
    for (const [nameLower, targetEx] of targetByName) {
      const sourceEx = sourceByName.get(nameLower);
      if (!sourceEx) continue;
      const { error } = await supabase.from("session_exercises").update({
        sets: sourceEx.sets,
        reps: sourceEx.reps,
        time: sourceEx.time,
        rest: sourceEx.rest,
        target_load: sourceEx.target_load,
        tempo: sourceEx.tempo,
        each_side: sourceEx.each_side,
        notes: sourceEx.notes,
        video_url: sourceEx.video_url,
        order: sourceEx.order,
        sort_order: sourceEx.sort_order,
        completion_only: sourceEx.completion_only ?? false,
        track_velocity: sourceEx.track_velocity ?? false,
        target_velocity: sourceEx.target_velocity ?? "",
        track_pause: sourceEx.track_pause ?? false,
        target_pause: sourceEx.target_pause ?? "",
        ...(sourceEx.sprint_kind ? { sprint_kind: sourceEx.sprint_kind } : {}),
        // Power/Speed set-up (a P/S session, or a P/S exercise in a
        // Strength session) - wasn't carried before, so "update future"
        // left copies with the old metrics.
        intensity_label: (sourceEx as any).intensity_label ?? null,
        ps_tracked_metrics: (sourceEx as any).ps_tracked_metrics ?? null,
        distance: (sourceEx as any).distance ?? null,
        contacts: (sourceEx as any).contacts ?? null,
        count_contacts: (sourceEx as any).count_contacts ?? true,
        ...(sourceEx.is_power_speed !== undefined ? { is_power_speed: !!sourceEx.is_power_speed } : {}),
      }).eq("id", targetEx.id);
      if (error) throw error;
    }

    // DELETE: in target but not source — only if no sets have been logged
    const toDelete = targetExercises.filter((e: any) => !sourceByName.has(e.name.toLowerCase().trim()));
    for (const ex of toDelete) {
      const hasLog = (ex.log ?? []).some((s: any) => s.done || (s.weight && s.weight !== ""));
      if (hasLog) continue; // never delete a set the athlete has already logged
      const { error } = await supabase.from("session_exercises").delete().eq("id", ex.id);
      if (error) throw error;
    }
  }

  return targets.length;
}

// ------------------------------------------------------------
// Set logging (athlete ticking off a set during a session)
// ------------------------------------------------------------

export async function updateExerciseLog(exerciseId: string, log: SetLog[]): Promise<void> {
  const supabase = createClient();
  const { error } = await supabase.from("session_exercises").update({ log }).eq("id", exerciseId);
  if (error) throw error;
}

// ------------------------------------------------------------
// Live Group support
// ------------------------------------------------------------

// Picks which of an athlete's sessions to show in a compact view
// (Live Group) where there's only room for one at a time: today's
// session if one exists, otherwise the soonest upcoming one,
// otherwise the most recent past one. Ported from the prototype's
// pickActiveSession.
export function pickActiveSession(sessions: Session[], athleteId: string): Session | null {
  const list = sessions.filter((s) => s.athlete_id === athleteId);
  if (!list.length) return null;
  const today = todayISO();
  const todays = list.find((s) => s.date === today);
  if (todays) return todays;
  const future = list.filter((s) => s.date > today).sort((a, b) => (a.date < b.date ? -1 : 1));
  if (future.length) return future[0];
  return [...list].sort((a, b) => (a.date < b.date ? 1 : -1))[0];
}

// Toggles one set's done flag directly, given the exercise's current
// log — used by the Live Group view for quick tap-to-complete
// without opening the full session editor.
export async function toggleSetDone(exerciseId: string, setIndex: number, log: SetLog[]): Promise<SetLog[]> {
  const newLog = log.map((s, i) => (i === setIndex ? { ...s, done: !s.done } : s));
  await updateExerciseLog(exerciseId, newLog);
  return newLog;
}

// Returns per-athlete session + completion data for a given date range.
// Used by the dashboard "this week" panels.
export async function getWeekCompletionData(
  weekStart: string,
  weekEnd: string
): Promise<{ athlete_id: string; date: string; doneSets: number; totalSets: number }[]> {
  const supabase = createClient();
  const { data, error } = await supabase
    .from("sessions")
    .select("athlete_id, date, session_exercises(log)")
    .gte("date", weekStart)
    .lte("date", weekEnd);
  if (error) throw error;

  return (data ?? []).map((session: any) => {
    let doneSets = 0;
    let totalSets = 0;
    for (const ex of session.session_exercises ?? []) {
      const log: Array<{ done: boolean }> = ex.log ?? [];
      totalSets += log.length;
      doneSets += log.filter((s) => s.done).length;
    }
    return { athlete_id: session.athlete_id, date: session.date, doneSets, totalSets };
  });
}

// ── Reorder sessions within a day ────────────────────────────────────────────

export async function reorderSessionsOnDay(
  athleteId: string,
  date: string,
  orderedIds: string[]   // session IDs in desired order
): Promise<void> {
  const supabase = createClient();
  await Promise.all(
    orderedIds.map((id, i) =>
      supabase
        .from("sessions")
        .update({ sort_order: i })
        .eq("id", id)
        .eq("athlete_id", athleteId)
        .eq("date", date)
    )
  );
}

// ── Copy a single session to one or more dates ────────────────────────────────

export async function copySessionToDates(
  sessionId: string,
  athleteId: string,
  targetDates: string[]   // ISO date strings
): Promise<number> {
  const supabase = createClient();

  // Fetch source session with exercises
  const source = await getSession(sessionId);
  if (!source) throw new Error("Session not found");

  let created = 0;
  for (const date of targetDates) {
    // Create session
    const { data: newSession, error: sessErr } = await supabase
      .from("sessions")
      .insert({
        athlete_id: athleteId,
        name: source.name,
        date,
        type: source.type,
        hyrox_type: source.hyrox_type ?? null,
        hyrox_config: source.hyrox_config ?? null,
        cardio_type: source.cardio_type ?? null,
        cardio_config: source.cardio_config ?? null,
        recovery_category: source.recovery_category ?? null,
        recovery_format: source.recovery_format ?? null,
        recovery_config: source.recovery_config ?? {},
        session_notes: source.session_notes ?? null,
        warmup_notes: (source as any).warmup_notes ?? null,
        cooldown_notes: (source as any).cooldown_notes ?? null,
        session_notes_template_id: (source as any).session_notes_template_id ?? null, // 0111
        warmup_notes_template_id: (source as any).warmup_notes_template_id ?? null,
        cooldown_notes_template_id: (source as any).cooldown_notes_template_id ?? null,
        session_notes_video_url: (source as any).session_notes_video_url ?? null,
        warmup_video_url: (source as any).warmup_video_url ?? null,
        cooldown_video_url: (source as any).cooldown_video_url ?? null,
        time_of_day: (source as any).time_of_day ?? null,
        // Track which session this was copied from so the coach can
        // propagate exercise changes to all future occurrences later.
        source_session_id: source.source_session_id ?? source.id,
      })
      .select()
      .single();
    if (sessErr) throw sessErr;

    // Copy exercises
    const exercises = source.exercises ?? [];
    if (exercises.length) {
      const exRows = exercises.map((e, i) => toExerciseRow(e as unknown as Record<string, unknown>, newSession.id, i));
      const { error: exErr } = await supabase.from("session_exercises").insert(exRows);
      if (exErr) throw exErr;
    }
    created++;
  }
  return created;
}

// ── Generate repeat dates from a pattern ─────────────────────────────────────

export type RepeatPattern = "daily" | "mwf" | "tu_th" | "mtwthf" | "weekends" | "custom";

const DOW_MAP: Record<string, number> = {
  mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6, sun: 0,
};

const PATTERN_DAYS: Record<RepeatPattern, number[]> = {
  daily:   [0, 1, 2, 3, 4, 5, 6],
  mwf:     [1, 3, 5],
  tu_th:   [2, 4],
  mtwthf:  [1, 2, 3, 4, 5],
  weekends:[0, 6],
  custom:  [],
};

export function generateRepeatDates(
  startDate: string,   // ISO — first date to consider (usually day after source)
  endDate: string,     // ISO — last date to include
  pattern: RepeatPattern,
  customDays?: number[] // 0=Sun..6=Sat, used when pattern=custom
): string[] {
  const days = pattern === "custom" ? (customDays ?? []) : PATTERN_DAYS[pattern];
  const dates: string[] = [];
  const cursor = new Date(startDate + "T12:00:00Z");
  const end = new Date(endDate + "T12:00:00Z");

  while (cursor <= end) {
    if (days.includes(cursor.getDay())) {
      // Use UTC date parts (consistent with T12:00:00Z construction above)
      const y = cursor.getUTCFullYear();
      const m = String(cursor.getUTCMonth() + 1).padStart(2, "0");
      const d = String(cursor.getUTCDate()).padStart(2, "0");
      dates.push(`${y}-${m}-${d}`);
    }
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return dates;
}

export function endDateFromWeeks(startDate: string, weeks: number): string {
  const d = new Date(startDate + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + weeks * 7 - 1);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(d.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${dd}`;
}
