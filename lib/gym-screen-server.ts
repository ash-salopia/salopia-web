import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  mergeScreenSettings, mergeDisplayConfig, asDisplayMode, screenToday, sessionState,
  type GymScreenSettings, type ScreenDisplay, type SessionActivity, type SessionState,
} from "@/lib/gym-screen";

// Server side of the Gym Screen (0149 / 0152), used with the service role by
// the public TV routes and the coach's session API. Every read is scoped to
// the one organisation the token (or the signed-in coach) resolves to.

export interface ResolvedDisplay {
  orgId: string;
  display: ScreenDisplay;
  /** The organisation's shared screen settings (gym_screens). */
  settings: GymScreenSettings;
}

/**
 * A TV link -> its organisation, TV and settings. Before 0152 is run the
 * old single link (gym_screens.token) still works as one Automatic TV; once
 * it's run only gym_screen_displays tokens do, so resetting a TV's link
 * really stops the old one.
 */
export async function resolveDisplay(sb: SupabaseClient, token: string): Promise<ResolvedDisplay | null> {
  if (!/^[a-f0-9]{32,64}$/.test(token ?? "")) return null;
  const { data: d, error } = await sb
    .from("gym_screen_displays")
    .select("id, organisation_id, name, token, mode, config, sort_order")
    .eq("token", token)
    .maybeSingle();
  if (!error) {
    if (!d) return null;
    const { data: screen } = await sb.from("gym_screens").select("settings").eq("organisation_id", d.organisation_id).maybeSingle();
    return {
      orgId: d.organisation_id as string,
      settings: mergeScreenSettings(screen?.settings),
      display: {
        id: d.id as string, name: d.name as string, token: d.token as string,
        mode: asDisplayMode(d.mode), config: mergeDisplayConfig(d.config), sort_order: (d.sort_order as number) ?? 0,
      },
    };
  }
  // 0152 not run yet: the original one-link screen.
  const { data: screen } = await sb.from("gym_screens").select("organisation_id, token, settings").eq("token", token).maybeSingle();
  if (!screen) return null;
  return {
    orgId: screen.organisation_id as string,
    settings: mergeScreenSettings(screen.settings),
    display: { id: "legacy", name: "Gym TV", token, mode: "auto", config: mergeDisplayConfig(screen.settings), sort_order: 0 },
  };
}

export interface ScopeAthlete { id: string; name: string; date_of_birth: string | null; feed_first_name_only: boolean | null; hide_pbs_from_feed: boolean | null; pb_hidden: string[] | null }

/** The athletes Live Group is showing: starred, one athlete group, or everyone. */
export async function sessionScopeAthletes(sb: SupabaseClient, orgId: string, settings: GymScreenSettings): Promise<ScopeAthlete[]> {
  const liveGroup = settings.sessionWho === "live" ? settings.sessionLiveGroup : null;
  let q = sb
    .from("athletes")
    .select("id, name, date_of_birth, feed_first_name_only, hide_pbs_from_feed, pb_hidden, group")
    .eq("organisation_id", orgId)
    .eq("archived", false);
  if (settings.sessionWho === "live" && !liveGroup) q = q.eq("in_live_group", true);
  const { data } = await q;
  let rows = (data ?? []) as (ScopeAthlete & { group: string | null })[];
  if (liveGroup) rows = rows.filter((a) => (a.group ?? "").trim().toLowerCase() === liveGroup.toLowerCase());
  return rows;
}

/** Today's sessions for these athletes, with when a set was last logged on each. */
export async function todaysActivity(sb: SupabaseClient, athleteIds: string[], now: Date): Promise<SessionActivity[]> {
  if (!athleteIds.length) return [];
  const { data, error } = await sb
    .from("sessions")
    .select("id, last_logged_at")
    .in("athlete_id", athleteIds)
    .eq("date", screenToday(now))
    .neq("session_source", "athlete_logged");
  if (error) return []; // last_logged_at needs 0152 - until then only "Show now" works
  return (data ?? []).map((s) => ({ id: s.id as string, lastLoggedAt: (s.last_logged_at as string | null) ?? null }));
}

export async function liveSessionState(sb: SupabaseClient, orgId: string, settings: GymScreenSettings, now: Date): Promise<{
  athletes: ScopeAthlete[]; activity: SessionActivity[]; state: SessionState;
}> {
  const athletes = await sessionScopeAthletes(sb, orgId, settings);
  const activity = await todaysActivity(sb, athletes.map((a) => a.id), now);
  return { athletes, activity, state: sessionState(settings, activity, now) };
}

/**
 * Supabase returns at most 1,000 rows per request: pages through a query
 * (built fresh for each page by `make`) up to `maxPages`.
 */
export async function fetchAllRows<T>(
  make: () => { range: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }> },
  maxPages = 20,
): Promise<T[]> {
  const PAGE = 1000;
  const out: T[] = [];
  for (let p = 0; p < maxPages; p++) {
    const { data, error } = await make().range(p * PAGE, p * PAGE + PAGE - 1);
    if (error || !data) break;
    out.push(...data);
    if (data.length < PAGE) break;
  }
  return out;
}
