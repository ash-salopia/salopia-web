import { NextRequest, NextResponse } from "next/server";
import { guardAIRequest } from "@/lib/ai/usage-guard";
import { AI_MODEL, callClaude } from "@/lib/ai/claude";
import { buildSystem } from "@/lib/ai/voice-parse-prompt";
import { QUALITY_META, isPSMetricKey } from "@/lib/ps-metrics";
import { positiveInt, normaliseOrder, normalisePause, normalisePrescription, type ParsedPrescription } from "@/lib/ai/session-parse-rules";

// ── Types ─────────────────────────────────────────────────────────────────────

interface ConvMessage {
  role: "user" | "assistant";
  content: string;
}

export interface ParsedExercise extends ParsedPrescription {
  name: string;
  order: string;
  matched: boolean;
  sets: number | null; // null = not stated - the client fills the library default / 3
  reps: string;
  rest: string;
  target_load: string;
  tempo: string;
  notes: string;
  time: string;
  each_side: boolean;
  pause?: string; // seconds, "yes" (paused, no length) or "" - ticks Pause (s) on save
  // A jump / sprint / sled / throw in a Strength session (0157).
  ps?: boolean;
  ps_quality?: string;
  ps_tracked_metrics?: string[];
  ps_distance?: string;
}

interface ParseResponse {
  exercises: ParsedExercise[];
  session_type: string;
  message: string;
  history: ConvMessage[];
}

// ── System prompt ─────────────────────────────────────────────────────────────
// Claude always returns the FULL exercise list (never a delta) so the client
// can just replace whatever it had - this keeps the correction loop simple.

// The prompt lives in @/lib/ai/voice-parse-prompt (so the parse eval can use it too).


// ── Route handler ─────────────────────────────────────────────────────────────

export async function POST(req: NextRequest): Promise<NextResponse<ParseResponse | { error: string }>> {
  // Verified login + daily cap - see lib/ai/usage-guard.ts.
  const guard = await guardAIRequest("voice-parse", req);
  if (!guard.ok) return guard.response;

  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    return NextResponse.json({ error: "ANTHROPIC_API_KEY not set" }, { status: 500 });
  }

  let transcript: string;
  let history: ConvMessage[];
  let libraryNames: string[];

  try {
    const body = await req.json();
    transcript = body.transcript ?? "";
    history = body.history ?? [];
    libraryNames = Array.isArray(body.libraryNames) ? body.libraryNames.map(String).slice(0, 1500) : [];
  } catch {
    return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
  }

  if (!transcript.trim()) {
    return NextResponse.json({ error: "transcript is required" }, { status: 400 });
  }

  const messages: ConvMessage[] = [
    ...history,
    { role: "user", content: transcript },
  ];

  // "Build a session by talking" — wrong exercises kill the magic, so
  // kept on the stronger model. The coach reviews the parse before save.
  // 4096: a long spoken session (8+ exercises with their settings) ran
  // past 1024 and came back cut off as "unexpected format".
  const r = await callClaude({ model: AI_MODEL.parse, system: buildSystem(libraryNames), maxTokens: 4096, messages });
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: 500 });
  if (r.truncated) {
    return NextResponse.json({ error: "That session was too long to build in one go - try it in two parts" }, { status: 500 });
  }

  const raw: string = r.text || "{}";

  let parsed: { exercises?: ParsedExercise[]; session_type?: string; message?: string };
  try {
    // Strip any accidental markdown fences before parsing
    const clean = raw.replace(/```json|```/g, "").trim();
    parsed = JSON.parse(clean);
  } catch {
    return NextResponse.json(
      { error: "AI returned an unexpected format - please try again" },
      { status: 500 }
    );
  }

  // Normalise defaults so the client can rely on all fields being present
  const exercises: ParsedExercise[] = (parsed.exercises ?? []).map((e) => ({
    ...normalisePrescription(e as unknown as Record<string, unknown>, positiveInt(e.sets)),
    name: e.name ?? "",
    order: normaliseOrder(e.order),
    matched: !!e.matched,
    sets: positiveInt(e.sets),
    reps: e.reps && String(e.reps).trim() !== "0" ? String(e.reps) : "",
    rest: e.rest ?? "",
    target_load: e.target_load ?? "",
    tempo: e.tempo ?? "",
    notes: e.notes ?? "",
    time: e.time ?? "",
    each_side: !!e.each_side,
    pause: normalisePause((e as any).pause),
    ...((e as any).ps === true ? {
      ps: true,
      ps_quality: typeof (e as any).ps_quality === "string" && (e as any).ps_quality in QUALITY_META ? (e as any).ps_quality : "",
      ps_tracked_metrics: Array.isArray((e as any).ps_tracked_metrics) ? (e as any).ps_tracked_metrics.filter(isPSMetricKey) : [],
      ps_distance: typeof (e as any).ps_distance === "string" ? (e as any).ps_distance : "",
    } : {}),
  }));

  const updatedHistory: ConvMessage[] = [
    ...messages,
    { role: "assistant", content: raw },
  ];

  const session_type = (["strength","power_speed","cardio","hyrox"] as const)
    .includes(parsed.session_type as any) ? parsed.session_type! : "strength";

  return NextResponse.json({
    exercises,
    session_type,
    message: parsed.message ?? "",
    history: updatedHistory,
  });
}
