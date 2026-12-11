import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase-server";
import { sendPushToCoaches } from "@/lib/push/send";
import { MOD_KINDS, type ModAction, type ModKind } from "@/lib/forum-moderation";

// Coach Forum moderation (0154): keep / hide / edit / delete a post.
// forum_moderate() runs as the signed-in coach and refuses anyone who
// isn't a VIS BUILD admin. With a note, the author gets a push.

const ACTIONS: ModAction[] = ["keep", "hide", "edit", "delete"];

const HEADLINE: Record<ModAction, string> = {
  keep: "About your forum post",
  hide: "Your forum post has been hidden",
  edit: "Your forum post was edited by a moderator",
  delete: "Your forum post was removed",
};

export async function POST(req: NextRequest) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });

  const { kind, id, action, note, text } = await req.json().catch(() => ({}));
  if (!MOD_KINDS.includes(kind) || typeof id !== "string" || !ACTIONS.includes(action)) {
    return NextResponse.json({ error: "Missing kind, id or action" }, { status: 400 });
  }
  const cleanNote = typeof note === "string" && note.trim() ? note.trim().slice(0, 1000) : null;

  const { data: author, error } = await supabase.rpc("forum_moderate", {
    p_kind: kind as ModKind,
    p_id: id,
    p_action: action,
    p_note: cleanNote,
    p_text: typeof text === "string" ? text.slice(0, 20000) : null,
  });
  if (error) {
    const missing = /forum_moderate/.test(error.message) && /function|schema cache/i.test(error.message);
    return NextResponse.json(
      { error: missing ? "Run migration 0154 in Supabase first." : error.message },
      { status: missing ? 503 : 400 }
    );
  }

  if (cleanNote && typeof author === "string" && author !== user.id) {
    await sendPushToCoaches([author], { title: HEADLINE[action as ModAction], body: cleanNote, url: "/forum" }).catch(() => {});
  }
  return NextResponse.json({ ok: true });
}
