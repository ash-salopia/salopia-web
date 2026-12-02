import { NextResponse } from "next/server";
import { getAthleteByShareToken } from "@/lib/data/athlete-share-link";
import { createServiceRoleClient } from "@/lib/supabase-service";

export const dynamic = "force-dynamic";

// The athlete's consent to the daily check-in (energy, sleep, soreness -
// health data under UK GDPR Article 9). Asked once in CheckInModal before
// their first check-in; changed later in Menu -> Settings. Nothing reaches
// the checkins table without 'agreed' (see ../checkin/route.ts).

export async function GET(req: Request) {
  const token = new URL(req.url).searchParams.get("token");
  if (!token) return NextResponse.json({ error: "Missing token" }, { status: 400 });
  const athlete = await getAthleteByShareToken(token);
  if (!athlete) return NextResponse.json({ error: "Invalid link" }, { status: 404 });
  return NextResponse.json({
    consent: athlete.health_consent ?? null,
    at: athlete.health_consent_at ?? null,
  });
}

// POST { token, agree: boolean, deletePast?: boolean }
// deletePast (only with agree:false) also removes every check-in already saved.
export async function POST(req: Request) {
  let body: { token?: string; agree?: boolean; deletePast?: boolean };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
  }
  if (!body.token || typeof body.agree !== "boolean") {
    return NextResponse.json({ error: "Missing fields" }, { status: 400 });
  }
  const athlete = await getAthleteByShareToken(body.token);
  if (!athlete) return NextResponse.json({ error: "Invalid link" }, { status: 404 });

  const supabase = createServiceRoleClient();
  const consent = body.agree ? "agreed" : "declined";
  const at = new Date().toISOString();
  const { error } = await supabase
    .from("athletes")
    .update({ health_consent: consent, health_consent_at: at })
    .eq("id", athlete.id);
  if (error) {
    console.error("[health-consent] update failed:", error.message);
    return NextResponse.json({ error: "Could not save - try again" }, { status: 500 });
  }

  let deleted = 0;
  if (!body.agree && body.deletePast) {
    const { count, error: delErr } = await supabase
      .from("checkins")
      .delete({ count: "exact" })
      .eq("athlete_id", athlete.id);
    if (delErr) {
      console.error("[health-consent] delete check-ins failed:", delErr.message);
      return NextResponse.json({ error: "Saved, but your past check-ins couldn't be deleted - try again" }, { status: 500 });
    }
    deleted = count ?? 0;
  }

  return NextResponse.json({ ok: true, consent, at, deleted });
}
