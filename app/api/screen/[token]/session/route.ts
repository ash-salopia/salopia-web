import { NextResponse } from "next/server";
import { unstable_noStore as noStore } from "next/cache";
import { createServiceRoleClient } from "@/lib/supabase-service";
import { planAllows } from "@/lib/billing/features";
import { resolveDisplay, liveSessionState } from "@/lib/gym-screen-server";
import { heldSessionIds } from "@/lib/review-server";
import {
  screenName, summariseSession, pickSessionToShow, screenToday, pbValue, hiddenAsMinor,
  type ScreenSessionAthlete, type ScreenSessionData, type SessionExerciseRow, type ScreenPB,
} from "@/lib/gym-screen";

// Gym Screen Live Group view: today's training progress for the Live Group
// (or everyone training today). Polled by each TV every 15 seconds. A
// session is running from the first set logged until 15 minutes after the
// last (sessions.last_logged_at, 0152), or while a coach has pressed "Show
// now". Automatic TVs switch to it; coach boards always show it; slides-only
// TVs never ask. Progress only: no loads, no notes, first names by default.

export const dynamic = "force-dynamic";

const headers = { "Cache-Control": "no-store" };

export async function GET(_req: Request, ctx: { params: Promise<{ token: string }> }) {
  noStore();
  const { token } = await ctx.params;
  const sb = createServiceRoleClient();
  const resolved = await resolveDisplay(sb, token);
  if (!resolved) return NextResponse.json({ error: "Screen not found" }, { status: 404 });
  const { orgId, display, settings } = resolved;
  const liveGroup = settings.sessionWho === "live" ? settings.sessionLiveGroup : null;
  const off: ScreenSessionData = { mode: display.mode, on: false, who: settings.sessionWho, group: liveGroup, athletes: [], pbsToday: [] };
  if (display.mode === "slides") return NextResponse.json(off, { headers });

  const { data: org } = await sb.from("organisations").select("plan").eq("id", orgId).single();
  if (!planAllows(org?.plan, "gym_screen")) return NextResponse.json({ ...off, locked: true }, { headers });

  const now = new Date();
  const today = screenToday(now);
  const { athletes: scope, state } = await liveSessionState(sb, orgId, settings, now);
  const on = display.mode === "coach" ? state.showCoach : state.showAuto;
  // A TV set to hide under-18s leaves them off the progress board and PBs
  // (the session still switches the TV on - adults may be training too).
  const athletes = display.config.hideMinors ? scope.filter((a) => !hiddenAsMinor(a.date_of_birth, today)) : scope;
  if (!on || !athletes.length) return NextResponse.json({ ...off, on }, { headers });

  const ids = athletes.map((a) => a.id);
  const [{ data: sessions }, { data: pbRows }] = await Promise.all([
    sb.from("sessions")
      .select("id, athlete_id, name, rpe, sort_order, session_source, session_exercises(name, order, sort_order, log, opted_out, use_percent_1rm)")
      .in("athlete_id", ids)
      .eq("date", today)
      .neq("session_source", "athlete_logged")
      .order("sort_order"),
    display.mode === "auto"
      ? sb.from("personal_bests")
          .select("athlete_id, exercise_name, pb_type, weight_kg, reps, time_seconds, date, created_at")
          .in("athlete_id", ids)
          .in("pb_type", ["weight", "bw_reps", "bw_time"])
          .eq("date", today)
          .order("created_at", { ascending: false })
          .limit(60)
      : Promise.resolve({ data: [] as Record<string, unknown>[] }),
  ]);

  const held = await heldSessionIds(sb, today); // coach review: not visible to athletes yet
  const byAthlete = new Map<string, Omit<ScreenSessionAthlete, "name">[]>();
  for (const s of sessions ?? []) {
    if (held.has(s.id as string)) continue;
    const list = byAthlete.get(s.athlete_id as string) ?? [];
    list.push(summariseSession(
      { name: (s.name as string) ?? "", rpe: (s.rpe as number | null) ?? null },
      (s.session_exercises ?? []) as SessionExerciseRow[],
    ));
    byAthlete.set(s.athlete_id as string, list);
  }

  const nameOf = (a: (typeof athletes)[number]) => screenName(a.name, settings.firstNamesOnly, !!a.feed_first_name_only);
  const out: ScreenSessionAthlete[] = [];
  for (const a of athletes) {
    const pick = pickSessionToShow(byAthlete.get(a.id) ?? [], (x) => x.status === "done");
    if (!pick) continue;
    out.push({ name: nameOf(a), ...pick });
  }
  out.sort((x, y) => x.name.localeCompare(y.name));

  // Today's PBs from these athletes - never anything they've hidden.
  const byId = new Map(athletes.map((a) => [a.id, a]));
  const seen = new Set<string>();
  const pbsToday: ScreenPB[] = [];
  for (const p of pbRows ?? []) {
    const a = byId.get(p.athlete_id as string);
    if (!a || a.hide_pbs_from_feed) continue;
    const ex = (p.exercise_name as string) ?? "";
    if ((a.pb_hidden ?? []).some((h) => h.toLowerCase() === ex.toLowerCase())) continue;
    const k = `${a.id}::${ex.toLowerCase()}`;
    if (seen.has(k)) continue;
    seen.add(k);
    pbsToday.push({ name: nameOf(a), exercise: ex, value: pbValue(p as never), date: p.date as string });
    if (pbsToday.length >= 18) break;
  }

  return NextResponse.json({ ...off, on: true, athletes: out, pbsToday } satisfies ScreenSessionData, { headers });
}
