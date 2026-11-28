import { NextRequest, NextResponse } from "next/server";
import { unstable_noStore as noStore } from "next/cache";
import { getAthleteByShareToken, getOrgSettingsForAthlete } from "@/lib/data/athlete-share-link";
import { createServiceRoleClient } from "@/lib/supabase-service";
import { sendPushToCoaches } from "@/lib/push/send";
import { requestRange, rangeLabelFor, REQUEST_PERIODS, type RequestPeriod } from "@/lib/report-requests";

export const dynamic = "force-dynamic";

// Athlete asks their coach for a Training Report (0135). Token-resolved
// athlete only - never trust an athlete id from the body. Only when the
// org has report_requests_enabled on.

const MAX_PER_WEEK = 3;

async function openRequest(athleteId: string) {
  const supabase = createServiceRoleClient();
  const { data, error } = await supabase
    .from("report_requests")
    .select("id, range_label, note, status, created_at")
    .eq("athlete_id", athleteId)
    .in("status", ["open", "processing"])
    .maybeSingle();
  return error ? null : data;
}

// GET ?token= -> is the button on, and any request already waiting.
export async function GET(req: NextRequest) {
  noStore();
  const token = req.nextUrl.searchParams.get("token");
  if (!token) return NextResponse.json({ error: "Missing token" }, { status: 400 });
  const athlete = await getAthleteByShareToken(token);
  if (!athlete) return NextResponse.json({ error: "Invalid link" }, { status: 404 });
  const settings = await getOrgSettingsForAthlete(athlete.id);
  if (!settings.report_requests_enabled) return NextResponse.json({ enabled: false, open: null });
  return NextResponse.json({ enabled: true, open: await openRequest(athlete.id) });
}

// POST { token, period, note } -> new request + push to the coaches who look after this athlete.
export async function POST(req: NextRequest) {
  noStore();
  let body: any;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid body" }, { status: 400 });
  }
  const athlete = typeof body.token === "string" ? await getAthleteByShareToken(body.token) : null;
  if (!athlete) return NextResponse.json({ error: "Invalid link" }, { status: 404 });
  const settings = await getOrgSettingsForAthlete(athlete.id);
  if (!settings.report_requests_enabled) return NextResponse.json({ error: "Report requests are turned off" }, { status: 403 });

  const period = REQUEST_PERIODS.some((p) => p.value === body.period) ? (body.period as RequestPeriod) : "4";
  const note = typeof body.note === "string" ? body.note.trim().slice(0, 500) : "";

  const supabase = createServiceRoleClient();
  if (await openRequest(athlete.id)) return NextResponse.json({ error: "You've already asked - your coach will send it soon." }, { status: 409 });

  const weekAgo = new Date(Date.now() - 7 * 86_400_000).toISOString();
  const { count } = await supabase
    .from("report_requests")
    .select("id", { count: "exact", head: true })
    .eq("athlete_id", athlete.id)
    .gte("created_at", weekAgo);
  if ((count ?? 0) >= MAX_PER_WEEK) return NextResponse.json({ error: "You've asked a few times this week - try again in a few days." }, { status: 429 });

  const { data: last } = await supabase
    .from("shared_reports")
    .select("created_at")
    .eq("athlete_id", athlete.id)
    .eq("visible_to_athlete", true)
    .is("revoked_at", null)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  const { start, end } = requestRange(period, last?.created_at ?? null);

  const { data: row, error } = await supabase
    .from("report_requests")
    .insert({
      organisation_id: athlete.organisation_id,
      athlete_id: athlete.id,
      range_start: start,
      range_end: end,
      range_label: rangeLabelFor(start, end),
      note,
    })
    .select("id, range_label, note, status, created_at")
    .single();
  if (error || !row) {
    if (error?.code === "23505") return NextResponse.json({ error: "You've already asked - your coach will send it soon." }, { status: 409 });
    console.error("[report-request] insert failed", error);
    return NextResponse.json({ error: "Couldn't send your request - try again" }, { status: 500 });
  }

  // Coaches who can see this athlete: the owner, "all athletes" coaches,
  // and anyone assigned to them (same rule as coach_can_access_athlete).
  if (settings.report_request_mode !== "auto") {
    const [{ data: coaches }, { data: assigned }] = await Promise.all([
      supabase.from("coaches").select("id, role, athlete_access").eq("organisation_id", athlete.organisation_id).eq("archived", false),
      supabase.from("coach_athletes").select("coach_id").eq("athlete_id", athlete.id),
    ]);
    const assignedIds = new Set((assigned ?? []).map((a) => a.coach_id));
    const ids = (coaches ?? []).filter((c) => c.role === "owner" || c.athlete_access === "all" || assignedIds.has(c.id)).map((c) => c.id);
    sendPushToCoaches(ids, {
      title: "Report requested",
      body: `${athlete.name} asked for a training report (${row.range_label})${note ? `: "${note.slice(0, 80)}"` : ""}`,
      url: `/athletes/${athlete.id}?reportRequest=${row.id}`,
    }).catch(() => {});
  }

  return NextResponse.json({ ok: true, open: row });
}

// DELETE { token, id } -> athlete cancels their own waiting request.
export async function DELETE(req: NextRequest) {
  noStore();
  let body: any;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid body" }, { status: 400 });
  }
  const athlete = typeof body.token === "string" ? await getAthleteByShareToken(body.token) : null;
  if (!athlete) return NextResponse.json({ error: "Invalid link" }, { status: 404 });
  const supabase = createServiceRoleClient();
  await supabase
    .from("report_requests")
    .update({ status: "cancelled", handled_at: new Date().toISOString() })
    .eq("id", String(body.id ?? ""))
    .eq("athlete_id", athlete.id)
    .eq("status", "open"); // can't cancel one that's already being built
  return NextResponse.json({ ok: true, open: await openRequest(athlete.id) });
}
