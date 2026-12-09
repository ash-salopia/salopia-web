import { NextRequest, NextResponse } from "next/server";
import { createServiceRoleClient } from "@/lib/supabase-service";
import { getLiveGroupCaller } from "@/lib/live-group/server";
import { planAllows } from "@/lib/billing/features";
import { liveSessionState } from "@/lib/gym-screen-server";
import { mergeScreenSettings, screenToday, SESSION_IDLE_MINUTES, type GymScreenSettings } from "@/lib/gym-screen";

// Coach side of the Gym Screen's Live Group view (0152): whether a session
// is running on the TVs, and the coach's controls - Show now, Hide this
// session, back to automatic, and which athletes count (Live Group's
// Starred / Group choice). Signed-in coaches only, their own organisation.

export const dynamic = "force-dynamic";

async function load() {
  const caller = await getLiveGroupCaller();
  if (!caller) return null;
  const sb = createServiceRoleClient();
  const { data: org } = await sb.from("organisations").select("plan").eq("id", caller.orgId).single();
  if (!planAllows(org?.plan, "gym_screen")) return { caller, sb, locked: true as const };
  let { data: screen } = await sb.from("gym_screens").select("settings").eq("organisation_id", caller.orgId).maybeSingle();
  if (!screen) {
    const ins = await sb.from("gym_screens").insert({ organisation_id: caller.orgId }).select("settings").single();
    screen = ins.data;
  }
  return { caller, sb, locked: false as const, settings: mergeScreenSettings(screen?.settings) };
}

async function status(sb: ReturnType<typeof createServiceRoleClient>, orgId: string, settings: GymScreenSettings) {
  const { activity, state } = await liveSessionState(sb, orgId, settings, new Date());
  return {
    status: state.status,
    lastLoggedAt: state.lastLoggedAt,
    sessionsLogging: state.recentIds.length,
    sessionsToday: activity.length,
    who: settings.sessionWho,
    group: settings.sessionLiveGroup,
    idleMinutes: SESSION_IDLE_MINUTES,
  };
}

export async function GET() {
  const ctx = await load();
  if (!ctx) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (ctx.locked) return NextResponse.json({ locked: true });
  return NextResponse.json(await status(ctx.sb, ctx.caller.orgId, ctx.settings), { headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: NextRequest) {
  const ctx = await load();
  if (!ctx) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (ctx.locked) return NextResponse.json({ error: "The Gym Screen is on the Squad plan" }, { status: 403 });

  let body: { action?: string; who?: string; liveGroup?: string | null };
  try { body = await request.json(); } catch { return NextResponse.json({ error: "Invalid body" }, { status: 400 }); }

  const { sb, caller } = ctx;
  const now = new Date();
  let next: GymScreenSettings = { ...ctx.settings };
  if (body.action === "show") {
    // On straight away, then automatic: it stays while sets are being logged.
    next = { ...next, sessionUntil: new Date(now.getTime() + SESSION_IDLE_MINUTES * 60e3).toISOString(), sessionHide: null };
  } else if (body.action === "hide") {
    // Every session of today's that's started stays off the TVs; one that
    // starts later (an afternoon group) still shows.
    const { activity } = await liveSessionState(sb, caller.orgId, next, now);
    next = { ...next, sessionUntil: null, sessionHide: { date: screenToday(now), ids: activity.filter((a) => a.lastLoggedAt).map((a) => a.id) } };
  } else if (body.action === "auto") {
    next = { ...next, sessionUntil: null, sessionHide: null };
  } else if (body.action === "scope") {
    const who = body.who === "screen" ? "screen" : "live";
    const liveGroup = who === "live" && typeof body.liveGroup === "string" && body.liveGroup.trim() ? body.liveGroup.trim() : null;
    if (who === next.sessionWho && liveGroup === next.sessionLiveGroup) {
      return NextResponse.json(await status(sb, caller.orgId, next));
    }
    next = { ...next, sessionWho: who, sessionLiveGroup: liveGroup };
  } else {
    return NextResponse.json({ error: "Unknown action" }, { status: 400 });
  }

  const { error } = await sb.from("gym_screens").update({ settings: next, updated_at: now.toISOString() }).eq("organisation_id", caller.orgId);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json(await status(sb, caller.orgId, next));
}
