import { createClient } from "@/lib/supabase-browser";
import { CLAIM_STALE_MS, MAX_AUTO_ATTEMPTS, type ReportRequest } from "@/lib/report-requests";
import { getReportSchedule } from "@/lib/data/report-shares";
import { DEFAULT_REPORT_OPTIONS, type ReportOptions } from "@/lib/report-options";

// Coach side of athlete report requests (0135). RLS limits every read
// and write to athletes this coach can access.

const COLS = "id, athlete_id, range_start, range_end, range_label, note, status, claimed_at, attempts, created_at";

/** Requests waiting on a coach: open, failed auto-sends, and abandoned builds. Empty before 0135. */
export async function listWaitingReportRequests(): Promise<(ReportRequest & { athlete_name: string })[]> {
  const supabase = createClient();
  const { data, error } = await supabase
    .from("report_requests")
    .select(`${COLS}, athletes(name)`)
    .in("status", ["open", "processing", "failed"])
    .order("created_at", { ascending: true });
  if (error) return [];
  return (data ?? []).map((r: any) => ({ ...r, athlete_name: (Array.isArray(r.athletes) ? r.athletes[0] : r.athletes)?.name ?? "Athlete" }));
}

export async function getReportRequest(id: string): Promise<ReportRequest | null> {
  const supabase = createClient();
  const { data, error } = await supabase.from("report_requests").select(COLS).eq("id", id).maybeSingle();
  return error ? null : (data as ReportRequest | null);
}

export async function dismissReportRequest(id: string): Promise<void> {
  const supabase = createClient();
  const { data: { user } } = await supabase.auth.getUser();
  const { error } = await supabase
    .from("report_requests")
    .update({ status: "dismissed", handled_by: user?.id ?? null, handled_at: new Date().toISOString() })
    .eq("id", id);
  if (error) throw error;
}

/**
 * Auto-send: take the oldest request nobody is building, so two open
 * coach apps can't both send it. The update only matches if the row is
 * still exactly as we read it - whoever writes first wins.
 */
export async function claimNextAutoRequest(): Promise<ReportRequest | null> {
  const supabase = createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return null;
  const { data, error } = await supabase
    .from("report_requests")
    .select(COLS)
    .in("status", ["open", "processing"])
    .lt("attempts", MAX_AUTO_ATTEMPTS)
    .order("created_at", { ascending: true })
    .limit(5);
  if (error || !data) return null;
  const staleBefore = Date.now() - CLAIM_STALE_MS;
  for (const r of data as ReportRequest[]) {
    if (r.status === "processing" && r.claimed_at && new Date(r.claimed_at).getTime() > staleBefore) continue;
    let q = supabase
      .from("report_requests")
      .update({ status: "processing", claimed_by: user.id, claimed_at: new Date().toISOString(), attempts: r.attempts + 1 })
      .eq("id", r.id)
      .eq("status", r.status)
      .eq("attempts", r.attempts);
    q = r.claimed_at ? q.eq("claimed_at", r.claimed_at) : q.is("claimed_at", null);
    const { data: won } = await q.select(COLS);
    if (won && won.length) return won[0] as ReportRequest;
  }
  return null;
}

/** Auto-send didn't work - back to the queue, or to the coach's to-do list after the last try. */
export async function releaseAutoRequest(r: ReportRequest, reason: string): Promise<void> {
  const supabase = createClient();
  await supabase
    .from("report_requests")
    .update({ status: r.attempts >= MAX_AUTO_ATTEMPTS ? "failed" : "open", claimed_at: null, last_error: reason.slice(0, 300) })
    .eq("id", r.id)
    .eq("status", "processing");
}

/**
 * Options for a requested report: the athlete's report schedule's saved
 * options if they have one, else the defaults - plus the athlete's note
 * as context for the AI-drafted Coach's Verdict.
 */
export async function requestReportOptions(r: ReportRequest): Promise<ReportOptions> {
  const schedule = await getReportSchedule(r.athlete_id).catch(() => null);
  const options = { ...DEFAULT_REPORT_OPTIONS, ...(schedule?.options ?? {}) } as ReportOptions;
  if (r.note.trim()) {
    const ask = `The athlete asked for this report and wrote: "${r.note.trim()}". Address that where the data allows.`;
    options.coachContext = [options.coachContext, ask].filter(Boolean).join("\n");
  }
  return options;
}
