import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase-server";
import { sendPushToCoaches } from "@/lib/push/send";
import { REVIEW_KINDS, type ReviewKind } from "@/lib/review";

// Coach review (0153): confirm, or send back with a note. The decision
// itself is review_decide(), run as the signed-in coach - it checks they
// can review, that the work is in their organisation and isn't their own.
// Then the coach who wrote it gets a push (if they've turned push on).

const KIND_WORD: Record<ReviewKind, string> = { sessions: "session", programmes: "programme", templates: "template" };

export async function POST(req: NextRequest) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });

  const { kind, id, decision, note } = await req.json().catch(() => ({}));
  if (!REVIEW_KINDS.includes(kind) || typeof id !== "string" || (decision !== "approve" && decision !== "changes")) {
    return NextResponse.json({ error: "Missing kind, id or decision" }, { status: 400 });
  }
  const text = typeof note === "string" ? note.slice(0, 2000) : null;
  if (decision === "changes" && !text?.trim()) {
    return NextResponse.json({ error: "Add a note saying what needs changing" }, { status: 400 });
  }

  const { data, error } = await supabase.rpc("review_decide", { p_kind: kind, p_id: id, p_decision: decision, p_note: text });
  if (error) {
    const missing = /review_decide/.test(error.message) && /function|schema cache/i.test(error.message);
    return NextResponse.json(
      { error: missing ? "Run migration 0153 in Supabase first." : error.message },
      { status: missing ? 503 : error.code === "42501" ? 403 : 400 }
    );
  }

  const author = (data as { author?: string | null } | null)?.author ?? null;
  if (author) {
    const table = kind as ReviewKind;
    const { data: row } = await supabase.from(table).select("name").eq("id", id).maybeSingle();
    const { data: me } = await supabase.from("coaches").select("name").eq("id", user.id).maybeSingle();
    const name = (row?.name as string) || `your ${KIND_WORD[table]}`;
    await sendPushToCoaches([author], {
      title: decision === "approve" ? `Approved: ${name}` : `Sent back: ${name}`,
      body: decision === "approve"
        ? `${me?.name ?? "A reviewer"} confirmed it${text?.trim() ? ` - "${text.trim()}"` : ""}.`
        : `${me?.name ?? "A reviewer"}: ${text?.trim()}`,
      url: "/review?tab=mine",
    }).catch(() => {});
  }
  return NextResponse.json({ ok: true });
}
