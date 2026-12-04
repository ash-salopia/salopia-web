import { NextRequest, NextResponse } from "next/server";
import { createServiceRoleClient } from "@/lib/supabase-service";
import { resolveCoach } from "@/lib/exercise-video/access";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BYTES = 100 * 1024 * 1024; // matches the bucket limit in 0146
const TYPES = new Set(["video/mp4", "video/quicktime", "video/webm", "video/x-m4v"]);

// POST /api/exercise-videos/upload-url { fileName, size, type }
// A coach's own exercise video (0146). Videos are too big to pass
// through a server function, so this hands back a one-off signed upload
// link and the browser sends the file straight to Storage. The folder is
// always the coach's own organisation, never taken from the request.
export async function POST(req: NextRequest) {
  const coach = await resolveCoach();
  if (!coach) return NextResponse.json({ error: "Unauthorised" }, { status: 401 });

  let body: { fileName?: string; size?: number; type?: string };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }
  const type = (body.type || "").toLowerCase();
  if (!TYPES.has(type)) return NextResponse.json({ error: "Upload an MP4, MOV or WEBM video" }, { status: 415 });
  if (!body.size || body.size > MAX_BYTES) return NextResponse.json({ error: "Videos must be 100 MB or smaller" }, { status: 413 });

  const ext = type === "video/quicktime" ? "mov" : type === "video/webm" ? "webm" : type === "video/x-m4v" ? "m4v" : "mp4";
  const base = (body.fileName || "video").replace(/\.[^.]+$/, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "video";
  const path = `${coach.orgId}/${crypto.randomUUID()}-${base}.${ext}`;

  const service = createServiceRoleClient();
  const { data, error } = await service.storage.from("exercise-videos").createSignedUploadUrl(path);
  if (error || !data) return NextResponse.json({ error: `Storage error: ${error?.message ?? "no upload link"}` }, { status: 500 });
  const { data: pub } = service.storage.from("exercise-videos").getPublicUrl(path);
  return NextResponse.json({ path, token: data.token, publicUrl: pub.publicUrl });
}
