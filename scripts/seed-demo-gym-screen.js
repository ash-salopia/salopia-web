// Gym Screen (0149) content for the two demo accounts: the screen link,
// four notices, two countdowns, three upcoming competitions and a fresh
// "Wall balls" challenge, so every part of the TV loop shows in a demo.
// Needs migration 0149. Safe to re-run: replaces only the slides it made
// (slides matched by title, competitions by their notes tag, the challenge
// by name) and keeps the existing screen link and settings.
//
//   node scripts/seed-demo-gym-screen.js

require("dotenv").config({ path: ".env.local", quiet: true });
const crypto = require("crypto");
const { createClient } = require("@supabase/supabase-js");
const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);

const inDays = (n, hour = 15) => {
  const d = new Date(Date.now() + n * 864e5);
  d.setUTCHours(hour, 0, 0, 0);
  return d.toISOString();
};

const TAG = "Gym Screen demo";
const isoIn = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
const COMPS = [
  { title: "County Championships", days: 9, location: "Shrewsbury Sports Village" },
  { title: "Regional League Round 5", days: 16, location: "Birmingham" },
  { title: "Indoor Open", days: 30, location: "Manchester Regional Arena" },
];
const CHALLENGE = { name: "Wall balls - max reps in 60s", metric_key: "reps", direction: "higher" };
const REPS = [41, 38, 37, 35, 33, 31, 29, 27];

const SLIDES = [
  { kind: "countdown", title: "County Cup Final", body: "Kick-off 3pm · all squads welcome", event_at: inDays(19) },
  { kind: "countdown", title: "LA 2028 Olympics", body: "Opening ceremony", event_at: "2028-07-14T19:00:00-07:00" },
  { kind: "notice", icon: "utensils", title: "Refuel within 45 minutes", body: "Protein and carbs after training - a shake and a banana, or a proper meal. Recovery starts now." },
  { kind: "notice", icon: "droplet", title: "Hydration check", body: "Sip 500ml in the hour before training and keep a bottle with you. Pale straw colour is the goal." },
  { kind: "notice", icon: "moon", title: "Sleep is your best recovery", body: "8-10 hours for young athletes, 7-9 for adults. Screens off 30 minutes before bed." },
  { kind: "notice", icon: "calendar", title: "Nutrition workshop - Thursday 7pm", body: "Fuelling for match day with our performance nutritionist. Clubhouse, all athletes and parents welcome." },
];

async function seed(email) {
  if (!email) return;
  const { data: coach } = await sb.from("coaches").select("organisation_id").eq("email", email).maybeSingle();
  if (!coach) { console.log(`${email}: no coach, skipped`); return; }
  const orgId = coach.organisation_id;

  let { data: screen, error } = await sb.from("gym_screens").select("token").eq("organisation_id", orgId).maybeSingle();
  if (error) throw new Error(`${error.message} - has migration 0149 been run?`);
  if (!screen) {
    const token = crypto.randomBytes(32).toString("hex");
    ({ data: screen, error } = await sb.from("gym_screens").insert({ organisation_id: orgId, token }).select("token").single());
    if (error) throw error;
  }

  await sb.from("gym_screen_slides").delete().eq("organisation_id", orgId).in("title", SLIDES.map((s) => s.title));
  const rows = SLIDES.map((s, i) => ({ organisation_id: orgId, sort_order: i, body: "", ...s }));
  const { error: insErr } = await sb.from("gym_screen_slides").insert(rows);
  if (insErr) throw insErr;

  // Athletes to hang competitions and challenge results on (not hidden from the feed).
  const { data: athletes } = await sb.from("athletes").select("id").eq("organisation_id", orgId).eq("archived", false).eq("hide_pbs_from_feed", false).order("created_at").limit(REPS.length);
  const ids = (athletes ?? []).map((a) => a.id);

  await sb.from("competitions").delete().eq("organisation_id", orgId).eq("notes", TAG);
  if (ids.length) {
    const { error: cErr } = await sb.from("competitions").insert(COMPS.map((c, i) => ({
      organisation_id: orgId, athlete_id: ids[i % ids.length], title: c.title, competition_date: isoIn(c.days), location: c.location, notes: TAG,
    })));
    if (cErr) throw cErr;
  }

  const { data: coachRow } = await sb.from("coaches").select("id").eq("organisation_id", orgId).eq("email", email).single();
  let { data: ch } = await sb.from("challenges").select("id").eq("organisation_id", orgId).eq("name", CHALLENGE.name).maybeSingle();
  if (!ch) {
    ({ data: ch, error } = await sb.from("challenges").insert({ organisation_id: orgId, created_by: coachRow.id, ...CHALLENGE }).select("id").single());
    if (error) throw error;
  }
  await sb.from("challenge_results").delete().eq("challenge_id", ch.id);
  if (ids.length) {
    const { error: rErr } = await sb.from("challenge_results").insert(ids.map((id, i) => ({
      challenge_id: ch.id, athlete_id: id, organisation_id: orgId, value: REPS[i], logged_by: "coach", logged_at: new Date(Date.now() - (i + 1) * 3600e3).toISOString(),
    })));
    if (rErr) throw rErr;
  }

  console.log(`${email}: ${rows.length} slides, ${COMPS.length} competitions, challenge with ${ids.length} results · /screen/${screen.token}`);
}

(async () => {
  await seed(process.env.DEMO_COACH_EMAIL);
  await seed(process.env.DEMO2_COACH_EMAIL);
})().catch((e) => { console.error(e.message ?? e); process.exit(1); });
