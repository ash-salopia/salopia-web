import { NextRequest, NextResponse } from "next/server";
import { guardAIRequest } from "@/lib/ai/usage-guard";
import { AI_MODEL, callClaude } from "@/lib/ai/claude";
import { buildSystem } from "@/lib/ai/notes-parse-prompt";
import { QUALITY_META, isPSMetricKey } from "@/lib/ps-metrics";
import { positiveInt, normaliseOrder, normalisePause, normalisePrescription, type ParsedPrescription } from "@/lib/ai/session-parse-rules";

// ── Types ─────────────────────────────────────────────────────────────────────

type ContentBlock =
  | { type: "text"; text: string }
  | { type: "document"; source: { type: "base64"; media_type: "application/pdf"; data: string } };

type ConvMessage = { role: "user" | "assistant"; content: string | ContentBlock[] };

export interface ParsedExerciseWithMatch extends ParsedPrescription {
  name: string;
  order: string;  // "1", "1A", "1B", "2" etc.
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
  // Power/Speed-only fields — undefined/empty for every other session
  // type. Without these a "power_speed" session built from a PDF landed
  // with every exercise on "General" quality and no metrics ticked, so
  // e.g. a Broad Jump's "Plyo contacts" total always read "-" until the
  // coach manually classified every exercise by hand after import
  // (0104) — see the "Power/Speed exercise setup" system-prompt section.
  ps_quality?: string;          // "acceleration"|"max_velocity"|"plyometric"|"cod"|"deceleration"|""
  ps_distance?: string;         // prescribed distance e.g. "20m" (sprints/throws)
  // Plyometric-only contacts-PER-REP multiplier (the app calculates the
  // total automatically as sets × reps) - null for the normal
  // one-contact-per-rep case, a number only when one "rep" is actually
  // several ground contacts (e.g. a rapid multi-hop drill).
  ps_contacts?: number | null;
  ps_tracked_metrics?: string[]; // e.g. ["time","distance"] — which boxes the athlete logs
  // Plyometric-only: whether this exercise's reps should count toward
  // the session's "Plyo contacts" total - true for a landing movement
  // (jump/hop/bound), false for a plyometric exercise with no ground
  // contact (e.g. a med ball throw). true for everything else.
  ps_count_contacts?: boolean;
  // A jump / sprint / sled / throw inside a Strength session (contrast
  // pair, superset with a lift) - saved as a Power/Speed exercise (0157).
  ps?: boolean;
}

export interface ParsedSession {
  name: string;
  exercises: ParsedExerciseWithMatch[];
  type?: string;       // "strength" | "power_speed" | "cardio" | "hyrox"
  date?: string;       // ISO date YYYY-MM-DD if a specific date was mentioned
  dayOffset: number;   // 0=Mon, 1=Tue … relative offset if no specific date
  weekNumber: number;  // 1-based
  // General session-level notes/overview (distinct from warm-up) - a
  // source often has a "Session Notes" or "Overview" section ABOVE the
  // warm-up giving the day's focus/coaching emphasis, not a warm-up
  // routine and not an individual exercise. Was missing entirely until
  // 0112 (reported live: "doesn't pick up the session notes at all
  // which is above the warm up in the PDF") - lands in session_notes.
  sessionNotes?: string;
  // Warm-up/cool-down movements, summarised as free text rather than
  // added to `exercises` as individually-tracked lifts — see the system
  // prompt's "Warm-up and cool-down" section. Land in warmup_notes (top
  // of session) / cooldown_notes (bottom) respectively; empty string
  // when the source had none.
  warmupNotes?: string;
  cooldownNotes?: string;
}

interface RouteBody {
  text?: string;
  pdfBase64?: string;
  libraryNames: string[];
  history?: ConvMessage[];
}

interface ParseResponse {
  sessions: ParsedSession[];
  unmatchedExercises: string[];
  message: string;
  history: ConvMessage[];
}

// ── System prompt ─────────────────────────────────────────────────────────────

// The prompt lives in @/lib/ai/notes-parse-prompt (so the parse eval can use it too).


// ── Route handler ─────────────────────────────────────────────────────────────

export async function POST(
  req: NextRequest
): Promise<NextResponse<ParseResponse | { error: string }>> {
  // Verified login + daily cap - see lib/ai/usage-guard.ts.
  const guard = await guardAIRequest("notes-parse", req);
  if (!guard.ok) return guard.response;

  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    return NextResponse.json({ error: "ANTHROPIC_API_KEY not set" }, { status: 500 });
  }

  let body: RouteBody;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
  }

  const { text, pdfBase64, libraryNames = [], history = [] } = body;

  if (!text?.trim() && !pdfBase64) {
    return NextResponse.json({ error: "text or pdfBase64 is required" }, { status: 400 });
  }

  // A PDF page (e.g. a printed/scanned session sheet) is sent as a
  // document block alongside any typed context, so Claude reads the
  // page directly (tables, layout, handwriting) rather than relying on
  // a client-side text extraction that would fail on scanned pages.
  const userContent: string | ContentBlock[] = pdfBase64
    ? [
        { type: "document", source: { type: "base64", media_type: "application/pdf", data: pdfBase64 } },
        { type: "text", text: text?.trim() || "Parse this session PDF into structured training session(s)." },
      ]
    : (text as string);

  const messages: ConvMessage[] = [
    ...history,
    { role: "user", content: userContent },
  ];

  // Messy spreadsheet → structured multi-session output: accuracy-
  // critical, kept on the stronger model. max_tokens high (long output) -
  // a long multi-week import (many sessions/exercises + warm-up/cooldown
  // prose) can need more than one might expect; 4096 was previously
  // silently truncating the tail of long imports (e.g. the end of a
  // session's cooldown notes, or later sessions) with no error surfaced.
  const r = await callClaude({ model: AI_MODEL.parse, system: buildSystem(libraryNames), maxTokens: 16000, messages });
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: 500 });

  const raw: string = r.text || "{}";

  let parsed: { sessions?: ParsedSession[]; unmatchedExercises?: string[]; message?: string };
  try {
    const clean = raw.replace(/```json|```/g, "").trim();
    parsed = JSON.parse(clean);
  } catch {
    if (r.truncated) {
      return NextResponse.json(
        { error: "These notes were too long to parse in one go - try importing them in smaller chunks (e.g. a few weeks at a time)" },
        { status: 500 }
      );
    }
    return NextResponse.json(
      { error: "AI returned an unexpected format - please try again" },
      { status: 500 }
    );
  }

  // JSON.parse can succeed even on a truncated response if the cutoff
  // happened to land on a clean structural boundary - the tail content
  // (later sessions, or the end of a notes field) would just be silently
  // missing rather than throwing. Flag that case explicitly rather than
  // returning incomplete data with no indication anything was cut.
  if (r.truncated) {
    return NextResponse.json(
      { error: "These notes were too long to parse in full - try importing them in smaller chunks (e.g. a few weeks at a time)" },
      { status: 500 }
    );
  }

  // Normalise all fields so the client can rely on them being present
  const sessions: ParsedSession[] = (parsed.sessions ?? []).map((s) => ({
    name: s.name ?? "Session",
    type: (["strength","power_speed","cardio","hyrox"] as const).includes(s.type as any) ? s.type : "strength",
    date: s.date ?? undefined,
    dayOffset: typeof s.dayOffset === "number" ? s.dayOffset : 0,
    weekNumber: typeof s.weekNumber === "number" ? Math.max(1, s.weekNumber) : 1,
    sessionNotes: typeof s.sessionNotes === "string" ? s.sessionNotes : "",
    warmupNotes: typeof s.warmupNotes === "string" ? s.warmupNotes : "",
    cooldownNotes: typeof s.cooldownNotes === "string" ? s.cooldownNotes : "",
    exercises: (s.exercises ?? []).map((e) => ({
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
      // Validated against the real quality/metric-key sets rather than
      // trusted as-is — this lands straight in intensity_label /
      // ps_tracked_metrics columns on save, so a hallucinated key here
      // would otherwise silently corrupt those columns.
      ps_quality: typeof e.ps_quality === "string" && e.ps_quality in QUALITY_META ? e.ps_quality : "",
      ps_distance: typeof e.ps_distance === "string" ? e.ps_distance : "",
      ps_contacts: typeof e.ps_contacts === "number" && e.ps_contacts > 0 ? e.ps_contacts : null,
      ps_tracked_metrics: Array.isArray(e.ps_tracked_metrics) ? e.ps_tracked_metrics.filter(isPSMetricKey) : [],
      ps_count_contacts: typeof e.ps_count_contacts === "boolean" ? e.ps_count_contacts : true,
      ps: (e as any).ps === true,
    })),
  }));

  const updatedHistory: ConvMessage[] = [
    ...messages,
    { role: "assistant", content: raw },
  ];

  return NextResponse.json({
    sessions,
    unmatchedExercises: parsed.unmatchedExercises ?? [],
    message: parsed.message ?? "",
    history: updatedHistory,
  });
}
