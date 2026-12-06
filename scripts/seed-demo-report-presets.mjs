// Saved report presets for the VIS BUILD Demo account, so a demo is "open
// the athlete -> Reports -> pick the preset -> Generate" with no ticking
// boxes in front of a prospect. One preset per demo story:
//
//   Strength          any strength athlete (Jake Morrison, the programme
//                     showcase athletes)
//   VBT               Marcus Webb (VBT)
//   Speed & power     the sprint athletes (Ava Thompson, Jake Morrison...)
//   Cardio & hybrid   Marcus Vale (MAS)
//   Return to play    Rico Alvarez (RTP)
//   Full report       Jake Morrison / Noah Patel - everything on
//
// Upserts by name, so it's safe to re-run and never touches the coach's
// own presets (any other name). Demo account only.
//
//   node --import tsx scripts/seed-demo-report-presets.mjs

import { createRequire } from "module";
import { DEFAULT_REPORT_OPTIONS } from "../lib/report-options.ts";

const require = createRequire(import.meta.url);
require("dotenv").config({ path: ".env.local", quiet: true });
const { createClient } = require("@supabase/supabase-js");
const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);

// Every on/off option off, numbers and lists left at their defaults.
const allOff = Object.fromEntries(
  Object.entries(DEFAULT_REPORT_OPTIONS).map(([k, v]) => [k, typeof v === "boolean" ? false : v])
);
const on = (...keys) => Object.fromEntries(keys.map((k) => [k, true]));

const COMMON = ["headlineCards", "coachVerdict", "goalProgress", "competitions", "consistency", "aiSummary", "sessionRpe", "sessionCompletion"];
const STRENGTH = ["pbWall", "progressBars", "smallMultiples", "ttl", "e1rm", "compounds", "accessories", "loadProgression", "highlights", "adherence"];

const PRESETS = {
  "Strength": on(...COMMON, ...STRENGTH, "readiness"),
  "VBT": on(...COMMON, "pbWall", "progressBars", "e1rm", "compounds", "loadProgression", "highlights", "barSpeedTrend"),
  "Speed & power": on(...COMMON, "pbWall", "powerSpeedTrend", "sprintProgress"),
  "Cardio & hybrid": on(...COMMON, "cardioMetricsTrend", "hyroxMetricsTrend", "hrZones", "benchmarks", "trainingLoadTrend", "readiness"),
  "Return to play": on(...COMMON, "readiness", "trainingLoadTrend", "loadMonitoring", "athleteNotes", "adherence"),
  "Full report": Object.fromEntries(
    Object.entries(DEFAULT_REPORT_OPTIONS).filter(([, v]) => typeof v === "boolean").map(([k]) => [k, true])
  ),
};
// Squad comparison needs a squad picked per athlete, and the "list every
// session" extras just make the full report long - leave those off.
Object.assign(PRESETS["Full report"], { squadComparison: false, sessionRpeShowAll: false, trainingLoadShowAll: false, cardioSessionsList: false, hyroxSessionsList: false, bodyweightRelative: false });

const { data: coach, error: coachErr } = await sb.from("coaches").select("organisation_id").eq("email", process.env.DEMO_COACH_EMAIL).single();
if (coachErr) throw coachErr;
const rows = Object.entries(PRESETS).map(([name, picks]) => ({
  organisation_id: coach.organisation_id,
  kind: "athlete",
  name,
  options: { ...allOff, ...picks, coachContext: "" },
}));
const { error } = await sb.from("report_presets").upsert(rows, { onConflict: "organisation_id,kind,name" });
if (error) throw error;
console.log(`Saved ${rows.length} report presets: ${rows.map((r) => r.name).join(", ")}`);
