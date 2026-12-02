import "server-only";
import { createServiceRoleClient } from "@/lib/supabase-service";
import { sendEmail, simpleEmailHtml, escapeHtml } from "@/lib/email";
import { LEGAL } from "@/lib/legal";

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

export const CLOSED_RETENTION_DAYS = 90;
export const DELETION_WARNING_DAYS = 7;

const DAY_MS = 24 * 60 * 60 * 1000;
const BAN = "876000h"; // ~100 years; "none" lifts it

// Buckets whose files sit under "<organisation id>/".
const ORG_FOLDER_BUCKETS = ["athlete-documents", "chat-audio", "org-logos"];

type Service = ReturnType<typeof createServiceRoleClient>;

export function deletionDate(closedAt: string): Date {
  return new Date(new Date(closedAt).getTime() + CLOSED_RETENTION_DAYS * DAY_MS);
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

export async function closeOrganisation(orgId: string, closedBy: string): Promise<{ closedAt: string }> {
  const service = createServiceRoleClient();
  const closedAt = new Date().toISOString();

  const { data: org, error } = await service
    .from("organisations")
    .update({ closed_at: closedAt, closed_by: closedBy, deletion_warned_at: null })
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

  const deleteOn = formatDay(deletionDate(closedAt));
  const to = await ownerEmails(service, orgId);
  if (to.length) {
    await sendEmail({
      to,
      subject: "Your VIS BUILD account is closed",
      html: simpleEmailHtml({
        brand: "VIS BUILD",
        heading: "Your account is closed",
        paragraphs: [
          `${escapeHtml(org.name)} has been closed. Your coaches can no longer sign in, and your athletes' links have stopped working.`,
          `Everything in the account - athletes, sessions, testing, messages and files - will be permanently deleted on <strong>${deleteOn}</strong>.`,
          `Closed it by mistake, or need a copy of your data first? Reply to this email before then and we'll reopen it.`,
        ],
      }),
      text: `${org.name} has been closed. Your coaches can no longer sign in and your athletes' links have stopped working.\n\nEverything in the account will be permanently deleted on ${deleteOn}.\n\nClosed it by mistake, or need a copy of your data first? Reply to this email before then and we'll reopen it.`,
      replyTo: LEGAL.email,
    });
  }
  await sendEmail({
    to: [process.env.SUPPORT_EMAIL_TO || LEGAL.email],
    subject: `Account closed: ${org.name}`,
    html: `<p>${escapeHtml(org.name)} (${orgId}) was closed by its owner. ${athletes?.length ?? 0} athletes, ${coaches?.length ?? 0} coaches. It will be deleted on ${deleteOn}.</p><p>To reopen: <code>node scripts/reopen-account.js ${orgId}</code></p>`,
    text: `${org.name} (${orgId}) was closed by its owner. ${athletes?.length ?? 0} athletes, ${coaches?.length ?? 0} coaches. It will be deleted on ${deleteOn}.\n\nTo reopen: node scripts/reopen-account.js ${orgId}`,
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
  const { data: org } = await service.from("organisations").select("id, name, closed_at").eq("id", orgId).single();
  if (!org?.closed_at) throw new Error("Not closed");
  if (Date.now() < deletionDate(org.closed_at).getTime()) throw new Error("Not due yet");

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

// Daily job: a last warning DELETION_WARNING_DAYS before deletion, then the
// deletion itself. Returns a summary for the cron response / support email.
export async function runAccountCleanup(): Promise<{ warned: string[]; deleted: string[]; failed: string[] }> {
  const service = createServiceRoleClient();
  const now = Date.now();
  const warnBefore = new Date(now - (CLOSED_RETENTION_DAYS - DELETION_WARNING_DAYS) * DAY_MS).toISOString();
  const deleteBefore = new Date(now - CLOSED_RETENTION_DAYS * DAY_MS).toISOString();

  const warned: string[] = [];
  const deleted: string[] = [];
  const failed: string[] = [];

  const { data: toWarn } = await service
    .from("organisations")
    .select("id, name, closed_at")
    .not("closed_at", "is", null)
    .lte("closed_at", warnBefore)
    .gt("closed_at", deleteBefore)
    .is("deletion_warned_at", null);
  for (const org of toWarn ?? []) {
    const to = await ownerEmails(service, org.id);
    const deleteOn = formatDay(deletionDate(org.closed_at));
    if (to.length) {
      await sendEmail({
        to,
        subject: `Your VIS BUILD data will be deleted on ${deleteOn}`,
        html: simpleEmailHtml({
          brand: "VIS BUILD",
          heading: "Last reminder before deletion",
          paragraphs: [
            `You closed ${escapeHtml(org.name)} on ${formatDay(new Date(org.closed_at))}. On <strong>${deleteOn}</strong> everything in it will be permanently deleted, and it can't be recovered after that.`,
            `If you'd like it reopened, or need a copy of your data first, reply to this email before then.`,
          ],
        }),
        text: `You closed ${org.name} on ${formatDay(new Date(org.closed_at))}. On ${deleteOn} everything in it will be permanently deleted, and it can't be recovered after that.\n\nIf you'd like it reopened, or need a copy of your data first, reply to this email before then.`,
        replyTo: LEGAL.email,
      });
    }
    await service.from("organisations").update({ deletion_warned_at: new Date().toISOString() }).eq("id", org.id);
    warned.push(org.name);
  }

  const { data: toDelete } = await service
    .from("organisations")
    .select("id, name")
    .not("closed_at", "is", null)
    .lte("closed_at", deleteBefore);
  for (const org of toDelete ?? []) {
    try {
      const r = await purgeClosedOrganisation(org.id);
      deleted.push(`${r.name}: ${r.athletes} athletes, ${r.coaches} coaches, ${r.files} files${r.problems.length ? ` - problems: ${r.problems.join("; ")}` : ""}`);
    } catch (e) {
      failed.push(`${org.name} (${org.id}): ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  if (deleted.length || failed.length) {
    const lines = [
      ...deleted.map((d) => `Deleted - ${d}`),
      ...failed.map((f) => `FAILED - ${f}`),
    ];
    await sendEmail({
      to: [process.env.SUPPORT_EMAIL_TO || LEGAL.email],
      subject: failed.length ? "Account deletion: something failed" : "Closed accounts deleted",
      html: lines.map((l) => `<p>${escapeHtml(l)}</p>`).join(""),
      text: lines.join("\n"),
    });
  }

  return { warned, deleted, failed };
}
