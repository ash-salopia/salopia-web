import { createClient } from "@/lib/supabase-browser";
import { todayISO } from "@/lib/date-utils";

export type NoteCategory = "warm_up" | "cool_down" | "strength" | "power_speed" | "cardio" | "hyrox" | "sport" | "recovery";

export interface NoteTemplate {
  id: string;
  organisation_id: string;
  name: string;
  content: string;
  // 0107 — was a single category; a note is often relevant to more than
  // one session type (e.g. a generic mobility warm-up fits Strength AND
  // Power/Speed), so this is a tag array. 0109 — the "general"/
  // show-everywhere option was removed; a template now always lists
  // explicitly which pickers it should appear in.
  categories: NoteCategory[];
  sort_order: number;
  created_at: string;
  video_url: string; // 0106 — carried along when this template is loaded into a note block
}

export async function listNoteTemplates(): Promise<NoteTemplate[]> {
  const supabase = createClient();
  const { data, error } = await supabase
    .from("session_note_templates")
    .select("*")
    .order("sort_order");
  if (error) throw error;
  return data ?? [];
}

export async function saveNoteTemplate(
  template: Omit<NoteTemplate, "id" | "organisation_id" | "created_at">
): Promise<NoteTemplate> {
  const supabase = createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error("Not authenticated");

  const { data: coach } = await supabase
    .from("coaches").select("organisation_id").eq("id", user.id).single();
  if (!coach) throw new Error("Coach not found");

  const { data, error } = await supabase
    .from("session_note_templates")
    .insert({ ...template, organisation_id: coach.organisation_id })
    .select().single();
  if (error) throw error;
  return data;
}

export async function updateNoteTemplate(
  id: string,
  patch: Partial<Pick<NoteTemplate, "name" | "content" | "categories" | "sort_order" | "video_url">>
): Promise<void> {
  const supabase = createClient();
  const { error } = await supabase
    .from("session_note_templates").update(patch).eq("id", id);
  if (error) throw error;
}

export async function deleteNoteTemplate(id: string): Promise<void> {
  const supabase = createClient();
  const { error } = await supabase
    .from("session_note_templates").delete().eq("id", id);
  if (error) throw error;
}

// ------------------------------------------------------------
// "Update everywhere this template is used" (0111) — after editing a
// template's content, push the new text into every place still
// tracking it: an athlete's upcoming (not-yet-happened) scheduled
// sessions, and the reusable Templates/Programmes library. A row only
// gets touched if its tracked field's CURRENT text is still exactly
// what the template gave it (`oldContent`, the content from just
// before this edit) — if a coach has since hand-edited that specific
// note, it's left alone rather than silently overwritten, matching
// how propagateFutureOccurrences already treats notes elsewhere in
// the app. Past/completed sessions are never touched (history).
//
// Warm-up/cool-down are only tracked on `sessions` — template_defs/
// programme_sessions have no split warm-up/cool-down fields at all
// (0103/0105 only ever added those to sessions), so only the general
// notes field is reachable on the reusable Templates/Programmes layer.
// ------------------------------------------------------------

export interface PropagateResult {
  sessionsUpdated: number;
  sessionsSkipped: number;
  templateDefsUpdated: number;
  templateDefsSkipped: number;
  programmeSessionsUpdated: number;
  programmeSessionsSkipped: number;
}

async function propagateSessionField(
  field: "session_notes" | "warmup_notes" | "cooldown_notes",
  templateIdColumn: string,
  templateId: string,
  oldContent: string,
  newContent: string
): Promise<{ updated: number; skipped: number }> {
  const supabase = createClient();
  const { data, error } = await supabase
    .from("sessions")
    .select(`id, ${field}`)
    .eq(templateIdColumn, templateId)
    .gte("date", todayISO());
  if (error) throw error;

  const rows = (data ?? []) as Record<string, string | null>[];
  const matching = rows.filter((r) => (r[field] ?? "") === oldContent);
  const skipped = rows.length - matching.length;
  if (!matching.length) return { updated: 0, skipped };

  const { error: updateError } = await supabase
    .from("sessions")
    .update({ [field]: newContent })
    .in("id", matching.map((r) => r.id));
  if (updateError) throw updateError;

  return { updated: matching.length, skipped };
}

async function propagateSingleNotesField(
  table: "template_defs" | "programme_sessions",
  templateId: string,
  oldContent: string,
  newContent: string
): Promise<{ updated: number; skipped: number }> {
  const supabase = createClient();
  const { data, error } = await supabase
    .from(table)
    .select("id, notes")
    .eq("notes_template_id", templateId);
  if (error) throw error;

  const rows = (data ?? []) as { id: string; notes: string | null }[];
  const matching = rows.filter((r) => (r.notes ?? "") === oldContent);
  const skipped = rows.length - matching.length;
  if (!matching.length) return { updated: 0, skipped };

  const { error: updateError } = await supabase
    .from(table)
    .update({ notes: newContent })
    .in("id", matching.map((r) => r.id));
  if (updateError) throw updateError;

  return { updated: matching.length, skipped };
}

export async function propagateNoteTemplateUpdate(
  templateId: string,
  oldContent: string,
  newContent: string
): Promise<PropagateResult> {
  const [sessionNotesR, warmupR, cooldownR, defsR, progR] = await Promise.all([
    propagateSessionField("session_notes", "session_notes_template_id", templateId, oldContent, newContent),
    propagateSessionField("warmup_notes", "warmup_notes_template_id", templateId, oldContent, newContent),
    propagateSessionField("cooldown_notes", "cooldown_notes_template_id", templateId, oldContent, newContent),
    propagateSingleNotesField("template_defs", templateId, oldContent, newContent),
    propagateSingleNotesField("programme_sessions", templateId, oldContent, newContent),
  ]);

  return {
    sessionsUpdated: sessionNotesR.updated + warmupR.updated + cooldownR.updated,
    sessionsSkipped: sessionNotesR.skipped + warmupR.skipped + cooldownR.skipped,
    templateDefsUpdated: defsR.updated,
    templateDefsSkipped: defsR.skipped,
    programmeSessionsUpdated: progR.updated,
    programmeSessionsSkipped: progR.skipped,
  };
}
