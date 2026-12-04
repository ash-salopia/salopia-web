import { NextRequest, NextResponse } from "next/server";
import { resolveViewer } from "@/lib/exercise-video/access";
import { PROVIDER, isAllowedStreamPath, musclewikiConfigured, overQuota, proxyStream } from "@/lib/exercise-video/musclewiki";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// GET /api/athlete-link/exercise-video/stream?p=videos/branded/<file>.mp4[&t=<share token>]
// Plays a MuscleWiki video through our server so the API key never
// reaches the browser, and so every part the browser fetches is counted
// (MuscleWiki bills each part). Nothing is stored or cached here - their
// terms allow only transient caching. Own check as for resolve: an
// athlete's share token or a signed-in coach, in an organisation that
// has the shared library switched on.
export async function GET(req: NextRequest) {
  const p = req.nextUrl.searchParams.get("p") ?? "";
  if (!isAllowedStreamPath(p)) return NextResponse.json({ error: "Unknown video" }, { status: 400 });
  const viewer = await resolveViewer(req);
  if (!viewer) return NextResponse.json({ error: "Unauthorised" }, { status: 401 });
  if (viewer.provider !== PROVIDER) return NextResponse.json({ error: "Not available" }, { status: 403 });
  if (!musclewikiConfigured()) return NextResponse.json({ error: "Not available" }, { status: 503 });
  if (overQuota()) return NextResponse.json({ error: "Monthly video limit reached" }, { status: 429 });
  try {
    return await proxyStream(p, req.headers.get("range"), viewer.orgId);
  } catch (e) {
    console.error("[exercise-video] stream failed", e);
    return NextResponse.json({ error: "Video unavailable" }, { status: 502 });
  }
}
