import { NextRequest, NextResponse } from "next/server";
import { resolveViewer } from "@/lib/exercise-video/access";
import { PROVIDER, isAllowedStreamPath, musclewikiConfigured, proxyStream, videosPaused } from "@/lib/exercise-video/musclewiki";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// GET /api/athlete-link/exercise-video/stream?p=videos/branded/<file>.mp4&pl=<play id>[&t=|&g=]
// Plays a MuscleWiki video through our server so the API key never
// reaches the browser, and so every part the browser fetches is counted
// (MuscleWiki bills each Range request) against the play it belongs to.
// Nothing is stored or cached here - their terms allow only transient
// caching, and their headers (Cache-Control: no-store) pass through.
// Own check, as for resolve.
export async function GET(req: NextRequest) {
  const p = req.nextUrl.searchParams.get("p") ?? "";
  if (!isAllowedStreamPath(p)) return NextResponse.json({ error: "Unknown video" }, { status: 400 });
  const viewer = await resolveViewer(req);
  if (!viewer) return NextResponse.json({ error: "Unauthorised" }, { status: 401 });
  if (viewer.provider !== PROVIDER) return NextResponse.json({ error: "Not available" }, { status: 403 });
  if (!musclewikiConfigured()) return NextResponse.json({ error: "Not available" }, { status: 503 });
  if (videosPaused()) return NextResponse.json({ error: "Monthly video limit reached" }, { status: 429 });
  const pl = req.nextUrl.searchParams.get("pl");
  try {
    return await proxyStream(p, req.headers.get("range"), viewer.orgId, pl && UUID.test(pl) ? pl : null);
  } catch (e) {
    console.error("[exercise-video] stream failed", e);
    return NextResponse.json({ error: "Video unavailable" }, { status: 502 });
  }
}
