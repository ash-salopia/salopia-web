// Coach Forum moderation (0154). Shared types and labels, plus reading
// the optional AI check's answer. Posts are checked by a database
// trigger against an editable word list; see the migration for the rules.

export type ModKind = "thread" | "reply" | "request" | "comment";
export type ModState = "flagged" | "hidden" | "cleared";
export type ModAction = "keep" | "hide" | "edit" | "delete";
export type RuleCategory = "rival" | "negative" | "swear" | "severe" | "health";

export const MOD_KINDS: ModKind[] = ["thread", "reply", "request", "comment"];

export const MOD_TABLE: Record<ModKind, string> = {
  thread: "forum_threads",
  reply: "forum_replies",
  request: "feature_requests",
  comment: "feature_request_comments",
};

export const MOD_KIND_LABEL: Record<ModKind, string> = {
  thread: "Thread",
  reply: "Reply",
  request: "Feature request",
  comment: "Comment",
};

export const RULE_CATEGORIES: { key: RuleCategory; label: string; help: string }[] = [
  { key: "rival", label: "Other apps", help: "Rival coaching apps. Flagged so you can see them - most mentions are harmless." },
  { key: "negative", label: "Negative phrases", help: "Words that often mean someone is unhappy with VIS BUILD." },
  { key: "swear", label: "Bad language", help: "Flagged, still visible." },
  { key: "severe", label: "Offensive / abuse", help: "Set to Hide: the post disappears for everyone but the author until you decide." },
  { key: "health", label: "Health words", help: "Only flagged when the post also identifies someone - an age (\"14 year old\"), a school year, a school name, or \"my athlete Jake\"." },
];

/** Moderation columns as they come back on a post row. */
export interface ModFields {
  mod_state?: ModState | null;
  mod_reasons?: string[] | null;
}

export const isHiddenPost = (p: ModFields | null | undefined) => p?.mod_state === "hidden";
export const needsLook = (p: ModFields | null | undefined) => p?.mod_state === "flagged" || p?.mod_state === "hidden";

export interface AiVerdict {
  action: "ok" | "flag" | "hide";
  reason: string;
}

/** The AI check's JSON answer, or null if it isn't usable. */
export function parseAiVerdict(text: string): AiVerdict | null {
  const m = text.match(/\{[\s\S]*\}/);
  if (!m) return null;
  try {
    const o = JSON.parse(m[0]) as { action?: unknown; reason?: unknown };
    if (o.action !== "ok" && o.action !== "flag" && o.action !== "hide") return null;
    const reason = typeof o.reason === "string" ? o.reason.replace(/\s+/g, " ").trim().slice(0, 120) : "";
    return { action: o.action, reason: reason || (o.action === "ok" ? "" : "Needs a look") };
  } catch {
    return null;
  }
}
