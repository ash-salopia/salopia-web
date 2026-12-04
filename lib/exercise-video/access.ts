import "server-only";
import type { NextRequest } from "next/server";
import { createClient } from "@/lib/supabase-server";
import { createServiceRoleClient } from "@/lib/supabase-service";
import { getAthleteByShareToken } from "@/lib/data/athlete-share-link";
import { getPublishedTemplateByCode } from "@/lib/data/home-programme-public";

export interface Viewer {
  orgId: string;
  provider: string | null;
  kind: "coach" | "athlete" | "public";
}

/**
 * Who is watching: an athlete (share token in ?t=, as the athlete app
 * has no login), someone with a public Home Programme link (?g=<code>),
 * or a signed-in coach. The organisation always comes
 * from the token or the coach's own row, never from the request.
 */
export async function resolveViewer(req: NextRequest): Promise<Viewer | null> {
  const service = createServiceRoleClient();
  const token = req.nextUrl.searchParams.get("t");
  const code = req.nextUrl.searchParams.get("g");
  let orgId: string | null = null;
  let kind: Viewer["kind"] = "coach";
  if (code && !token) {
    const template = await getPublishedTemplateByCode(code);
    if (!template) return null;
    orgId = template.organisation_id;
    kind = "public";
  } else if (token) {
    const athlete = await getAthleteByShareToken(token);
    if (!athlete) return null;
    orgId = athlete.organisation_id;
    kind = "athlete";
  } else {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return null;
    const { data: coach } = await service.from("coaches").select("organisation_id").eq("id", user.id).maybeSingle();
    orgId = coach?.organisation_id ?? null;
  }
  if (!orgId) return null;
  const { data: org } = await service.from("organisations").select("exercise_video_provider").eq("id", orgId).maybeSingle();
  return { orgId, provider: org?.exercise_video_provider ?? null, kind };
}

/** Signed-in coach (no share token), with their email - for coach/admin routes. */
export async function resolveCoach(): Promise<{ userId: string; email: string; orgId: string; role: string } | null> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return null;
  const service = createServiceRoleClient();
  const { data: coach } = await service.from("coaches").select("organisation_id, role").eq("id", user.id).maybeSingle();
  if (!coach) return null;
  return { userId: user.id, email: (user.email ?? "").toLowerCase(), orgId: coach.organisation_id, role: coach.role };
}

/** The admin emails from PLATFORM_ADMIN_EMAILS (comma/space separated; stray quotes ignored). */
export function platformAdminEmails(): string[] {
  return (process.env.PLATFORM_ADMIN_EMAILS ?? "")
    .split(/[,;\s]+/)
    .map((s) => s.replace(/^["'<]+|["'>]+$/g, "").trim().toLowerCase())
    .filter(Boolean);
}

/** VIS BUILD staff (PLATFORM_ADMIN_EMAILS) - not coaches. */
export function isPlatformAdmin(email: string): boolean {
  return !!email && platformAdminEmails().includes(email.toLowerCase());
}
