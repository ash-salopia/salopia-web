import { createServiceRoleClient } from "@/lib/supabase-service";

// Keeps the public demo (/demo, DEMO_COACH_EMAIL's organisation) looking
// live every day, run from the morning cron (lib/daily-jobs.ts):
//
// 1. Logs every demo athlete's unlogged past sessions (after the last one
//    they logged) - same rules as scripts/seed-demo-log-past.js: weights
//    continue from the athlete's own last weight (+2.5kg now and then, or
//    their %1RM), RPE 6-8, a weight PB whenever a lift beats their best,
//    ~1 in 12 left as missed; cardio / hybrid / power repeat the last
//    logged session of the same name.
// 2. Keeps HORIZON_DAYS of sessions booked ahead for every athlete by
//    repeating their own latest 4-week block, so Live Group always has
//    today's and tomorrow's sessions.
// 3. Keeps community content within the last week: chat, messages,
//    announcements, weekly reflections and challenge results move forward
//    in whole weeks when the newest is over 7 days old; competitions more
//    than a week past move forward in 8-week steps (their comments and
//    reactions with them); PB comments / reactions move onto recent PBs;
//    check-ins continue daily; a passed Gym Screen countdown rolls on.
//
// Deterministic and safe to run more than once a day. Only ever touches
// the demo organisation. Demo 2 (screenshots) is left alone on purpose.

type SB = ReturnType<typeof createServiceRoleClient>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;

export const HORIZON_DAYS = 56;
const BLOCK_DAYS = 28;
const FRESH_DAYS = 7;
const DAY = 864e5;

const todayISO = () => new Date().toLocaleDateString("en-CA", { timeZone: "Europe/London" });
function addDaysISO(iso: string, n: number): string {
  const d = new Date(iso + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
const daysBetween = (a: string, b: string) => Math.round((Date.parse(b + "T12:00:00Z") - Date.parse(a + "T12:00:00Z")) / DAY);
const roundToPlate = (kg: number) => Math.round(kg / 2.5) * 2.5;
function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return Math.abs(h);
}
const firstNum = (s: unknown): number | null => {
  const m = String(s ?? "").match(/\d+(\.\d+)?/);
  return m ? parseFloat(m[0]) : null;
};
const e1rm = (w: number, r: number) => (r <= 1 ? w : (100 * w) / (101.3 - 2.67123 * r));
const isLogged = (s: Row) => (s.session_exercises ?? []).some((e: Row) => (e.log ?? []).some((l: Row) => l.done)) || s.rpe != null;

/** How many whole weeks to move a set forward so its newest lands in the last week. */
export function weeksToShift(newestMs: number, nowMs: number): number {
  const age = nowMs - newestMs;
  if (age <= FRESH_DAYS * DAY) return 0;
  return Math.floor(age / (7 * DAY));
}

// ── 1. Log the past ──────────────────────────────────────────────────────────

async function logPast(sb: SB, athleteId: string, today: string): Promise<{ logged: number; missed: number; pbs: number }> {
  const { data: sessions, error } = await sb
    .from("sessions")
    .select("id, date, type, name, rpe, cardio_config, hyrox_config, session_exercises(id, name, sets, reps, time, target_load, is_bodyweight, completion_only, use_percent_1rm, set_percents, track_velocity, target_velocity, log, sort_order)")
    .eq("athlete_id", athleteId)
    .lt("date", today)
    .order("date");
  if (error) throw error;
  const { data: fixed } = await sb.from("athlete_one_rms").select("exercise_name, one_rm_kg").eq("athlete_id", athleteId);
  const fixedRm = new Map((fixed ?? []).map((r: Row) => [String(r.exercise_name).toLowerCase(), Number(r.one_rm_kg)]));

  const lastWeight = new Map<string, number>();
  const best = new Map<string, number>();
  const bestE1 = new Map<string, number>();
  const all = (sessions ?? []) as Row[];
  // Only the stale tail after the last logged session (per type) - earlier
  // gaps are the original seed's deliberate misses.
  const lastLogged = new Map<string, string>();
  for (const x of all) if (isLogged(x) && x.date > (lastLogged.get(x.type) ?? "")) lastLogged.set(x.type, x.date);
  const loggedOf = (type: string) => all.filter((x) => x.type === type && isLogged(x));

  let logged = 0, missed = 0, pbs = 0;
  for (const s of all) {
    const exs = [...(s.session_exercises ?? [])].sort((a: Row, b: Row) => a.sort_order - b.sort_order);
    if (isLogged(s)) {
      for (const e of exs) {
        const key = String(e.name).toLowerCase();
        for (const l of e.log ?? []) {
          const w = parseFloat(l.weight);
          if (!l.done || !(w > 0)) continue;
          lastWeight.set(key, w);
          if (w > (best.get(key) ?? 0)) best.set(key, w);
          bestE1.set(key, Math.max(bestE1.get(key) ?? 0, e1rm(w, firstNum(l.reps) ?? firstNum(e.reps) ?? 1)));
        }
      }
      continue;
    }
    if (s.date <= (lastLogged.get(s.type) ?? "")) continue;

    if (s.type !== "strength") {
      if (!["cardio", "hyrox", "power_speed"].includes(s.type)) continue;
      const prev = loggedOf(s.type).filter((x) => x.date < s.date);
      const src = [...prev].reverse().find((x) => x.name === s.name) ?? prev[prev.length - 1];
      if (!src) continue;
      if (hash(s.id) % 12 === 0) { missed++; continue; }
      const patch: Row = { rpe: src.rpe ?? 6 + (hash(s.id + "rpe") % 3), rpe_logged_at: `${s.date}T18:30:00Z` };
      if (s.type === "cardio" && src.name === s.name && src.cardio_config) patch.cardio_config = src.cardio_config;
      if (s.type === "hyrox" && src.name === s.name && src.hyrox_config) patch.hyrox_config = src.hyrox_config;
      await sb.from("sessions").update(patch).eq("id", s.id);
      if (s.type === "power_speed") {
        for (const e of exs) {
          const from = [...prev].reverse().flatMap((x) => x.session_exercises ?? []).find((x: Row) => x.name === e.name && (x.log ?? []).some((l: Row) => l.done));
          if (from) await sb.from("session_exercises").update({ log: from.log }).eq("id", e.id);
        }
      }
      s.rpe = patch.rpe; // counts as logged for later sessions this run
      logged++;
      continue;
    }

    if (!exs.length) continue;
    if (hash(s.id) % 12 === 0) { missed++; continue; }
    const sessionPbs: { exercise_name: string; weight_kg: number; reps: number | null }[] = [];
    const updates = exs.map((e: Row) => {
      const key = String(e.name).toLowerCase();
      const sets = e.sets > 0 ? e.sets : (e.log ?? []).length || 3;
      const repsList = String(e.reps ?? "").includes(",") ? String(e.reps).split(",").map((x) => x.trim()) : null;
      const repsFor = (i: number) => String(firstNum(repsList ? repsList[Math.min(i, repsList.length - 1)] : e.reps) ?? "");
      const timed = !e.reps && e.time;
      let weightFor: (i: number) => string = () => "";
      if (!e.is_bodyweight && !e.completion_only && !timed) {
        const rm = fixedRm.get(key) ?? (bestE1.get(key) ? bestE1.get(key)! * 0.97 : null);
        const pct = e.use_percent_1rm && (e.set_percents ?? []).length ? e.set_percents : null;
        if (pct && rm) {
          weightFor = (i) => String(Math.max(5, roundToPlate((rm * (parseFloat(pct[Math.min(i, pct.length - 1)]) || 70)) / 100)));
        } else {
          const prevW = lastWeight.get(key) ?? firstNum(e.target_load);
          if (prevW) {
            const w = Math.max(5, roundToPlate(prevW + (hash(s.id + key) % 8 === 0 ? 2.5 : 0)));
            weightFor = () => String(w);
          }
        }
      }
      const log = Array.from({ length: sets }, (_, i) => {
        const row: Row = { weight: weightFor(i), reps: timed ? "" : repsFor(i), time: timed ? String(e.time).replace(/[^0-9]/g, "") : "", done: true };
        if (e.track_velocity) row.velocity = String((Number(e.target_velocity) || 0.75) + ((hash(s.id + key + i) % 7) - 3) / 100);
        return row;
      });
      for (const l of log) {
        const w = parseFloat(l.weight);
        if (!(w > 0)) continue;
        lastWeight.set(key, w);
        if (w > (best.get(key) ?? 0)) {
          if (best.has(key)) sessionPbs.push({ exercise_name: e.name, weight_kg: w, reps: parseInt(l.reps, 10) || null });
          best.set(key, w);
        }
        bestE1.set(key, Math.max(bestE1.get(key) ?? 0, e1rm(w, parseInt(l.reps, 10) || 1)));
      }
      return { id: e.id, log };
    });
    for (const u of updates) await sb.from("session_exercises").update({ log: u.log }).eq("id", u.id);
    await sb.from("sessions").update({ rpe: 6 + (hash(s.id + "rpe") % 3), rpe_logged_at: `${s.date}T18:30:00Z` }).eq("id", s.id);
    s.rpe = 7;
    const top = new Map<string, (typeof sessionPbs)[number]>();
    for (const p of sessionPbs) if (!top.has(p.exercise_name) || p.weight_kg > top.get(p.exercise_name)!.weight_kg) top.set(p.exercise_name, p);
    for (const p of top.values()) {
      const { error: pErr } = await sb.from("personal_bests").insert({ athlete_id: athleteId, session_id: s.id, date: s.date, pb_type: "weight", ...p });
      if (!pErr) pbs++;
    }
    logged++;
  }
  return { logged, missed, pbs };
}

// ── 2. Book ahead ────────────────────────────────────────────────────────────

const OMIT_SESSION = new Set(["id", "created_at", "updated_at", "session_exercises", "source_session_id", "rpe", "rpe_logged_at",
  "athlete_notes", "athlete_notes_acknowledged", "athlete_notes_reaction", "athlete_notes_reaction_by", "athlete_notes_reacted_at"]);
const OMIT_EXERCISE = new Set(["id", "session_id", "created_at"]);

// A copy of a session's plan with every result cleared.
function blankConfig(cfg: Row | null): Row | null {
  if (!cfg || typeof cfg !== "object") return cfg;
  const out: Row = { ...cfg };
  if ("metrics" in out) out.metrics = Array.isArray(out.metrics) ? [] : {};
  if (Array.isArray(out.blocks)) out.blocks = out.blocks.map((b: Row) => ({ ...b, ...(b && "metrics" in b ? { metrics: {} } : {}) }));
  return out;
}

async function bookAhead(sb: SB, athleteId: string, today: string): Promise<number> {
  const horizon = addDaysISO(today, HORIZON_DAYS);
  const { data: lastRow } = await sb.from("sessions").select("date").eq("athlete_id", athleteId).order("date", { ascending: false }).limit(1).maybeSingle();
  if (!lastRow) return 0;
  let last = lastRow.date as string;
  if (last >= horizon) return 0;

  const { data: block } = await sb.from("sessions").select("*, session_exercises(*)").eq("athlete_id", athleteId).gt("date", addDaysISO(last, -BLOCK_DAYS)).lte("date", last).order("date");
  if (!block?.length) return 0;

  // Repeat the last 4 weeks, 4 weeks at a time, until the horizon is
  // covered. Every copy lands after the current last session (a block
  // session is within 4 weeks of it), so nothing is ever doubled up.
  const lastDate = last;
  let made = 0;
  for (let shift = BLOCK_DAYS; last < horizon && shift <= BLOCK_DAYS * 6; shift += BLOCK_DAYS) {
    for (const src of block as Row[]) {
      const row: Row = {};
      for (const [k, v] of Object.entries(src)) if (!OMIT_SESSION.has(k)) row[k] = v;
      row.date = addDaysISO(src.date, shift);
      row.athlete_notes = "";
      row.athlete_notes_acknowledged = true;
      if (row.cardio_config) row.cardio_config = blankConfig(row.cardio_config);
      if (row.hyrox_config) row.hyrox_config = blankConfig(row.hyrox_config);
      const { data: created, error } = await sb.from("sessions").insert(row).select("id").single();
      if (error || !created) { console.error("[demo-refresh] book ahead", error?.message); continue; }
      const exRows = (src.session_exercises ?? []).map((e: Row) => {
        const ex: Row = {};
        for (const [k, v] of Object.entries(e)) if (!OMIT_EXERCISE.has(k)) ex[k] = v;
        ex.session_id = created.id;
        ex.log = (e.log ?? []).map(() => ({ done: false, reps: "", time: "", weight: "" }));
        ex.athlete_exercise_notes = "";
        ex.swapped_from = null;
        ex.opted_out = false;
        return ex;
      });
      if (exRows.length) await sb.from("session_exercises").insert(exRows);
      made++;
    }
    last = addDaysISO(lastDate, shift);
  }
  return made;
}

// ── 3. Keep the community current ────────────────────────────────────────────

/** Move a set of rows forward in whole weeks so the newest is within the last week. */
async function freshenTimestamps(sb: SB, table: string, col: string, rows: Row[]): Promise<number> {
  if (!rows.length) return 0;
  const newest = Math.max(...rows.map((r) => Date.parse(r[col])));
  const weeks = weeksToShift(newest, Date.now());
  if (!weeks) return 0;
  const ms = weeks * 7 * DAY;
  // Newest first, so a unique (owner, time/week) column never collides mid-move.
  for (const r of [...rows].sort((a, b) => Date.parse(b[col]) - Date.parse(a[col]))) {
    await sb.from(table).update({ [col]: new Date(Date.parse(r[col]) + ms).toISOString() }).eq("id", r.id);
  }
  return rows.length;
}

async function freshenCommunity(sb: SB, orgId: string, athleteIds: string[], today: string): Promise<Row> {
  const out: Row = {};
  const { data: groups } = await sb.from("groups").select("id").eq("organisation_id", orgId);
  const gids = (groups ?? []).map((g) => g.id);

  if (gids.length) {
    const { data } = await sb.from("group_messages").select("id, created_at").in("group_id", gids);
    out.chat = await freshenTimestamps(sb, "group_messages", "created_at", data ?? []);
  }
  for (const [table, col] of [["direct_messages", "created_at"], ["announcements", "created_at"], ["challenge_results", "logged_at"]] as const) {
    const { data } = await sb.from(table).select(`id, ${col}`).eq("organisation_id", orgId);
    out[table] = await freshenTimestamps(sb, table, col, (data ?? []) as Row[]);
  }

  // Weekly reflections: week_start and created_at move together, in weeks.
  const { data: refl } = await sb.from("weekly_reflections").select("id, week_start, created_at").eq("organisation_id", orgId);
  if (refl?.length) {
    const newestWeek = refl.map((r) => r.week_start as string).sort().pop()!;
    const lastWeek = addDaysISO(today, -7);
    const weeks = newestWeek < lastWeek ? Math.floor(daysBetween(newestWeek, lastWeek) / 7) : 0;
    if (weeks > 0) {
      for (const r of [...refl].sort((a, b) => (a.week_start < b.week_start ? 1 : -1))) {
        await sb.from("weekly_reflections").update({
          week_start: addDaysISO(r.week_start, weeks * 7),
          created_at: new Date(Math.min(Date.now() - 3600e3, Date.parse(r.created_at) + weeks * 7 * DAY)).toISOString(),
        }).eq("id", r.id);
      }
      out.reflections = refl.length;
    }
  }

  // Competitions more than a week past: forward in 8-week steps; their
  // comments / reactions move by the same amount (never into the future).
  const { data: comps } = await sb.from("competitions").select("id, competition_date").eq("organisation_id", orgId);
  let movedComps = 0;
  for (const c of comps ?? []) {
    let date = c.competition_date as string;
    let days = 0;
    while (date < addDaysISO(today, -FRESH_DAYS)) { date = addDaysISO(date, 56); days += 56; }
    if (!days) continue;
    await sb.from("competitions").update({ competition_date: date }).eq("id", c.id);
    for (const t of ["competition_comments", "competition_reactions"]) {
      const { data: rows } = await sb.from(t).select("id, created_at").eq("competition_id", c.id);
      for (const r of rows ?? []) {
        const at = Math.min(Date.now() - 3600e3 * (1 + (hash(r.id) % 30)), Date.parse(r.created_at) + days * DAY);
        await sb.from(t).update({ created_at: new Date(at).toISOString() }).eq("id", r.id);
      }
    }
    movedComps++;
  }
  out.competitions = movedComps;

  // PB comments / reactions onto the latest PBs when they've gone stale.
  if (athleteIds.length) {
    const { data: recentPbs } = await sb.from("personal_bests").select("id, created_at, date").in("athlete_id", athleteIds).eq("pb_type", "weight").order("date", { ascending: false }).limit(8);
    const targets = (recentPbs ?? []) as Row[];
    if (targets.length) {
      const targetIds = targets.map((p) => p.id);
      for (const t of ["pb_reactions", "pb_comments"] as const) {
        const { data: allPbIds } = await sb.from("personal_bests").select("id").in("athlete_id", athleteIds);
        const ids = (allPbIds ?? []).map((p) => p.id);
        const rows: Row[] = [];
        for (let i = 0; i < ids.length; i += 300) {
          const { data } = await sb.from(t).select("*").in("pb_id", ids.slice(i, i + 300));
          rows.push(...(data ?? []));
        }
        if (!rows.length) continue;
        const newest = Math.max(...rows.map((r) => Date.parse(r.created_at)));
        if (Date.now() - newest <= FRESH_DAYS * DAY && rows.some((r) => targetIds.includes(r.pb_id))) continue;
        const seen = new Set<string>();
        let i = 0;
        for (const r of rows.sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))) {
          const pb = targets[i++ % targets.length];
          const who = `${pb.id}|${r.reactor_id ?? r.author_id}|${r.emoji ?? r.body}`;
          if (seen.has(who)) { await sb.from(t).delete().eq("id", r.id); continue; }
          seen.add(who);
          const at = Math.min(Date.now() - 3600e3 * (1 + (hash(r.id) % 20)), Date.parse(pb.created_at ?? pb.date) + 3600e3 * (2 + (hash(r.id) % 30)));
          const { error } = await sb.from(t).update({ pb_id: pb.id, created_at: new Date(at).toISOString() }).eq("id", r.id);
          if (error) await sb.from(t).delete().eq("id", r.id);
        }
        out[t] = rows.length;
      }
    }
  }

  // Check-ins: carry on daily for anyone who checked in during the last fortnight.
  let checkins = 0;
  if (athleteIds.length) {
    const { data: recent } = await sb.from("checkins").select("*").in("athlete_id", athleteIds).gte("date", addDaysISO(today, -14)).order("date", { ascending: false });
    const latest = new Map<string, Row>();
    for (const c of recent ?? []) if (!latest.has(c.athlete_id)) latest.set(c.athlete_id, c);
    for (const [athleteId, c] of latest) {
      for (let d = addDaysISO(c.date, 1); d <= today; d = addDaysISO(d, 1)) {
        const { id: _id, created_at: _c, ...rest } = c;
        const wobble = (k: string) => (rest[k] == null ? rest[k] : Math.max(1, Math.min(5, Number(rest[k]) + ((hash(athleteId + d + k) % 3) - 1))));
        const row = { ...rest, date: d, energy: wobble("energy"), sleep: wobble("sleep"), soreness: wobble("soreness"), created_at: `${d}T07:${String(10 + (hash(athleteId + d) % 40)).padStart(2, "0")}:00Z` };
        const { error } = await sb.from("checkins").insert(row);
        if (!error) checkins++;
      }
    }
  }
  out.checkins = checkins;

  // A Gym Screen countdown that has passed rolls on four weeks at a time.
  const { data: countdowns } = await sb.from("gym_screen_slides").select("id, event_at").eq("organisation_id", orgId).eq("kind", "countdown");
  for (const c of countdowns ?? []) {
    if (!c.event_at) continue;
    let at = Date.parse(c.event_at);
    if (at > Date.now() - DAY) continue;
    while (at <= Date.now()) at += 28 * DAY;
    await sb.from("gym_screen_slides").update({ event_at: new Date(at).toISOString() }).eq("id", c.id);
  }
  return out;
}

// ── Run ──────────────────────────────────────────────────────────────────────

export async function refreshDemoAccount(): Promise<Row> {
  const email = process.env.DEMO_COACH_EMAIL;
  if (!email) return { skipped: "DEMO_COACH_EMAIL not set" };
  const sb = createServiceRoleClient();
  const { data: coach } = await sb.from("coaches").select("organisation_id").eq("email", email).maybeSingle();
  if (!coach) return { skipped: "demo coach not found" };
  const orgId = coach.organisation_id as string;
  const today = todayISO();

  const { data: athletes } = await sb.from("athletes").select("id, name").eq("organisation_id", orgId).eq("archived", false);
  const real = (athletes ?? []).filter((a) => !/^test\b/i.test(a.name as string));
  const out: Row = { logged: 0, missed: 0, pbs: 0, booked: 0 };
  for (const a of real) {
    try {
      const r = await logPast(sb, a.id as string, today);
      out.logged += r.logged; out.missed += r.missed; out.pbs += r.pbs;
      out.booked += await bookAhead(sb, a.id as string, today);
    } catch (e) {
      console.error(`[demo-refresh] ${a.name} failed`, e);
    }
  }
  try {
    out.community = await freshenCommunity(sb, orgId, real.map((a) => a.id as string), today);
  } catch (e) {
    console.error("[demo-refresh] community failed", e);
  }
  return out;
}
