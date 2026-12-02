import "server-only";
import { createServiceRoleClient } from "@/lib/supabase-service";
import { sendEmail, simpleEmailHtml, escapeHtml } from "@/lib/email";
import { LEGAL } from "@/lib/legal";
import { freeAccessEnds } from "@/lib/billing/access";

// Closing an organisation account and deleting it 90 days later (0138).
// The Privacy policy and the Data processing agreement (clause 9.2) both
// promise deletion within 90 days of closing, so CLOSED_RETENTION_DAYS must
// not go above 90 without changing those pages.
//
// Close (owner, Settings -> Close account):
//   - organisations.closed_at set
//   - every coach's log-in banned (no new sign-in or token refresh; the
//     coach layout also signs them out on their next page load)
//   - every athlete link replaced with a new random token (old links 404)
//   - home programme links unpublished, shared reports expired, store
//     products hidden
// Reopen: scripts/reopen-account.js (clears closed_at, lifts the bans; the
// coach then resends athlete links and re-publishes what they want public).
// Delete: purgeClosedOrganisation, from /api/cron/account-cleanup.
//
// Unpaid accounts (Ash, 2 Dec 2026: "if they're not using it and not paying
// for it, we shouldn't be hosting it"): once an account with no paid plan
// is read-only - free beta / trial over (lib/billing/access.ts), or its
// subscription cancelled - the owner is warned, it's closed
// LAPSE_WARNING_DAYS later (reason 'unpaid'), and deleted
// UNPAID_RETENTION_DAYS after that. Choosing a plan at any point stops it.

export type CloseReason = "owner" | "unpaid";
export const CLOSED_RETENTION_DAYS = 90; // owner closed it - time to change their mind
export const UNPAID_RETENTION_DAYS = 14;
export const LAPSE_WARNING_DAYS = 30;
export const DELETION_WARNING_DAYS = 7;

const DAY_MS = 24 * 60 * 60 * 1000;
const BAN = "876000h"; // ~100 years; "none" lifts it

// Buckets whose files sit under "<organisation id>/".
const ORG_FOLDER_BUCKETS = ["athlete-documents", "chat-audio", "org-logos"];

type Service = ReturnType<typeof createServiceRoleClient>;

export function deletionDate(closedAt: string, reason?: string | null): Date {
  const days = reason === "unpaid" ? UNPAID_RETENTION_DAYS : CLOSED_RETENTION_DAYS;
  return new Date(new Date(closedAt).getTime() + days * DAY_MS);
}

export function formatDay(d: Date): string {
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "Europe/London" });
}

async function ownerEmails(service: Service, orgId: string): Promise<string[]> {
  const { data: owners } = await service.from("coaches").select("id").eq("organisation_id", orgId).eq("role", "owner");
  const emails: string[] = [];
  for (const o of owners ?? []) {
    const { data } = await service.auth.admin.getUserById(o.id);
    if (data?.user?.email) emails.push(data.user.email);
  }
  return emails;
}

export async function closeOrganisation(orgId: string, closedBy: string | null, reason: CloseReason = "owner"): Promise<{ closedAt: string }> {
  const service = createServiceRoleClient();
  const closedAt = new Date().toISOString();

  const { data: org, error } = await service
    .from("organisations")
    .update({ closed_at: closedAt, closed_by: closedBy, closed_reason: reason, deletion_warned_at: null })
    .eq("id", orgId)
    .select("name")
    .single();
  if (error || !org) throw new Error(error?.message ?? "Organisation not found");

  // Athlete links: a fresh random token each, so every old link stops working.
  const { data: athletes } = await service.from("athletes").select("id").eq("organisation_id", orgId);
  for (const a of athletes ?? []) {
    await service.from("athletes").update({ share_token: crypto.randomUUID() }).eq("id", a.id);
  }

  await service.from("templates").update({ share_code: null }).eq("organisation_id", orgId).not("share_code", "is", null);
  await service.from("shared_reports").update({ expires_at: closedAt }).eq("organisation_id", orgId).gt("expires_at", closedAt);
  await service.from("store_products").update({ active: false }).eq("organisation_id", orgId).eq("active", true);

  const { data: coaches } = await service.from("coaches").select("id").eq("organisation_id", orgId);
  for (const c of coaches ?? []) {
    const { error: banErr } = await service.auth.admin.updateUserById(c.id, { ban_duration: BAN });
    if (banErr) console.error("[account-closure] ban failed:", c.id, banErr.message);
  }

  const deleteOn = formatDay(deletionDate(closedAt, reason));
  const to = await ownerEmails(service, orgId);
  if (to.length) {
    const why = reason === "unpaid"
      ? `${escapeHtml(org.name)} has been closed because it doesn't have a paid plan.`
      : `${escapeHtml(org.name)} has been closed.`;
    const back = reason === "unpaid"
      ? `Want to carry on? Reply to this email before then and we'll reopen it so you can choose a plan.`
      : `Closed it by mistake, or need a copy of your data first? Reply to this email before then and we'll reopen it.`;
    const paragraphs = [
      `${why} Your coaches can no longer sign in, and your athletes' links have stopped working.`,
      `Everything in the account - athletes, sessions, testing, messages and files - will be permanently deleted on <strong>${deleteOn}</strong>.`,
      back,
    ];
    await sendEmail({
      to,
      subject: "Your VIS BUILD account is closed",
      html: simpleEmailHtml({ brand: "VIS BUILD", heading: "Your account is closed", paragraphs }),
      text: paragraphs.map((p) => p.replace(/<[^>]+>/g, "")).join("\n\n"),
      replyTo: LEGAL.email,
    });
  }
  await sendEmail({
    to: [process.env.SUPPORT_EMAIL_TO || LEGAL.email],
    subject: `Account closed${reason === "unpaid" ? " (unpaid)" : ""}: ${org.name}`,
    html: `<p>${escapeHtml(org.name)} (${orgId}) was closed ${reason === "unpaid" ? "automatically - no paid plan" : "by its owner"}. ${athletes?.length ?? 0} athletes, ${coaches?.length ?? 0} coaches. It will be deleted on ${deleteOn}.</p><p>To reopen: <code>node scripts/reopen-account.js ${orgId}</code></p>`,
    text: `${org.name} (${orgId}) was closed ${reason === "unpaid" ? "automatically - no paid plan" : "by its owner"}. ${athletes?.length ?? 0} athletes, ${coaches?.length ?? 0} coaches. It will be deleted on ${deleteOn}.\n\nTo reopen: node scripts/reopen-account.js ${orgId}`,
  });

  return { closedAt };
}

// Every file path under a folder, walking sub-folders (Supabase's list() is
// one level at a time; folders come back with id === null).
async function listAll(service: Service, bucket: string, folder: string): Promise<string[]> {
  const out: string[] = [];
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await service.storage.from(bucket).list(folder, { limit: 1000, offset });
    if (error) throw new Error(`${bucket}/${folder}: ${error.message}`);
    for (const item of data ?? []) {
      const path = `${folder}/${item.name}`;
      if (item.id === null) out.push(...(await listAll(service, bucket, path)));
      else out.push(path);
    }
    if (!data || data.length < 1000) break;
  }
  return out;
}

async function removeFolder(service: Service, bucket: string, folder: string): Promise<number> {
  const paths = await listAll(service, bucket, folder);
  for (let i = 0; i < paths.length; i += 100) {
    const { error } = await service.storage.from(bucket).remove(paths.slice(i, i + 100));
    if (error) throw new Error(`${bucket}: ${error.message}`);
  }
  return paths.length;
}

// Permanently deletes one closed organisation. Refuses unless it really has
// been closed for CLOSED_RETENTION_DAYS. Order: work out everything first,
// delete the organisation row (one transaction - every table cascades from
// it), then its files and log-ins. A file or log-in that fails is noted in
// account_deletions.problems and the support email rather than stopping.
export async function purgeClosedOrganisation(orgId: string): Promise<{ name: string; athletes: number; coaches: number; files: number; problems: string[] }> {
  const service = createServiceRoleClient();
  const { data: org } = await service.from("organisations").select("id, name, closed_at, closed_reason").eq("id", orgId).single();
  if (!org?.closed_at) throw new Error("Not closed");
  if (Date.now() < deletionDate(org.closed_at, org.closed_reason).getTime()) throw new Error("Not due yet");

  const [{ data: athletes }, { data: coaches }] = await Promise.all([
    service.from("athletes").select("id").eq("organisation_id", orgId),
    service.from("coaches").select("id").eq("organisation_id", orgId),
  ]);
  const athleteIds = (athletes ?? []).map((a) => a.id as string);
  const coachIds = (coaches ?? []).map((c) => c.id as string);

  const { error: delErr } = await service.from("organisations").delete().eq("id", orgId);
  if (delErr) throw new Error(`Database delete failed: ${delErr.message}`);

  const problems: string[] = [];
  let files = 0;
  const folders: [string, string][] = [
    ...ORG_FOLDER_BUCKETS.map((b) => [b, orgId] as [string, string]),
    ...athleteIds.map((id) => ["avatars", `athlete/${id}`] as [string, string]),
    ...coachIds.map((id) => ["avatars", `coach/${id}`] as [string, string]),
  ];
  for (const [bucket, folder] of folders) {
    try {
      files += await removeFolder(service, bucket, folder);
    } catch (e) {
      problems.push(e instanceof Error ? e.message : String(e));
    }
  }

  for (const id of coachIds) {
    const { error } = await service.auth.admin.deleteUser(id);
    if (error) problems.push(`log-in ${id}: ${error.message}`);
  }

  await service.from("account_deletions").insert({
    organisation_id: orgId,
    organisation_name: org.name,
    closed_at: org.closed_at,
    athletes_deleted: athleteIds.length,
    coaches_deleted: coachIds.length,
    files_deleted: files,
    problems: problems.length ? problems.join("\n") : null,
  });

  return { name: org.name, athletes: athleteIds.length, coaches: coachIds.length, files, problems };
}

// When an account with no paid plan became read-only, or null if it isn't.
function readOnlySince(org: { subscription_status: string | null; past_due_since: string | null; created_at: string; billing_exempt?: boolean | null; canceled_at?: string | null }): Date | null {
  if (org.billing_exempt) return null;
  if (org.subscription_status === "canceled") return org.canceled_at ? new Date(org.canceled_at) : null;
  if (org.subscription_status) return null;
  const ends = freeAccessEnds(org);
  return ends && ends.getTime() < Date.now() ? ends : null;
}

// Daily job, in order:
//  1. unpaid accounts: the LAPSE_WARNING_DAYS warning, then closing them
//  2. closed accounts: the last reminder DELETION_WARNING_DAYS before
//     deletion, then the deletion itself
// Returns a summary for the cron response / support email.
export async function runAccountCleanup(origin = ""): Promise<{ lapseWarned: string[]; lapseClosed: string[]; warned: string[]; deleted: string[]; failed: string[] }> {
  const service = createServiceRoleClient();
  const now = Date.now();

  const lapseWarned: string[] = [];
  const lapseClosed: string[] = [];
  const warned: string[] = [];
  const deleted: string[] = [];
  const failed: string[] = [];

  // 1. Unpaid. select * so a database without 0139/0140 yet just skips this.
  const { data: open, error: openErr } = await service
    .from("organisations")
    .select("*")
    .is("closed_at", null);
  if (openErr) console.error("[account-cleanup] open orgs:", openErr.message);
  for (const org of open ?? []) {
    if (!("lapse_warned_at" in org)) break; // 0140 not run yet
    const since = readOnlySince(org);
    if (!since) {
      if (org.lapse_warned_at) await service.from("organisations").update({ lapse_warned_at: null }).eq("id", org.id);
      continue;
    }
    try {
      if (!org.lapse_warned_at) {
        const closeOn = formatDay(new Date(now + LAPSE_WARNING_DAYS * DAY_MS));
        const to = await ownerEmails(service, org.id);
        const paragraphs = [
          `${escapeHtml(org.name)} doesn't have a paid plan, so it's read-only: you can see everything but can't make changes.`,
          `We don't keep accounts that aren't on a plan. Unless you choose one, the account will be closed on <strong>${closeOn}</strong> and everything in it permanently deleted ${UNPAID_RETENTION_DAYS} days later.`,
          `Choose a plan in Settings → Billing and it unlocks straight away. Not continuing? Export anything you want to keep before then.`,
        ];
        if (to.length) {
          const r = await sendEmail({
            to,
            subject: `Choose a plan by ${closeOn} to keep your VIS BUILD account`,
            html: simpleEmailHtml({ brand: "VIS BUILD", heading: "Your account will be closed", paragraphs, ...(origin ? { button: { label: "Choose a plan", url: `${origin}/settings#billing` } } : {}) }),
            text: paragraphs.map((p) => p.replace(/<[^>]+>/g, "")).join("\n\n"),
            replyTo: LEGAL.email,
          });
          if (!r.ok) continue; // try again tomorrow, so the 30 days really are notice
        }
        await service.from("organisations").update({ lapse_warned_at: new Date().toISOString() }).eq("id", org.id);
        lapseWarned.push(org.name);
      } else if (now > new Date(org.lapse_warned_at).getTime() + LAPSE_WARNING_DAYS * DAY_MS) {
        await closeOrganisation(org.id, null, "unpaid");
        lapseClosed.push(org.name);
      }
    } catch (e) {
      failed.push(`${org.name} (${org.id}) unpaid step: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  // 2. Closed accounts.
  const { data: closed } = await service
    .from("organisations")
    .select("*")
    .not("closed_at", "is", null);
  for (const org of closed ?? []) {
    const deleteAt = deletionDate(org.closed_at, org.closed_reason);
    if (now >= deleteAt.getTime()) {
      try {
        const r = await purgeClosedOrganisation(org.id);
        deleted.push(`${r.name}: ${r.athletes} athletes, ${r.coaches} coaches, ${r.files} files${r.problems.length ? ` - problems: ${r.problems.join("; ")}` : ""}`);
      } catch (e) {
        failed.push(`${org.name} (${org.id}): ${e instanceof Error ? e.message : String(e)}`);
      }
    } else if (!org.deletion_warned_at && now >= deleteAt.getTime() - DELETION_WARNING_DAYS * DAY_MS) {
      const to = await ownerEmails(service, org.id);
      const deleteOn = formatDay(deleteAt);
      if (to.length) {
        await sendEmail({
          to,
          subject: `Your VIS BUILD data will be deleted on ${deleteOn}`,
          html: simpleEmailHtml({
            brand: "VIS BUILD",
            heading: "Last reminder before deletion",
            paragraphs: [
              `${escapeHtml(org.name)} was closed on ${formatDay(new Date(org.closed_at))}. On <strong>${deleteOn}</strong> everything in it will be permanently deleted, and it can't be recovered after that.`,
              `If you'd like it reopened, or need a copy of your data first, reply to this email before then.`,
            ],
          }),
          text: `${org.name} was closed on ${formatDay(new Date(org.closed_at))}. On ${deleteOn} everything in it will be permanently deleted, and it can't be recovered after that.\n\nIf you'd like it reopened, or need a copy of your data first, reply to this email before then.`,
          replyTo: LEGAL.email,
        });
      }
      await service.from("organisations").update({ deletion_warned_at: new Date().toISOString() }).eq("id", org.id);
      warned.push(org.name);
    }
  }

  if (deleted.length || failed.length || lapseClosed.length) {
    const lines = [
      ...lapseClosed.map((n) => `Closed (no paid plan) - ${n}`),
      ...deleted.map((d) => `Deleted - ${d}`),
      ...failed.map((f) => `FAILED - ${f}`),
    ];
    await sendEmail({
      to: [process.env.SUPPORT_EMAIL_TO || LEGAL.email],
      subject: failed.length ? "Account clean-up: something failed" : "Account clean-up",
      html: lines.map((l) => `<p>${escapeHtml(l)}</p>`).join(""),
      text: lines.join("\n"),
    });
  }

  return { lapseWarned, lapseClosed, warned, deleted, failed };
}
