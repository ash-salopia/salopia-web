import { NextRequest, NextResponse } from "next/server";
import { createServiceRoleClient } from "@/lib/supabase-service";
import { isPlatformAdmin, platformAdminEmails, resolveCoach } from "@/lib/exercise-video/access";
import { PROVIDER, alertRecipients, currentUsage, musclewikiConfigured, syncCatalogue } from "@/lib/exercise-video/musclewiki";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const PLATFORM_ORG = "00000000-0000-0000-0000-000000000000";

// VIS BUILD admin only (PLATFORM_ADMIN_EMAILS) - not coaches. The shared
// exercise library's MuscleWiki allowance (0146/0147): used and left this
// period, split by type and organisation, a month-end projection, real
// calls per play by device, settings, and a manual list refresh.

async function guard() {
  const coach = await resolveCoach();
  if (!coach) return { error: NextResponse.json({ error: "Unauthorised" }, { status: 401 }) };
  if (!isPlatformAdmin(coach.email)) {
    // Says why, without revealing who the admins are.
    const why = platformAdminEmails().length
      ? `${coach.email} isn't in PLATFORM_ADMIN_EMAILS on this deployment.`
      : "PLATFORM_ADMIN_EMAILS isn't set on this deployment (check it's saved for Production, then redeploy).";
    return { error: NextResponse.json({ error: `VIS BUILD admins only. ${why}` }, { status: 403 }) };
  }
  return { coach };
}

function addMonths(d: string, n: number): Date {
  const x = new Date(`${d}T00:00:00Z`);
  x.setUTCMonth(x.getUTCMonth() + n);
  return x;
}

export async function GET() {
  const g = await guard();
  if (g.error) return g.error;
  const service = createServiceRoleClient();
  const usage = await currentUsage();
  const { data: settings } = await service.from("exercise_provider_settings").select("*").eq("provider", PROVIDER).maybeSingle();
  const { data: rows } = usage
    ? await service.from("exercise_provider_usage").select("organisation_id, kind, calls, plays").eq("provider", PROVIDER).eq("period_start", usage.periodStart)
    : { data: [] };

  const byKind: Record<string, number> = {};
  const orgTotals = new Map<string, { calls: number; plays: number }>();
  for (const r of rows ?? []) {
    byKind[r.kind] = (byKind[r.kind] ?? 0) + r.calls;
    const t = orgTotals.get(r.organisation_id) ?? { calls: 0, plays: 0 };
    t.calls += r.calls;
    t.plays += r.plays;
    orgTotals.set(r.organisation_id, t);
  }
  const orgIds = [...orgTotals.keys()].filter((id) => id !== PLATFORM_ORG);
  const { data: orgs } = orgIds.length ? await service.from("organisations").select("id, name").in("id", orgIds) : { data: [] };
  const names = new Map((orgs ?? []).map((o) => [o.id, o.name]));

  // Real cost per press of play, by device, over the last 30 days.
  const since = new Date(Date.now() - 30 * 86400000).toISOString();
  const { data: plays } = await service.from("exercise_video_plays").select("platform, mode, stream_calls").eq("provider", PROVIDER).gte("created_at", since).limit(20000);
  const perPlatform = new Map<string, { plays: number; calls: number; max: number }>();
  for (const p of plays ?? []) {
    const key = `${p.platform}|${p.mode}`;
    const t = perPlatform.get(key) ?? { plays: 0, calls: 0, max: 0 };
    t.plays++;
    t.calls += p.stream_calls;
    t.max = Math.max(t.max, p.stream_calls);
    perPlatform.set(key, t);
  }

  // Straight-line projection to the end of the allowance period.
  let projected: number | null = null;
  let periodEnd: string | null = null;
  if (usage) {
    const start = new Date(`${usage.periodStart}T00:00:00Z`).getTime();
    const end = addMonths(usage.periodStart, 1).getTime();
    periodEnd = new Date(end).toISOString().slice(0, 10);
    const elapsed = Math.max(1, (Date.now() - start) / 86400000);
    projected = Math.round((usage.used / elapsed) * ((end - start) / 86400000));
  }

  const { count: catalogue } = await service.from("exercise_catalogue").select("provider_id", { count: "exact", head: true }).eq("provider", PROVIDER);
  const { count: withVideos } = await service.from("exercise_catalogue").select("provider_id", { count: "exact", head: true }).eq("provider", PROVIDER).not("videos_fetched_at", "is", null);
  const { count: enabledOrgs } = await service.from("organisations").select("id", { count: "exact", head: true }).eq("exercise_video_provider", PROVIDER);
  return NextResponse.json({
    configured: musclewikiConfigured(),
    usage,
    remaining: usage ? Math.max(0, usage.quota - usage.used) : null,
    projected,
    periodEnd,
    settings,
    alertTo: alertRecipients(settings?.alert_email),
    catalogue: catalogue ?? 0,
    withVideos: withVideos ?? 0,
    enabledOrgs: enabledOrgs ?? 0,
    byKind,
    byOrg: [...orgTotals]
      .map(([id, t]) => ({ organisation: id === PLATFORM_ORG ? "Exercise list refresh (VIS BUILD)" : names.get(id) ?? id, ...t }))
      .sort((a, b) => b.calls - a.calls),
    perPlay: [...perPlatform].map(([key, t]) => {
      const [platform, mode] = key.split("|");
      return { platform, mode, plays: t.plays, avg: t.plays ? t.calls / t.plays : 0, max: t.max };
    }).sort((a, b) => b.plays - a.plays),
  });
}

export async function POST(req: NextRequest) {
  const g = await guard();
  if (g.error) return g.error;
  const body = await req.json().catch(() => ({}));
  const service = createServiceRoleClient();
  if (body.action === "sync") {
    const result = await syncCatalogue({ force: true });
    return NextResponse.json({ ok: true, result });
  }
  if (body.action === "settings") {
    const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
    const int = (v: unknown) => Math.round(Number(v));
    if (body.monthly_quota !== undefined) {
      const q = int(body.monthly_quota);
      if (!(q >= 0 && q <= 100_000_000)) return NextResponse.json({ error: "Allowance must be a number of calls" }, { status: 400 });
      patch.monthly_quota = q;
    }
    if (body.reset_day !== undefined) {
      const d = int(body.reset_day);
      if (!(d >= 1 && d <= 28)) return NextResponse.json({ error: "Reset day must be 1-28" }, { status: 400 });
      patch.reset_day = d;
    }
    if (body.video_reserve !== undefined) {
      const r = int(body.video_reserve);
      if (!(r >= 0 && r <= 100_000)) return NextResponse.json({ error: "Reserve must be a number of calls" }, { status: 400 });
      patch.video_reserve = r;
    }
    if (body.playback_mode !== undefined) {
      if (!["stream", "single_fetch"].includes(body.playback_mode)) return NextResponse.json({ error: "Unknown playback mode" }, { status: 400 });
      patch.playback_mode = body.playback_mode;
    }
    if (body.alert_email !== undefined) {
      const e = String(body.alert_email || "").trim();
      if (e && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)) return NextResponse.json({ error: "Enter a valid email" }, { status: 400 });
      patch.alert_email = e || null;
    }
    const { error } = await service.from("exercise_provider_settings").update(patch).eq("provider", PROVIDER);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ ok: true });
  }
  return NextResponse.json({ error: "Unknown action" }, { status: 400 });
}
