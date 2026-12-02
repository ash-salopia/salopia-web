#!/usr/bin/env node
// Cross-organisation access check (DPIA action: "one organisation seeing
// another's data through a software fault").
//
//   node scripts/security/cross-org-check.js
//
// Creates two throwaway organisations (A and B), each with a signed-in
// coach, puts a little data in A, then as coach B - and as a visitor who
// isn't logged in at all - tries to:
//   1. read every table (B should see only B's own rows, plus the few
//      tables that are shared on purpose - see SHARED below),
//   2. change, delete and add rows in organisation A.
// Finally deletes both throwaway organisations and their logins.
//
// Real organisations' data is only ever READ here (step 1 runs against
// the whole database, which is the point - any leak shows up as a row
// from someone else's organisation). Every write attempt targets the
// throwaway organisation A only.
//
// Needs NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY and
// SUPABASE_SERVICE_ROLE_KEY in .env.local. Exit code 1 if anything leaks.

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
require("dotenv").config({ path: path.join(__dirname, "../..", process.env.ENV_FILE || ".env.local"), quiet: true });
const { createClient } = require("@supabase/supabase-js");

const URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const ANON = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const SERVICE = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!URL || !ANON || !SERVICE) {
  console.error("Missing Supabase env vars in .env.local");
  process.exit(2);
}
const admin = createClient(URL, SERVICE, { auth: { persistSession: false } });

// Tables other organisations are meant to see (by design, reviewed).
// Rows from these are reported as "shared" rather than as a leak.
const SHARED = {
  forum_rooms: "Coach Forum is shared between all coaches",
  forum_threads: "Coach Forum is shared between all coaches",
  forum_replies: "Coach Forum is shared between all coaches",
  forum_thread_votes: "Coach Forum is shared between all coaches",
  feature_requests: "Public roadmap / feature requests board",
  feature_request_votes: "Public roadmap / feature requests board",
  feature_request_comments: "Public roadmap / feature requests board",
  store_products: "Published programmes in the store are public",
};
// Rows with no organisation (organisation_id null) in these tables are
// built-in defaults every coach gets (seeded test metrics, norms, presets).
const GLOBAL_DEFAULTS_OK = new Set(["test_metrics", "test_benchmarks", "test_batteries", "test_battery_metrics", "library_entries", "recovery_presets", "report_presets", "session_note_templates"]);

function tablesFromMigrations() {
  const dir = path.join(__dirname, "../../supabase/migrations");
  const sql = fs.readdirSync(dir).filter((f) => f.endsWith(".sql")).map((f) => fs.readFileSync(path.join(dir, f), "utf8")).join("\n");
  const created = new Set([...sql.matchAll(/create table (?:if not exists )?(?:public\.)?([a-z_0-9]+)/gi)].map((m) => m[1].toLowerCase()));
  for (const m of sql.matchAll(/drop table (?:if exists )?(?:public\.)?([a-z_0-9]+)/gi)) created.delete(m[1].toLowerCase());
  return [...created].sort();
}

const results = { leaks: [], shared: [], ok: 0, skipped: [] };
const leak = (what) => { results.leaks.push(what); console.log("  ✗ LEAK:", what); };

async function makeOrg(label) {
  const { data: org, error } = await admin.from("organisations").insert({ name: `ZZ Security Check ${label} ${Date.now()}`, plan: "trial" }).select("id").single();
  if (error) throw new Error(`create org ${label}: ${error.message}`);
  const email = `security-check-${label.toLowerCase()}-${crypto.randomBytes(4).toString("hex")}@example.com`;
  const password = crypto.randomBytes(18).toString("base64url");
  const { data: u, error: uErr } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (uErr) throw new Error(`create user ${label}: ${uErr.message}`);
  const { error: cErr } = await admin.from("coaches").insert({ id: u.user.id, organisation_id: org.id, name: `Security Check ${label}`, role: "owner", email });
  if (cErr) throw new Error(`create coach ${label}: ${cErr.message}`);
  const client = createClient(URL, ANON, { auth: { persistSession: false } });
  const { error: sErr } = await client.auth.signInWithPassword({ email, password });
  if (sErr) throw new Error(`sign in ${label}: ${sErr.message}`);
  return { orgId: org.id, userId: u.user.id, client };
}

async function cleanup(orgs) {
  for (const o of orgs) {
    if (!o) continue;
    const { error } = await admin.from("organisations").delete().eq("id", o.orgId);
    if (error) console.log(`  ! couldn't delete throwaway org ${o.orgId}: ${error.message} - delete it by hand`);
    await admin.auth.admin.deleteUser(o.userId).catch(() => {});
  }
}

// Every row a client can see in a table (paged), or null if the table
// isn't readable at all (missing / no permission - which is fine).
async function visibleRows(client, table) {
  const rows = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await client.from(table).select("*").range(from, from + 999);
    if (error) return rows.length ? rows : { error: error.message };
    rows.push(...data);
    if (data.length < 1000 || rows.length >= 20000) return rows;
  }
}

// Tables with no organisation_id column of their own: whose a row is
// comes from its parent row (looked up with the service role).
const PARENT = {
  test_battery_metrics: ["test_battery_id", "test_batteries"],
  test_benchmarks: ["test_metric_id", "test_metrics"],
  competition_comments: ["competition_id", "competitions"],
  competition_reactions: ["competition_id", "competitions"],
};

async function parentOrgs(table, rows) {
  const [fk, parent] = PARENT[table];
  const ids = [...new Set(rows.map((r) => r[fk]).filter(Boolean))];
  const owner = new Map();
  for (let i = 0; i < ids.length; i += 200) {
    const { data } = await admin.from(parent).select("id, organisation_id").in("id", ids.slice(i, i + 200));
    for (const p of data ?? []) owner.set(p.id, p.organisation_id);
  }
  return (r) => owner.get(r[fk]);
}

async function readCheck(who, client, ownOrgId, ownUserId, tables) {
  console.log(`\nReading every table as ${who}…`);
  for (const t of tables) {
    const rows = await visibleRows(client, t);
    if (!Array.isArray(rows)) { results.skipped.push(`${t} (${who}): ${rows.error}`); continue; }
    const orgOf = PARENT[t] ? await parentOrgs(t, rows) : null;
    const foreign = rows.filter((r) => {
      if (t === "organisations") return r.id !== ownOrgId;
      if (orgOf) {
        const o = orgOf(r);
        return !(o === ownOrgId || (o == null && GLOBAL_DEFAULTS_OK.has(t)));
      }
      if ("organisation_id" in r) {
        if (r.organisation_id === ownOrgId) return false;
        if (r.organisation_id == null && GLOBAL_DEFAULTS_OK.has(t)) return false;
        return true;
      }
      // No organisation column: B owns nothing in these tables except its
      // own coach/vote rows, so anything else is someone else's.
      if (t === "coaches") return r.id !== ownUserId;
      if ("coach_id" in r && r.coach_id === ownUserId) return false;
      return true;
    });
    if (!foreign.length) { results.ok++; continue; }
    if (SHARED[t]) { results.shared.push(`${t}: ${foreign.length} row(s) - ${SHARED[t]}`); continue; }
    leak(`${who} can read ${foreign.length} row(s) of ${t} belonging to other organisations`);
  }
}

async function writeCheck(b, a, seeded) {
  console.log("\nTrying to change organisation A's data as coach B…");
  const attempts = [
    ["update athlete", () => b.client.from("athletes").update({ name: "HACKED" }).eq("id", seeded.athleteId).select("id")],
    ["update session", () => b.client.from("sessions").update({ session_notes: "HACKED" }).eq("id", seeded.sessionId).select("id")],
    ["update organisation", () => b.client.from("organisations").update({ name: "HACKED" }).eq("id", a.orgId).select("id")],
    ["update group", () => b.client.from("groups").update({ name: "HACKED" }).eq("id", seeded.groupId).select("id")],
    ["delete session", () => b.client.from("sessions").delete().eq("id", seeded.sessionId).select("id")],
    ["delete athlete", () => b.client.from("athletes").delete().eq("id", seeded.athleteId).select("id")],
    ["delete group", () => b.client.from("groups").delete().eq("id", seeded.groupId).select("id")],
    ["add athlete to A", () => b.client.from("athletes").insert({ organisation_id: a.orgId, name: "HACKED" }).select("id")],
    ["add session for A's athlete", () => b.client.from("sessions").insert({ athlete_id: seeded.athleteId, date: "2026-01-01", name: "Test" }).select("id")],
    ["add group to A", () => b.client.from("groups").insert({ organisation_id: a.orgId, name: "HACKED" }).select("id")],
    ["message A's athlete", () => b.client.from("direct_messages").insert({ organisation_id: a.orgId, athlete_id: seeded.athleteId, sender_type: "coach", sender_id: b.userId, sender_name: "HACKED", body: "HACKED" }).select("id")],
    ["join A as a coach", () => b.client.from("coaches").update({ organisation_id: a.orgId }).eq("id", b.userId).select("id")],
  ];
  for (const [label, run] of attempts) {
    const { data, error } = await run();
    if (!error && data && data.length) leak(`coach B could ${label}`);
    else results.ok++;
  }
  // Belt and braces: confirm A's rows are untouched.
  const { data: ath } = await admin.from("athletes").select("name").eq("id", seeded.athleteId).maybeSingle();
  if (!ath) leak("organisation A's athlete was deleted");
  else if (ath.name !== "Test Athlete A") leak("organisation A's athlete was changed");
  const { data: coachB } = await admin.from("coaches").select("organisation_id").eq("id", b.userId).single();
  if (coachB.organisation_id !== b.orgId) leak("coach B moved themselves into organisation A");
}

// Private file storage (athlete documents, voice notes): coach B and a
// logged-out visitor shouldn't be able to list, download or upload into
// another organisation's folder. Files are only READ from real
// organisations; the upload attempt goes into throwaway organisation A's
// folder and is removed if it somehow succeeds.
async function storageCheck(who, client, foreignOrgId) {
  console.log(`\nTrying private file storage as ${who}…`);
  const { data: buckets } = await admin.storage.listBuckets();
  for (const bucket of (buckets ?? []).filter((x) => !x.public)) {
    const { data: rootList } = await client.storage.from(bucket.name).list("", { limit: 100 });
    const foreignFolders = (rootList ?? []).filter((f) => f.name !== foreignOrgId);
    // Any folder name visible at the root that isn't the visitor's own is
    // another organisation's (folders are named by organisation id).
    if (foreignFolders.length) leak(`${who} can list other organisations' folders in ${bucket.name}`);
    else results.ok++;

    // A real file from some other organisation, found with the service role.
    const { data: orgFolders } = await admin.storage.from(bucket.name).list("", { limit: 100 });
    let sample = null;
    for (const f of orgFolders ?? []) {
      const { data: inner } = await admin.storage.from(bucket.name).list(f.name, { limit: 20 });
      const file = (inner ?? []).find((x) => x.id);
      if (file) { sample = `${f.name}/${file.name}`; break; }
      for (const sub of (inner ?? []).filter((x) => !x.id)) {
        const { data: deeper } = await admin.storage.from(bucket.name).list(`${f.name}/${sub.name}`, { limit: 20 });
        const f2 = (deeper ?? []).find((x) => x.id);
        if (f2) { sample = `${f.name}/${sub.name}/${f2.name}`; break; }
      }
      if (sample) break;
    }
    if (sample) {
      const { data: blob } = await client.storage.from(bucket.name).download(sample);
      if (blob) leak(`${who} can download another organisation's file from ${bucket.name}`);
      else results.ok++;
    }

    const probe = `${foreignOrgId}/security-check-${Date.now()}.txt`;
    const { error: upErr } = await client.storage.from(bucket.name).upload(probe, new Blob(["x"]), { contentType: "text/plain" });
    if (!upErr) {
      leak(`${who} can upload into another organisation's folder in ${bucket.name}`);
      await admin.storage.from(bucket.name).remove([probe]);
    } else results.ok++;
  }
}

async function seedA(a) {
  const { data: athlete, error } = await admin.from("athletes").insert({ organisation_id: a.orgId, name: "Test Athlete A" }).select("id, share_token").single();
  if (error) throw new Error(`seed athlete: ${error.message}`);
  const { data: session, error: sErr } = await admin.from("sessions").insert({ athlete_id: athlete.id, date: "2026-01-01", name: "Test" }).select("id").single();
  if (sErr) throw new Error(`seed session: ${sErr.message}`);
  const { data: group, error: gErr } = await admin.from("groups").insert({ organisation_id: a.orgId, name: "Test Group A" }).select("id").single();
  if (gErr) throw new Error(`seed group: ${gErr.message}`);
  await admin.from("direct_messages").insert({ organisation_id: a.orgId, athlete_id: athlete.id, sender_type: "coach", sender_id: a.userId, sender_name: "A", body: "private" });
  return { athleteId: athlete.id, sessionId: session.id, groupId: group.id };
}

(async () => {
  const tables = tablesFromMigrations();
  console.log(`${tables.length} tables found in migrations.`);
  let a, b;
  try {
    a = await makeOrg("A");
    b = await makeOrg("B");
    const seeded = await seedA(a);

    // Sanity: A can see its own athlete (otherwise "B sees nothing" proves nothing).
    const { data: own } = await a.client.from("athletes").select("id").eq("id", seeded.athleteId);
    if (!own?.length) throw new Error("coach A can't see its own athlete - test setup is wrong");

    await readCheck("coach B", b.client, b.orgId, b.userId, tables);
    const anon = createClient(URL, ANON, { auth: { persistSession: false } });
    await readCheck("a logged-out visitor", anon, "__none__", "__none__", tables);
    await writeCheck(b, a, seeded);
    await storageCheck("coach B", b.client, a.orgId);
    await storageCheck("a logged-out visitor", anon, a.orgId);
  } catch (e) {
    console.error("\nCheck couldn't finish:", e.message);
    process.exitCode = 2;
  } finally {
    await cleanup([a, b]);
  }

  console.log(`\n${results.ok} checks passed.`);
  if (results.shared.length) console.log("Shared on purpose:\n  " + results.shared.join("\n  "));
  if (results.skipped.length) console.log(`${results.skipped.length} table reads refused outright (fine).`);
  if (results.leaks.length) {
    console.log(`\n✗ ${results.leaks.length} PROBLEM(S):\n  ` + results.leaks.join("\n  "));
    process.exitCode = 1;
  } else if (!process.exitCode) {
    console.log("\n✓ No organisation could see or change another's data.");
  }
})();
