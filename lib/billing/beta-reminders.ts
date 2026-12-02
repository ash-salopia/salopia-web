import "server-only";
import { createServiceRoleClient } from "@/lib/supabase-service";
import { sendEmail, simpleEmailHtml } from "@/lib/email";
import { betaEndDate, betaLockDate, formatBetaDate } from "@/lib/billing/beta";
import { LEGAL } from "@/lib/legal";
import { LAPSE_WARNING_DAYS, UNPAID_RETENTION_DAYS } from "@/lib/account-closure";

// End-of-beta emails to the owner of every beta account that hasn't chosen a
// plan (not exempt, not closed). Daily from /api/cron/billing-reminders.
// Each stage is sent once (organisations.beta_reminder_stage); if the job
// misses a day, only the latest due stage is sent, never a backlog.
//
//   1  30 days before the beta ends (the Terms promise 30 days' notice)
//   2  the day after it ends - 14 days to choose a plan, Founding 20 window
//   3  3 days before the account goes read-only
// Once it's read-only, lib/account-closure.ts takes over (30-day warning,
// then closed, then deleted).

const DAY_MS = 24 * 60 * 60 * 1000;

function dueStage(now: number, end: Date, lock: Date): number {
  if (now > lock.getTime()) return 0; // read-only: the account-cleanup job's warning covers it
  if (now > lock.getTime() - 3 * DAY_MS) return 3;
  if (now > end.getTime()) return 2;
  if (now > end.getTime() - 30 * DAY_MS) return 1;
  return 0;
}

function message(stage: number, end: string, lock: string, settingsUrl: string) {
  const plans = `Plans start at £8/month (Student) or £24/month (Coach). Annual plans get two months free.`;
  const founding = `The first 20 beta accounts to choose an annual Student, Coach or Squad plan get their first year at half price (Founding 20).`;
  switch (stage) {
    case 1:
      return {
        subject: `The VIS BUILD beta ends on ${end}`,
        heading: "The free beta ends in 30 days",
        paragraphs: [
          `Thanks for being part of the VIS BUILD beta. It ends on <strong>${end}</strong>.`,
          `There's no automatic charge. To keep using VIS BUILD after that, choose a plan in Settings → Billing by ${lock}. ${plans}`,
          founding,
        ],
      };
    case 2:
      return {
        subject: "The VIS BUILD beta has ended - choose a plan by " + lock,
        heading: "The free beta has ended",
        paragraphs: [
          `Thank you for helping shape VIS BUILD. Everything still works until <strong>${lock}</strong>. After that, your account becomes read-only until you choose a plan, and is closed ${LAPSE_WARNING_DAYS} days later if you don't.`,
          plans,
          founding + ` The offer closes on ${lock}.`,
        ],
      };
    case 3:
      return {
        subject: `3 days to choose a VIS BUILD plan`,
        heading: "Your account goes read-only soon",
        paragraphs: [
          `On <strong>${lock}</strong> your VIS BUILD account becomes read-only unless you choose a plan. ${LAPSE_WARNING_DAYS} days after that it's closed, and the data is deleted ${UNPAID_RETENTION_DAYS} days later.`,
          plans,
        ],
      };
    default:
      return {
        subject: "Your VIS BUILD account is now read-only",
        heading: "Your account is read-only",
        paragraphs: [
          `The free beta has ended, so you can see everything but can't make changes. Choose a plan in Settings → Billing and it unlocks straight away.`,
          `Not continuing? You can export your data, or close the account in Settings → Close account.`,
        ],
      };
  }
}

export async function runBetaReminders(origin: string): Promise<{ sent: number; stage: number }> {
  const end = betaEndDate();
  const lock = betaLockDate();
  if (!end || !lock) return { sent: 0, stage: 0 };
  const stage = dueStage(Date.now(), end, lock);
  if (!stage) return { sent: 0, stage };

  const service = createServiceRoleClient();
  const { data: orgs, error } = await service
    .from("organisations")
    .select("id, name, created_at")
    .is("subscription_status", null)
    .is("closed_at", null)
    .eq("billing_exempt", false)
    .lte("created_at", end.toISOString())
    .lt("beta_reminder_stage", stage);
  if (error) throw new Error(error.message);

  const m = message(stage, formatBetaDate(end), formatBetaDate(lock), `${origin}/settings#billing`);
  let sent = 0;
  for (const org of orgs ?? []) {
    const { data: owners } = await service.from("coaches").select("id").eq("organisation_id", org.id).eq("role", "owner").eq("archived", false);
    const to: string[] = [];
    for (const o of owners ?? []) {
      const { data } = await service.auth.admin.getUserById(o.id);
      if (data?.user?.email) to.push(data.user.email);
    }
    if (to.length) {
      const r = await sendEmail({
        to,
        subject: m.subject,
        html: simpleEmailHtml({ brand: "VIS BUILD", heading: m.heading, paragraphs: m.paragraphs, button: { label: "Choose a plan", url: `${origin}/settings#billing` } }),
        text: [m.heading, ...m.paragraphs.map((p) => p.replace(/<[^>]+>/g, "")), `Choose a plan: ${origin}/settings#billing`].join("\n\n"),
        replyTo: LEGAL.email,
      });
      if (!r.ok) continue; // try again tomorrow
      sent++;
    }
    await service.from("organisations").update({ beta_reminder_stage: stage }).eq("id", org.id);
  }
  return { sent, stage };
}
