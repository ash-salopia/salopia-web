import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase-server";
import { createServiceRoleClient } from "@/lib/supabase-service";
import { closeOrganisation, deletionDate, formatDay } from "@/lib/account-closure";

export const dynamic = "force-dynamic";

// POST { confirmName } - the owner closes their organisation account
// (Settings -> Close account). See lib/account-closure.ts for what closing
// does; the data is deleted 90 days later by /api/cron/account-cleanup.
export async function POST(req: NextRequest) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await req.json().catch(() => ({}));
  const confirmName = typeof body.confirmName === "string" ? body.confirmName.trim() : "";

  const service = createServiceRoleClient();
  const { data: coach } = await service
    .from("coaches")
    .select("role, archived, organisation_id, organisations(name, subscription_status, closed_at)")
    .eq("id", user.id)
    .maybeSingle();
  const org = (Array.isArray(coach?.organisations) ? coach?.organisations[0] : coach?.organisations) as
    | { name: string; subscription_status: string | null; closed_at: string | null }
    | null
    | undefined;
  if (!coach || coach.archived || !org) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (coach.role !== "owner") {
    return NextResponse.json({ error: "Only the account owner can close the account." }, { status: 403 });
  }
  if (process.env.DEMO_COACH_EMAIL && user.email === process.env.DEMO_COACH_EMAIL) {
    return NextResponse.json({ error: "The demo account can't be closed." }, { status: 403 });
  }
  if (org.closed_at) {
    return NextResponse.json({ error: "This account is already closed." }, { status: 400 });
  }
  if (org.subscription_status && !["canceled", "incomplete_expired"].includes(org.subscription_status)) {
    return NextResponse.json({ error: "Cancel your plan in Billing first, then close the account." }, { status: 400 });
  }
  if (confirmName.toLowerCase() !== org.name.trim().toLowerCase()) {
    return NextResponse.json({ error: "Type the organisation name exactly to confirm." }, { status: 400 });
  }

  try {
    const { closedAt } = await closeOrganisation(coach.organisation_id, user.id, "owner");
    return NextResponse.json({ ok: true, deleteOn: formatDay(deletionDate(closedAt)) });
  } catch (e) {
    console.error("[account-close] failed:", e);
    return NextResponse.json({ error: "Couldn't close the account - please contact support." }, { status: 500 });
  }
}
