import { createClient } from "@/lib/supabase-browser";
import { resolveCoachProfiles } from "@/lib/data/feature-requests";
import {
  MOD_KINDS, MOD_TABLE,
  type ModAction, type ModKind, type ModState, type RuleCategory,
} from "@/lib/forum-moderation";

// Coach Forum moderation (0154), browser side. Reports and the "check
// new posts" ping are for every coach; everything else is for VIS BUILD
// admins (RLS lets nobody else read the queue, word list, mutes or log).

/** Tell the server something was posted or reported (AI check + admin push). Never throws. */
export function pingModeration(): void {
  fetch("/api/forum/moderation/notify", { method: "POST", cache: "no-store" }).catch(() => {});
}

export async function reportPost(kind: ModKind, id: string, reason?: string): Promise<void> {
  const sb = createClient();
  const { error } = await sb.from("forum_reports").insert({ kind, item_id: id, reason: reason?.trim().slice(0, 500) || null });
  if (error && error.code !== "23505") throw error; // already reported - fine
  pingModeration();
}

export async function isForumAdmin(): Promise<boolean> {
  const sb = createClient();
  const { data: { user } } = await sb.auth.getUser();
  if (!user) return false;
  const { data } = await sb.from("coaches").select("is_app_admin").eq("id", user.id).maybeSingle();
  return !!(data as { is_app_admin?: boolean } | null)?.is_app_admin;
}

/** Posts waiting for an admin (flagged + hidden). 0 before 0154. */
export async function modQueueCount(): Promise<number> {
  const sb = createClient();
  const counts = await Promise.all(MOD_KINDS.map(async (k) => {
    const { count, error } = await sb.from(MOD_TABLE[k]).select("id", { count: "exact", head: true }).in("mod_state", ["flagged", "hidden"]);
    return error ? 0 : count ?? 0;
  }));
  return counts.reduce((a, b) => a + b, 0);
}

export interface ModReport {
  coachName: string;
  reason: string | null;
  created_at: string;
}

export interface ModItem {
  kind: ModKind;
  id: string;
  state: ModState;
  reasons: string[];
  flaggedAt: string | null;
  createdAt: string;
  authorId: string;
  authorName: string;
  authorMutedUntil: string | null | undefined; // undefined = not muted, null = until lifted
  title: string | null;
  text: string;
  /** "Reply in 'Squat depth'" etc. */
  context: string;
  href: string;
  reports: ModReport[];
}

export async function listModQueue(): Promise<ModItem[]> {
  const sb = createClient() as any; // four tables, one shape
  const [rooms, threads, replies, requests, comments, mutes] = await Promise.all([
    sb.from("forum_rooms").select("id, slug, name"),
    sb.from("forum_threads").select("id, room_id, coach_id, title, body, jc_takeaways, created_at, mod_state, mod_reasons, mod_flagged_at").in("mod_state", ["flagged", "hidden"]).limit(300),
    sb.from("forum_replies").select("id, thread_id, coach_id, body, created_at, mod_state, mod_reasons, mod_flagged_at, thread:forum_threads(title, room_id)").in("mod_state", ["flagged", "hidden"]).limit(300),
    sb.from("feature_requests").select("id, coach_id, title, description, created_at, mod_state, mod_reasons, mod_flagged_at").in("mod_state", ["flagged", "hidden"]).limit(300),
    sb.from("feature_request_comments").select("id, request_id, coach_id, body, created_at, mod_state, mod_reasons, mod_flagged_at, request:feature_requests(title)").in("mod_state", ["flagged", "hidden"]).limit(300),
    sb.from("forum_mutes").select("coach_id, until"),
  ]);
  for (const r of [threads, replies, requests, comments]) if (r.error) throw r.error;
  const roomById = new Map<string, { slug: string; name: string }>((rooms.data ?? []).map((r: any) => [r.id, r]));
  const roomHref = (roomId: string | undefined, threadId?: string) => {
    const slug = roomId ? roomById.get(roomId)?.slug : undefined;
    return `/forum${slug ? `?room=${slug}` : ""}${slug && threadId ? `&thread=${threadId}` : ""}`;
  };
  const roomName = (roomId: string | undefined) => (roomId ? roomById.get(roomId)?.name : undefined) ?? "the forum";

  const base = (kind: ModKind, r: any) => ({
    kind, id: r.id as string, state: r.mod_state as ModState, reasons: (r.mod_reasons ?? []) as string[],
    flaggedAt: r.mod_flagged_at ?? null, createdAt: r.created_at, authorId: r.coach_id as string,
    authorName: "A coach", authorMutedUntil: undefined as string | null | undefined, reports: [] as ModReport[],
  });
  const items: ModItem[] = [
    ...(threads.data ?? []).map((r: any) => ({ ...base("thread", r), title: r.title, text: [r.body, r.jc_takeaways].filter(Boolean).join("\n\n"), context: `Thread in ${roomName(r.room_id)}`, href: roomHref(r.room_id, r.id) })),
    ...(replies.data ?? []).map((r: any) => ({ ...base("reply", r), title: null, text: r.body, context: `Reply in "${r.thread?.title ?? "a thread"}"`, href: roomHref(r.thread?.room_id, r.thread_id) })),
    ...(requests.data ?? []).map((r: any) => ({ ...base("request", r), title: r.title, text: r.description ?? "", context: "Feature request", href: "/forum?room=feature-requests" })),
    ...(comments.data ?? []).map((r: any) => ({ ...base("comment", r), title: null, text: r.body, context: `Comment on "${r.request?.title ?? "a feature request"}"`, href: "/forum?room=feature-requests" })),
  ];
  if (!items.length) return [];

  const { data: reports } = await sb.from("forum_reports").select("kind, item_id, coach_id, reason, created_at").in("item_id", items.map((i) => i.id));
  const profiles = await resolveCoachProfiles(sb, [...items.map((i) => i.authorId), ...(reports ?? []).map((r: any) => r.coach_id)]);
  const muteBy = new Map<string, string | null>((mutes.data ?? []).map((m: any) => [m.coach_id, m.until]));
  for (const it of items) {
    it.authorName = profiles.get(it.authorId)?.name ?? "A coach";
    if (muteBy.has(it.authorId)) {
      const until = muteBy.get(it.authorId) ?? null;
      if (until === null || new Date(until) > new Date()) it.authorMutedUntil = until;
    }
    it.reports = (reports ?? [])
      .filter((r: any) => r.item_id === it.id && r.kind === it.kind)
      .map((r: any) => ({ coachName: profiles.get(r.coach_id)?.name ?? "A coach", reason: r.reason, created_at: r.created_at }));
  }
  // Hidden first, then newest flag.
  return items.sort((a, b) => (a.state === b.state ? 0 : a.state === "hidden" ? -1 : 1) || (b.flaggedAt ?? b.createdAt).localeCompare(a.flaggedAt ?? a.createdAt));
}

export async function moderatePost(kind: ModKind, id: string, action: ModAction, opts: { note?: string; text?: string } = {}): Promise<void> {
  const res = await fetch("/api/forum/moderate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    cache: "no-store",
    body: JSON.stringify({ kind, id, action, note: opts.note ?? null, text: opts.text ?? null }),
  });
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || "Couldn't save");
}

// ── Mutes ────────────────────────────────────────────────────────────

export interface ForumMute {
  coach_id: string;
  until: string | null;
  note: string | null;
  created_at: string;
  coachName: string;
}

export async function listMutes(): Promise<ForumMute[]> {
  const sb = createClient();
  const { data, error } = await sb.from("forum_mutes").select("coach_id, until, note, created_at").order("created_at", { ascending: false });
  if (error) throw error;
  const rows = (data ?? []) as Omit<ForumMute, "coachName">[];
  const profiles = await resolveCoachProfiles(sb, rows.map((r) => r.coach_id));
  return rows.map((r) => ({ ...r, coachName: profiles.get(r.coach_id)?.name ?? "A coach" }));
}

/** days null = until lifted. */
export async function muteCoach(coachId: string, days: number | null, note?: string): Promise<void> {
  const sb = createClient();
  const { data: { user } } = await sb.auth.getUser();
  const until = days == null ? null : new Date(Date.now() + days * 864e5).toISOString();
  const { error } = await sb.from("forum_mutes").upsert({ coach_id: coachId, until, note: note?.trim() || null, muted_by: user?.id ?? null, created_at: new Date().toISOString() });
  if (error) throw error;
}

export async function unmuteCoach(coachId: string): Promise<void> {
  const { error } = await createClient().from("forum_mutes").delete().eq("coach_id", coachId);
  if (error) throw error;
}

/** The signed-in coach's own mute, if any (shown above the forum). */
export async function myForumMute(): Promise<{ until: string | null } | null> {
  const sb = createClient();
  const { data: { user } } = await sb.auth.getUser();
  if (!user) return null;
  const { data } = await sb.from("forum_mutes").select("until").eq("coach_id", user.id).maybeSingle();
  if (!data) return null;
  if (data.until && new Date(data.until) <= new Date()) return null;
  return { until: data.until };
}

// ── Word list ────────────────────────────────────────────────────────

export interface ModRule {
  id: string;
  category: RuleCategory;
  term: string;
  action: "flag" | "hide";
}

export async function listRules(): Promise<ModRule[]> {
  const { data, error } = await createClient().from("forum_mod_rules").select("id, category, term, action").order("term");
  if (error) throw error;
  return (data ?? []) as ModRule[];
}

export async function addRule(category: RuleCategory, term: string, action: "flag" | "hide"): Promise<ModRule> {
  const { data, error } = await createClient().from("forum_mod_rules").insert({ category, term: term.trim(), action }).select("id, category, term, action").single();
  if (error) throw new Error(error.code === "23505" ? `"${term.trim()}" is already on the list` : error.message);
  return data as ModRule;
}

export async function setRuleAction(id: string, action: "flag" | "hide"): Promise<void> {
  const { error } = await createClient().from("forum_mod_rules").update({ action }).eq("id", id);
  if (error) throw error;
}

export async function removeRule(id: string): Promise<void> {
  const { error } = await createClient().from("forum_mod_rules").delete().eq("id", id);
  if (error) throw error;
}

export async function previewScreen(text: string): Promise<{ reasons: string[]; hide: boolean }> {
  const { data, error } = await createClient().rpc("forum_screen_preview", { p_text: text });
  if (error) throw error;
  return data as { reasons: string[]; hide: boolean };
}

// ── Settings + history ───────────────────────────────────────────────

export interface ModSettings {
  ai_enabled: boolean;
  report_hide_count: number;
  rate_posts: number;
  rate_minutes: number;
}

export async function getModSettings(): Promise<ModSettings | null> {
  const { data, error } = await createClient().from("forum_mod_settings").select("ai_enabled, report_hide_count, rate_posts, rate_minutes").eq("id", 1).maybeSingle();
  if (error) return null;
  return data as ModSettings | null;
}

export async function saveModSettings(patch: Partial<ModSettings>): Promise<void> {
  const { error } = await createClient().from("forum_mod_settings").update({ ...patch, updated_at: new Date().toISOString() }).eq("id", 1);
  if (error) throw error;
}

export interface ModLogEntry {
  id: string;
  kind: ModKind;
  action: ModAction;
  note: string | null;
  excerpt: string | null;
  reasons: string[];
  created_at: string;
  authorName: string;
  byName: string;
}

export async function listModLog(): Promise<ModLogEntry[]> {
  const sb = createClient();
  const { data, error } = await sb.from("forum_mod_log").select("id, kind, action, note, excerpt, reasons, created_at, author, by_coach").order("created_at", { ascending: false }).limit(100);
  if (error) throw error;
  const rows = (data ?? []) as any[];
  const profiles = await resolveCoachProfiles(sb, rows.flatMap((r) => [r.author, r.by_coach].filter(Boolean)));
  return rows.map((r) => ({
    id: r.id, kind: r.kind, action: r.action, note: r.note, excerpt: r.excerpt, reasons: r.reasons ?? [], created_at: r.created_at,
    authorName: (r.author && profiles.get(r.author)?.name) || "A coach",
    byName: (r.by_coach && profiles.get(r.by_coach)?.name) || "Admin",
  }));
}
