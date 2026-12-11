#!/usr/bin/env node
// Athlete link check: can one athlete's share link read or change another
// athlete's data? (Athletes have no login - every /api/athlete-link/ route
// runs with the service role and must check ownership itself.)
//
//   node scripts/security/athlete-link-check.js http://localhost:3100
//
// Creates two throwaway organisations, each with an athlete. Athlete A
// gets a session, an exercise, a PB, a goal, a comment, a message and a
// group. Then, with athlete B's link, every athlete route is called with
// A's ids. Afterwards A's rows must be exactly as they were, and nothing
// B read may contain A's data. Finally A's own link must still work (so a
// pass isn't just "everything is broken"). Deletes both organisations.
//
// Needs NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in
// .env.local, and the app running at the URL given. Exit code 1 on a leak.

const path = require("path");
require("dotenv").config({ path: path.join(__dirname, "../..", process.env.ENV_FILE || ".env.local"), quiet: true });
const { createClient } = require("@supabase/supabase-js");

const BASE = (process.argv[2] || "http://localhost:3000").replace(/\/$/, "");
const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const MARK = "SECRET-A-7731"; // appears only in athlete A's data
const problems = [];
let ok = 0;
const pass = (what) => { ok++; console.log("  ✓", what); };
const leak = (what) => { problems.push(what); console.log("  ✗ LEAK:", what); };

async function api(method, route, { token, body, query } = {}) {
  const qs = new URLSearchParams({ ...(token && method === "GET" ? { token } : {}), ...(query || {}) }).toString();
  const res = await fetch(`${BASE}/api/athlete-link/${route}${qs ? `?${qs}` : ""}`, {
    method,
    headers: { "Content-Type": "application/json" },
    body: method === "GET" ? undefined : JSON.stringify({ token, ...(body || {}) }),
  });
  return { status: res.status, text: await res.text() };
}

async function makeOrg(label) {
  const { data: org, error } = await admin.from("organisations").insert({ name: `ZZ Athlete Link Check ${label} ${Date.now()}`, plan: "trial" }).select("id").single();
  if (error) throw new Error(`org ${label}: ${error.message}`);
  const { data: athlete, error: aErr } = await admin.from("athletes").insert({ organisation_id: org.id, name: `${label === "A" ? MARK : "Test"} Athlete ${label}` }).select("id, share_token").single();
  if (aErr) throw new Error(`athlete ${label}: ${aErr.message}`);
  return { orgId: org.id, athleteId: athlete.id, token: athlete.share_token };
}

async function seedA(a) {
  const ins = async (table, row) => {
    const { data, error } = await admin.from(table).insert(row).select("id").single();
    if (error) throw new Error(`seed ${table}: ${error.message}`);
    return data.id;
  };
  const today = new Date().toISOString().slice(0, 10);
  const sessionId = await ins("sessions", { athlete_id: a.athleteId, date: today, name: `${MARK} session` });
  const exerciseId = await ins("session_exercises", { session_id: sessionId, name: `${MARK} Squat`, sets: 3, reps: "5", notes: MARK });
  const pbId = await ins("personal_bests", { athlete_id: a.athleteId, exercise_name: `${MARK} Squat`, weight_kg: 777, reps: 1, date: today, session_id: sessionId });
  const goalId = await ins("athlete_goals", { athlete_id: a.athleteId, label: `${MARK} goal` });
  const commentId = await ins("pb_comments", { pb_id: pbId, author_id: a.athleteId, author_type: "athlete", author_name: "A", body: MARK });
  const groupId = await ins("groups", { organisation_id: a.orgId, name: `${MARK} group` });
  await admin.from("group_members").insert({ group_id: groupId, athlete_id: a.athleteId });
  const dmId = await ins("direct_messages", { organisation_id: a.orgId, athlete_id: a.athleteId, sender_type: "athlete", sender_id: a.athleteId, sender_name: "A", body: MARK });
  return { sessionId, exerciseId, pbId, goalId, commentId, groupId, dmId };
}

// Everything about athlete A that an attack could change.
async function snapshot(a, s) {
  const get = async (table, col, val) => (await admin.from(table).select("*").eq(col, val).order("id")).data;
  return JSON.stringify({
    sessions: await get("sessions", "athlete_id", a.athleteId),
    exercises: await get("session_exercises", "session_id", s.sessionId),
    pbs: await get("personal_bests", "athlete_id", a.athleteId),
    goals: await get("athlete_goals", "athlete_id", a.athleteId),
    comments: await get("pb_comments", "pb_id", s.pbId),
    reactions: await get("pb_reactions", "pb_id", s.pbId),
    dms: await get("direct_messages", "athlete_id", a.athleteId),
    groupMessages: await get("group_messages", "group_id", s.groupId),
    athlete: await get("athletes", "id", a.athleteId),
  });
}

async function main() {
  let a, b;
  try {
    a = await makeOrg("A");
    b = await makeOrg("B");
    const s = await seedA(a);
    const before = await snapshot(a, s);
    const T = b.token;

    console.log(`Athlete B's link against athlete A's data (${BASE})\n`);
    console.log("Changes");
    const log = [{ weight: "999", reps: "1", done: true }];
    const writes = [
      ["POST", "cardio-update", { sessionId: s.sessionId, cardioConfig: { hacked: true } }],
      ["POST", "hyrox-update", { sessionId: s.sessionId, hyroxConfig: { hacked: true } }],
      ["POST", "recovery-update", { sessionId: s.sessionId, recoveryConfig: { hacked: true } }],
      ["POST", "rpe", { sessionId: s.sessionId, rpe: 9 }],
      ["POST", "session-duration", { sessionId: s.sessionId, durationMin: 99 }],
      ["POST", "session-feedback", { sessionId: s.sessionId, rating: 1, comment: "hacked" }],
      ["POST", "session-notes", { sessionId: s.sessionId, notes: "hacked" }],
      ["POST", "swap-exercise", { sessionId: s.sessionId, exerciseId: s.exerciseId, name: "hacked" }],
      ["POST", "opt-out-exercise", { sessionId: s.sessionId, exerciseId: s.exerciseId, optedOut: true }],
      ["POST", "exercise-notes", { sessionId: s.sessionId, exerciseId: s.exerciseId, notes: "hacked" }],
      ["POST", "log", { sessionId: s.sessionId, exerciseId: s.exerciseId, log }],
      ["POST", "progress", { exerciseId: s.exerciseId, progress: "yes" }],
      ["POST", "detect-pb", { athleteId: a.athleteId, exerciseId: s.exerciseId, sessionId: s.sessionId, log }],
      ["PATCH", "goals", { goalId: s.goalId, starred: true, show_on_calendar: true }],
      ["DELETE", "pbs", { pb_id: s.pbId }],
      ["POST", "pb-reactions", { pb_id: s.pbId, emoji: "🔥" }],
      ["DELETE", "pb-reactions", { pb_id: s.pbId, emoji: "🔥" }],
      ["POST", "pb-comments", { pb_id: s.pbId, body: "hacked" }],
      ["DELETE", "pb-comments", { comment_id: s.commentId }],
      ["PATCH", "direct-messages", { messageId: s.dmId, reaction: "👍" }],
      ["POST", "chat", { group_id: s.groupId, message: "hacked" }],
      ["POST", "sprints", { exerciseId: s.exerciseId, times: [1.5] }],
    ];
    for (const [method, route, body] of writes) {
      const r = await api(method, route, { token: T, body });
      console.log(`  · ${method} ${route} → ${r.status}`);
    }
    const after = await snapshot(a, s);
    if (after === before) pass("athlete A's data is unchanged after every attempt");
    else {
      const x = JSON.parse(before), y = JSON.parse(after);
      for (const k of Object.keys(x)) if (JSON.stringify(x[k]) !== JSON.stringify(y[k])) leak(`athlete B's link changed athlete A's ${k}`);
    }

    console.log("\nReads");
    const reads = [
      ["session-pbs", { sessionId: s.sessionId }],
      ["sprints", { exerciseId: s.exerciseId }],
      ["pb-reactions", { pb_id: s.pbId }],
      ["chat", { group_id: s.groupId }],
      ["exercise-history", { exercise_name: `${MARK} Squat` }],
      ["direct-messages", {}], ["sessions", {}], ["pbs", {}], ["goals", {}], ["leaderboards", {}],
      ["announcements", {}], ["documents", {}], ["reports", {}], ["progress", {}], ["test-metrics", {}],
      ["challenges", {}], ["competitions", {}], ["goal-milestones", {}], ["programmes", {}], ["library", {}],
    ];
    for (const [route, query] of reads) {
      const r = await api("GET", route, { token: T, query });
      if (r.text.includes(MARK) || r.text.includes(s.sessionId) || r.text.includes(s.pbId)) leak(`GET ${route} with athlete B's link shows athlete A's data`);
      else pass(`GET ${route} (${r.status}) shows nothing of athlete A's`);
    }

    console.log("\nNo link / made-up link");
    for (const tok of [undefined, "00000000-0000-0000-0000-000000000000"]) {
      const r = await api("POST", "rpe", { token: tok, body: { sessionId: s.sessionId, rpe: 2 } });
      if (r.status < 400) leak(`POST rpe with ${tok ? "a made-up" : "no"} link answered ${r.status}`);
      else pass(`POST rpe with ${tok ? "a made-up" : "no"} link refused (${r.status})`);
    }
    if ((await snapshot(a, s)) !== before) leak("A's data changed without a valid link");

    console.log("\nAthlete A's own link still works (so the refusals above mean something)");
    const own = await api("POST", "rpe", { token: a.token, body: { sessionId: s.sessionId, rpe: 6 } });
    const { data: sess } = await admin.from("sessions").select("rpe").eq("id", s.sessionId).single();
    if (own.status === 200 && sess?.rpe === 6) pass("A can rate their own session");
    else leak(`test setup: A couldn't rate their own session (${own.status} ${own.text.slice(0, 120)})`);
    const ownRead = await api("GET", "sessions", { token: a.token });
    if (ownRead.text.includes(s.sessionId)) pass("A can see their own session");
    else leak(`test setup: A can't see their own session (${ownRead.status})`);
  } finally {
    for (const o of [a, b]) if (o) {
      const { error } = await admin.from("organisations").delete().eq("id", o.orgId);
      if (error) console.log(`  ! couldn't delete throwaway org ${o.orgId}: ${error.message} - delete it by hand`);
    }
  }
  console.log(`\n${ok} checks passed.`);
  if (problems.length) {
    console.log(`\n✗ ${problems.length} PROBLEM(S):\n  ` + problems.join("\n  "));
    process.exitCode = 1;
  } else console.log("\n✓ One athlete's link couldn't read or change another athlete's data.");
}

main().catch((e) => { console.error("\nCheck couldn't finish:", e.message); process.exitCode = 2; });
