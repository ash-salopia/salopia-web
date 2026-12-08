import { NextResponse } from "next/server";
import { isPlatformAdmin, platformAdminEmails, resolveCoach } from "@/lib/exercise-video/access";

// VIS BUILD admins only (PLATFORM_ADMIN_EMAILS) - not coaches, not owners.
export async function requirePlatformAdmin(): Promise<{ email: string } | { error: NextResponse }> {
  const coach = await resolveCoach();
  if (!coach) return { error: NextResponse.json({ error: "Unauthorised" }, { status: 401 }) };
  if (!isPlatformAdmin(coach.email)) {
    // Says why, without revealing who the admins are.
    const why = platformAdminEmails().length
      ? `${coach.email} isn't in PLATFORM_ADMIN_EMAILS on this deployment.`
      : "PLATFORM_ADMIN_EMAILS isn't set on this deployment (check it's saved for Production, then redeploy).";
    return { error: NextResponse.json({ error: `VIS BUILD admins only. ${why}` }, { status: 403 }) };
  }
  return { email: coach.email };
}
