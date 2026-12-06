// Fills out the Community leaderboards on the VIS BUILD Demo account: gives
// the six programme showcase athletes (adults + Oliver, 16) two test days
// each, so every age band / sex table the leaderboards show has several
// names, not one or two. Results are a same-sex squad athlete's latest test
// (Jake Morrison / Sophie Bennett) scaled to each athlete, with the second
// test a little better than the first. Their bodyweight goes on each
// session so the relative (N/kg, xBW) boards work.
//
// Safe to re-run: deletes and recreates only the test days it made (notes
// "Demo leaderboard testing"). Demo account only.
//
//   node scripts/seed-demo-leaderboard-tests.js

require("dotenv").config({ path: ".env.local", quiet: true });
const { createClient } = require("@supabase/supabase-js");
const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);

const NOTE = "Demo leaderboard testing";
// level > 1 = better than the template athlete; sprint times move less.
const ATHLETES = [
  { name: "Tom Reid (5/3/1)", template: "Jake Morrison", level: 1.07 },
  { name: "Daniel Hughes (DUP)", template: "Jake Morrison", level: 1.03 },
  { name: "Oliver Grant (Youth)", template: "Jake Morrison", level: 0.9 },
  { name: "Chloe Evans (Block)", template: "Sophie Bennett", level: 1.05 },
  { name: "Hannah Brooks (5x5)", template: "Sophie Bennett", level: 1.09 },
  { name: "Mia Collins (Hypertrophy)", template: "Sophie Bennett", level: 0.96 },
];
const DAYS_AGO = [63, 9]; // baseline, then a recent re-test
const GAIN = 0.03; // re-test improvement

const isoDaysAgo = (n) => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);
const round = (v, unit) => (unit === "s" ? Math.round(v * 100) / 100 : Math.round(v * 10) / 10);

async function main() {
  const { data: coach } = await sb.from("coaches").select("organisation_id").eq("email", process.env.DEMO_COACH_EMAIL).single();
  const { data: athletes } = await sb.from("athletes").select("id, name, bodyweight_kg").eq("organisation_id", coach.organisation_id);
  const byName = new Map(athletes.map((a) => [a.name, a]));

  const templates = {};
  for (const t of new Set(ATHLETES.map((a) => a.template))) {
    const ath = byName.get(t);
    const { data: sess } = await sb.from("test_sessions").select("id, test_battery_id").eq("athlete_id", ath.id).order("date", { ascending: false }).limit(1).single();
    const { data: results } = await sb.from("test_results").select("test_metric_id, side, trial_number, value").eq("test_session_id", sess.id);
    templates[t] = { battery: sess.test_battery_id, results };
  }
  const metricIds = [...new Set(Object.values(templates).flatMap((t) => t.results.map((r) => r.test_metric_id)))];
  const { data: metrics } = await sb.from("test_metrics").select("id, unit, better_direction").in("id", metricIds);
  const metricById = new Map(metrics.map((m) => [m.id, m]));

  for (const spec of ATHLETES) {
    const ath = byName.get(spec.name);
    if (!ath) { console.log(`${spec.name}: not found, skipped`); continue; }
    const { data: old } = await sb.from("test_sessions").select("id").eq("athlete_id", ath.id).eq("notes", NOTE);
    if (old?.length) {
      await sb.from("test_results").delete().in("test_session_id", old.map((s) => s.id));
      await sb.from("test_sessions").delete().in("id", old.map((s) => s.id));
    }
    const tpl = templates[spec.template];
    for (let i = 0; i < DAYS_AGO.length; i++) {
      const factor = spec.level * (1 + GAIN * i);
      const { data: sess, error } = await sb.from("test_sessions").insert({
        athlete_id: ath.id, test_battery_id: tpl.battery, date: isoDaysAgo(DAYS_AGO[i]),
        bodyweight_kg: ath.bodyweight_kg, notes: NOTE,
      }).select("id").single();
      if (error) throw error;
      const rows = tpl.results.map((r) => {
        const m = metricById.get(r.test_metric_id);
        const f = m?.better_direction === "lower" ? 1 / Math.sqrt(factor) : factor;
        return { test_session_id: sess.id, test_metric_id: r.test_metric_id, side: r.side, trial_number: r.trial_number, value: round(r.value * f, m?.unit) };
      });
      const { error: rErr } = await sb.from("test_results").insert(rows);
      if (rErr) throw rErr;
    }
    console.log(`${spec.name}: ${DAYS_AGO.length} test days (${tpl.results.length} results each)`);
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
