import { NextResponse } from "next/server";
import { getAthleteByShareToken } from "@/lib/data/athlete-share-link";
import { getSprintContext, addAthleteSprint, editAthleteAttempt, deleteAthleteAttempt } from "@/lib/data/athlete-sprints";

// Athlete sprint logging (0143). The athlete always comes from the share
// token, never the request body; lib/data/athlete-sprints.ts checks the
// exercise / attempt belongs to them. JSON errors only - this prefix must
// never redirect to /login (see proxy.ts).

export const dynamic = "force-dynamic";

const fail = (error: string, status: number) => NextResponse.json({ error }, { status });
const num = (v: unknown) => (v === undefined || v === null || v === "" ? undefined : Number(v));

export async function GET(request: Request) {
  const url = new URL(request.url);
  const token = url.searchParams.get("token");
  const exerciseId = url.searchParams.get("exerciseId");
  if (!token || !exerciseId) return fail("Missing required fields", 400);
  const athlete = await getAthleteByShareToken(token);
  if (!athlete) return fail("Invalid link", 404);
  try {
    const ctx = await getSprintContext(athlete.id, exerciseId);
    if (!ctx) return fail("Not found", 404);
    return NextResponse.json(ctx, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return fail(e instanceof Error ? e.message : "Could not load", 400);
  }
}

async function body(request: Request): Promise<Record<string, unknown> | null> {
  try { return await request.json(); } catch { return null; }
}

export async function POST(request: Request) {
  const b = await body(request);
  if (!b) return fail("Invalid request body", 400);
  const token = String(b.token ?? "");
  const exerciseId = String(b.exerciseId ?? "");
  // Several split distances from one sprint, or (older clients) one time.
  const times = Array.isArray(b.times)
    ? (b.times as { distance_m?: unknown; time_s?: unknown }[]).map((t) => ({ distance_m: Number(t?.distance_m), time_s: Number(t?.time_s) }))
    : num(b.time_s) !== undefined ? [{ distance_m: Number(num(b.distance_m) ?? 10), time_s: Number(num(b.time_s)) }] : [];
  if (!token || !exerciseId || !times.length) return fail("Missing required fields", 400);
  const athlete = await getAthleteByShareToken(token);
  if (!athlete) return fail("Invalid link", 404);
  try {
    const saved = await addAthleteSprint(athlete.id, exerciseId, { times, added_kg: num(b.added_kg), sled_mass_kg: num(b.sled_mass_kg) });
    if (!saved) return fail("Not found", 404);
    return NextResponse.json({ ok: true, attempts: saved });
  } catch (e) {
    return fail(e instanceof Error ? e.message : "Could not save", 400);
  }
}

export async function PATCH(request: Request) {
  const b = await body(request);
  if (!b) return fail("Invalid request body", 400);
  const token = String(b.token ?? "");
  const attemptId = String(b.attemptId ?? "");
  if (!token || !attemptId) return fail("Missing required fields", 400);
  const athlete = await getAthleteByShareToken(token);
  if (!athlete) return fail("Invalid link", 404);
  try {
    const saved = await editAthleteAttempt(athlete.id, attemptId, { time_s: num(b.time_s), added_kg: num(b.added_kg) });
    if (!saved) return fail("This attempt can't be changed - your coach may already have checked it.", 403);
    return NextResponse.json({ ok: true, attempt: saved });
  } catch (e) {
    return fail(e instanceof Error ? e.message : "Could not save", 400);
  }
}

export async function DELETE(request: Request) {
  const b = await body(request);
  if (!b) return fail("Invalid request body", 400);
  const token = String(b.token ?? "");
  const attemptId = String(b.attemptId ?? "");
  if (!token || !attemptId) return fail("Missing required fields", 400);
  const athlete = await getAthleteByShareToken(token);
  if (!athlete) return fail("Invalid link", 404);
  try {
    const ok = await deleteAthleteAttempt(athlete.id, attemptId);
    if (!ok) return fail("This attempt can't be removed - your coach may already have checked it.", 403);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return fail(e instanceof Error ? e.message : "Could not delete", 400);
  }
}
