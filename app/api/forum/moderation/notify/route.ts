import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase-server";
import { notifyNewlyHidden, runForumAiCheck } from "@/lib/forum-moderation-server";

// Coach Forum moderation (0154): the app calls this (without waiting)
// after a coach posts, edits or reports. It runs the optional AI check on
// anything new, then pushes VIS BUILD admins about posts that were just
// hidden. Safe to call any number of times - each post is only handled once.

export const dynamic = "force-dynamic";

export async function POST() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  try {
    const checked = await runForumAiCheck();
    const hidden = await notifyNewlyHidden();
    return NextResponse.json({ ok: true, checked, hidden });
  } catch (e) {
    console.error("[forum moderation] notify failed", e);
    return NextResponse.json({ ok: false }, { status: 200 });
  }
}
