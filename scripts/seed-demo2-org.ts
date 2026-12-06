// "VIS BUILD Demo 2" - a small, tidy account for website screenshots.
// Six athletes, each set up so the coach Dashboard shows one clean example
// of each panel instead of the main demo's busy lists:
//
//   Freya Collins    programme expired (last session 3 days ago)
//   Ellie Robertson  one session comment
//   Marcus Bell      one athlete message (+ notes on his own sessions)
//   Priya Shah       below 70% this week (+ report due)
//   Callum Wright    below 70% this week (+ poor check-in today)
//   Jordan Hayes     on track, PBs this week (+ test week due)
//
// Six weeks of logged training behind them (so profiles, PBs and reports
// have real data), three weeks programmed ahead, the starter exercise
// library and the youth testing battery (new organisations get it
// automatically). "This week" is built from the day you run it, so run it
// just before taking screenshots - best Wednesday to Sunday, when the
// week has a few sessions in it.
//
// Safe to re-run: it only ever touches its own organisation (found by
// name) - it clears that org's athletes and their data and rebuilds them.
// The coach login and library stay. The login is DEMO2_COACH_EMAIL /
// DEMO2_COACH_PASSWORD in .env.local (added on first run if missing) -
// /demo2 signs in with it (set the same two in Vercel for the live site).
//
//   npx tsx scripts/seed-demo2-org.ts

import fs from "fs";
import path from "path";
import crypto from "crypto";
import { createClient } from "@supabase/supabase-js";
import { STANDARD_LIBRARY } from "@/lib/standard-library";
import { addStandardLibrary } from "@/lib/standard-library-seed";

const ENV_PATH = path.join(__dirname, "..", ".env.local");
const env: Record<string, string> = Object.fromEntries(
  fs.readFileSync(ENV_PATH, "utf8").split("\n")
    .filter((l) => l.includes("=") && !l.trim().startsWith("#"))
    .map((l) => {
      const i = l.indexOf("=");
      return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^"|"$/g, "")];
    })
);
const sb = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY);

const ORG_NAME = "VIS BUILD Demo 2";
const COACH_NAME = "Sam Taylor";

// ── Dates (UK) ────────────────────────────────────────────────────────────────
const today = new Date().toLocaleDateString("en-CA", { timeZone: "Europe/London" });
const addDays = (iso: string, n: number) => {
  const d = new Date(iso + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const dow = (new Date(today + "T12:00:00Z").getUTCDay() + 6) % 7; // 0 = Monday
const monday = addDays(today, -dow);

// ── Athletes ────────────────────────────────────────────────────────────────
type Role = "ontrack" | "comment" | "message" | "low" | "expired";
const ATHLETES: {
  name: string; group: string; sex: "male" | "female"; dob: string; bw: number;
  role: Role; weekDone?: number; strength: number; pbLift?: string;
}[] = [
  { name: "Jordan Hayes", group: "Performance Squad", sex: "male", dob: "1999-04-12", bw: 82, role: "ontrack", strength: 1.1, pbLift: "Barbell Back Squat" },
  { name: "Ellie Robertson", group: "Performance Squad", sex: "female", dob: "2001-09-03", bw: 63, role: "comment", strength: 0.68, pbLift: "Barbell Hip Thrust" },
  { name: "Marcus Bell", group: "Performance Squad", sex: "male", dob: "2003-01-27", bw: 78, role: "message", strength: 0.95, pbLift: "Barbell Bench Press" },
  { name: "Callum Wright", group: "Performance Squad", sex: "male", dob: "2005-06-18", bw: 85, role: "low", weekDone: 0.45, strength: 0.9 },
  { name: "Priya Shah", group: "1:1 Clients", sex: "female", dob: "1996-11-08", bw: 60, role: "low", weekDone: 0.62, strength: 0.6 },
  { name: "Freya Collins", group: "1:1 Clients", sex: "female", dob: "1994-02-21", bw: 66, role: "expired", strength: 0.7 },
];

// Three alternating sessions; base = week-one top-set weight for a
// strength-1.0 athlete. Weights climb ~2.5% a week.
type Ex = { name: string; sets: number; reps?: number; time?: number; base?: number; eachSide?: boolean; bodyweight?: boolean };
const SESSIONS: { name: string; exercises: Ex[] }[] = [
  { name: "Lower A", exercises: [
    { name: "Barbell Back Squat", sets: 4, reps: 5, base: 100 },
    { name: "Romanian Deadlift", sets: 3, reps: 8, base: 80 },
    { name: "Bulgarian Split Squat", sets: 3, reps: 8, base: 20, eachSide: true },
    { name: "Plank", sets: 3, time: 45 },
  ] },
  { name: "Upper A", exercises: [
    { name: "Barbell Bench Press", sets: 4, reps: 5, base: 80 },
    { name: "Barbell Bent Over Row", sets: 3, reps: 8, base: 60 },
    { name: "Seated Dumbbell Shoulder Press", sets: 3, reps: 10, base: 18, eachSide: true },
    { name: "Chin Up", sets: 3, reps: 6, bodyweight: true },
  ] },
  { name: "Full Body Power", exercises: [
    { name: "Trap Bar Deadlift", sets: 4, reps: 4, base: 130 },
    { name: "Box Jump", sets: 4, reps: 3, bodyweight: true },
    { name: "Barbell Hip Thrust", sets: 3, reps: 8, base: 100 },
    { name: "Push Up", sets: 3, reps: 12, bodyweight: true },
  ] },
];
const DAY_OFFSETS = [0, 2, 4]; // Mon, Wed, Fri
const HISTORY_WEEKS = 6;
const FUTURE_WEEKS = 3;

const videoByName = new Map<string, string>();
for (const e of STANDARD_LIBRARY) videoByName.set(e.name.toLowerCase(), e.video_url ?? "");

const plate = (w: number) => Math.round(w / 2.5) * 2.5;
const lander = (w: number, r: number) => Math.round((100 * w) / (101.3 - 2.67123 * r) * 10) / 10;

async function must<T>(p: PromiseLike<{ data: T; error: unknown }>, what: string): Promise<T> {
  const { data, error } = await p;
  if (error) throw new Error(`${what}: ${(error as { message?: string }).message ?? JSON.stringify(error)}`);
  return data;
}

// ── Org + coach ──────────────────────────────────────────────────────────────

function ensureCredentials() {
  let email = env.DEMO2_COACH_EMAIL;
  let password = env.DEMO2_COACH_PASSWORD;
  const add: string[] = [];
  if (!email) { email = "demo2@visbuild.co.uk"; add.push(`DEMO2_COACH_EMAIL=${email}`); }
  if (!password) { password = crypto.randomBytes(12).toString("base64url"); add.push(`DEMO2_COACH_PASSWORD=${password}`); }
  if (add.length) {
    fs.appendFileSync(ENV_PATH, `\n# Demo 2 (website screenshots) - scripts/seed-demo2-org.ts\n${add.join("\n")}\n`);
    console.log("Added the Demo 2 login to .env.local");
  }
  return { email, password };
}

async function ensureOrgAndCoach() {
  const { email, password } = ensureCredentials();
  let { data: org } = await sb.from("organisations").select("id, exercise_video_provider").eq("name", ORG_NAME).maybeSingle();
  if (!org) {
    org = await must(sb.from("organisations").insert({
      name: ORG_NAME,
      plan: "trial",
      exercise_video_provider: "musclewiki",
      settings: {
        weight_unit: "kg",
        one_rm_formula: "lander",
        one_rm_source: "rolling",
        checkin_enabled: true,
        pb_enabled: true,
        direct_messages_enabled: true,
        report_frequency_weeks: 4,
      },
    }).select("id, exercise_video_provider").single(), "create org");
    console.log("Created org", org!.id);
  }
  const orgId = org!.id as string;

  const { data: existingCoach } = await sb.from("coaches").select("id, organisation_id").eq("email", email).maybeSingle();
  if (existingCoach && existingCoach.organisation_id !== orgId) {
    throw new Error(`${email} already belongs to another organisation - pick a different DEMO2_COACH_EMAIL`);
  }
  if (!existingCoach) {
    const { data: created, error } = await sb.auth.admin.createUser({ email, password, email_confirm: true });
    if (error) throw new Error(`create login: ${error.message}`);
    await must(sb.from("coaches").insert({
      id: created.user.id, organisation_id: orgId, name: COACH_NAME, role: "owner",
      email, accepted_at: new Date().toISOString(),
    }), "create coach");
    console.log("Created coach login", email);
  }

  await addStandardLibrary(sb, orgId, { providerOn: !!org!.exercise_video_provider });
  return { orgId, email };
}

// ── Reset (this org only) ────────────────────────────────────────────────────

async function clearAthletes(orgId: string) {
  const athletes = await must(sb.from("athletes").select("id").eq("organisation_id", orgId), "list athletes");
  const ids = (athletes ?? []).map((a: { id: string }) => a.id);
  if (!ids.length) return;
  const sessions = await must(sb.from("sessions").select("id").in("athlete_id", ids), "list sessions");
  const sids = (sessions ?? []).map((s: { id: string }) => s.id);
  for (let i = 0; i < sids.length; i += 200) {
    await must(sb.from("session_exercises").delete().in("session_id", sids.slice(i, i + 200)), "clear exercises");
  }
  await must(sb.from("personal_bests").delete().in("athlete_id", ids), "clear PBs");
  const tests = await must(sb.from("test_sessions").select("id").in("athlete_id", ids), "list tests");
  const tids = (tests ?? []).map((t: { id: string }) => t.id);
  if (tids.length) {
    await must(sb.from("test_results").delete().in("test_session_id", tids), "clear test results");
    await must(sb.from("test_sessions").delete().in("id", tids), "clear tests");
  }
  await must(sb.from("checkins").delete().in("athlete_id", ids), "clear check-ins");
  await must(sb.from("direct_messages").delete().in("athlete_id", ids), "clear messages");
  for (let i = 0; i < sids.length; i += 200) {
    await must(sb.from("sessions").delete().in("id", sids.slice(i, i + 200)), "clear sessions");
  }
  await must(sb.from("athletes").delete().in("id", ids), "clear athletes");
  console.log(`Cleared ${ids.length} athletes`);
}

// ── Training ─────────────────────────────────────────────────────────────────

type SetLog = { done: boolean; reps: string; time: string; weight: string };

function exerciseRow(sessionId: string, i: number, ex: Ex, log: SetLog[]) {
  return {
    session_id: sessionId,
    name: ex.name,
    order: String(i + 1),
    sort_order: i,
    sets: ex.sets,
    reps: ex.reps != null ? String(ex.reps) : "",
    time: ex.time != null ? String(ex.time) : "",
    rest: ex.base && ex.base >= 80 ? "2min" : "90s",
    target_load: "",
    tempo: "",
    each_side: !!ex.eachSide,
    is_bodyweight: !!ex.bodyweight,
    notes: "",
    session_notes: "",
    progress: "",
    progress_reminder: false,
    video_url: videoByName.get(ex.name.toLowerCase()) ?? "",
    athlete_exercise_notes: "",
    log,
  };
}

async function seedTraining(athleteId: string, spec: (typeof ATHLETES)[number]) {
  const firstMonday = addDays(monday, -HISTORY_WEEKS * 7);
  const lastDate = spec.role === "expired"
    ? (dow >= 3 ? addDays(today, -3) : addDays(monday, -3)) // expired 3 days ago
    : addDays(monday, FUTURE_WEEKS * 7 + 6);

  type Plan = { date: string; tpl: number; week: number };
  const plan: Plan[] = [];
  let n = 0;
  for (let w = 0; w <= HISTORY_WEEKS + FUTURE_WEEKS; w++) {
    for (const off of DAY_OFFSETS) {
      const date = addDays(firstMonday, w * 7 + off);
      if (date > lastDate) continue;
      // This week: only the days up to today, so "this week" is all logged.
      if (date >= monday && date <= addDays(monday, 6) && date > today) continue;
      plan.push({ date, tpl: n++ % SESSIONS.length, week: w });
    }
  }
  if (spec.role === "expired") {
    // End the block exactly on lastDate.
    const last = plan[plan.length - 1];
    if (last && last.date !== lastDate) plan.push({ date: lastDate, tpl: n % SESSIONS.length, week: last.week });
  }

  const thisWeek = plan.filter((p) => p.date >= monday && p.date <= today);
  const weekSetsTotal = thisWeek.reduce((t, p) => t + SESSIONS[p.tpl].exercises.reduce((a, e) => a + e.sets, 0), 0);
  let weekDoneLeft = spec.weekDone != null ? Math.round(weekSetsTotal * spec.weekDone) : Infinity;

  const best = new Map<string, { w: number; r: number; date: string; sessionId: string }>();
  let latestDone: { id: string; date: string } | null = null;

  for (const p of plan) {
    const tpl = SESSIONS[p.tpl];
    const logged = p.date <= today;
    const session = await must(sb.from("sessions").insert({
      athlete_id: athleteId,
      name: tpl.name,
      date: p.date,
      type: "strength",
      athlete_notes: "",
      athlete_notes_acknowledged: true,
      ...(logged ? { rpe: 6 + ((p.week + p.tpl) % 3), rpe_logged_at: `${p.date}T18:30:00Z`, duration_min: 60 } : { duration_min: 60 }),
    }).select("id").single(), "insert session") as { id: string };

    const rows = tpl.exercises.map((ex, i) => {
      const weight = ex.base ? plate(ex.base * spec.strength * (1 + 0.025 * p.week)) : 0;
      const log: SetLog[] = Array.from({ length: ex.sets }, () => {
        let done = logged;
        if (logged && p.date >= monday) {
          done = weekDoneLeft > 0;
          weekDoneLeft--;
        }
        return {
          done,
          reps: done && ex.reps != null ? String(ex.reps) : "",
          time: done && ex.time != null ? String(ex.time) : "",
          weight: done && weight ? String(weight) : "",
        };
      });
      // Best per lift - from before this week, except the headline PB lift.
      if (log.some((s) => s.done) && weight && (p.date < monday || ex.name === spec.pbLift)) {
        const prev = best.get(ex.name);
        if (!prev || weight > prev.w) best.set(ex.name, { w: weight, r: ex.reps ?? 1, date: p.date, sessionId: session.id });
      }
      return exerciseRow(session.id, i, ex, log);
    });
    await must(sb.from("session_exercises").insert(rows), "insert exercises");
    if (logged && rows.every((r) => r.log.every((s) => s.done))) latestDone = { id: session.id, date: p.date };
  }

  // PBs: each lift's best from before this week, plus this week's PB on
  // one headline lift for Jordan, Ellie and Marcus - Recent PBs lists the
  // newest records (by created_at), so that's what it shows.
  const pbRows: Record<string, unknown>[] = [];
  for (const [exercise, b] of best) {
    const created_at = `${b.date}T18:${String(10 + pbRows.length).padStart(2, "0")}:00Z`;
    pbRows.push(
      { athlete_id: athleteId, exercise_name: exercise, weight_kg: b.w, reps: b.r, date: b.date, session_id: b.sessionId, pb_type: "weight", created_at },
      { athlete_id: athleteId, exercise_name: exercise, weight_kg: b.w, reps: b.r, date: b.date, session_id: b.sessionId, pb_type: "e1rm", e1rm_kg: lander(b.w, b.r), created_at },
    );
  }
  if (pbRows.length) await must(sb.from("personal_bests").insert(pbRows), "insert PBs");

  return { sessions: plan.length, latestDone };
}

// ── Testing ──────────────────────────────────────────────────────────────────

const TEST_VALUES: Record<string, { male: number[]; female: number[]; trials: number; bilateral?: boolean }> = {
  "10m Sprint": { male: [1.74, 1.69], female: [1.92, 1.88], trials: 3 },
  "Countermovement Jump": { male: [41.2, 43.8], female: [31.5, 33.4], trials: 3 },
  "Reactive Strength Index (10-5)": { male: [1.92, 2.08], female: [1.61, 1.74], trials: 3 },
  "Standing Broad Jump": { male: [2.48, 2.56], female: [2.02, 2.1], trials: 3 },
  "IMTP Peak Force (kg)": { male: [228, 241], female: [158, 166], trials: 2 },
  "505 Change of Direction": { male: [2.38, 2.31], female: [2.61, 2.55], trials: 2, bilateral: true },
};

async function seedTesting(orgId: string, athleteId: string, sex: "male" | "female", bw: number, dates: string[]) {
  const battery = await must(sb.from("test_batteries").select("id").eq("organisation_id", orgId).order("created_at").limit(1).maybeSingle(), "battery") as { id: string } | null;
  const metrics = await must(sb.from("test_metrics").select("id, name").eq("organisation_id", orgId).in("name", Object.keys(TEST_VALUES)), "metrics") as { id: string; name: string }[];
  if (!battery || !metrics.length) { console.log("  (no testing battery in this org - skipped tests)"); return; }
  for (let d = 0; d < dates.length; d++) {
    const ts = await must(sb.from("test_sessions").insert({ athlete_id: athleteId, test_battery_id: battery.id, date: dates[d], bodyweight_kg: bw }).select("id").single(), "test session") as { id: string };
    const rows = [];
    for (const m of metrics) {
      const spec = TEST_VALUES[m.name];
      const v = spec[sex][d];
      const sides = spec.bilateral ? ["left", "right"] : [null];
      for (const side of sides) {
        for (let t = 1; t <= spec.trials; t++) {
          const jitter = 1 + ((t * 7 + (side === "right" ? 3 : 0)) % 5 - 2) * 0.006;
          const value = v < 10 ? Math.round(v * jitter * 100) / 100 : Math.round(v * jitter * 10) / 10;
          rows.push({ test_session_id: ts.id, test_metric_id: m.id, side, trial_number: t, value });
        }
      }
    }
    await must(sb.from("test_results").insert(rows), "test results");
  }
}

// ── Main ─────────────────────────────────────────────────────────────────────

async function main() {
  const { orgId, email } = await ensureOrgAndCoach();
  await clearAthletes(orgId);

  const now = Date.now();
  for (const spec of ATHLETES) {
    const athlete = await must(sb.from("athletes").insert({
      organisation_id: orgId, name: spec.name, group: spec.group, sex: spec.sex,
      date_of_birth: spec.dob, bodyweight_kg: spec.bw, in_live_group: true,
      // Report due for Priya only; test week due for Jordan only.
      last_report_date: spec.name === "Priya Shah" ? addDays(today, -34) : null,
      ...(spec.name === "Jordan Hayes" ? { last_test_date: addDays(today, -78), retest_weeks: 12 } : {}),
    }).select("id").single(), `insert ${spec.name}`) as { id: string };

    const { sessions, latestDone } = await seedTraining(athlete.id, spec);

    if (spec.name === "Jordan Hayes") await seedTesting(orgId, athlete.id, spec.sex, spec.bw, [addDays(today, -162), addDays(today, -78)]);
    if (spec.name === "Ellie Robertson") await seedTesting(orgId, athlete.id, spec.sex, spec.bw, [addDays(today, -120), addDays(today, -36)]);

    if (spec.role === "comment" && latestDone) {
      await must(sb.from("sessions").update({
        athlete_notes: "Hip felt so much better today - the new warm-up is really helping. Squats felt smooth 🙌",
        athlete_notes_acknowledged: false,
      }).eq("id", latestDone.id), "session comment");
    }
    if (spec.role === "message") {
      // Notes on his last three sessions for his own athlete dashboard -
      // already read, so the coach Dashboard keeps just Ellie's comment.
      const recent = await must(sb.from("sessions").select("id, name").eq("athlete_id", athlete.id).lte("date", today).order("date", { ascending: false }).limit(3), "recent sessions") as { id: string; name: string }[];
      const notes: Record<string, { text: string; reaction: string | null }> = {
        "Upper A": { text: "Bench felt strong today - last set of 5 moved really well. Ready to go up next week 💪", reaction: "up" },
        "Full Body Power": { text: "Legs were heavy after Saturday's match, took the box jumps a bit easier.", reaction: null },
        "Lower A": { text: "Squats felt smooth, RDLs a bit tight in the hamstrings but fine once warm.", reaction: "up" },
      };
      for (let i = 0; i < recent.length; i++) {
        const note = notes[recent[i].name];
        if (!note) continue;
        await must(sb.from("sessions").update({
          athlete_notes: note.text,
          athlete_notes_acknowledged: true,
          ...(note.reaction ? { athlete_notes_reaction: note.reaction, athlete_notes_reaction_by: COACH_NAME, athlete_notes_reacted_at: new Date(now - (i + 1) * 20 * 3600e3).toISOString() } : {}),
        }).eq("id", recent[i].id), "Marcus notes");
      }

      await must(sb.from("direct_messages").insert({
        organisation_id: orgId, athlete_id: athlete.id, sender_type: "athlete", sender_id: athlete.id,
        sender_name: spec.name, body: "Hi coach, our match has moved to Saturday - can I swap Friday's session to Thursday?",
        created_at: new Date(now - 2.5 * 3600e3).toISOString(),
      }), "message");
    }

    // Today's check-in: everyone fine apart from Callum.
    const poor = spec.name === "Callum Wright";
    await must(sb.from("checkins").insert({
      athlete_id: athlete.id, date: today,
      energy: poor ? 2 : 4, sleep: poor ? 2 : 4, soreness: poor ? 4 : 2, volume: 3,
    }), "check-in");

    console.log(`${spec.name}: ${sessions} sessions`);
  }

  console.log(`\nDone. Open /demo2 to sign in as ${email} (needs DEMO2_COACH_EMAIL / DEMO2_COACH_PASSWORD in Vercel for the live site).`);
}

main().catch((e) => { console.error(e); process.exit(1); });
