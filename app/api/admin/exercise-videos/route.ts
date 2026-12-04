import { NextRequest, NextResponse } from "next/server";
import { createServiceRoleClient } from "@/lib/supabase-service";
import { isPlatformAdmin, resolveCoach } from "@/lib/exercise-video/access";
import { PROVIDER, alertRecipients, currentUsage, musclewikiConfigured, syncCatalogue } from "@/lib/exercise-video/musclewiki";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

// VIS BUILD admin only (PLATFORM_ADMIN_EMAILS) - not coaches. Usage of
// the shared exercise library's API allowance (0146), its settings, and
// a manual catalogue sync.

async function guard() {
  const coach = await resolveCoach();
  if (!coach) return { error: NextResponse.json({ error: "Unauthorised" }, { status: 401 }) };
  if (!isPlatformAdmin(coach.email)) return { error: NextResponse.json({ error: "VIS BUILD admins only" }, { status: 403 }) };
  return { coach };
}

export async function GET() {
  const g = await guard();
  if (g.error) return g.error;
  const service = createServiceRoleClient();
  const usage = await currentUsage();
  const { data: settings } = await service.from("exercise_provider_settings").select("*").eq("provider", PROVIDER).maybeSingle();
  const { data: rows } = usage
    ? await service.from("exercise_provider_usage").select("organisation_id, calls, plays").eq("provider", PROVIDER).eq("period_start", usage.periodStart).order("calls", { ascending: false })
    : { data: [] };
  const orgIds = (rows ?? []).map((r) => r.organisation_id);
  const { data: orgs } = orgIds.length ? await service.from("organisations").select("id, name").in("id", orgIds) : { data: [] };
  const names = new Map((orgs ?? []).map((o) => [o.id, o.name]));
  const { count: catalogue } = await service.from("exercise_catalogue").select("provider_id", { count: "exact", head: true }).eq("provider", PROVIDER);
  const { count: withSteps } = await service.from("exercise_catalogue").select("provider_id", { count: "exact", head: true }).eq("provider", PROVIDER).not("detail_synced_at", "is", null);
  const { count: enabledOrgs } = await service.from("organisations").select("id", { count: "exact", head: true }).eq("exercise_video_provider", PROVIDER);
  return NextResponse.json({
    configured: musclewikiConfigured(),
    usage,
    settings,
    alertTo: alertRecipients(settings?.alert_email),
    catalogue: catalogue ?? 0,
    withSteps: withSteps ?? 0,
    enabledOrgs: enabledOrgs ?? 0,
    byOrg: (rows ?? []).map((r) => ({
      organisation: r.organisation_id === "00000000-0000-0000-0000-000000000000" ? "Catalogue sync" : names.get(r.organisation_id) ?? r.organisation_id,
      calls: r.calls,
      plays: r.plays,
    })),
  });
}

export async function POST(req: NextRequest) {
  const g = await guard();
  if (g.error) return g.error;
  const body = await req.json().catch(() => ({}));
  const service = createServiceRoleClient();
  if (body.action === "sync") {
    const result = await syncCatalogue({ maxDetail: 400, forceList: !!body.forceList });
    return NextResponse.json({ ok: true, result });
  }
  if (body.action === "settings") {
    const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
    if (body.monthly_quota !== undefined) {
      const q = Math.round(Number(body.monthly_quota));
      if (!(q >= 0 && q <= 100_000_000)) return NextResponse.json({ error: "Allowance must be a number of calls" }, { status: 400 });
      patch.monthly_quota = q;
    }
    if (body.reset_day !== undefined) {
      const d = Math.round(Number(body.reset_day));
      if (!(d >= 1 && d <= 28)) return NextResponse.json({ error: "Reset day must be 1-28" }, { status: 400 });
      patch.reset_day = d;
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
