import "server-only";
import { createServiceRoleClient } from "@/lib/supabase-service";
import { sendEmail, simpleEmailHtml, escapeHtml } from "@/lib/email";
import { sendPushToCoaches } from "@/lib/push/send";
import { runStoreSeatReminders } from "@/lib/store/server";
import { runAccountCleanup } from "@/lib/account-closure";
import { runBetaReminders } from "@/lib/billing/beta-reminders";
import { syncCatalogue } from "@/lib/exercise-video/musclewiki";
import { refreshDemoAccount } from "@/lib/demo/daily-refresh";
import { planAllows } from "@/lib/billing/features";
import { runForumDailySummary } from "@/lib/forum-moderation-server";

// Once-a-day coach jobs, run from the existing morning cron (Vercel's
// Hobby plan allows only two cron entries, both already used). Each job
// remembers what it has already done, so running more often is safe.

/** Report schedules (0123) that have come due: email + push the coach. */
export async function runReportReminders(origin: string): Promise<number> {
  const supabase = createServiceRoleClient();
  const today = new Date().toISOString().slice(0, 10);
  const { data: due, error } = await supabase
    .from("report_schedules")
    .select("id, athlete_id, organisation_id, created_by, every_weeks, next_due, last_reminded_at, athletes(name, archived)")
    .eq("active", true)
    .lte("next_due", today);
  if (error || !due?.length) return 0;

  let sent = 0;
  for (const s of due) {
    // Once per due date.
    if (s.last_reminded_at && String(s.last_reminded_at).slice(0, 10) >= s.next_due) continue;
    const ath = (Array.isArray(s.athletes) ? s.athletes[0] : s.athletes) as { name: string; archived?: boolean } | null;
    if (!ath || ath.archived) continue;
    // Scheduled reports are a Performance-and-up feature.
    const { data: org } = await supabase.from("organisations").select("plan").eq("id", s.organisation_id).maybeSingle();
    if (!planAllows(org?.plan, "scheduled_reports")) continue;

    // The coach who set it up; failing that, every coach in the org.
    let coachIds: string[] = s.created_by ? [s.created_by] : [];
    if (!coachIds.length) {
      const { data: cs } = await supabase.from("coaches").select("id").eq("organisation_id", s.organisation_id);
      coachIds = (cs ?? []).map((c) => c.id);
    }
    const { data: coaches } = await supabase.from("coaches").select("id, name, email").in("id", coachIds);
    const url = `${origin}/athletes/${s.athlete_id}?scheduledReport=1`;

    await sendPushToCoaches(coachIds, {
      title: `${ath.name}'s report is due`,
      body: "It's ready to check and send.",
      url: `/athletes/${s.athlete_id}?scheduledReport=1`,
    }).catch(() => {});

    for (const c of coaches ?? []) {
      if (!c.email) continue;
      await sendEmail({
        to: [c.email],
        subject: `${ath.name}'s training report is due`,
        html: simpleEmailHtml({
          brand: "VIS BUILD",
          heading: `${ath.name}'s ${s.every_weeks}-weekly report is due`,
          paragraphs: [
            `Hi ${escapeHtml(String(c.name || "coach").split(" ")[0])},`,
            `${escapeHtml(ath.name)}'s training report is ready to build. Open it to check the Coach's Verdict, then send it in one click.`,
          ],
          button: { label: "Open the report", url },
          footer: "You set this schedule in the athlete's Reports options. You can change or turn it off there.",
        }),
        text: `${ath.name}'s training report is due. Open it here: ${url}`,
      });
    }

    await supabase.from("report_schedules").update({ last_reminded_at: new Date().toISOString() }).eq("id", s.id);
    sent++;
  }
  return sent;
}

export async function runDailyCoachJobs(origin: string): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  // The public demo: log yesterday, keep 8 weeks booked ahead, keep the
  // community content within the last week (lib/demo/daily-refresh.ts).
  try {
    const r = await refreshDemoAccount();
    out.demoLogged = Number(r.logged ?? 0);
    out.demoBooked = Number(r.booked ?? 0);
  } catch (e) {
    console.error("[daily-jobs] demo refresh failed", e);
  }
  try {
    out.reportReminders = await runReportReminders(origin);
  } catch (e) {
    console.error("[daily-jobs] report reminders failed", e);
  }
  try {
    out.storeSeatReminders = await runStoreSeatReminders(origin);
  } catch (e) {
    console.error("[daily-jobs] store seat reminders failed", e);
  }
  // End-of-beta emails, then unpaid/closed account clean-up (0138-0140).
  // Both remember what they've done, so a 15-minute cron on Pro is fine.
  try {
    out.betaReminders = (await runBetaReminders(origin)).sent;
  } catch (e) {
    console.error("[daily-jobs] beta reminders failed", e);
  }
  try {
    const r = await runAccountCleanup(origin);
    out.lapseWarned = r.lapseWarned.length;
    out.lapseClosed = r.lapseClosed.length;
    out.accountsDeleted = r.deleted.length;
    if (r.failed.length) console.error("[daily-jobs] account clean-up problems", r.failed);
  } catch (e) {
    console.error("[daily-jobs] account clean-up failed", e);
  }
  // Shared exercise library (0146/0147): refresh the shared exercise
  // list when it's 25+ days old (~100 calls), and clear anything past
  // MuscleWiki's 30-day limit. The clearing runs even without a key.
  try {
    const r = await syncCatalogue();
    out.catalogueCalls = r.calls;
    out.catalogueTotal = r.total;
    if (r.errors.length) console.error("[daily-jobs] catalogue sync problems", r.errors);
  } catch (e) {
    console.error("[daily-jobs] catalogue sync failed", e);
  }
  // Coach Forum moderation (0154): one push a day to VIS BUILD admins
  // when posts are waiting to be checked.
  try {
    out.forumWaiting = await runForumDailySummary();
  } catch (e) {
    console.error("[daily-jobs] forum moderation summary failed", e);
  }
  return out;
}
