// Gym Screen (0149): a TV display that loops community content and the
// coach's own notices / countdowns. Pure and dependency-free - used by
// the public screen API, the TV page and the coach's settings.

import type { IconName } from "@/components/ui/Icon";
import { ageInYears } from "@/lib/leaderboards";

export type ScreenSection = "leaderboards" | "pbs" | "challenge" | "competitions" | "countdowns" | "notices" | "announcements";

export const SECTION_LABEL: Record<ScreenSection, string> = {
  leaderboards: "Leaderboards",
  pbs: "PB wall",
  challenge: "Current challenge",
  competitions: "Upcoming competitions",
  countdowns: "Countdowns",
  notices: "Notices",
  announcements: "Pinned announcements",
};

export interface GymScreenSettings {
  /** Sections in loop order; anything missing is off. */
  sections: ScreenSection[];
  secondsPerSlide: number;
  /** Only this community group's athletes (null = everyone). */
  groupId: string | null;
  pbDays: number;
  firstNamesOnly: boolean;
  /** "Show now": the Live Group view is on until this time even before anyone logs (null = automatic). */
  sessionUntil: string | null;
  /** "Hide this session": these of today's sessions stay off the TV (a later session still shows). */
  sessionHide: { date: string; ids: string[] } | null;
  /** Whose sessions: the Live Group, or the athletes this screen shows. */
  sessionWho: "live" | "screen";
  /** With "live": an athlete group (as Live Group's Group mode), or null for the starred athletes. */
  sessionLiveGroup: string | null;
}

export const ALL_SECTIONS: ScreenSection[] = ["countdowns", "leaderboards", "pbs", "challenge", "notices", "competitions", "announcements"];

export const DEFAULT_SCREEN_SETTINGS: GymScreenSettings = {
  sections: [...ALL_SECTIONS],
  secondsPerSlide: 12,
  groupId: null,
  pbDays: 7,
  firstNamesOnly: true,
  sessionUntil: null,
  sessionHide: null,
  sessionWho: "live",
  sessionLiveGroup: null,
};

/** A Live Group session counts as running until this long after the last set logged. */
export const SESSION_IDLE_MINUTES = 15;

export function mergeScreenSettings(stored: unknown): GymScreenSettings {
  const s = (stored && typeof stored === "object" ? stored : {}) as Partial<GymScreenSettings>;
  const sections = Array.isArray(s.sections) ? s.sections.filter((x): x is ScreenSection => ALL_SECTIONS.includes(x as ScreenSection)) : DEFAULT_SCREEN_SETTINGS.sections;
  const secs = Number(s.secondsPerSlide);
  const days = Number(s.pbDays);
  return {
    sections,
    secondsPerSlide: secs >= 5 && secs <= 120 ? secs : DEFAULT_SCREEN_SETTINGS.secondsPerSlide,
    groupId: typeof s.groupId === "string" && s.groupId ? s.groupId : null,
    pbDays: days >= 1 && days <= 90 ? days : DEFAULT_SCREEN_SETTINGS.pbDays,
    firstNamesOnly: s.firstNamesOnly !== false,
    sessionUntil: typeof s.sessionUntil === "string" && !Number.isNaN(Date.parse(s.sessionUntil)) ? s.sessionUntil : null,
    sessionHide: s.sessionHide && typeof s.sessionHide === "object" && typeof s.sessionHide.date === "string" && Array.isArray(s.sessionHide.ids)
      ? { date: s.sessionHide.date, ids: s.sessionHide.ids.filter((x): x is string => typeof x === "string") }
      : null,
    sessionWho: s.sessionWho === "screen" ? "screen" : "live",
    sessionLiveGroup: typeof s.sessionLiveGroup === "string" && s.sessionLiveGroup.trim() ? s.sessionLiveGroup.trim() : null,
  };
}

// ── The coach's own slides ────────────────────────────────────────────────────

export interface ScreenNotice {
  id: string;
  kind: "notice" | "countdown";
  title: string;
  body: string;
  icon: string | null;
  event_at: string | null;
  show_from: string | null;
  show_until: string | null;
  active: boolean;
  sort_order: number;
}

export const NOTICE_ICONS: IconName[] = ["utensils", "droplet", "moon", "flame", "check-circle", "calendar", "megaphone", "heart", "lightbulb", "trending-up", "users", "clock"];

/** Ready-made notices a coach can add in one tap and edit. */
export const NOTICE_TEMPLATES: { title: string; body: string; icon: IconName }[] = [
  { icon: "utensils", title: "Refuel within 45 minutes", body: "Protein and carbs after training - a shake and a banana, or a proper meal. Recovery starts now." },
  { icon: "utensils", title: "Fuel before you train", body: "A carb-based snack 1-2 hours before: toast, oats, fruit or a bagel. Don't train on empty." },
  { icon: "droplet", title: "Hydration check", body: "Sip 500ml in the hour before training and keep a bottle with you. Pale straw colour is the goal." },
  { icon: "moon", title: "Sleep is your best recovery", body: "8-10 hours for young athletes, 7-9 for adults. Screens off 30 minutes before bed." },
  { icon: "flame", title: "Warm up properly", body: "Every session starts with the full warm-up. It's part of the programme, not optional." },
  { icon: "check-circle", title: "Log your session", body: "Tick off your sets and add your session RPE in the app before you leave." },
  { icon: "calendar", title: "Workshop coming up", body: "Add the day, time and where it is." },
];

/** Notices showing today, in the coach's order. */
export function noticesShowing(notices: ScreenNotice[], today: string): ScreenNotice[] {
  return notices
    .filter((n) => n.kind === "notice" && n.active && (!n.show_from || n.show_from <= today) && (!n.show_until || n.show_until >= today))
    .sort((a, b) => a.sort_order - b.sort_order);
}

/** Countdowns still to come (kept for the rest of the event day). */
export function countdownsShowing(notices: ScreenNotice[], now: Date): ScreenNotice[] {
  const dayAgo = now.getTime() - 24 * 3600e3;
  return notices
    .filter((n) => n.kind === "countdown" && n.active && n.event_at && new Date(n.event_at).getTime() > dayAgo)
    .sort((a, b) => (a.event_at! < b.event_at! ? -1 : 1));
}

export function countdownParts(target: string, now: Date): { days: number; hours: number; minutes: number; seconds: number; done: boolean } {
  const ms = new Date(target).getTime() - now.getTime();
  if (ms <= 0) return { days: 0, hours: 0, minutes: 0, seconds: 0, done: true };
  const s = Math.floor(ms / 1000);
  return { days: Math.floor(s / 86400), hours: Math.floor((s % 86400) / 3600), minutes: Math.floor((s % 3600) / 60), seconds: s % 60, done: false };
}

// ── What the screen API sends ─────────────────────────────────────────────────

export interface ScreenBoardColumn { label: string; rows: { rank: number; name: string; value: string }[] }
export interface ScreenBoard { id: string; title: string; subtitle: string; squad?: string | null; columns: ScreenBoardColumn[] }
export interface ScreenPB { name: string; exercise: string; value: string; date: string }
export interface ScreenChallenge { name: string; unit: string; rows: { rank: number; name: string; value: string }[] }
export interface ScreenCompetition { name: string; title: string; date: string; location: string | null }
export interface ScreenAnnouncement { title: string; body: string }

export interface ScreenData {
  locked?: boolean;
  orgName: string;
  /** This TV's mode and name (0152). */
  mode?: DisplayMode;
  displayName?: string;
  branding: { displayName: string; logoUrl: string | null; primaryColor: string; showCredit: boolean };
  settings: GymScreenSettings;
  boards: ScreenBoard[];
  pbs: ScreenPB[];
  challenge: ScreenChallenge | null;
  competitions: ScreenCompetition[];
  announcements: ScreenAnnouncement[];
  notices: ScreenNotice[];
}

// ── The loop ──────────────────────────────────────────────────────────────────

export type ScreenSlide =
  | { kind: "board"; key: string; board: ScreenBoard }
  | { kind: "pbs"; key: string; pbs: ScreenPB[]; page: number; pages: number }
  | { kind: "challenge"; key: string; challenge: ScreenChallenge }
  | { kind: "competitions"; key: string; competitions: ScreenCompetition[] }
  | { kind: "countdown"; key: string; notice: ScreenNotice }
  | { kind: "notice"; key: string; notice: ScreenNotice }
  | { kind: "announcement"; key: string; announcement: ScreenAnnouncement }
  | { kind: "empty"; key: string };

export const PBS_PER_SLIDE = 9;
/** Leaderboard slides per loop - the rest come round on the next loops. */
export const BOARDS_PER_LOOP = 6;

/**
 * One loop of the screen. `loop` rotates which leaderboards show when
 * there are more than BOARDS_PER_LOOP, so every board gets its turn.
 */
export function buildScreenSlides(data: ScreenData, now: Date, loop = 0): ScreenSlide[] {
  const today = now.toISOString().slice(0, 10);
  const out: ScreenSlide[] = [];
  for (const section of data.settings.sections) {
    if (section === "leaderboards" && data.boards.length) {
      const n = data.boards.length;
      const take = Math.min(n, BOARDS_PER_LOOP);
      const start = (loop * BOARDS_PER_LOOP) % n;
      for (let i = 0; i < take; i++) {
        const board = data.boards[(start + i) % n];
        out.push({ kind: "board", key: `board:${board.id}`, board });
      }
    }
    if (section === "pbs" && data.pbs.length) {
      const pages = Math.min(3, Math.ceil(data.pbs.length / PBS_PER_SLIDE));
      for (let p = 0; p < pages; p++) {
        out.push({ kind: "pbs", key: `pbs:${p}`, pbs: data.pbs.slice(p * PBS_PER_SLIDE, (p + 1) * PBS_PER_SLIDE), page: p + 1, pages });
      }
    }
    if (section === "challenge" && data.challenge && data.challenge.rows.length) {
      out.push({ kind: "challenge", key: "challenge", challenge: data.challenge });
    }
    if (section === "competitions" && data.competitions.length) {
      out.push({ kind: "competitions", key: "competitions", competitions: data.competitions.slice(0, 6) });
    }
    if (section === "countdowns") {
      for (const n of countdownsShowing(data.notices, now)) out.push({ kind: "countdown", key: `countdown:${n.id}`, notice: n });
    }
    if (section === "notices") {
      for (const n of noticesShowing(data.notices, today)) out.push({ kind: "notice", key: `notice:${n.id}`, notice: n });
    }
    if (section === "announcements") {
      data.announcements.slice(0, 3).forEach((a, i) => out.push({ kind: "announcement", key: `announcement:${i}`, announcement: a }));
    }
  }
  return out.length ? out : [{ kind: "empty", key: "empty" }];
}

/** "Jake" when first names only, otherwise the athlete's own feed preference. */
export function screenName(fullName: string, firstNamesOnly: boolean, athleteFirstNameOnly: boolean): string {
  const parts = fullName.trim().split(/\s+/);
  if (firstNamesOnly || athleteFirstNameOnly || parts.length < 2) return parts[0] ?? fullName;
  return `${parts[0]} ${parts[parts.length - 1][0]}`;
}

// ── Session view: today's training progress ──────────────────────────────────

/** Today's date where the gyms are (UK). */
export function screenToday(now: Date): string {
  return now.toLocaleDateString("en-CA", { timeZone: "Europe/London" });
}

export interface SessionActivity { id: string; lastLoggedAt: string | null }

export interface SessionState {
  /** Automatic TVs show the Live Group view. */
  showAuto: boolean;
  /** Coach boards show progress (a hidden session still shows to coaches). */
  showCoach: boolean;
  status: "running" | "shown" | "hidden" | "off";
  lastLoggedAt: string | null;
  /** Today's sessions with a set logged in the last SESSION_IDLE_MINUTES. */
  recentIds: string[];
}

/**
 * Whether a Live Group session is running: a set logged in the last 15
 * minutes on one of today's sessions, or a coach pressed "Show now"
 * (sessionUntil). "Hide this session" keeps the sessions that were going
 * at the time off automatic TVs; a later session that day still shows.
 */
export function sessionState(settings: GymScreenSettings, activity: SessionActivity[], now: Date): SessionState {
  const cutoff = now.getTime() - SESSION_IDLE_MINUTES * 60e3;
  const times = activity.filter((a) => a.lastLoggedAt).map((a) => ({ id: a.id, t: Date.parse(a.lastLoggedAt!) }));
  const recent = times.filter((x) => x.t > cutoff).map((x) => x.id);
  const last = times.reduce<number | null>((m, x) => (m == null || x.t > m ? x.t : m), null);
  const forced = !!settings.sessionUntil && Date.parse(settings.sessionUntil) > now.getTime();
  const hidden = settings.sessionHide?.date === screenToday(now) ? new Set(settings.sessionHide.ids) : new Set<string>();
  const visible = recent.filter((id) => !hidden.has(id));
  const showAuto = forced || visible.length > 0;
  const showCoach = forced || recent.length > 0;
  return {
    showAuto,
    showCoach,
    status: forced && !visible.length ? "shown" : visible.length ? "running" : recent.length ? "hidden" : "off",
    lastLoggedAt: last == null ? null : new Date(last).toISOString(),
    recentIds: recent,
  };
}

export interface ScreenSessionExercise { label: string; done: number; total: number }
export interface ScreenSessionAthlete {
  name: string;
  sessionName: string;
  doneSets: number;
  totalSets: number;
  pct: number;
  status: "not_started" | "in_progress" | "done";
  /** The exercise they're on ("B1 Back Squat"), null when not started or finished. */
  current: string | null;
  exercises: ScreenSessionExercise[];
  rpe: number | null;
}
export interface ScreenSessionData {
  /** This TV's mode. */
  mode: DisplayMode;
  /** Show the session on this TV now (per its mode). */
  on: boolean;
  locked?: boolean;
  who: "live" | "screen";
  /** The athlete group when Live Group is in Group mode. */
  group: string | null;
  athletes: ScreenSessionAthlete[];
  /** PBs the session's athletes set today, for the Live Group view. */
  pbsToday: ScreenPB[];
}

export interface SessionExerciseRow {
  name: string;
  order: string | null;
  sort_order: number | null;
  log: { done?: boolean; weight?: string | null }[] | null;
  opted_out: boolean | null;
  use_percent_1rm: boolean | null;
}

/**
 * Progress through one session, counted the same way as the athlete app's
 * progress bar: a set counts once it's ticked, or once a weight is typed
 * (unless the weight was pre-filled from %1RM). Skipped exercises don't count.
 */
export function summariseSession(
  session: { name: string; rpe: number | null },
  rows: SessionExerciseRow[],
): Omit<ScreenSessionAthlete, "name"> {
  const exercises = rows
    .filter((e) => !e.opted_out)
    .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0))
    .map((e) => {
      const log = e.log ?? [];
      const done = log.filter((l) => l.done || (!e.use_percent_1rm && (l.weight ?? "").trim().length > 0)).length;
      return { label: [e.order, e.name].filter(Boolean).join(" "), done, total: log.length };
    })
    .filter((e) => e.total > 0);
  const totalSets = exercises.reduce((n, e) => n + e.total, 0);
  const doneSets = exercises.reduce((n, e) => n + e.done, 0);
  const pct = totalSets ? Math.round((doneSets / totalSets) * 100) : session.rpe != null ? 100 : 0;
  const finished = totalSets ? doneSets >= totalSets : session.rpe != null;
  const status = finished ? "done" : doneSets > 0 ? "in_progress" : "not_started";
  const current = status === "in_progress" ? exercises.find((e) => e.done < e.total)?.label ?? null : null;
  return { sessionName: session.name, doneSets, totalSets, pct, status, current, exercises, rpe: session.rpe };
}

/** Of an athlete's sessions today, the one to show: the first not yet finished, else the last. */
export function pickSessionToShow<T>(summaries: T[], isDone: (t: T) => boolean): T | null {
  if (!summaries.length) return null;
  return summaries.find((x) => !isDone(x)) ?? summaries[summaries.length - 1];
}

/** Athletes per page on the TV, and the grid for that many. */
export const SESSION_PER_PAGE = 20;
export function sessionGrid(count: number): { cols: number; size: "lg" | "md" | "sm" } {
  if (count <= 4) return { cols: 2, size: "lg" };
  if (count <= 9) return { cols: 3, size: "md" };
  return { cols: 4, size: "sm" };
}

// ── TVs (0152): each has its own link and mode ───────────────────────────────

export type DisplayMode = "auto" | "slides" | "coach";

export const DISPLAY_MODE_LABEL: Record<DisplayMode, string> = {
  auto: "Automatic",
  slides: "Leaderboards & slides only",
  coach: "Coach board",
};

export const DISPLAY_MODE_HINT: Record<DisplayMode, string> = {
  auto: "Its slides, switching to the Live Group view (everyone's progress and today's PBs) while a session is running. Use this if you have one TV.",
  slides: "Its slides all day and never switches - e.g. leaderboards on a second TV.",
  coach: "Everyone's session progress only, for the coaches. Says when no session is running.",
};

/** One squad's leaderboards on a TV. squad null = the whole club; boards null = the default boards. */
export interface LeaderboardPick { squad: string | null; boards: string[] | null }

export interface DisplayConfig {
  sections: ScreenSection[];
  /** PBs, challenge, competitions and announcements from this community group only (null = everyone). */
  groupId: string | null;
  leaderboards: LeaderboardPick[];
  /** Hide every under-18 from this TV, whatever their own settings (a public or mixed gym). */
  hideMinors: boolean;
}

export interface ScreenDisplay {
  id: string;
  name: string;
  token: string;
  mode: DisplayMode;
  config: DisplayConfig;
  sort_order: number;
}

export function mergeDisplayConfig(stored: unknown): DisplayConfig {
  const s = (stored && typeof stored === "object" ? stored : {}) as Partial<DisplayConfig>;
  const base = mergeScreenSettings(stored);
  const picks = Array.isArray(s.leaderboards)
    ? s.leaderboards
        .filter((p): p is LeaderboardPick => !!p && typeof p === "object")
        .map((p) => ({
          squad: typeof p.squad === "string" && p.squad.trim() ? p.squad.trim() : null,
          boards: Array.isArray(p.boards) ? p.boards.filter((b): b is string => typeof b === "string") : null,
        }))
    : [];
  return {
    sections: base.sections,
    groupId: base.groupId,
    leaderboards: picks.length ? picks : [{ squad: null, boards: null }],
    // TVs from before this setting keep showing under-18s (as they did); new TVs are created with it on.
    hideMinors: s.hideMinors === true,
  };
}

/**
 * Kept off a TV set to hide under-18s: anyone under 18 on `today`, and
 * anyone with no date of birth (they might be).
 */
export function hiddenAsMinor(dateOfBirth: string | null | undefined, today: string): boolean {
  const age = ageInYears(dateOfBirth ?? null, today);
  return age == null || age < 18;
}

export function asDisplayMode(m: unknown): DisplayMode {
  return m === "slides" || m === "coach" ? m : "auto";
}

// ── TV leaderboards: estimated 1RM lifts and testing ─────────────────────────

/** Board ids: "strength:<lift lowercased>:absolute|relative" (estimated 1RM) and "testing:<metric id>". */
export function strengthBoardId(lift: string, mode: "absolute" | "relative"): string {
  return `strength:${lift.trim().toLowerCase()}:${mode}`;
}

const COMPOUND = ["back squat", "front squat", "deadlift", "trap bar", "bench press", "overhead press", "military press", "power clean", "hang clean", "hip thrust"];
const NOT_COMPOUND = ["dumbbell", "db ", "split", "goblet", "jump", "romanian", "single", "kettlebell", "landmine", "incline", "close grip"];

/**
 * Tests that can be a TV leaderboard: a performance score, ranked on one
 * number. Movement screens (FMS, anything screening-only) and the DSI ratio
 * aren't "higher is better" results, so they stay off. Left/right tests
 * follow the leaderboard rule (only Side Plank / Grip, on the better side).
 */
export function tvBoardMetricAllowed(m: { name: string; screening_only?: boolean | null; is_bilateral?: boolean | null }): boolean {
  if (m.screening_only) return false;
  if (/^\s*(fms|dsi)\b/i.test(m.name)) return false;
  return !m.is_bilateral || /side\s*plank|grip/i.test(m.name);
}

/** Key compound barbell lifts get an estimated-1RM board by default. */
export function isKeyCompound(name: string): boolean {
  const n = ` ${name.toLowerCase()} `;
  return COMPOUND.some((c) => n.includes(c)) && !NOT_COMPOUND.some((x) => n.includes(x));
}

/** The boards a pick shows: its ticks, or by default every key compound lift (kg) and every test. */
export function boardsForPick(pick: LeaderboardPick, lifts: string[], metricIds: string[]): { lifts: { name: string; absolute: boolean; relative: boolean }[]; metricIds: string[] } {
  if (!pick.boards) {
    return { lifts: lifts.filter(isKeyCompound).map((name) => ({ name, absolute: true, relative: false })), metricIds };
  }
  const ticked = new Set(pick.boards);
  return {
    lifts: lifts
      .map((name) => ({ name, absolute: ticked.has(strengthBoardId(name, "absolute")), relative: ticked.has(strengthBoardId(name, "relative")) }))
      .filter((l) => l.absolute || l.relative),
    metricIds: metricIds.filter((id) => ticked.has(`testing:${id}`)),
  };
}

export function pbValue(p: { weight_kg: number | null; reps: number | null; time_seconds: number | null }): string {
  if (p.time_seconds != null) {
    const m = Math.floor(p.time_seconds / 60);
    const s = Math.round(p.time_seconds % 60);
    return m > 0 ? `${m}m ${s}s` : `${p.time_seconds}s`;
  }
  if (p.weight_kg != null) return `${p.weight_kg}kg${p.reps ? ` × ${p.reps}` : ""}`;
  if (p.reps != null) return `${p.reps} reps`;
  return "";
}
