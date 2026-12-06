// Gym Screen (0149): a TV display that loops community content and the
// coach's own notices / countdowns. Pure and dependency-free - used by
// the public screen API, the TV page and the coach's settings.

import type { IconName } from "@/components/ui/Icon";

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
}

export const ALL_SECTIONS: ScreenSection[] = ["countdowns", "leaderboards", "pbs", "challenge", "notices", "competitions", "announcements"];

export const DEFAULT_SCREEN_SETTINGS: GymScreenSettings = {
  sections: [...ALL_SECTIONS],
  secondsPerSlide: 12,
  groupId: null,
  pbDays: 7,
  firstNamesOnly: true,
};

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
export interface ScreenBoard { id: string; title: string; subtitle: string; columns: ScreenBoardColumn[] }
export interface ScreenPB { name: string; exercise: string; value: string; date: string }
export interface ScreenChallenge { name: string; unit: string; rows: { rank: number; name: string; value: string }[] }
export interface ScreenCompetition { name: string; title: string; date: string; location: string | null }
export interface ScreenAnnouncement { title: string; body: string }

export interface ScreenData {
  locked?: boolean;
  orgName: string;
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
