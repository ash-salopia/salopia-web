import { createClient } from "@/lib/supabase-browser";
import { getMyOrganisationId } from "@/lib/data/athletes";
import type { LibraryEntry } from "@/types";

export async function listLibrary(): Promise<LibraryEntry[]> {
  const supabase = createClient();
  const { data, error } = await supabase
    .from("library_entries")
    .select("*")
    .order("name", { ascending: true });
  if (error) throw error;
  return data ?? [];
}

// Case-insensitive exact-name lookup, used by CSV import and by the
// exercise picker to link a typed/imported name to its saved preset.
export async function findLibraryEntryByName(name: string): Promise<LibraryEntry | null> {
  const supabase = createClient();
  const { data, error } = await supabase
    .from("library_entries")
    .select("*")
    .ilike("name", name.trim())
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  return data;
}

export async function saveLibraryEntry(
  entry: Partial<LibraryEntry> & { name: string }
): Promise<LibraryEntry> {
  try {
    return await saveLibraryEntryOnce(entry);
  } catch (e) {
    // 0158 unique name: a second save of the same new exercise landed
    // first (double-tap) - it exists now, so this save becomes an update.
    if ((e as { code?: string })?.code === "23505") return saveLibraryEntryOnce(entry);
    throw e;
  }
}

async function saveLibraryEntryOnce(
  entry: Partial<LibraryEntry> & { name: string }
): Promise<LibraryEntry> {
  const supabase = createClient();
  const existing = await findLibraryEntryByName(entry.name);

  if (existing) {
    const { data, error } = await supabase
      .from("library_entries")
      .update({
        video_url: entry.video_url ?? existing.video_url,
        sets: entry.sets ?? existing.sets,
        reps: entry.reps ?? existing.reps,
        time: entry.time ?? existing.time,
        rest: entry.rest ?? existing.rest,
        target_load: entry.target_load ?? existing.target_load,
        tempo: entry.tempo ?? existing.tempo,
        notes: entry.notes ?? existing.notes,
        types: entry.types ?? existing.types ?? [],   // FIX: was missing from update
        is_bodyweight: entry.is_bodyweight ?? existing.is_bodyweight,
        each_side: entry.each_side ?? existing.each_side,
        use_percent_1rm: entry.use_percent_1rm ?? existing.use_percent_1rm,
        default_tracked_metrics: entry.default_tracked_metrics ?? existing.default_tracked_metrics ?? [],
        equipment: entry.equipment !== undefined ? entry.equipment : existing.equipment,
        default_distance_unit: entry.default_distance_unit !== undefined ? entry.default_distance_unit : existing.default_distance_unit,
        default_key_metrics: entry.default_key_metrics ?? existing.default_key_metrics ?? [],
        default_measurement_type: entry.default_measurement_type !== undefined ? entry.default_measurement_type : existing.default_measurement_type,
        default_ps_quality: entry.default_ps_quality !== undefined ? entry.default_ps_quality : existing.default_ps_quality,
        default_completion_only: entry.default_completion_only ?? existing.default_completion_only ?? false,
        default_ps_metrics: entry.default_ps_metrics ?? existing.default_ps_metrics ?? [],
        ...(entry.default_sprint_kind !== undefined ? { default_sprint_kind: entry.default_sprint_kind } : {}),
      })
      .eq("id", existing.id)
      .select()
      .single();
    if (error) throw error;
    return data;
  }

  const organisation_id = await getMyOrganisationId();

  const { data, error } = await supabase
    .from("library_entries")
    .insert({
      organisation_id,
      name: entry.name,
      types: entry.types ?? [],
      video_url: entry.video_url ?? "",
      sets: entry.sets ?? "",
      reps: entry.reps ?? "",
      time: entry.time ?? "",
      rest: entry.rest ?? "",
      target_load: entry.target_load ?? "",
      tempo: entry.tempo ?? "2-0-2",
      notes: entry.notes ?? "",
      is_bodyweight: entry.is_bodyweight ?? false,
      each_side: entry.each_side ?? false,
      use_percent_1rm: entry.use_percent_1rm ?? false,
      default_tracked_metrics: entry.default_tracked_metrics ?? [],
      equipment: entry.equipment ?? null,
      default_distance_unit: entry.default_distance_unit ?? null,
      default_key_metrics: entry.default_key_metrics ?? [],
      default_measurement_type: entry.default_measurement_type ?? null,
      default_ps_quality: entry.default_ps_quality ?? null,
      default_completion_only: entry.default_completion_only ?? false,
      default_ps_metrics: entry.default_ps_metrics ?? [],
      ...(entry.default_sprint_kind ? { default_sprint_kind: entry.default_sprint_kind } : {}),
    })
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function deleteLibraryEntry(id: string): Promise<void> {
  const supabase = createClient();
  const { error } = await supabase.from("library_entries").delete().eq("id", id);
  if (error) throw error;
}
