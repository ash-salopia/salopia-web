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
