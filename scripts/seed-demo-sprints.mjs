// Demo data for resisted sprints (0143/0144) - the VIS BUILD Demo account
// only. Gives 8 athletes a realistic 10-week sled block to look at and
// report on:
//
//   * a formal sled test ~10 weeks ago and a re-test ~5 days ago
//     (unresisted, then 15-35 kg as competency allows, 5m + 10m splits)
//   * coach-approved prescriptions after the first test, a progression
//     review half-way, and youth/adult guidelines by age
//   * twice-weekly "Speed - Sled Sprints" sessions with 3-4 sled sprints
//     each (getting faster), an unresisted 10m every other week, the odd
//     invalid timing / not-yet-competent rep and coach comments
//   * a few athlete-entered sprints waiting for a coach check
//   * today's sled session for 5 athletes, so the Sprint Station has a
//     group ready to go
//
// Everything is dated relative to today, so re-run it before a demo to
// freshen it. Re-running replaces the previous run: it deletes every
// sprint attempt and prescription in the demo account and the sessions
// this script made ("Speed - Sled Sprints"). Deterministic - no randomness.
//
// Usage: node --import tsx scripts/seed-demo-sprints.mjs
//        DRY_RUN=1 node --import tsx scripts/seed-demo-sprints.mjs

import { createRequire } from "module";
import { randomUUID } from "crypto";
import { findBaseline, interpolateLoad, testTable, testPoints, sprintDistanceFromName, guidelineFor, defaultZone, DEFAULT_SPRINT_SETTINGS } from "../lib/sprint.ts";

const require = createRequire(import.meta.url);
require("dotenv").config({ path: process.env.ENV_FILE || ".env.local", quiet: true });
const { createClient } = require("@supabase/supabase-js");
const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);
const DRY = !!process.env.DRY_RUN;
const SESSION_NAME = "Speed - Sled Sprints";
const SLED = 15;

const DAY = 864e5;
const today = new Date(new Date().toISOString().slice(0, 10) + "T00:00:00Z");
const dayISO = (offset) => new Date(today.getTime() + offset * DAY).toISOString().slice(0, 10);
const r2 = (n) => Math.round(n * 100) / 100;
// Deterministic "noise" in [-1, 1].
const wobble = (...k) => { let h = 2166136261; for (const c of k.join("|")) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); } return ((h >>> 0) % 2001) / 1000 - 1; };

// Who, and how they sprint. base10 = unresisted 10m now-ish (used only when
// the athlete has no 10m time already - otherwise the block carries on
// from their own latest 10m, so the Power/Speed page and the sled profile
// tell one story); k = how much
// a kg of sled slows them (% reduction per % bodyweight); maxLoad = the
// heaviest load they're competent at in the first test.
const PLAN = [
  { name: "Ava Thompson", base10: 2.08, k: 0.62, maxLoad: 30, nycAt: 30, scheduled: true },
  { name: "Ethan Wright", base10: 2.02, k: 0.66, maxLoad: 25, nycAt: 25, scheduled: true },
  { name: "Oliver Grant (Youth)", base10: 1.94, k: 0.58, maxLoad: 30, scheduled: true },
  { name: "Liam O'Connor", base10: 1.86, k: 0.55, maxLoad: 35, scheduled: true },
  { name: "Noah Patel", base10: 1.88, k: 0.56, maxLoad: 35, scheduled: true },
  { name: "Grace Mitchell", base10: 2.06, k: 0.6, maxLoad: 30 },
  { name: "Sophie Bennett", base10: 2.03, k: 0.57, maxLoad: 35 },
  { name: "Jake Morrison", base10: 1.79, k: 0.5, maxLoad: 35 },
];

const TEST1 = -70, TEST2 = -5, REVIEW = -35;

async function main() {
  const email = process.env.DEMO_COACH_EMAIL;
  if (!email) throw new Error("DEMO_COACH_EMAIL isn't set");
  const { data: coach } = await sb.from("coaches").select("id, organisation_id").eq("email", email).single();
  const { data: org } = await sb.from("organisations").select("name, settings").eq("id", coach.organisation_id).single();
  if (!/demo/i.test(org.name)) throw new Error(`Refusing to run: "${org.name}" isn't the demo account`);
  const settings = { ...DEFAULT_SPRINT_SETTINGS, ...(org.settings?.sprint ?? {}) };

  const { data: athletes } = await sb.from("athletes").select("id, name, date_of_birth, bodyweight_kg").eq("organisation_id", coach.organisation_id);
  const byName = new Map(athletes.map((a) => [a.name, a]));
  const ids = athletes.map((a) => a.id);

  // Their Testing 10m results also count as baselines, as in the app.
  const { data: tsRows } = await sb.from("test_sessions").select("athlete_id, date, test_results(value, test_metrics(name))").in("athlete_id", ids);
  const external = new Map();
  for (const ts of tsRows ?? []) for (const r of ts.test_results ?? []) {
    const d = sprintDistanceFromName(r.test_metrics?.name ?? "");
    if (d == null) continue;
    const list = external.get(ts.athlete_id) ?? [];
    list.push({ date: ts.date, distance_m: d, time_s: Number(r.value) });
    external.set(ts.athlete_id, list);
  }

  // Each athlete's latest unresisted 10m already in the account: older
  // "10m Sprint" session logs (not sled work), else a Testing result.
  const latest10 = new Map();
  {
    const { data: ss } = await sb.from("sessions").select("id, athlete_id, date").in("athlete_id", ids).eq("type", "power_speed").neq("name", SESSION_NAME);
    const sessById = new Map((ss ?? []).map((x) => [x.id, x]));
    const sIds = [...sessById.keys()];
    for (let i = 0; i < sIds.length; i += 300) {
      const { data: ex } = await sb.from("session_exercises").select("name, log, session_id").in("session_id", sIds.slice(i, i + 300)).ilike("name", "%10m sprint%");
      for (const e of ex ?? []) {
        if (/sled|resist/i.test(e.name)) continue;
        const ses = sessById.get(e.session_id);
        for (const set of e.log ?? []) {
          if (!set.done) continue;
          for (const r of set.rep_metrics ?? []) {
            const v = parseFloat(r.time);
            if (!(v > 0)) continue;
            const cur = latest10.get(ses.athlete_id);
            if (!cur || ses.date > cur.date || (ses.date === cur.date && v < cur.v)) latest10.set(ses.athlete_id, { date: ses.date, v });
          }
        }
      }
    }
    for (const [aid, list] of external) {
      if (latest10.has(aid)) continue;
      const t = list.filter((x) => x.distance_m === 10).sort((x, y) => x.date.localeCompare(y.date)).pop();
      if (t) latest10.set(aid, { date: t.date, v: t.time_s });
    }
  }

  // ── Clear the previous run ──
  if (!DRY) {
    await sb.from("sprint_attempts").delete().in("athlete_id", ids);
    await sb.from("sprint_prescriptions").delete().in("athlete_id", ids);
    await sb.from("sessions").delete().in("athlete_id", ids).eq("name", SESSION_NAME);
  }

  const attempts = [];
  const prescriptions = [];
  const sessions = []; // { row, exercises: [{ row, attemptIds }] }
  let clock = 0;
  const stamp = (date) => new Date(Date.parse(`${date}T16:00:00Z`) + (clock++ % 3000) * 1000).toISOString();

  for (let plan of PLAN) {
    const a = byName.get(plan.name);
    if (!a) { console.log(`skip ${plan.name} (not found)`); continue; }
    const bw = Number(a.bodyweight_kg) || 65;
    // Carry on from their own latest 10m (a touch quicker by the re-test).
    if (latest10.has(a.id)) plan = { ...plan, base10: r2(latest10.get(a.id).v * 0.99) };
    const guideline = guidelineFor(null, a.date_of_birth, settings, dayISO(0));
    const [zMin, zMax] = defaultZone(guideline, settings);
    const youth = guideline === "youth";
    // Over the block: unresisted gets ~2% faster, the sled cost (k) drops ~8%.
    const progress = (offset) => Math.min(1, Math.max(0, (offset - TEST1) / (TEST2 - TEST1)));
    const unres = (offset, dist, key) => {
      const t10 = plan.base10 * (1.02 - 0.02 * progress(offset)) * (1 + 0.006 * wobble(plan.name, offset, key));
      return r2(dist === 5 ? t10 * 0.6 : dist === 20 ? t10 * 1.72 : t10);
    };
    const sledTime = (offset, total, dist, key) => {
      const k = plan.k * (1 - 0.08 * progress(offset));
      const red = Math.min(60, k * (total / bw) * 100 * (dist === 5 ? 1.1 : 1));
      return r2((unres(offset, dist, key) / (1 - red / 100)) * (1 + 0.008 * wobble(plan.name, offset, total, dist, key)));
    };
    const push = (row) => {
      const full = {
        id: randomUUID(), athlete_id: a.id, session_id: null, session_exercise_id: null, context: "training",
        sled_mass_kg: row.kind === "unresisted" ? 0 : SLED, competent: true, valid: true, verified: true,
        verified_by: coach.id, verified_at: stamp(row.date), entered_by: "coach", coach_comment: "", protocol: "",
        baseline_time_s: null, baseline_date: null, baseline_source: null, rep_group: null, created_at: stamp(row.date),
        ...row,
      };
      full.total_kg = full.sled_mass_kg + full.added_kg;
      attempts.push(full);
      return full;
    };

    // ── Formal tests ──
    for (const [offset, label] of [[TEST1, "test 1"], [TEST2, "re-test"]]) {
      const date = dayISO(offset);
      const loads = [0, 15, 20, 25, 30, 35].filter((l) => l <= plan.maxLoad + (offset === TEST2 ? 5 : 0) && l <= 35);
      for (const load of loads) {
        for (let rep = 1; rep <= 2; rep++) {
          const group = randomUUID();
          const nyc = offset === TEST1 && plan.nycAt === load && rep === 1;
          for (const dist of [5, 10]) {
            push({
              date, kind: load ? "lv_assessment" : "unresisted", context: "testing", distance_m: dist,
              added_kg: load ? load - SLED : 0, time_s: load ? sledTime(offset, load, dist, rep) : unres(offset, dist, rep),
              attempt_no: rep, rep_group: group, competent: !nyc, protocol: load ? `5m/10m, ${SLED}kg sled` : "5m/10m",
              coach_comment: nyc && dist === 10 ? "Hips dropped and trunk collapsed in the drive - not yet competent at this load." : "",
            });
          }
        }
      }
      if (label === "re-test" && plan.name === "Liam O'Connor") {
        attempts[attempts.length - 1].coach_comment = "Big improvement in shin angles at 35 kg - ready to work heavier.";
      }
    }

    // ── Prescriptions ──
    const t1 = testTable(attempts.filter((x) => x.athlete_id === a.id), dayISO(TEST1), settings.baseline_days, 10, external.get(a.id) ?? []);
    const est = interpolateLoad(testPoints(t1), (zMin + zMax) / 2);
    let load = Math.max(SLED, Math.round((est?.total_kg ?? 20) / 2.5) * 2.5);
    prescriptions.push({
      id: randomUUID(), athlete_id: a.id, created_at: `${dayISO(TEST1 + 2)}T09:00:00Z`, created_by: coach.id,
      total_kg: load, empty_sled_kg: SLED, distance_m: 10, attempts: 4, target_time_s: null,
      zone_min_pct: zMin, zone_max_pct: zMax, decision: "initial", guideline,
      emphasis: youth ? "Acceleration posture and projection, technique first" : "Horizontal force in the first steps",
      notes: `From the ${dayISO(TEST1)} sled test: about ${load} kg sits in the ${zMin}-${zMax}% zone.`,
    });
    if (["Liam O'Connor", "Noah Patel", "Jake Morrison", "Oliver Grant (Youth)"].includes(plan.name)) {
      load += 5;
      prescriptions.push({
        id: randomUUID(), athlete_id: a.id, created_at: `${dayISO(REVIEW)}T09:00:00Z`, created_by: coach.id,
        total_kg: load, empty_sled_kg: SLED, distance_m: 10, attempts: 4, target_time_s: null,
        zone_min_pct: zMin, zone_max_pct: zMax, decision: "increase", guideline,
        emphasis: "Maintain posture under the heavier sled",
        notes: `Velocity reduction had dropped below ${zMin}% with good technique - up to ${load} kg.`,
      });
    }

    // ── Training block: Tue/Thu between the tests ──
    for (let offset = TEST1 + 3; offset < TEST2; offset++) {
      const dow = new Date(today.getTime() + offset * DAY).getUTCDay();
      if (dow !== 2 && dow !== 4) continue;
      const date = dayISO(offset);
      const cur = offset >= REVIEW ? load : prescriptions.filter((p) => p.athlete_id === a.id)[0].total_kg;
      const sessionId = randomUUID();
      const exId = randomUUID();
      const ex = { row: { id: exId, session_id: sessionId, name: "10m Resisted Sled Sprint", sets: 4, reps: "1", sort_order: 1, sprint_kind: "resisted", ps_tracked_metrics: ["load", "time"], intensity_label: "acceleration", distance: "10m", rest: "2-3 min", log: [] }, ids: [] };
      const exercises = [ex];
      if (dow === 4 && Math.floor(offset / 7) % 2 === 0) {
        const uId = randomUUID();
        const u = { row: { id: uId, session_id: sessionId, name: "10m Sprint (Unresisted)", sets: 2, reps: "1", sort_order: 0, sprint_kind: "unresisted", ps_tracked_metrics: ["time"], intensity_label: "acceleration", distance: "10m", rest: "2-3 min", log: [] }, ids: [] };
        for (let rep = 1; rep <= 2; rep++) u.ids.push(push({ date, kind: "unresisted", distance_m: 10, added_kg: 0, time_s: unres(offset, 10, rep), attempt_no: rep, session_id: sessionId, session_exercise_id: uId }).id);
        exercises.unshift(u);
      }
      const reps = wobble(plan.name, offset, "reps") > 0.5 ? 3 : 4;
      for (let rep = 1; rep <= reps; rep++) {
        const invalid = wobble(plan.name, offset, rep, "inv") > 0.93;
        const nyc = !invalid && youth && cur >= 30 && wobble(plan.name, offset, rep, "nyc") > 0.9;
        const comment = nyc ? "Lost posture on the last few steps - cue tall hips." : invalid ? "Gate misfired." : wobble(plan.name, offset, rep, "c") > 0.97 ? "Great intent, quick first two steps." : "";
        ex.ids.push(push({
          date, kind: "resisted", distance_m: 10, added_kg: cur - SLED, time_s: sledTime(offset, cur, 10, rep) + (nyc ? 0.08 : 0) - (invalid ? 0.15 : 0),
          attempt_no: rep, session_id: sessionId, session_exercise_id: exId, valid: !invalid, competent: !nyc, coach_comment: comment,
        }).id);
      }
      sessions.push({ row: { id: sessionId, athlete_id: a.id, name: SESSION_NAME, date, type: "power_speed", session_source: "programme", rpe: 7 }, exercises });
    }

    // ── Athlete-entered, awaiting a coach check ──
    if (["Ava Thompson", "Noah Patel", "Grace Mitchell"].includes(plan.name)) {
      const date = dayISO(-2);
      const sessionId = randomUUID();
      const exId = randomUUID();
      const ex = { row: { id: exId, session_id: sessionId, name: "10m Resisted Sled Sprint", sets: 4, reps: "1", sort_order: 0, sprint_kind: "resisted", ps_tracked_metrics: ["load", "time"], intensity_label: "acceleration", distance: "10m", rest: "2-3 min", log: [] }, ids: [] };
      for (let rep = 1; rep <= 3; rep++) {
        ex.ids.push(push({ date, kind: "resisted", distance_m: 10, added_kg: load - SLED, time_s: sledTime(TEST2, load, 10, rep + 10), attempt_no: rep, session_id: sessionId, session_exercise_id: exId, entered_by: "athlete", verified: false, verified_by: null, verified_at: null }).id);
      }
      sessions.push({ row: { id: sessionId, athlete_id: a.id, name: SESSION_NAME, date, type: "power_speed", session_source: "programme" }, exercises: [ex] });
    }

    // ── Today's session for the Station ──
    if (plan.scheduled) {
      const sessionId = randomUUID();
      sessions.push({ row: { id: sessionId, athlete_id: a.id, name: SESSION_NAME, date: dayISO(0), type: "power_speed", session_source: "programme" }, exercises: [
        { row: { id: randomUUID(), session_id: sessionId, name: "10m Sprint (Unresisted)", sets: 2, reps: "1", sort_order: 0, sprint_kind: "unresisted", ps_tracked_metrics: ["time"], intensity_label: "acceleration", distance: "10m", rest: "2-3 min", log: [] }, ids: [] },
        { row: { id: randomUUID(), session_id: sessionId, name: "10m Resisted Sled Sprint", sets: 4, reps: "1", sort_order: 1, sprint_kind: "resisted", ps_tracked_metrics: ["load", "time"], intensity_label: "acceleration", distance: "10m", rest: "2-3 min", log: [] }, ids: [] },
      ] });
    }
  }

  // ── Baselines, exactly as the app works them out ──
  for (const x of attempts) {
    if (x.kind === "unresisted") continue;
    const own = attempts.filter((y) => y.athlete_id === x.athlete_id);
    const b = findBaseline(own, x, settings.baseline_days, external.get(x.athlete_id) ?? []);
    if (b) { x.baseline_time_s = b.time_s; x.baseline_date = b.date; x.baseline_source = b.source; }
  }

  // ── Exercise logs: one done set per sprint (10m time), like the app ──
  const byId = new Map(attempts.map((x) => [x.id, x]));
  for (const s of sessions) for (const e of s.exercises) {
    const done = e.ids.map((id) => byId.get(id)).filter((x) => x.distance_m === 10);
    e.row.log = [
      ...done.map((x) => ({ done: true, set_metrics: x.kind === "unresisted" ? {} : { load: String(x.total_kg) }, rep_metrics: [{ time: String(x.time_s) }], single_value: true, rpe: "", pain: "", set_notes: "" })),
      ...Array.from({ length: Math.max(0, e.row.sets - done.length) }, () => ({ done: false, set_metrics: {}, rep_metrics: [{}], single_value: false, rpe: "", pain: "", set_notes: "" })),
    ];
  }

  console.log(`${attempts.length} sprint attempts, ${prescriptions.length} prescriptions, ${sessions.length} sessions (${sessions.filter((s) => s.row.date === dayISO(0)).length} today)`);
  if (DRY) return;

  const chunk = async (table, rows) => {
    for (let i = 0; i < rows.length; i += 400) {
      const { error } = await sb.from(table).insert(rows.slice(i, i + 400));
      if (error) throw new Error(`${table}: ${error.message}`);
    }
  };
  await chunk("sessions", sessions.map((s) => s.row));
  await chunk("session_exercises", sessions.flatMap((s) => s.exercises.map((e) => e.row)));
  await chunk("sprint_prescriptions", prescriptions);
  await chunk("sprint_attempts", attempts.map(({ total_kg, ...x }) => x));
  console.log("Done.");
}

main().catch((e) => { console.error(e.message); process.exit(1); });
