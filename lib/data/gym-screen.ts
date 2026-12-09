import { createClient } from "@/lib/supabase-browser";
import { getMyOrganisationId } from "@/lib/data/athletes";
import {
  mergeScreenSettings, mergeDisplayConfig, asDisplayMode,
  type GymScreenSettings, type ScreenNotice, type ScreenDisplay, type DisplayMode, type DisplayConfig,
} from "@/lib/gym-screen";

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

// ── TVs (0152) ────────────────────────────────────────────────────────────────

const DISPLAY_COLS = "id, name, token, mode, config, sort_order";

function toDisplay(d: Record<string, unknown>): ScreenDisplay {
  return {
    id: d.id as string, name: (d.name as string) ?? "Gym TV", token: d.token as string,
    mode: asDisplayMode(d.mode), config: mergeDisplayConfig(d.config), sort_order: (d.sort_order as number) ?? 0,
  };
}

/** This organisation's TVs. Throws a "run 0152" message if the table isn't there yet. */
export async function listDisplays(): Promise<ScreenDisplay[]> {
  const supabase = createClient();
  const { data, error } = await supabase.from("gym_screen_displays").select(DISPLAY_COLS).order("sort_order").order("created_at");
  if (error) throw error;
  return (data ?? []).map(toDisplay);
}

export async function createDisplay(d: { name: string; mode: DisplayMode; config?: Partial<DisplayConfig>; sort_order?: number }): Promise<ScreenDisplay> {
  const supabase = createClient();
  const organisation_id = await getMyOrganisationId();
  const { data, error } = await supabase
    .from("gym_screen_displays")
    .insert({ organisation_id, name: d.name, mode: d.mode, config: d.config ?? {}, sort_order: d.sort_order ?? 0, token: newToken() })
    .select(DISPLAY_COLS)
    .single();
  if (error) throw error;
  return toDisplay(data);
}

export async function updateDisplay(id: string, patch: Partial<Pick<ScreenDisplay, "name" | "mode" | "config">>): Promise<void> {
  const supabase = createClient();
  const { error } = await supabase.from("gym_screen_displays").update(patch).eq("id", id);
  if (error) throw error;
}

export async function deleteDisplay(id: string): Promise<void> {
  const supabase = createClient();
  const { error } = await supabase.from("gym_screen_displays").delete().eq("id", id);
  if (error) throw error;
}

/** A new private link for one TV - its old link stops working straight away. */
export async function resetDisplayLink(id: string): Promise<string> {
  const supabase = createClient();
  const token = newToken();
  const { error } = await supabase.from("gym_screen_displays").update({ token }).eq("id", id);
  if (error) throw error;
  return token;
}

// ── Live Group view controls (server: /api/gym-screen/session) ───────────────

export interface ScreenSessionStatus {
  locked?: boolean;
  status: "running" | "shown" | "hidden" | "off";
  lastLoggedAt: string | null;
  sessionsLogging: number;
  sessionsToday: number;
  who: "live" | "screen";
  group: string | null;
  idleMinutes: number;
}

export async function getScreenSessionStatus(): Promise<ScreenSessionStatus> {
  const res = await fetch("/api/gym-screen/session", { cache: "no-store" });
  const json = await res.json();
  if (!res.ok) throw new Error(json.error ?? "Could not load the Gym Screen");
  return json;
}

export async function setScreenSession(
  action: "show" | "hide" | "auto" | "scope",
  scope?: { who: "live" | "screen"; liveGroup: string | null },
): Promise<ScreenSessionStatus> {
  const res = await fetch("/api/gym-screen/session", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    cache: "no-store",
    body: JSON.stringify({ action, ...scope }),
  });
  const json = await res.json();
  if (!res.ok) throw new Error(json.error ?? "Could not update the Gym Screen");
  return json;
}
