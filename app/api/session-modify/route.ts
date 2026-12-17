import { QUALITY_META, isPSMetricKey } from "@/lib/ps-metrics";
import { NextRequest, NextResponse } from "next/server";
import { guardAIRequest } from "@/lib/ai/usage-guard";
import { AI_MODEL, callClaude } from "@/lib/ai/claude";
import { SYSTEM } from "@/lib/ai/modify-prompt";
import { normalisePause, normalisePrescription, positiveInt, type ParsedPrescription } from "@/lib/ai/session-parse-rules";
import { MODIFY_FIELDS, modifyContext, modifyPatch } from "@/lib/ai/modify-fields";

type ConvMessage = { role: "user" | "assistant"; content: string };

export interface NewExercise extends Partial<ParsedPrescription> {
  name: string;
  order: string;
  sets: number;
  reps: string;
  rest: string;
  target_load: string;
  tempo: string;
  notes: string;
  each_side: boolean;
  time?: string;
  pause?: string; // seconds, "yes" or ""
}

export interface SessionChange {
  session_id: string;
  session_name: string;
  exercise_id: string; // "" when action is "add" or "delete_session"
  exercise_name: string;
  action: "update" | "delete" | "add" | "delete_session";
  field: string; // one of MODIFY_FIELDS (lib/ai/modify-fields.ts), "" for add/delete
  // The checked column update for an "update" (built here, not by the model).
  patch?: Record<string, unknown>;
  old_value: string;
  new_value: string;
  reason: string;
  new_exercise?: NewExercise; // only present when action is "add"
}

// The prompt lives in @/lib/ai/modify-prompt (so the parse eval can use it too).


export async function POST(req: NextRequest) {
  // Verified login + daily cap - see lib/ai/usage-guard.ts.
  const guard = await guardAIRequest("session-modify", req);
  if (!guard.ok) return guard.response;

  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    return NextResponse.json({ error: "ANTHROPIC_API_KEY not set" }, { status: 500 });
  }

  let instruction: string;
  let sessions: any[];
  let history: ConvMessage[];

  try {
    const body = await req.json();
    instruction = body.instruction ?? "";
    sessions = body.sessions ?? [];
    history = body.history ?? [];
    if (!instruction.trim()) throw new Error();
  } catch {
    return NextResponse.json({ error: "instruction and sessions required" }, { status: 400 });
  }

  // Build compact session context for Claude
  const sessionContext = sessions.map((s: any) => ({
    id: s.id,
    name: s.name,
    date: s.date,
    exercises: (s.exercises ?? []).map((e: any) => modifyContext(e)),
  }));

  const messages: ConvMessage[] = [
    ...history,
    {
      role: "user",
      content: `Instruction: ${instruction}\n\nUpcoming sessions:\n${JSON.stringify(sessionContext, null, 2)}`,
    },
  ];

  // Multi-session edits ("from the 9th onwards") need real reasoning —
  // kept on the stronger model; wrong edits are immediately visible.
  const r = await callClaude({ model: AI_MODEL.edit, system: SYSTEM, maxTokens: 4096, messages });
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: 500 });

  const raw = r.text || "{}";

  let parsed: { changes?: SessionChange[]; message?: string };
  try {
    parsed = JSON.parse(raw.replace(/```json|```/g, "").trim());
  } catch {
    return NextResponse.json({ error: "Could not parse AI response" }, { status: 500 });
  }

  const updatedHistory: ConvMessage[] = [
    ...messages,
    { role: "assistant", content: raw },
  ];

  // Defensive default in case the model (or stale conversation history)
  // omits the new "action" field — treat anything unrecognized as a plain
  // field update rather than letting the client crash on an unknown value.
  const normalized = (parsed.changes ?? []).map((c): SessionChange => ({
    ...c,
    action:
      c.action === "delete" ? "delete" :
      c.action === "add" ? "add" :
      c.action === "delete_session" ? "delete_session" :
      "update",
  }));

  // Hard server-side guard (layer 2, defense in depth alongside the
  // caller's own future-only session list and handleSave's re-check
  // before it deletes): only ever return changes against a session_id
  // that was actually present in THIS request's `sessions` array, and
  // whose date isn't in the past — a whole-session delete is
  // destructive, so this can't rely solely on the client having sent a
  // clean candidate list. Applies to every action type, not just
  // delete_session, for consistency.
  const todayISO = new Date().toISOString().slice(0, 10);
  const sessionById = new Map(sessions.map((s: any) => [s.id, s]));
  const exerciseById = new Map<string, any>(sessions.flatMap((s: any) => (s.exercises ?? []).map((e: any) => [e.id, e])));
  const changes = normalized
    .filter((c) => {
      const session = sessionById.get(c.session_id);
      return !!session && typeof session.date === "string" && session.date >= todayISO;
    })
    .flatMap((c): SessionChange[] => {
      if (c.action === "update") {
        // Only fields Modify may change, turned into the real column update.
        const ex = exerciseById.get(c.exercise_id);
        if (!ex || !(MODIFY_FIELDS as readonly string[]).includes(c.field)) return [];
        const patch = modifyPatch(c.field, String(c.new_value ?? ""), positiveInt(ex.sets));
        return patch ? [{ ...c, new_value: String(c.new_value ?? ""), patch }] : [];
      }
      if (c.action === "add" && c.new_exercise) {
        const ne = c.new_exercise as NewExercise & Record<string, unknown>;
        const sets = positiveInt(ne.sets) ?? 3;
        // A jump / sprint / sled for a Strength session (0157) - checked
        // against the real quality / metric keys before it reaches a column.
        const ps = ne.ps === true ? {
          ps: true,
          ps_quality: typeof ne.ps_quality === "string" && ne.ps_quality in QUALITY_META ? ne.ps_quality : "",
          ps_tracked_metrics: Array.isArray(ne.ps_tracked_metrics) ? (ne.ps_tracked_metrics as unknown[]).filter(isPSMetricKey) : [],
          ps_distance: typeof ne.ps_distance === "string" ? ne.ps_distance : "",
        } : { ps: undefined, ps_quality: undefined, ps_tracked_metrics: undefined, ps_distance: undefined };
        return [{ ...c, new_exercise: { ...ne, sets, pause: normalisePause(ne.pause), ...normalisePrescription(ne, sets), ...ps } }];
      }
      return [c];
    });

  return NextResponse.json({
    changes,
    message: parsed.message ?? "",
    history: updatedHistory,
  });
}
