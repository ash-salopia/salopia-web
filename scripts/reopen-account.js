// Reopens a closed organisation account (0138) before it's deleted.
//   node scripts/reopen-account.js <organisation id>
// Clears closed_at and lifts the log-in ban on its coaches. Athlete links
// were replaced when it closed, so the coach needs to resend them (athlete
// page -> Share link); store products and home programme links need
// re-publishing too. Shared reports stay expired.
require("dotenv").config({ path: process.env.ENV_FILE || ".env.local", quiet: true });
const { createClient } = require("@supabase/supabase-js");

const orgId = process.argv[2];
if (!orgId) {
  console.error("Usage: node scripts/reopen-account.js <organisation id>");
  process.exit(1);
}

(async () => {
  const s = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);
  const { data: org, error } = await s.from("organisations").select("id, name, closed_at").eq("id", orgId).maybeSingle();
  if (error || !org) throw new Error(error?.message || "Organisation not found (it may already have been deleted)");
  if (!org.closed_at) {
    console.log(`${org.name} isn't closed.`);
    return;
  }
  const { data: coaches } = await s.from("coaches").select("id, name").eq("organisation_id", orgId);
  for (const c of coaches || []) {
    const { error: e } = await s.auth.admin.updateUserById(c.id, { ban_duration: "none" });
    console.log(e ? `  ! ${c.name}: ${e.message}` : `  log-in restored: ${c.name}`);
  }
  const { error: upErr } = await s.from("organisations").update({ closed_at: null, closed_by: null, deletion_warned_at: null }).eq("id", orgId);
  if (upErr) throw new Error(upErr.message);
  console.log(`Reopened ${org.name}. Remind them to resend their athletes' links.`);
})().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
