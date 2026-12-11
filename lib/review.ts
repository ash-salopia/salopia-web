// Coach review (0153): a reviewer checks sessions, programmes and templates
// written by other coaches - confirms them, edits them or sends them back.
// Shared logic: types, labels, and "what changed" between the content
// before a reviewer's edits (review_snapshot) and now.

export type ReviewKind = "sessions" | "programmes" | "templates";
export type ReviewStatus = "pending" | "approved" | "changes";
export type ReviewMode = "off" | "after" | "before";

export const REVIEW_KINDS: ReviewKind[] = ["sessions", "programmes", "templates"];

export const REVIEW_KIND_LABEL: Record<ReviewKind, string> = {
  sessions: "Athlete sessions",
  programmes: "Programmes",
  templates: "Templates",
};

export const REVIEW_MODE_LABEL: Record<ReviewMode, string> = {
  off: "Not reviewed",
  after: "Reviewed after (athletes see it straight away)",
  before: "Held until approved",
};

/** organisations.settings.review - which kinds of work go through review. */
export interface ReviewSettings {
  sessions: boolean;
  programmes: boolean;
  templates: boolean;
}

export const DEFAULT_REVIEW_SETTINGS: ReviewSettings = { sessions: false, programmes: false, templates: false };

export function normaliseReviewSettings(v: unknown): ReviewSettings {
  const o = (v && typeof v === "object" ? v : {}) as Partial<Record<ReviewKind, unknown>>;
  return { sessions: o.sessions === true, programmes: o.programmes === true, templates: o.templates === true };
}

export function asReviewMode(v: unknown): ReviewMode {
  return v === "after" || v === "before" ? v : "off";
}

/** The review columns on sessions / programmes / templates. */
export interface ReviewState {
  review_status?: ReviewStatus | null;
  review_hold?: boolean | null;
  review_author?: string | null;
  review_submitted_at?: string | null;
  review_edited_by?: string | null;
  review_snapshot?: ReviewContent | null;
  reviewed_by?: string | null;
  reviewed_at?: string | null;
  review_note?: string | null;
  review_seen?: boolean | null;
}

/** Shape of review_content() / review_snapshot. */
export interface ReviewContent {
  item: Record<string, unknown>;
  parts: Record<string, unknown>[];
}

/** Hidden from the athlete app (or can't be loaded / sold) until approved. */
export function isHeld(r: ReviewState | null | undefined): boolean {
  return !!r && r.review_hold === true && r.review_status !== "approved";
}

/** Short tag for a card or list row; null when there's nothing to show. */
export function reviewTag(r: ReviewState | null | undefined): { text: string; tone: "wait" | "back" | "ok" } | null {
  if (!r?.review_status) return null;
  if (r.review_status === "pending") return { text: r.review_hold ? "Held · in review" : "In review", tone: "wait" };
  if (r.review_status === "changes") return { text: r.review_hold ? "Held · sent back" : "Sent back", tone: "back" };
  return null;
}

// ── What changed ────────────────────────────────────────────────────────────

// Fields worth naming, in the order they're described, with a label.
const SESSION_FIELDS: [string, string][] = [
  ["name", "Name"], ["type", "Type"], ["session_notes", "Session notes"], ["warmup_notes", "Warm-up"],
  ["cooldown_notes", "Cool-down"], ["coach_summary", "Coach summary"], ["is_primer", "Primer"],
];
const EXERCISE_FIELDS: [string, string][] = [
  ["sets", "sets"], ["reps", "reps"], ["target_load", "load"], ["percent_1rm", "%1RM"], ["set_percents", "% per set"],
  ["rpe", "RPE"], ["set_rir", "RIR"], ["tempo", "tempo"], ["rest", "rest"], ["rest_seconds", "rest (s)"], ["time", "time"],
  ["distance", "distance"], ["height", "height"], ["contacts", "contacts"], ["intensity_label", "intensity"],
  ["each_side", "each side"], ["notes", "notes"], ["video_url", "video"], ["order", "order"],
];
const PROGRAMME_FIELDS: [string, string][] = [["name", "Name"], ["description", "Description"], ["weeks", "Weeks"]];
const DAY_FIELDS: [string, string][] = [["name", "Name"], ["type", "Type"], ["notes", "Notes"], ["day_offset", "Day"], ["days", "Days"]];

const show = (v: unknown): string => {
  if (v == null || v === "") return "-";
  if (typeof v === "boolean") return v ? "yes" : "no";
  if (Array.isArray(v)) return v.length ? v.map(show).join(", ") : "-";
  if (typeof v === "object") return JSON.stringify(v);
  const s = String(v);
  return s.length > 60 ? `${s.slice(0, 57)}…` : s;
};
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null) || (show(a) === "-" && show(b) === "-");

function fieldChanges(before: Record<string, unknown>, after: Record<string, unknown>, fields: [string, string][]): string[] {
  const out: string[] = [];
  for (const [key, label] of fields) {
    if (!same(before[key], after[key])) out.push(`${label} ${show(before[key])} → ${show(after[key])}`);
  }
  return out;
}

// Matches parts (exercises, programme sessions) by name, in order, so a
// renamed or reordered list still reads sensibly.
function matchParts(before: Record<string, unknown>[], after: Record<string, unknown>[]) {
  const left = before.map((p, i) => ({ p, i, used: false }));
  const pairs: { b: Record<string, unknown> | null; a: Record<string, unknown> | null }[] = [];
  for (const a of after) {
    const name = String(a.name ?? "").trim().toLowerCase();
    const hit = left.find((x) => !x.used && String(x.p.name ?? "").trim().toLowerCase() === name);
    if (hit) { hit.used = true; pairs.push({ b: hit.p, a }); } else pairs.push({ b: null, a });
  }
  for (const x of left) if (!x.used) pairs.push({ b: x.p, a: null });
  return pairs;
}

const exList = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? (v as Record<string, unknown>[]) : []);

/** Plain-English lines describing what a reviewer changed. */
export function reviewChanges(kind: ReviewKind, before: ReviewContent | null | undefined, after: ReviewContent | null | undefined): string[] {
  if (!before || !after) return [];
  const lines: string[] = [];
  const itemFields = kind === "sessions" ? SESSION_FIELDS : kind === "programmes" ? PROGRAMME_FIELDS : [["name", "Name"] as [string, string]];
  lines.push(...fieldChanges(before.item ?? {}, after.item ?? {}, itemFields));

  for (const { b, a } of matchParts(before.parts ?? [], after.parts ?? [])) {
    const name = String((a ?? b)?.name || "Untitled");
    if (!b) { lines.push(`Added ${name}`); continue; }
    if (!a) { lines.push(`Removed ${name}`); continue; }
    if (kind === "sessions") {
      const c = fieldChanges(b, a, EXERCISE_FIELDS);
      if (c.length) lines.push(`${name}: ${c.join("; ")}`);
      continue;
    }
    // Programme sessions / template days: their own fields, then the
    // exercises inside them.
    const c = fieldChanges(b, a, DAY_FIELDS);
    if (c.length) lines.push(`${name}: ${c.join("; ")}`);
    for (const ex of matchParts(exList(b.exercises), exList(a.exercises))) {
      const exName = String((ex.a ?? ex.b)?.name || "Untitled");
      if (!ex.b) lines.push(`${name}: added ${exName}`);
      else if (!ex.a) lines.push(`${name}: removed ${exName}`);
      else {
        const ec = fieldChanges(ex.b, ex.a, EXERCISE_FIELDS);
        if (ec.length) lines.push(`${name} - ${exName}: ${ec.join("; ")}`);
      }
    }
  }
  return lines;
}
