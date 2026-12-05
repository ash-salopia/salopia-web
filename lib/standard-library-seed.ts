import type { SupabaseClient } from "@supabase/supabase-js";
import { STANDARD_LIBRARY, type StandardLibraryEntry } from "@/lib/standard-library";
import { normalizeExerciseName } from "@/lib/exercise-name-match";
import { parseVideoRef } from "@/lib/exercise-video/refs";

// Copies the VIS BUILD Standard Library into one organisation's exercise
// library. Used at sign-up (service-role client, new organisation) and by
// the Library page's "Add starter library" button (the coach's own client,
// RLS-scoped). Only adds exercises the organisation doesn't already have
// (matched by normalised name, so "DB Bench Press" counts as "Dumbbell
// Bench Press") - never edits or replaces an existing entry.
//
// Shared-library videos ("musclewiki:<id>") only play for organisations
// with the provider switched on; for any other organisation those entries
// go in with no video, keeping catalogue_ref so the match isn't lost.

export function standardLibraryRow(e: StandardLibraryEntry, organisationId: string, providerOn: boolean) {
  const { section: _section, ...row } = e;
  const providerVideo = !!parseVideoRef(row.video_url ?? "");
  // Every row carries every column: a multi-row insert sends nulls for
  // keys a row leaves out, which the not-null columns reject.
  return {
    time: "",
    tempo: "",
    target_load: "",
    notes: "",
    equipment: null,
    default_tracked_metrics: [],
    default_distance_unit: null,
    default_key_metrics: [],
    default_ps_quality: null,
    default_ps_metrics: [],
    default_completion_only: false,
    default_count_contacts: true,
    default_sprint_kind: null,
    catalogue_ref: null,
    ...row,
    video_url: providerVideo && !providerOn ? "" : row.video_url ?? "",
    organisation_id: organisationId,
  };
}

export async function missingStandardEntries(sb: SupabaseClient, organisationId: string): Promise<StandardLibraryEntry[]> {
  const { data, error } = await sb.from("library_entries").select("name").eq("organisation_id", organisationId);
  if (error) throw error;
  const have = new Set((data ?? []).map((r: { name: string }) => normalizeExerciseName(r.name)));
  return STANDARD_LIBRARY.filter((e) => !have.has(normalizeExerciseName(e.name)));
}

export async function addStandardLibrary(
  sb: SupabaseClient,
  organisationId: string,
  opts: { providerOn: boolean }
): Promise<{ added: number; alreadyHad: number }> {
  const missing = await missingStandardEntries(sb, organisationId);
  const rows = missing.map((e) => standardLibraryRow(e, organisationId, opts.providerOn));
  for (let i = 0; i < rows.length; i += 100) {
    const { error } = await sb.from("library_entries").insert(rows.slice(i, i + 100));
    if (error) throw error;
  }
  return { added: rows.length, alreadyHad: STANDARD_LIBRARY.length - rows.length };
}
