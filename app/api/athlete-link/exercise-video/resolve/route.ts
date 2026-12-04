import { NextRequest, NextResponse } from "next/server";
import { resolveViewer } from "@/lib/exercise-video/access";
import { parseVideoRef } from "@/lib/exercise-video/refs";
import {
  PROVIDER, ProviderError, currentUsage, getExerciseDetail, getPlaybackSettings, musclewikiConfigured,
  platformFromUA, startPlay, videosPaused,
} from "@/lib/exercise-video/musclewiki";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// GET /api/athlete-link/exercise-video/resolve?ref=musclewiki:123[&t=<share token>]
// [&g=<public Home Programme code>][&refresh=1]
// Called only when someone presses play on a shared-library exercise
// (0146/0147). Returns its steps and links to its videos through our
// stream proxy. Steps/links come from the shared copy when it's under 25
// days old, otherwise one API call. Under /api/athlete-link/ so athletes
// (no login) can use it - it does its own check: an athlete's share
// token, a public programme code, or a signed-in coach. Always JSON; a
// missing video is a normal answer, so steps and logging carry on.
export async function GET(req: NextRequest) {
  const ref = parseVideoRef(req.nextUrl.searchParams.get("ref"));
  if (!ref) return NextResponse.json({ error: "Unknown video" }, { status: 400 });

  const viewer = await resolveViewer(req);
  if (!viewer) return NextResponse.json({ error: "Unauthorised" }, { status: 401 });

  const reply = (status: string, extra: Record<string, unknown> = {}) =>
    NextResponse.json({ name: null, steps: [], videos: [], status, ...extra }, { headers: { "Cache-Control": "no-store" } });

  if (viewer.provider !== ref.provider || ref.provider !== PROVIDER) return reply("not_enabled");
  if (!musclewikiConfigured()) return reply("not_configured");

  const paused = videosPaused(await currentUsage());
  let detail;
  try {
    // At the limit, only the shared copy is used (no new calls).
    detail = await getExerciseDetail(ref.id, viewer.orgId, paused ? { cacheOnly: true } : { refresh: req.nextUrl.searchParams.get("refresh") === "1" });
  } catch (e) {
    if (e instanceof ProviderError && e.status === 429) return reply("limit");
    if (e instanceof ProviderError && e.status === 404) return reply("no_video");
    console.error("[exercise-video] resolve failed", e);
    return reply("error");
  }
  const info = { name: detail.name, steps: detail.steps };
  if (paused) return reply("limit", info);
  if (!detail.videos.length) return reply("no_video", info);

  const { mode } = await getPlaybackSettings();
  const playId = await startPlay({ orgId: viewer.orgId, exerciseId: ref.id, platform: platformFromUA(req.headers.get("user-agent")), mode });
  const t = req.nextUrl.searchParams.get("t");
  const g = req.nextUrl.searchParams.get("g");
  const who = t ? `&t=${encodeURIComponent(t)}` : g ? `&g=${encodeURIComponent(g)}` : "";
  return reply("ok", {
    ...info,
    mode,
    videos: detail.videos.map((v) => ({
      angle: v.angle,
      gender: v.gender,
      src: `/api/athlete-link/exercise-video/stream?p=${encodeURIComponent(v.streamPath)}&pl=${playId}${who}`,
    })),
  });
}
