import { NextRequest, NextResponse } from "next/server";
import { createServiceRoleClient } from "@/lib/supabase-service";
import { resolveViewer } from "@/lib/exercise-video/access";
import { parseVideoRef } from "@/lib/exercise-video/refs";
import { PROVIDER, ProviderError, currentUsage, getExerciseVideos, musclewikiConfigured, overQuota } from "@/lib/exercise-video/musclewiki";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// GET /api/athlete-link/exercise-video/resolve?ref=musclewiki:123[&t=<share token>]
// Called when someone taps play on a shared-library exercise (0146):
// [&g=<public Home Programme code>] - returns the exercise's steps (from our own catalogue, no API call)
// and, if available, links to its videos through our stream proxy.
// Under /api/athlete-link/ so athletes (no login) can use it - it does
// its own check: an athlete's share token, or a signed-in coach.
// Always answers JSON; a missing video is a normal answer, not an error,
// so the athlete still sees the steps and can log as usual.
export async function GET(req: NextRequest) {
  const ref = parseVideoRef(req.nextUrl.searchParams.get("ref"));
  if (!ref) return NextResponse.json({ error: "Unknown video" }, { status: 400 });

  const viewer = await resolveViewer(req);
  if (!viewer) return NextResponse.json({ error: "Unauthorised" }, { status: 401 });

  const service = createServiceRoleClient();
  const { data: ex } = await service
    .from("exercise_catalogue")
    .select("name, steps, primary_muscles, category")
    .eq("provider", ref.provider)
    .eq("provider_id", ref.id)
    .maybeSingle();
  const info = {
    name: ex?.name ?? null,
    steps: (ex?.steps as string[] | null) ?? [],
    muscles: (ex?.primary_muscles as string[] | null) ?? [],
    category: ex?.category ?? null,
  };
  const reply = (status: string, videos: { angle: string; gender: string; src: string }[] = []) =>
    NextResponse.json({ ...info, status, videos }, { headers: { "Cache-Control": "no-store" } });

  if (viewer.provider !== ref.provider || ref.provider !== PROVIDER) return reply("not_enabled");
  if (!musclewikiConfigured()) return reply("not_configured");
  if (overQuota(await currentUsage())) return reply("limit");

  try {
    const videos = await getExerciseVideos(ref.id, viewer.orgId);
    const t = req.nextUrl.searchParams.get("t");
    const g = req.nextUrl.searchParams.get("g");
    const who = t ? `&t=${encodeURIComponent(t)}` : g ? `&g=${encodeURIComponent(g)}` : "";
    return reply(
      videos.length ? "ok" : "no_video",
      videos.map((v) => ({
        angle: v.angle,
        gender: v.gender,
        src: `/api/athlete-link/exercise-video/stream?p=${encodeURIComponent(v.streamPath)}${who}`,
      }))
    );
  } catch (e) {
    if (e instanceof ProviderError && e.status === 429) return reply("limit");
    console.error("[exercise-video] resolve failed", e);
    return reply("error");
  }
}
