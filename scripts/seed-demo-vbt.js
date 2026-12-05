// Keeps the VBT demo athlete's bar-speed data running up to today -
// "Marcus Webb (VBT)" in the VIS BUILD Demo org only.
//
// Why: his velocity-tracked sessions (seed-demo-org / seed-demo-feature-data)
// stop at the end of August. Every session the top-up scripts add after
// that (seed-demo-fill-gaps.js) is an ordinary strength session with
// velocity tracking off, so the VBT section of his reports showed nothing
// for any recent date range (found 5 Dec 2026).
//
// What it does, from FROM_DATE onwards: turns on velocity tracking (with a
// target bar speed) for his main barbell lifts, and gives every logged set
// of those lifts a bar speed that carries on from his August numbers along
// the slope of his load-velocity profile, a little faster at the same load
// as the weeks go by (so the VBT trend and VBT-estimated 1RM both move),
// slowing slightly set to set. Upcoming sessions get tracking on with no
// speeds, ready to log.
//
// Deterministic and safe to re-run. Run it after seed-demo-log-past.js:
//   node scripts/seed-demo-vbt.js

require("dotenv").config({ path: ".env.local", quiet: true });
const { createClient } = require("@supabase/supabase-js");

const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);
const ATHLETE = "Marcus Webb (VBT)";
const FROM_DATE = "2026-09-01";

// Anchored on his last August readings; slope from his load-velocity profile
// (overhead press has no profile, so a typical pressing slope).
const LIFTS = {
  "barbell back squat": { anchorLoad: 112.5, anchorV: 0.53, slope: -0.01085, target: 0.48 },
  "barbell bench press": { anchorLoad: 77.5, anchorV: 0.6, slope: -0.0178, target: 0.55 },
  "barbell overhead press": { anchorLoad: 50, anchorV: 0.42, slope: -0.02, target: 0.38 },
};
const GAIN_PER_WEEK = 0.003; // m/s faster at the same load, per week
const SET_FADE = 0.015; // m/s slower each set

const hash = (str) => {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 16777619);
  return Math.abs(h);
};

async function main() {
  const { data: coach } = await sb.from("coaches").select("organisation_id").eq("email", process.env.DEMO_COACH_EMAIL).single();
  const { data: athlete } = await sb.from("athletes").select("id").eq("organisation_id", coach.organisation_id).eq("name", ATHLETE).maybeSingle();
  if (!athlete) return console.log(`${ATHLETE} not found - nothing to do.`);

  const { data: sessions, error } = await sb
    .from("sessions")
    .select("id, date, session_exercises(id, name, log, track_velocity, target_velocity)")
    .eq("athlete_id", athlete.id)
    .gte("date", FROM_DATE)
    .order("date");
  if (error) throw error;

  const start = new Date(FROM_DATE + "T12:00:00Z").getTime();
  let tracked = 0, speeds = 0;
  for (const s of sessions) {
    const weeks = (new Date(s.date + "T12:00:00Z").getTime() - start) / (7 * 864e5);
    for (const e of s.session_exercises ?? []) {
      const lift = LIFTS[e.name.trim().toLowerCase()];
      if (!lift) continue;
      const log = (e.log ?? []).map((row, i) => {
        const load = parseFloat(row.weight);
        if (!row.done || !(load > 0)) return row;
        const noise = ((hash(s.id + e.name + i) % 5) - 2) / 100; // ±0.02
        const v = lift.anchorV + lift.slope * (load - lift.anchorLoad) + GAIN_PER_WEEK * weeks - SET_FADE * i + noise;
        speeds++;
        return { ...row, velocity: Math.max(0.15, v).toFixed(2) };
      });
      const { error: upErr } = await sb
        .from("session_exercises")
        .update({ track_velocity: true, target_velocity: String(lift.target), log })
        .eq("id", e.id);
      if (upErr) throw upErr;
      tracked++;
    }
  }
  console.log(`${ATHLETE}: velocity tracking on ${tracked} lifts across ${sessions.length} sessions, ${speeds} set speeds written.`);
}

main().catch((e) => { console.error(e); process.exit(1); });
