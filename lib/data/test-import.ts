import { createClient } from "@/lib/supabase-browser";
import type { FieldMapping, PlannedSession } from "@/lib/import/test-results";

// Saving side of the testing results import (lib/import/test-results.ts
// does the parsing). RLS on test_sessions / test_results / 0129's
// test_import_mappings scopes everything to the coach's organisation.

export async function getImportMappings(): Promise<Record<string, FieldMapping>> {
  const supabase = createClient();
  const { data, error } = await supabase.from("test_import_mappings").select("source_key, test_metric_id, side, scale");
  if (error) {
    // Migration 0129 not run yet - import still works, just without memory.
    if (/test_import_mappings/.test(error.message)) return {};
    throw error;
  }
  const out: Record<string, FieldMapping> = {};
  for (const r of data ?? []) {
    out[r.source_key] = { metricId: r.test_metric_id, side: r.side, scale: Number(r.scale) || 1 };
  }
  return out;
}

export async function saveImportMappings(mappings: Record<string, FieldMapping>): Promise<void> {
  const supabase = createClient();
  const { data: { user } } = await supabase.auth.getUser();
  const { data: coach } = await supabase.from("coaches").select("organisation_id").eq("id", user?.id).single();
  if (!coach?.organisation_id) return;
  const rows = Object.entries(mappings).map(([source_key, m]) => ({
    organisation_id: coach.organisation_id,
    source_key,
    test_metric_id: m.metricId,
    side: m.side,
    scale: m.scale || 1,
    updated_at: new Date().toISOString(),
  }));
  for (let i = 0; i < rows.length; i += 500) {
    const { error } = await supabase
      .from("test_import_mappings")
      .upsert(rows.slice(i, i + 500), { onConflict: "organisation_id,source_key" });
    if (error && !/test_import_mappings/.test(error.message)) throw error;
  }
}

export interface ImportCommitResult {
  created: number;
  updated: number;
  group: number;   // of updated, how many were an athlete's row in a group session
  addedToGroup: number; // athletes added as new rows of the chosen group session
  results: number;
}

export interface ImportGroupSession {
  id: string;
  name: string;
  date: string;
  test_battery_id: string | null;
}

// Recent group sessions, newest first - the "add to a group session" choices.
export async function listImportGroupSessions(): Promise<ImportGroupSession[]> {
  const supabase = createClient();
  const { data, error } = await supabase
    .from("group_test_sessions")
    .select("id, name, date, test_battery_id")
    .order("date", { ascending: false })
    .limit(60);
  if (error) throw error;
  return data ?? [];
}

export interface ExistingImportSession {
  athleteId: string;
  date: string;
  groupId: string | null;
  groupName: string | null;
}

// What each planned session would land on, for the preview: the athlete's
// existing session that day (their group row first), keyed "athleteId|date".
export async function findExistingTestSessions(athleteIds: string[], dates: string[]): Promise<Map<string, ExistingImportSession>> {
  const out = new Map<string, ExistingImportSession>();
  if (!athleteIds.length || !dates.length) return out;
  const supabase = createClient();
  const { data, error } = await supabase
    .from("test_sessions")
    .select("athlete_id, date, group_test_session_id, group_test_sessions(name)")
    .in("athlete_id", athleteIds)
    .in("date", dates)
    .order("created_at", { ascending: true });
  if (error) throw error;
  for (const r of (data ?? []) as any[]) {
    const k = `${r.athlete_id}|${r.date}`;
    const prev = out.get(k);
    if (prev && (prev.groupId || !r.group_test_session_id)) continue;
    out.set(k, { athleteId: r.athlete_id, date: r.date, groupId: r.group_test_session_id ?? null, groupName: r.group_test_sessions?.name ?? null });
  }
  return out;
}

// One test session per athlete per date. If the athlete already has a
// test session that day the import adds to it - their row in a group
// session first (so force plate results join the sprint/core times typed
// into the group grid, and the group report shows them together), else
// an individual session. Only the metrics/sides in the file are
// replaced, like re-entering them by hand, so importing the same export
// twice doesn't duplicate, and the group grid's own saves (per metric)
// never wipe imported results.
//
// With a target group session the page has already put every result on
// that session's date; athletes without a row in it get one (with the
// group's battery), so nothing lands in a separate session.
export async function commitTestImport(
  sessions: PlannedSession[],
  opts: { batteryFor: (s: PlannedSession) => string | null; group?: ImportGroupSession | null }
): Promise<ImportCommitResult> {
  const supabase = createClient();
  const group = opts.group ?? null;
  const athleteIds = [...new Set(sessions.map((s) => s.athleteId))];
  const dates = [...new Set(sessions.map((s) => s.date))];

  const { data: existing, error: exErr } = await supabase
    .from("test_sessions")
    .select("id, athlete_id, date, bodyweight_kg, group_test_session_id")
    .in("athlete_id", athleteIds)
    .in("date", dates)
    .order("created_at", { ascending: true });
  if (exErr) throw exErr;
  type Row = { id: string; bodyweight_kg: number | null; group_test_session_id?: string | null };
  const rank = (e: Row) => (group && e.group_test_session_id === group.id ? 2 : e.group_test_session_id ? 1 : 0);
  const existingByKey = new Map<string, Row>();
  for (const e of existing ?? []) {
    const k = `${e.athlete_id}|${e.date}`;
    const prev = existingByKey.get(k);
    if (!prev || rank(e) > rank(prev)) existingByKey.set(k, e);
  }

  let created = 0;
  let updated = 0;
  let grouped = 0;
  let addedToGroup = 0;
  let results = 0;

  // Create the missing sessions in one go - as rows of the target group
  // session when there is one (and the athlete isn't already in it).
  const inTarget = (s: PlannedSession) => !!group && s.date === group.date;
  const toCreate = sessions.filter((s) => {
    const e = existingByKey.get(`${s.athleteId}|${s.date}`);
    return !e || (inTarget(s) && e.group_test_session_id !== group!.id);
  });
  if (toCreate.length) {
    const { data: inserted, error } = await supabase
      .from("test_sessions")
      .insert(toCreate.map((s) => inTarget(s)
        ? {
            athlete_id: s.athleteId,
            test_battery_id: group!.test_battery_id ?? opts.batteryFor(s),
            date: s.date,
            bodyweight_kg: s.bodyweightKg,
            notes: "",
            group_test_session_id: group!.id,
          }
        : {
            athlete_id: s.athleteId,
            test_battery_id: opts.batteryFor(s),
            date: s.date,
            bodyweight_kg: s.bodyweightKg,
            notes: "Imported",
          }))
      .select("id, athlete_id, date, bodyweight_kg, group_test_session_id");
    if (error) throw error;
    for (const r of inserted ?? []) {
      existingByKey.set(`${r.athlete_id}|${r.date}`, r);
      if (r.group_test_session_id) addedToGroup++;
      else created++;
    }
  }

  for (const s of sessions) {
    const session = existingByKey.get(`${s.athleteId}|${s.date}`);
    if (!session) continue;
    const isNew = toCreate.includes(s);
    if (!isNew) {
      updated++;
      if (session.group_test_session_id) grouped++;
      if (session.bodyweight_kg == null && s.bodyweightKg != null) {
        await supabase.from("test_sessions").update({ bodyweight_kg: s.bodyweightKg }).eq("id", session.id);
      }
      // Replace just the metric/side combinations being imported.
      for (const r of s.results) {
        let del = supabase.from("test_results").delete().eq("test_session_id", session.id).eq("test_metric_id", r.metricId);
        del = r.side ? del.eq("side", r.side) : del.is("side", null);
        const { error } = await del;
        if (error) throw error;
      }
    }
    const rows = s.results.flatMap((r) =>
      r.values.map((value, i) => ({
        test_session_id: session.id,
        test_metric_id: r.metricId,
        side: r.side,
        trial_number: i + 1,
        value,
      }))
    );
    if (rows.length) {
      const { error } = await supabase.from("test_results").insert(rows);
      if (error) throw error;
      results += rows.length;
    }
  }

  return { created, updated, group: grouped, addedToGroup, results };
}
