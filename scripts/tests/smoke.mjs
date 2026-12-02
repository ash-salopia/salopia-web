// Smoke test of the main flows, against a running copy of the app.
//
//   npm run build && npx next start -p 3100      (in another terminal)
//   npm run test:smoke -- http://localhost:3100
//
// Uses the demo account (DEMO_COACH_EMAIL/PASSWORD) and its first athlete,
// plus SUPABASE_SERVICE_ROLE_KEY, all from .env.local. It never touches a
// real club: the only thing it creates is one "ZZ Smoke Test" session on a
// demo athlete, which it deletes again (with any PB it caused) at the end.
// Needs Google Chrome installed (CHROME_PATH to override where).
//
// Checks:
//   1. public pages load logged out; coach pages and APIs refuse a visitor
//   2. the coach app: every main page loads with no crash
//   3. the athlete app on a phone: home, a session, help, settings, community
//   4. the athlete flow: a coach-set session reaches the athlete's link, a set
//      logged through the link is saved, the RPE saves, and a wrong link 404s
//
// Exit code 0 = all passed, 1 = something failed (listed at the end).

import { createRequire } from "module";
import puppeteer, { KnownDevices } from "puppeteer-core";

const require = createRequire(import.meta.url);
require("dotenv").config({ path: process.env.ENV_FILE || ".env.local", quiet: true });
const { createClient } = require("@supabase/supabase-js");

const BASE = (process.argv[2] || process.env.SMOKE_BASE || "http://localhost:3000").replace(/\/$/, "");
const CHROME = process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const failures = [];
let passed = 0;
function check(name, ok, detail = "") {
  if (ok) { passed++; console.log(`  ✓ ${name}`); }
  else { failures.push(`${name}${detail ? ` - ${detail}` : ""}`); console.log(`  ✗ ${name}${detail ? ` - ${detail}` : ""}`); }
}

async function demoAthlete() {
  const email = process.env.DEMO_COACH_EMAIL;
  if (!email) throw new Error("DEMO_COACH_EMAIL isn't set in .env.local");
  const { data: coach } = await admin.from("coaches").select("organisation_id").eq("email", email).maybeSingle();
  if (!coach) throw new Error(`No coach found for ${email}`);
  const { data: athletes } = await admin
    .from("athletes").select("id, name, share_token")
    .eq("organisation_id", coach.organisation_id).eq("archived", false).order("name");
  const a = athletes?.find((x) => x.name === "Ava Thompson") ?? athletes?.[0];
  if (!a) throw new Error("The demo account has no athletes");
  return { orgId: coach.organisation_id, ...a };
}

// Opens a URL in a fresh tab (cookies are shared across the browser), waits
// for it to settle, and reports crashes, error screens and sideways scroll.
// Pages that redirect themselves while loading are retried once.
async function visit(browser, url, viewport, lookFor = null) {
  for (let attempt = 1; attempt <= 2; attempt++) {
    const page = await browser.newPage();
    const errs = [];
    page.on("pageerror", (e) => errs.push(e.message));
    try {
      if (viewport === "phone") await page.emulate(KnownDevices["iPhone SE"]);
      else await page.setViewport(viewport);
      await page.goto(url, { waitUntil: "networkidle2", timeout: 45000 });
      await sleep(1500);
      const info = await page.evaluate((lookFor) => ({
        crashed: /Something went wrong|Application error/i.test(document.body.innerText),
        overflow: document.documentElement.scrollWidth > window.innerWidth + 1,
        found: lookFor ? document.body.innerText.includes(lookFor) : null,
      }), lookFor);
      const problem = errs[0] || (info.crashed ? "error page shown" : info.overflow && viewport === "phone" ? "page scrolls sideways" : "");
      return { ok: !problem, problem, url: page.url(), found: info.found };
    } catch (e) {
      if (attempt === 2) return { ok: false, problem: e.message, url, found: lookFor ? false : null };
    } finally {
      await page.close().catch(() => {});
    }
  }
}

async function main() {
  console.log(`Smoke test against ${BASE}\n`);
  const athlete = await demoAthlete();
  const today = new Date().toISOString().slice(0, 10);
  let sessionId = null;
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: "new" });

  try {
    // ── 1. Logged out ───────────────────────────────────────────────────
    console.log("Logged out");
    for (const path of ["/login", "/terms", "/privacy", "/data-processing", "/start"]) {
      const res = await fetch(`${BASE}${path}`, { redirect: "manual" });
      check(`${path} loads`, res.status === 200, `status ${res.status}`);
    }
    const dash = await fetch(`${BASE}/dashboard`, { redirect: "manual" });
    check("/dashboard sends a visitor to log in", [302, 307, 308].includes(dash.status) && (dash.headers.get("location") || "").includes("/login"));
    const api = await fetch(`${BASE}/api/support-request`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
    check("coach APIs refuse a visitor with a JSON 401", api.status === 401 && (api.headers.get("content-type") || "").includes("json"));
    const bad = await fetch(`${BASE}/api/athlete-link/sessions?token=00000000-0000-0000-0000-000000000000`);
    check("a wrong athlete link is refused", bad.status === 404);

    // ── 2. Coach app ────────────────────────────────────────────────────
    console.log("\nCoach app (demo account)");
    const coach = await browser.newPage();
    await coach.setViewport({ width: 1280, height: 900 });
    await coach.goto(`${BASE}/demo`, { waitUntil: "networkidle2" });
    await sleep(1000);
    check("demo log-in works", !coach.url().includes("/login"), coach.url());
    const coachPages = ["/dashboard", "/athletes", `/athletes/${athlete.id}`, `/athletes/${athlete.id}/profile`, "/programmes", "/templates", "/testing", "/reporting", "/community", "/live", "/library", "/settings", "/help"];
    for (const path of coachPages) {
      const r = await visit(browser, `${BASE}${path}`, { width: 1280, height: 900 });
      check(`${path} loads`, r.ok && !r.url.includes("/login"), r.problem || (r.url.includes("/login") ? "sent to log in" : ""));
    }
    await coach.close();

    // ── 4a. Coach sets a session (service role, like the session builder) ──
    console.log("\nAthlete flow");
    const { data: session, error: sErr } = await admin.from("sessions")
      .insert({ athlete_id: athlete.id, name: "ZZ Smoke Test", date: today, type: "strength", session_source: "programme" })
      .select("id").single();
    if (sErr) throw new Error(`Couldn't create the test session: ${sErr.message}`);
    sessionId = session.id;
    const { data: ex, error: eErr } = await admin.from("session_exercises")
      .insert({ session_id: sessionId, name: "ZZ Smoke Test Lift", sets: "2", reps: "5", sort_order: 0, log: [] })
      .select("id").single();
    if (eErr) throw new Error(`Couldn't add the test exercise: ${eErr.message}`);

    const listRes = await fetch(`${BASE}/api/athlete-link/sessions?token=${athlete.share_token}`, { cache: "no-store" });
    const list = await listRes.json();
    check("the session reaches the athlete's link", (list.sessions ?? []).some((s) => s.id === sessionId));

    // ── 3. Athlete app on a phone ───────────────────────────────────────
    for (const path of ["", `/sessions/${sessionId}`, "/help", "/settings", "/community", "/reports", "/goals"]) {
      const r = await visit(browser, `${BASE}/a/${athlete.share_token}${path}`, "phone", path === `/sessions/${sessionId}` ? "ZZ Smoke Test Lift" : null);
      check(`athlete ${path || "home"} loads on a phone`, r.ok, r.problem);
      if (r.found !== null) check("the athlete sees the exercise", r.found);
    }

    // ── 4b. Athlete logs through the link ───────────────────────────────
    const log = [{ weight: "20", reps: "5", done: true }, { weight: "", reps: "", done: false }];
    const logRes = await fetch(`${BASE}/api/athlete-link/log`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: athlete.share_token, sessionId, exerciseId: ex.id, log }),
    });
    check("logging a set through the link succeeds", logRes.ok, `status ${logRes.status}`);
    const { data: saved } = await admin.from("session_exercises").select("log").eq("id", ex.id).single();
    check("the logged set is saved", saved?.log?.[0]?.done === true && saved.log[0].weight === "20");

    const forged = await fetch(`${BASE}/api/athlete-link/log`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: "00000000-0000-0000-0000-000000000000", sessionId, exerciseId: ex.id, log }),
    });
    check("logging with a wrong link is refused", forged.status === 404);

    const rpeRes = await fetch(`${BASE}/api/athlete-link/rpe`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: athlete.share_token, sessionId, rpe: 7 }),
    });
    const { data: rated } = await admin.from("sessions").select("rpe").eq("id", sessionId).single();
    check("session RPE saves", rpeRes.ok && rated?.rpe === 7, `status ${rpeRes.status}`);
  } finally {
    await browser.close();
    if (sessionId) {
      await admin.from("personal_bests").delete().eq("athlete_id", athlete.id).ilike("exercise_name", "ZZ Smoke Test%");
      await admin.from("sessions").delete().eq("id", sessionId);
      const { data: left } = await admin.from("sessions").select("id").eq("id", sessionId);
      console.log(left?.length ? "\n! The test session couldn't be deleted - remove 'ZZ Smoke Test' from the demo athlete." : "\nCleaned up the test session.");
    }
  }

  console.log(`\n${passed} passed, ${failures.length} failed`);
  if (failures.length) {
    console.log("\nFailed:\n" + failures.map((f) => `  - ${f}`).join("\n"));
    process.exit(1);
  }
}

main().catch((e) => {
  console.error(`\nSmoke test couldn't run: ${e.message}`);
  process.exit(1);
});
