import { createClient } from "@/lib/supabase-browser";
import {
  normaliseReviewSettings, asReviewMode,
  type ReviewKind, type ReviewMode, type ReviewSettings, type ReviewState, type ReviewContent,
} from "@/lib/review";

// Coach review (0153), coach side. RLS scopes every read to the coach's
// organisation; decisions go through /api/review/decide.

const REVIEW_COLUMNS =
  "review_status, review_hold, review_author, review_submitted_at, review_edited_by, review_snapshot, reviewed_by, reviewed_at, review_note, review_seen";

export interface ReviewContext {
  meId: string;
  isOwner: boolean;
  /** Owner, or a coach the owner lets review. */
  isReviewer: boolean;
  myMode: ReviewMode;
  settings: ReviewSettings;
  /** Any kind of work switched on for review. */
  enabled: boolean;
  coachNames: Map<string, string>;
  /** 0153 not run yet. */
  needsMigration: boolean;
}

export async function getReviewContext(): Promise<ReviewContext | null> {
  const sb = createClient();
  const { data: { user } } = await sb.auth.getUser();
  if (!user) return null;
  const { data: me } = await sb.from("coaches").select("id, organisation_id, role").eq("id", user.id).maybeSingle();
  if (!me) return null;
  const [{ data: org }, team] = await Promise.all([
    sb.from("organisations").select("settings").eq("id", me.organisation_id).maybeSingle(),
    sb.from("coaches").select("id, name, role, can_review, review_mode").eq("organisation_id", me.organisation_id),
  ]);
  const needsMigration = !!team.error;
  const rows = (needsMigration
    ? (await sb.from("coaches").select("id, name, role").eq("organisation_id", me.organisation_id)).data ?? []
    : team.data ?? []) as { id: string; name: string | null; role: string; can_review?: boolean; review_mode?: string }[];
  const mine = rows.find((c) => c.id === user.id);
  const settings = normaliseReviewSettings((org?.settings as { review?: unknown } | null)?.review);
  const isOwner = me.role === "owner";
  return {
    meId: user.id,
    isOwner,
    isReviewer: isOwner || mine?.can_review === true,
    myMode: isOwner ? "off" : asReviewMode(mine?.review_mode),
    settings,
    enabled: settings.sessions || settings.programmes || settings.templates,
    coachNames: new Map(rows.map((c) => [c.id, c.name || "Coach"])),
    needsMigration,
  };
}

export interface ReviewItem extends ReviewState {
  kind: ReviewKind;
  id: string;
  name: string;
  /** Sessions: the athlete and date. */
  athleteId?: string;
  athleteName?: string;
  date?: string;
}

function toItems(kind: ReviewKind, rows: Record<string, unknown>[]): ReviewItem[] {
  return rows.map((r) => ({
    ...(r as ReviewState),
    kind,
    id: r.id as string,
    name: (r.name as string) || "Untitled",
    athleteId: (r.athlete_id as string) ?? undefined,
    athleteName: ((r.athletes as { name?: string } | null)?.name) ?? undefined,
    date: (r.date as string) ?? undefined,
  }));
}

async function query(kind: ReviewKind, filter: (q: any) => any): Promise<ReviewItem[]> {
  const sb = createClient() as any; // three tables, one query shape
  const cols: string = kind === "sessions" ? `id, name, date, athlete_id, athletes(name), ${REVIEW_COLUMNS}` : `id, name, ${REVIEW_COLUMNS}`;
  const { data, error } = await filter(sb.from(kind).select(cols)).order("review_submitted_at", { ascending: true }).limit(500);
  if (error) return [];
  return toItems(kind, (data ?? []) as Record<string, unknown>[]);
}

/** Waiting for a reviewer: everyone's pending work except the reviewer's own. */
export async function listToReview(meId: string): Promise<ReviewItem[]> {
  const lists = await Promise.all((["sessions", "programmes", "templates"] as ReviewKind[]).map((k) =>
    query(k, (q) => q.eq("review_status", "pending").neq("review_author", meId))));
  return lists.flat();
}

/** This coach's own work in review: waiting, sent back, or approved in the last 30 days. */
export async function listMyReviewWork(meId: string): Promise<ReviewItem[]> {
  const since = new Date(Date.now() - 30 * 864e5).toISOString();
  const lists = await Promise.all((["sessions", "programmes", "templates"] as ReviewKind[]).map((k) =>
    query(k, (q) => q.eq("review_author", meId).or(`review_status.neq.approved,review_seen.eq.false,reviewed_at.gte.${since}`))));
  return lists.flat();
}

/** Sidebar badge: work waiting for me (reviewers) + outcomes I haven't read. */
export async function reviewCounts(ctx: ReviewContext): Promise<{ toReview: number; mine: number }> {
  if (ctx.needsMigration || !ctx.enabled) return { toReview: 0, mine: 0 };
  const sb = createClient();
  const count = async (kind: ReviewKind, f: (q: any) => any) => {
    const { count: n, error } = await f(sb.from(kind).select("id", { count: "exact", head: true }));
    return error ? 0 : n ?? 0;
  };
  const kinds: ReviewKind[] = ["sessions", "programmes", "templates"];
  const [toReview, mine] = await Promise.all([
    ctx.isReviewer
      ? Promise.all(kinds.map((k) => count(k, (q) => q.eq("review_status", "pending").neq("review_author", ctx.meId)))).then((a) => a.reduce((x, y) => x + y, 0))
      : Promise.resolve(0),
    Promise.all(kinds.map((k) => count(k, (q) => q.eq("review_author", ctx.meId).eq("review_seen", false)))).then((a) => a.reduce((x, y) => x + y, 0)),
  ]);
  return { toReview, mine };
}

/** The review state of one item (for banners). Null before 0153. */
export async function getReviewState(kind: ReviewKind, id: string): Promise<ReviewState | null> {
  const { data, error } = await createClient().from(kind).select(REVIEW_COLUMNS).eq("id", id).maybeSingle();
  if (error || !data) return null;
  return data as ReviewState;
}

/** The item's content now, in the same shape as review_snapshot. */
export async function getReviewContent(kind: ReviewKind, id: string): Promise<ReviewContent | null> {
  const { data, error } = await createClient().rpc("review_content", { p_kind: kind, p_id: id });
  if (error) return null;
  return (data as ReviewContent) ?? null;
}

export async function decideReview(kind: ReviewKind, id: string, decision: "approve" | "changes", note?: string): Promise<void> {
  const res = await fetch("/api/review/decide", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    cache: "no-store",
    body: JSON.stringify({ kind, id, decision, note: note ?? null }),
  });
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || "Couldn't save the review");
}

export async function markReviewSeen(kind: ReviewKind, id: string): Promise<void> {
  await createClient().rpc("review_mark_seen", { p_kind: kind, p_id: id });
}

/** Held programmes/templates can't be loaded, assigned, shared or sold. */
export async function assertNotHeld(kind: "programmes" | "templates", id: string): Promise<void> {
  const { data, error } = await createClient().from(kind).select("review_status, review_hold").eq("id", id).maybeSingle();
  if (error || !data) return; // before 0153, or not found - nothing to hold
  if (data.review_hold && data.review_status !== "approved") {
    throw new Error(`This ${kind === "programmes" ? "programme" : "template"} is waiting for review - it can be used once a reviewer has approved it.`);
  }
}
