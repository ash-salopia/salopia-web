import { NextResponse } from "next/server";
import { unstable_noStore as noStore } from "next/cache";
import { createServiceRoleClient } from "@/lib/supabase-service";
import { planAllows } from "@/lib/billing/features";
import {
  mergeScreenSettings, screenName, sessionViewOn, summariseSession, pickSessionToShow,
  type ScreenSessionAthlete, type ScreenSessionData, type SessionExerciseRow,
} from "@/lib/gym-screen";

// Gym Screen Session view: today's training progress for the Live Group
// (or the screen's athletes). Polled by the TV every few seconds, so it's
// kept small: when Session view is off it answers after one read. Same
// rules as the main screen API - the private token resolves to one
// organisation and every read is scoped to it. Progress only: no loads,
// no notes, first names by default.

export const dynamic = "force-dynamic";

const headers = { "Cache-Control": "no-store" };

export async function GET(_req: Request, ctx: { params: Promise<{ token: string }> }) {
  noStore();
  const { token } = await ctx.params;
  if (!/^[a-f0-9]{32,64}$/.test(token ?? "")) return NextResponse.json({ error: "Screen not found" }, { status: 404 });

  const sb = createServiceRoleClient();
  const { data: screen } = await sb.from("gym_screens").select("organisation_id, settings").eq("token", token).maybeSingle();
  if (!screen) return NextResponse.json({ error: "Screen not found" }, { status: 404 });
  const orgId = screen.organisation_id as string;
  const settings = mergeScreenSettings(screen.settings);
  const liveGroup = settings.sessionWho === "live" ? settings.sessionLiveGroup : null;
  const off: ScreenSessionData = { on: false, who: settings.sessionWho, group: liveGroup, athletes: [] };
  if (!sessionViewOn(settings, new Date())) return NextResponse.json(off, { headers });

  const { data: org } = await sb.from("organisations").select("plan").eq("id", orgId).single();
  if (!planAllows(org?.plan, "gym_screen")) return NextResponse.json({ ...off, locked: true }, { headers });

  // "live" matches what Live Group shows: its starred athletes, or (in
  // Group mode) everyone whose athlete group is the chosen one.
  let q = sb.from("athletes").select("id, name, feed_first_name_only, group").eq("organisation_id", orgId).eq("archived", false);
  if (settings.sessionWho === "live" && !liveGroup) q = q.eq("in_live_group", true);
  const { data: athleteRows } = await q;
  let athletes = athleteRows ?? [];
  if (liveGroup) athletes = athletes.filter((a) => ((a.group as string | null) ?? "").trim().toLowerCase() === liveGroup.toLowerCase());
  if (settings.sessionWho === "screen" && settings.groupId) {
    const { data: group } = await sb.from("groups").select("id").eq("id", settings.groupId).eq("organisation_id", orgId).maybeSingle();
    if (group) {
      const { data: members } = await sb.from("group_members").select("athlete_id").eq("group_id", group.id);
      const ids = new Set((members ?? []).map((m) => m.athlete_id as string));
      athletes = athletes.filter((a) => ids.has(a.id as string));
    }
  }
  if (!athletes.length) return NextResponse.json({ ...off, on: true }, { headers });

  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Europe/London" });
  const { data: sessions } = await sb
    .from("sessions")
    .select("id, athlete_id, name, rpe, sort_order, session_source, session_exercises(name, order, sort_order, log, opted_out, use_percent_1rm)")
    .in("athlete_id", athletes.map((a) => a.id as string))
    .eq("date", today)
    .neq("session_source", "athlete_logged")
    .order("sort_order");

  const byAthlete = new Map<string, Omit<ScreenSessionAthlete, "name">[]>();
  for (const s of sessions ?? []) {
    const list = byAthlete.get(s.athlete_id as string) ?? [];
    list.push(summariseSession(
      { name: (s.name as string) ?? "", rpe: (s.rpe as number | null) ?? null },
      (s.session_exercises ?? []) as SessionExerciseRow[],
    ));
    byAthlete.set(s.athlete_id as string, list);
  }

  const out: ScreenSessionAthlete[] = [];
  for (const a of athletes) {
    const pick = pickSessionToShow(byAthlete.get(a.id as string) ?? [], (x) => x.status === "done");
    if (!pick) continue;
    out.push({ name: screenName(a.name as string, settings.firstNamesOnly, !!a.feed_first_name_only), ...pick });
  }
  out.sort((x, y) => x.name.localeCompare(y.name));
  return NextResponse.json({ on: true, who: settings.sessionWho, group: liveGroup, athletes: out } satisfies ScreenSessionData, { headers });
}
