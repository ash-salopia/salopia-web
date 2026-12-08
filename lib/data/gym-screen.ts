import { createClient } from "@/lib/supabase-browser";
import { getMyOrganisationId } from "@/lib/data/athletes";
import { mergeScreenSettings, SESSION_VIEW_HOURS, type GymScreenSettings, type ScreenNotice } from "@/lib/gym-screen";

// Coach side of the Gym Screen (0149): the screen link + settings and the
// coach's own notices / countdowns. RLS scopes everything to the org.

function newToken(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function getOrCreateGymScreen(): Promise<{ token: string; settings: GymScreenSettings }> {
  const supabase = createClient();
  const organisation_id = await getMyOrganisationId();
  const { data, error } = await supabase.from("gym_screens").select("token, settings").eq("organisation_id", organisation_id).maybeSingle();
  if (error) throw error;
  if (data) return { token: data.token, settings: mergeScreenSettings(data.settings) };
  const { data: created, error: insErr } = await supabase
    .from("gym_screens")
    .insert({ organisation_id, token: newToken() })
    .select("token, settings")
    .single();
  if (insErr) throw insErr;
  return { token: created.token, settings: mergeScreenSettings(created.settings) };
}

export async function saveGymScreenSettings(settings: GymScreenSettings): Promise<void> {
  const supabase = createClient();
  const organisation_id = await getMyOrganisationId();
  const { error } = await supabase
    .from("gym_screens")
    .update({ settings, updated_at: new Date().toISOString() })
    .eq("organisation_id", organisation_id);
  if (error) throw error;
}

/** A new private link - the old one stops working straight away. */
export async function resetGymScreenLink(): Promise<string> {
  const supabase = createClient();
  const organisation_id = await getMyOrganisationId();
  const token = newToken();
  const { error } = await supabase.from("gym_screens").update({ token, updated_at: new Date().toISOString() }).eq("organisation_id", organisation_id);
  if (error) throw error;
  return token;
}

const SLIDE_COLS = "id, kind, title, body, icon, event_at, show_from, show_until, active, sort_order";

export async function listGymScreenSlides(): Promise<ScreenNotice[]> {
  const supabase = createClient();
  const { data, error } = await supabase.from("gym_screen_slides").select(SLIDE_COLS).order("sort_order").order("created_at");
  if (error) throw error;
  return (data ?? []) as ScreenNotice[];
}

export async function createGymScreenSlide(slide: Partial<ScreenNotice> & { kind: ScreenNotice["kind"] }): Promise<ScreenNotice> {
  const supabase = createClient();
  const organisation_id = await getMyOrganisationId();
  const { data, error } = await supabase
    .from("gym_screen_slides")
    .insert({ organisation_id, title: "", body: "", ...slide })
    .select(SLIDE_COLS)
    .single();
  if (error) throw error;
  return data as ScreenNotice;
}

export async function updateGymScreenSlide(id: string, patch: Partial<ScreenNotice>): Promise<void> {
  const supabase = createClient();
  const { id: _id, ...rest } = patch;
  const { error } = await supabase.from("gym_screen_slides").update(rest).eq("id", id);
  if (error) throw error;
}

export async function deleteGymScreenSlide(id: string): Promise<void> {
  const supabase = createClient();
  const { error } = await supabase.from("gym_screen_slides").delete().eq("id", id);
  if (error) throw error;
}

/**
 * Session view from Live Group: on (for SESSION_VIEW_HOURS) showing the
 * athletes Live Group is showing - starred, or one athlete group - or off.
 * Reads the saved settings first so nothing else on the screen changes.
 */
export async function setGymScreenSessionView(on: boolean, liveGroup: string | null = null): Promise<GymScreenSettings> {
  const { settings } = await getOrCreateGymScreen();
  const next: GymScreenSettings = on
    ? { ...settings, sessionUntil: new Date(Date.now() + SESSION_VIEW_HOURS * 3600e3).toISOString(), sessionWho: "live", sessionLiveGroup: liveGroup }
    : { ...settings, sessionUntil: null };
  await saveGymScreenSettings(next);
  return next;
}
