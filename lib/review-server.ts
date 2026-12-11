import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";

// Coach review (0153), server side: ids of sessions on a date that are held
// until a reviewer approves them - the athlete can't see these yet, so no
// reminders about them. Empty before 0153 has been run.
export async function heldSessionIds(sb: SupabaseClient, date: string): Promise<Set<string>> {
  const { data, error } = await sb
    .from("sessions")
    .select("id")
    .eq("date", date)
    .eq("review_hold", true)
    .neq("review_status", "approved");
  if (error) return new Set();
  return new Set((data ?? []).map((r) => r.id as string));
}

// Live Group edits (adding an exercise, changing sets/reps/load/notes in
// the gym) by a coach whose work is "held until approved" still go for
// review, but never hide the session: it's being trained right now. Run
// the write with this - if the session wasn't held before and the write
// held it, the hold is lifted (it stays in review, as "reviewed after").
// A session already held from the builder stays held. Service role, only
// after the coach's own write (under RLS) has succeeded.
export async function keepVisibleAfterLiveEdit<T>(
  sb: SupabaseClient,
  service: SupabaseClient,
  sessionId: string | null,
  write: () => Promise<T>,
): Promise<T> {
  if (!sessionId) return write();
  const held = async () => {
    const { data, error } = await sb.from("sessions").select("review_hold, review_status").eq("id", sessionId).maybeSingle();
    return !error && !!data && data.review_hold === true && data.review_status !== "approved";
  };
  const before = await held();
  const result = await write();
  if (!before && (await held())) {
    await service.from("sessions").update({ review_hold: false }).eq("id", sessionId).eq("review_hold", true);
  }
  return result;
}
