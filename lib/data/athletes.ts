import { createClient } from "@/lib/supabase-browser";
import type { Athlete } from "@/types";

// Centralising every Supabase query for a given entity in one file like
// this (rather than scattering .from("athletes") calls across every
// page) means there's exactly one place to look when something needs
// fixing, and one place to update if the schema ever changes shape.

// Looks up the signed-in coach's organisation_id, needed whenever
// inserting a new row into an organisation-scoped table. Athletes,
// library entries, templates, and programmes are all shared across
// every coach in the same organisation (see migration 0001's design
// note), so inserts use organisation_id, not the individual coach's
// user id.
export async function getMyOrganisationId(): Promise<string> {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Not signed in");

  const { data, error } = await supabase
    .from("coaches")
    .select("organisation_id")
    .eq("id", user.id)
    .single();
  if (error) throw error;
  return data.organisation_id;
}

// Lists active (non-archived) athletes by default — this is what
// every normal page (athlete list, dashboard, session builder, the
// Load Template / assign-to-athlete pickers) should use, so an
// archived athlete naturally drops out of day-to-day use without
// any of their data being touched.
export async function listAthletes(): Promise<Athlete[]> {
  const supabase = createClient();
  const { data, error } = await supabase
    .from("athletes")
    .select("*")
    .eq("archived", false)
    .order("name", { ascending: true });
  if (error) throw error;
  return data ?? [];
}

// Distinct group names in use, for a datalist suggestion when
// creating/renaming an athlete's group - group is free text with no
// central management, so without this a coach typing "U16 Boys" on one
// athlete and "u16 boys" on another silently splinters what should be
// one group into two that don't group together anywhere that filters
// by exact group match (Live Group, GroupTestReports, etc.) (0110).
// Case/whitespace variants collapse to whichever spelling was seen
// first, alphabetised.
export async function listGroups(): Promise<string[]> {
  const supabase = createClient();
  const { data, error } = await supabase
    .from("athletes")
    .select("group")
    .eq("archived", false)
    .not("group", "is", null);
  if (error) throw error;
  const seen = new Map<string, string>();
  for (const row of data ?? []) {
    const g = ((row as any).group ?? "").trim();
    if (!g) continue;
    const key = g.toLowerCase();
    if (!seen.has(key)) seen.set(key, g);
  }
  return Array.from(seen.values()).sort();
}

export async function listArchivedAthletes(): Promise<Athlete[]> {
  const supabase = createClient();
  const { data, error } = await supabase
    .from("athletes")
    .select("*")
    .eq("archived", true)
    .order("name", { ascending: true });
  if (error) throw error;
  return data ?? [];
}

export async function archiveAthlete(id: string): Promise<void> {
  const supabase = createClient();
  const { error } = await supabase.from("athletes").update({ archived: true }).eq("id", id);
  if (error) throw error;
}

export async function unarchiveAthlete(id: string): Promise<void> {
  const supabase = createClient();
  const { error } = await supabase.from("athletes").update({ archived: false }).eq("id", id);
  if (error) throw error;
}

export async function createAthlete(name: string, group: string, bodyweightKg: number | null = null): Promise<Athlete> {
  const supabase = createClient();
  const organisation_id = await getMyOrganisationId();

  const { data, error } = await supabase
    .from("athletes")
    .insert({ name, group, organisation_id, bodyweight_kg: bodyweightKg ?? null })
    .select()
    .single();
  if (error) {
    // Raised by the check_seat_limit() trigger (0030_seat_licensing.sql)
    // when the organisation's plan has no free seats left.
    if (error.message.includes("SEAT_LIMIT_REACHED")) {
      throw new Error("You've reached the athlete limit for your current plan. Archive an athlete to free up a seat, or contact support to upgrade.");
    }
    throw error;
  }

  // Assign the new athlete to whoever created it, regardless of that
  // coach's current athlete_access (0064_coach_athlete_access.sql) -
  // this is what makes "add new athletes" work for a restricted
  // coach with no separate assignment step, and is harmless for an
  // 'all' coach (the row just sits unused unless they're later
  // restricted, in which case athletes they created stay accessible
  // with no manual re-assignment needed). Best-effort: an assignment
  // failure shouldn't undo a successfully created athlete.
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (user) {
    await supabase.from("coach_athletes").insert({ coach_id: user.id, athlete_id: data.id });
  }

  return data;
}

// A testing-only person: someone tested in a group session (a visiting
// club, a one-off screening) who isn't coached here. Saved archived from
// the start, so they never appear in the athlete list, session building,
// Live Group or leaderboards and don't use a seat - but their test
// results, reports and history are kept, and they can be pulled into a
// later group session from "Archived & testing-only". Unarchiving them
// turns them into a normal athlete with that history attached.
export async function createTestingOnlyPerson(p: {
  name: string;
  group: string;
  sex: "male" | "female" | null;
  dateOfBirth: string | null;
}): Promise<Athlete> {
  const supabase = createClient();
  const organisation_id = await getMyOrganisationId();
  const { data, error } = await supabase
    .from("athletes")
    .insert({
      name: p.name, group: p.group, organisation_id, archived: true,
      sex: p.sex, date_of_birth: p.dateOfBirth || null,
    })
    .select()
    .single();
  if (error) {
    if (error.message.includes("SEAT_LIMIT_REACHED")) {
      throw new Error("Your plan's athlete limit is blocking this. Run migration 0156 (testing-only people don't use a seat), or archive an athlete to free a seat.");
    }
    throw error;
  }
  const { data: { user } } = await supabase.auth.getUser();
  if (user) await supabase.from("coach_athletes").insert({ coach_id: user.id, athlete_id: data.id });
  return data;
}

export async function updateAthlete(
  id: string,
  patch: Partial<Pick<Athlete, "name" | "group" | "bodyweight_kg">>
): Promise<void> {
  const supabase = createClient();
  const { error } = await supabase.from("athletes").update(patch).eq("id", id);
  if (error) throw error;
}

// 0088 — return-to-play / availability status.
export async function updateAthleteRtpStatus(
  id: string,
  patch: { rtp_status?: string; rtp_note?: string | null; rtp_athlete_note?: string | null; rtp_since?: string | null; monitor_wellness?: boolean }
): Promise<void> {
  const supabase = createClient();
  const { error } = await supabase.from("athletes").update(patch).eq("id", id);
  if (error) throw error;
}

// 0088 — active athletes who are not fully available, for the dashboard
// "Availability" panel.
export async function listUnavailableAthletes(): Promise<Athlete[]> {
  const supabase = createClient();
  const { data, error } = await supabase
    .from("athletes")
    .select("*")
    .eq("archived", false)
    .neq("rtp_status", "available")
    .order("rtp_since", { ascending: true, nullsFirst: false });
  if (error) throw error;
  return (data ?? []) as Athlete[];
}

export async function updateAthleteTestingSchedule(
  id: string,
  lastTestDate: string | null,
  retestWeeks: number | null
): Promise<void> {
  const supabase = createClient();
  const { error } = await supabase
    .from("athletes")
    .update({ last_test_date: lastTestDate || null, retest_weeks: retestWeeks || null })
    .eq("id", id);
  if (error) throw error;
}

export async function updateAthleteAerobicProfile(
  id: string,
  profile: { maxHr: number | null; restingHr: number | null; masKmh: number | null }
): Promise<void> {
  const supabase = createClient();
  const { error } = await supabase
    .from("athletes")
    .update({
      max_hr: profile.maxHr || null,
      resting_hr: profile.restingHr || null,
      mas_kmh: profile.masKmh || null,
    })
    .eq("id", id);
  if (error) throw error;
}

// Permanent deletes go through /api/athletes/delete, which checks the
// caller is allowed (owner by default) and the org's delete password
// (0114 - there's no browser-side delete policy on athletes any more).
// Sessions etc. cascade from athletes, so this removes all their data.
export async function deleteAthletes(ids: string[], password: string): Promise<void> {
  if (!ids.length) return;
  await postAthleteDelete({ ids, password });
}

export async function deleteAthlete(id: string, password: string): Promise<void> {
  await postAthleteDelete({ ids: [id], password });
}

export async function postAthleteDelete(body: { ids?: string[]; importBatchId?: string; password: string }): Promise<void> {
  const res = await fetch("/api/athletes/delete", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    cache: "no-store",
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.error || "Could not delete athlete");
  }
}

export interface AthleteDeleteAccess {
  canDelete: boolean;
  isOwner: boolean;
  passwordSet: boolean;
}

export async function getAthleteDeleteAccess(): Promise<AthleteDeleteAccess> {
  const res = await fetch("/api/athletes/delete", { cache: "no-store" });
  if (!res.ok) return { canDelete: false, isOwner: false, passwordSet: false };
  return res.json();
}

// Thrown when starring would take the Live Group over the plan's athlete
// cap — the message is the user-facing upgrade prompt.
export class LiveGroupCapError extends Error {}

// Goes through /api/live-group/star, which enforces the plan's athlete
// cap. Starring can't be done with a direct table update any more (the
// guard_live_group_star trigger, 0113, blocks it from the browser).
export async function toggleLiveGroup(id: string, inLiveGroup: boolean): Promise<void> {
  const res = await fetch("/api/live-group/star", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ athleteId: id, starred: inLiveGroup }),
    cache: "no-store",
  });
  if (res.ok) return;
  const body = await res.json().catch(() => ({}));
  if (body.code === "LIVE_GROUP_ATHLETE_CAP") throw new LiveGroupCapError(body.error);
  throw new Error(body.error || "Could not update live group");
}

// Unstars every currently-starred athlete in one go (RLS scopes this to
// the coach's own org) — for clearing out a stale live group roster
// instead of unstarring each athlete one at a time.
export async function clearLiveGroup(): Promise<void> {
  const supabase = createClient();
  const { error } = await supabase.from("athletes").update({ in_live_group: false }).eq("in_live_group", true);
  if (error) throw error;
}

export async function listLiveGroupAthletes(): Promise<Athlete[]> {
  const supabase = createClient();
  const { data, error } = await supabase
    .from("athletes")
    .select("*")
    .eq("in_live_group", true)
    .eq("archived", false)
    .order("name", { ascending: true });
  if (error) throw error;
  return data ?? [];
}

// Regenerates an athlete's share token, invalidating their old link.
// Useful if a link was shared somewhere it shouldn't have been.
export async function regenerateShareLink(id: string): Promise<string> {
  const supabase = createClient();
  const { data, error } = await supabase
    .from("athletes")
    .update({ share_token: crypto.randomUUID() })
    .eq("id", id)
    .select("share_token")
    .single();
  if (error) throw error;
  return data.share_token;
}
