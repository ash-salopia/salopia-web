// Gym Screen (0149) content for the two demo accounts: the screen link,
// four notices and two countdowns, so the TV loop looks finished in a demo.
// Needs migration 0149. Safe to re-run: replaces only the slides it made
// (matched by title) and keeps the existing screen link and settings.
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
  console.log(`${email}: ${rows.length} slides · /screen/${screen.token}`);
}

(async () => {
  await seed(process.env.DEMO_COACH_EMAIL);
  await seed(process.env.DEMO2_COACH_EMAIL);
})().catch((e) => { console.error(e.message ?? e); process.exit(1); });
