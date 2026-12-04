import "server-only";
import { createServiceRoleClient } from "@/lib/supabase-service";
import { sendEmail, simpleEmailHtml } from "@/lib/email";
export { platformFromUA } from "@/lib/exercise-video/platform";

// MuscleWiki exercise API (0146/0147) - demo videos for the shared
// exercise library of new organisations. Server-only: the API key never
// reaches a browser. VIS BUILD's own library entries stay the source of
// exercise information; MuscleWiki is used for its videos, plus a light
// name/equipment/muscle list so coaches can find the right video.
//
// How each MuscleWiki rule is followed, and what each part costs:
//  * Text/metadata may be kept for up to 30 days -> one shared copy for
//    every organisation (exercise_catalogue), refreshed every 25 days:
//    /statistics (1 call) + the list filtered by each equipment
//    category and each muscle, 100 names a call (list calls return only
//    id + name). About 90-110 calls per refresh.
//  * An exercise's steps and video links are fetched with one call the
//    first time anyone plays it, then shared by everyone for 25 days.
//  * Videos may only be cached transiently -> streamed through our
//    server (proxyStream), headers passed through unchanged, never
//    written anywhere. No offline, no thumbnails fetched.
//  * Every /stream request counts, each Range request included ->
//    every call is counted by type and organisation (recordUsage), and
//    each press of play records its own streaming calls and device
//    (exercise_video_plays) so real cost per play can be measured.
//  * Credit "Exercise data and videos provided by MuscleWiki.com" is in
//    app/terms.

export const PROVIDER = "musclewiki";
const ALERT_LEVELS = [70, 85, 95, 100];

export type UsageKind = "catalogue" | "detail" | "search" | "auth" | "image" | "video";

function baseUrl(): string {
  return (process.env.MUSCLEWIKI_BASE_URL || "https://api.musclewiki.com").replace(/\/+$/, "");
}

export function musclewikiConfigured(): boolean {
  return !!process.env.MUSCLEWIKI_API_KEY;
}

export class ProviderError extends Error {
  constructor(message: string, public status: number) {
    super(message);
  }
}

// ── Usage ────────────────────────────────────────────────────────────────────

export interface UsageState {
  periodStart: string;
  used: number;
  quota: number;
  reserve: number;
}

// Last known totals in this server instance, so streaming a video
// doesn't need an extra database read per part to check the limit.
let lastUsage: UsageState | null = null;
const alertsSent = new Set<string>();

/** The allowance is used up (MuscleWiki will refuse everything). */
export function overQuota(u: UsageState | null = lastUsage): boolean {
  return !!u && u.quota > 0 && u.used >= u.quota;
}

/** Videos stop a little early so the catalogue refresh always has room. */
export function videosPaused(u: UsageState | null = lastUsage): boolean {
  return !!u && u.quota > 0 && u.used >= Math.max(0, u.quota - u.reserve);
}

export async function recordUsage(orgId: string | null, calls: number, plays = 0, kind: UsageKind | "other" = "other"): Promise<UsageState | null> {
  const supabase = createServiceRoleClient();
  const { data, error } = await supabase.rpc("bump_exercise_provider_usage", {
    p_provider: PROVIDER,
    p_org: orgId,
    p_calls: calls,
    p_plays: plays,
    p_kind: kind,
  });
  if (error) {
    console.error("[musclewiki] usage not recorded", error.message);
    return lastUsage;
  }
  const row = Array.isArray(data) ? data[0] : data;
  if (!row) return lastUsage;
  lastUsage = { periodStart: row.period_start, used: Number(row.used) || 0, quota: Number(row.quota) || 0, reserve: Number(row.reserve) || 0 };
  if (calls > 0) await maybeSendAlert(lastUsage).catch((e) => console.error("[musclewiki] alert failed", e));
  return lastUsage;
}

/** Current totals (no calls added). */
export function currentUsage(): Promise<UsageState | null> {
  return recordUsage(null, 0, 0);
}

export function alertRecipients(alertEmail: string | null | undefined): string[] {
  const list = [alertEmail, process.env.PLATFORM_ADMIN_EMAILS, process.env.SUPPORT_EMAIL_TO]
    .filter(Boolean)
    .join(",")
    .split(",")
    .map((s) => s.trim())
    .filter((s) => /.+@.+/.test(s));
  return [...new Set(list)];
}

async function maybeSendAlert(u: UsageState): Promise<void> {
  if (!u.quota) return;
  const pct = (u.used / u.quota) * 100;
  const level = [...ALERT_LEVELS].reverse().find((l) => pct >= l);
  if (!level) return;
  const key = `${u.periodStart}:${level}`;
  if (alertsSent.has(key)) return;
  alertsSent.add(key);

  const supabase = createServiceRoleClient();
  // The primary key makes each warning send once per period, across
  // every server instance.
  const { data: inserted } = await supabase
    .from("exercise_provider_alerts")
    .upsert({ provider: PROVIDER, period_start: u.periodStart, threshold: level }, { onConflict: "provider,period_start,threshold", ignoreDuplicates: true })
    .select();
  if (!inserted?.length) return;

  const { data: settings } = await supabase.from("exercise_provider_settings").select("alert_email").eq("provider", PROVIDER).maybeSingle();
  const to = alertRecipients(settings?.alert_email);
  if (!to.length) return;
  const heading = level >= 100
    ? "Exercise videos have reached this month's MuscleWiki limit"
    : `Exercise videos have used ${level}% of this month's MuscleWiki allowance`;
  const paragraphs = [
    `${u.used.toLocaleString("en-GB")} of ${u.quota.toLocaleString("en-GB")} API calls used since ${u.periodStart}.`,
    level >= 100
      ? "Demo videos show as unavailable until the allowance resets. Programmes, sessions, exercise steps and logging carry on as normal. Upgrade the MuscleWiki plan (or buy a top-up on Growth and above), then raise the allowance on the admin page."
      : `Videos keep playing until ${Math.max(0, u.quota - u.reserve).toLocaleString("en-GB")} calls (the last ${u.reserve.toLocaleString("en-GB")} are kept for the exercise list refresh). Consider upgrading if this keeps rising.`,
  ];
  await sendEmail({
    to,
    subject: heading,
    html: simpleEmailHtml({ brand: "VIS BUILD", heading, paragraphs }),
    text: `${heading}\n\n${paragraphs.join("\n\n")}`,
  });
}

// ── API calls ────────────────────────────────────────────────────────────────

/** Refused before reaching MuscleWiki's endpoints, so not counted (their FAQ). */
function counted(status: number): boolean {
  return ![401, 402, 429, 503].includes(status);
}

async function mwFetch(path: string, orgId: string | null, kind: UsageKind, init: { range?: string | null; plays?: number } = {}): Promise<Response> {
  const key = process.env.MUSCLEWIKI_API_KEY;
  if (!key) throw new ProviderError("MuscleWiki isn't connected yet (MUSCLEWIKI_API_KEY missing).", 503);
  const headers: Record<string, string> = { "X-API-Key": key };
  if (init.range) headers.Range = init.range;
  const res = await fetch(`${baseUrl()}${path}`, { headers, cache: "no-store" });
  const cost = counted(res.status) ? Number(res.headers.get("x-api-calls-cost")) || 1 : 0;
  if (cost || init.plays) await recordUsage(orgId, cost, init.plays ?? 0, kind);
  if (res.status === 429 && lastUsage) lastUsage = { ...lastUsage, used: Math.max(lastUsage.used, lastUsage.quota) };
  return res;
}

async function mwJson<T>(path: string, orgId: string | null, kind: UsageKind): Promise<T> {
  const res = await mwFetch(path, orgId, kind);
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    throw new ProviderError(body?.detail || body?.message || `MuscleWiki error (${res.status})`, res.status);
  }
  return res.json() as Promise<T>;
}

// ── One exercise: steps + video links, fetched on first play ─────────────────

export interface ProviderVideo {
  angle: string;
  gender: string;
  /** Path under /stream/ - handed to our proxy, never to the browser with a key. */
  streamPath: string;
}

interface MwVideo {
  url?: string | null;
  angle?: string;
  gender?: string;
}

interface MwExercise {
  id: number | string;
  name: string;
  primary_muscles?: string[] | null;
  category?: string | null;
  difficulty?: string | null;
  steps?: string[] | null;
  videos?: MwVideo[] | null;
}

export interface ExerciseDetail {
  name: string | null;
  steps: string[];
  videos: ProviderVideo[];
}

const DETAIL_KEEP_DAYS = 25; // inside MuscleWiki's 30-day metadata limit
const KEEP_DAYS = 30;

function daysAgo(n: number): string {
  return new Date(Date.now() - n * 86400000).toISOString();
}

export function streamPathFromUrl(url: string): string | null {
  const i = url.indexOf("/stream/");
  if (i < 0) return null;
  const p = decodeURIComponent(url.slice(i + "/stream/".length).split("?")[0]);
  return isAllowedStreamPath(p) ? p : null;
}

export function isAllowedStreamPath(p: string): boolean {
  return /^videos\/branded\/[^/\\]{1,200}$/.test(p) && !p.includes("..");
}

/**
 * Steps and video links for one exercise. Shared across organisations
 * from our copy when it's under 25 days old; otherwise one API call
 * (counted to the organisation whose athlete or coach pressed play).
 * cacheOnly (used at the allowance limit) never calls the API.
 */
export async function getExerciseDetail(id: string, orgId: string, opts: { refresh?: boolean; cacheOnly?: boolean } = {}): Promise<ExerciseDetail> {
  const supabase = createServiceRoleClient();
  const { data: row } = await supabase
    .from("exercise_catalogue")
    .select("name, steps, videos, videos_fetched_at")
    .eq("provider", PROVIDER)
    .eq("provider_id", id)
    .maybeSingle();
  if (!opts.refresh && row?.videos && row.videos_fetched_at && row.videos_fetched_at > daysAgo(DETAIL_KEEP_DAYS)) {
    return { name: row.name, steps: (row.steps as string[]) ?? [], videos: row.videos as ProviderVideo[] };
  }
  // At the allowance limit: whatever we already have, and no new call.
  if (opts.cacheOnly) return { name: row?.name ?? null, steps: (row?.steps as string[]) ?? [], videos: [] };

  const ex = await mwJson<MwExercise>(`/exercises/${encodeURIComponent(id)}`, orgId, "detail");
  const videos: ProviderVideo[] = [];
  for (const v of ex.videos ?? []) {
    const streamPath = v?.url ? streamPathFromUrl(v.url) : null;
    if (streamPath) videos.push({ angle: v.angle || "front", gender: v.gender || "male", streamPath });
  }
  const steps = (ex.steps ?? []).filter((s) => typeof s === "string" && s.trim());
  const now = new Date().toISOString();
  const patch = {
    name: (ex.name || row?.name || "").trim(),
    steps,
    videos,
    videos_fetched_at: now,
    detail_synced_at: now,
    ...(ex.category ? { category: ex.category } : {}),
    ...(ex.difficulty ? { difficulty: ex.difficulty } : {}),
    ...(ex.primary_muscles?.length ? { primary_muscles: ex.primary_muscles } : {}),
  };
  const { error } = row
    ? await supabase.from("exercise_catalogue").update(patch).eq("provider", PROVIDER).eq("provider_id", id)
    : await supabase.from("exercise_catalogue").insert({ provider: PROVIDER, provider_id: id, listed_at: now, ...patch });
  if (error) console.error("[musclewiki] detail not cached", error.message);
  return { name: patch.name || null, steps, videos };
}

// ── Plays and streaming ──────────────────────────────────────────────────────

export type PlaybackMode = "stream" | "single_fetch";

export async function getPlaybackSettings(): Promise<{ mode: PlaybackMode }> {
  const supabase = createServiceRoleClient();
  const { data } = await supabase.from("exercise_provider_settings").select("playback_mode").eq("provider", PROVIDER).maybeSingle();
  return { mode: data?.playback_mode === "single_fetch" ? "single_fetch" : "stream" };
}

export async function startPlay(opts: { orgId: string; exerciseId: string; platform: string; mode: PlaybackMode }): Promise<string> {
  const id = crypto.randomUUID();
  const supabase = createServiceRoleClient();
  const { error } = await supabase.from("exercise_video_plays").insert({
    id,
    provider: PROVIDER,
    organisation_id: opts.orgId,
    exercise_id: opts.exerciseId,
    platform: opts.platform,
    mode: opts.mode,
  });
  if (error) console.error("[musclewiki] play not recorded", error.message);
  await recordUsage(opts.orgId, 0, 1, "video"); // the organisation's play count (admin page)
  return id;
}

const HOP_BY_HOP = new Set(["connection", "keep-alive", "transfer-encoding", "content-encoding", "upgrade", "proxy-authenticate", "proxy-authorization", "te", "trailer"]);

/**
 * Streams one video (or one part of it, for a Range request) from
 * MuscleWiki to the viewer. Nothing is stored; MuscleWiki's headers
 * (including Cache-Control: no-store) are passed through unchanged.
 */
export async function proxyStream(streamPath: string, range: string | null, orgId: string, playId: string | null): Promise<Response> {
  const encoded = streamPath.split("/").map(encodeURIComponent).join("/");
  const upstream = await mwFetch(`/stream/${encoded}`, orgId, "video", { range });
  if (playId && counted(upstream.status)) {
    const { error } = await createServiceRoleClient().rpc("bump_exercise_video_play", { p_id: playId, p_calls: 1 });
    if (error) console.error("[musclewiki] play calls not recorded", error.message);
  }
  const headers = new Headers();
  upstream.headers.forEach((value, name) => {
    if (!HOP_BY_HOP.has(name.toLowerCase())) headers.set(name, value);
  });
  return new Response(upstream.body, { status: upstream.status, headers });
}

// ── Catalogue (names, equipment, muscles) ────────────────────────────────────

interface Stats {
  total_exercises?: number;
  categories?: { name: string; display_name?: string; count: number }[];
  muscles?: { name: string; count: number }[];
}

const REFRESH_EVERY_DAYS = 25;

export interface SyncResult {
  ran: boolean;
  calls: number;
  listed: number;
  removed: number;
  cleared: number;
  total: number;
  errors: string[];
}

/**
 * Refreshes the shared name/equipment/muscle list when it's 25+ days old
 * (or when forced), and always clears anything past the 30-day limit.
 * List calls return 100 names each, so a refresh is about 90-110 calls:
 * /statistics, then each equipment category and each muscle group page
 * by page (which also tells us every exercise's equipment and muscles).
 */
export async function syncCatalogue(opts: { force?: boolean } = {}): Promise<SyncResult> {
  const supabase = createServiceRoleClient();
  const out: SyncResult = { ran: false, calls: 0, listed: 0, removed: 0, cleared: 0, total: 0, errors: [] };

  const { data: settings } = await supabase.from("exercise_provider_settings").select("last_list_sync_at").eq("provider", PROVIDER).maybeSingle();
  const due = opts.force || !settings?.last_list_sync_at || settings.last_list_sync_at < daysAgo(REFRESH_EVERY_DAYS);

  if (due && musclewikiConfigured() && !overQuota(await currentUsage())) {
    out.ran = true;
    const started = new Date().toISOString();
    const rows = new Map<string, { name: string; category: string | null; muscles: Set<string> }>();
    const call = async <T,>(path: string): Promise<T> => {
      out.calls++;
      return mwJson<T>(path, null, "catalogue");
    };
    type Page = { total: number; results: { id: number | string; name: string }[] };
    // First page tells us the total; the rest are fetched together, so a
    // full refresh takes seconds rather than one call after another.
    const pages = async (filter: string, each: (r: { id: number | string; name: string }) => void) => {
      const first = await call<Page>(`/exercises?limit=100&offset=0${filter}`);
      (first.results ?? []).forEach((r) => r?.name && each(r));
      const offsets: number[] = [];
      for (let o = 100; o < Math.min(first.total ?? 0, 10000); o += 100) offsets.push(o);
      const rest = await Promise.all(offsets.map((o) => call<Page>(`/exercises?limit=100&offset=${o}${filter}`)));
      rest.forEach((p) => (p.results ?? []).forEach((r) => r?.name && each(r)));
    };
    const inBatches = async <T,>(items: T[], size: number, fn: (x: T) => Promise<void>) => {
      for (let i = 0; i < items.length; i += size) await Promise.all(items.slice(i, i + size).map(fn));
    };
    try {
      const stats = await call<Stats>("/statistics");
      await inBatches(stats.categories ?? [], 4, (c) =>
        pages(`&category=${encodeURIComponent(c.name)}`, (r) => {
          const id = String(r.id);
          const cur = rows.get(id) ?? { name: r.name.trim(), category: null, muscles: new Set<string>() };
          cur.category = c.display_name || c.name;
          rows.set(id, cur);
        })
      );
      // Only if equipment lists missed some exercises (shouldn't happen).
      if ((stats.total_exercises ?? 0) > rows.size || !stats.categories?.length) {
        await pages("", (r) => {
          const id = String(r.id);
          if (!rows.has(id)) rows.set(id, { name: r.name.trim(), category: null, muscles: new Set() });
        });
      }
      await inBatches(stats.muscles ?? [], 4, (m) =>
        pages(`&muscles=${encodeURIComponent(m.name)}`, (r) => rows.get(String(r.id))?.muscles.add(m.name))
      );
      const batch = [...rows].map(([id, r]) => ({
        provider: PROVIDER,
        provider_id: id,
        name: r.name,
        category: r.category,
        primary_muscles: [...r.muscles],
        listed_at: started,
      }));
      for (let i = 0; i < batch.length; i += 500) {
        const { error } = await supabase.from("exercise_catalogue").upsert(batch.slice(i, i + 500), { onConflict: "provider,provider_id" });
        if (error) throw error;
      }
      out.listed = batch.length;
      if (batch.length) await supabase.from("exercise_provider_settings").update({ last_list_sync_at: started, updated_at: started }).eq("provider", PROVIDER);
    } catch (e) {
      out.errors.push(e instanceof Error ? e.message : String(e));
    }
  }

  // The 30-day rule applies whether or not we're still connected.
  const { count: removed } = await supabase.from("exercise_catalogue").delete({ count: "exact" }).eq("provider", PROVIDER).lt("listed_at", daysAgo(KEEP_DAYS));
  out.removed = removed ?? 0;
  const { count: cleared } = await supabase
    .from("exercise_catalogue")
    .update({ steps: [], videos: null, videos_fetched_at: null, detail_synced_at: null }, { count: "exact" })
    .eq("provider", PROVIDER)
    .lt("detail_synced_at", daysAgo(KEEP_DAYS));
  out.cleared = cleared ?? 0;

  const { count: total } = await supabase.from("exercise_catalogue").select("provider_id", { count: "exact", head: true }).eq("provider", PROVIDER);
  out.total = total ?? 0;
  return out;
}
