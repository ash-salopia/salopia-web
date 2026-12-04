import "server-only";
import { createServiceRoleClient } from "@/lib/supabase-service";
import { sendEmail, simpleEmailHtml } from "@/lib/email";

// MuscleWiki exercise API (0146) - the shared exercise library for new
// organisations. Server-only: the API key never reaches a browser.
//
// What MuscleWiki's terms allow, and how this follows them:
//  * Exercise text (names, steps, muscles) may be cached for up to 30
//    days -> exercise_catalogue is refreshed by the daily job and rows
//    not refreshed for 30 days are cleared (syncCatalogue).
//  * Videos may only be cached transiently - never stored -> they are
//    streamed through our server (proxyStream), passing MuscleWiki's
//    headers through unchanged and never written anywhere. No offline.
//  * Every API request counts towards the monthly allowance, including
//    each part of a video (browsers fetch videos in parts) -> every
//    call made here is counted per organisation (recordUsage) so the
//    admin page can show usage and warn at 70/85/95%.
//  * Required credit in our Terms: "Exercise data and videos provided
//    by MuscleWiki.com" (app/terms).

export const PROVIDER = "musclewiki";
const PLATFORM_ORG = null; // catalogue sync isn't any organisation's usage
const ALERT_LEVELS = [70, 85, 95, 100];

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
}

// Last known totals in this server instance, so streaming a video
// doesn't need an extra database read per part to check the limit.
let lastUsage: UsageState | null = null;
const alertsSent = new Set<string>();

export function overQuota(u: UsageState | null = lastUsage): boolean {
  return !!u && u.quota > 0 && u.used >= u.quota;
}

export async function recordUsage(orgId: string | null, calls: number, plays = 0): Promise<UsageState | null> {
  const supabase = createServiceRoleClient();
  const { data, error } = await supabase.rpc("bump_exercise_provider_usage", {
    p_provider: PROVIDER,
    p_org: orgId,
    p_calls: calls,
    p_plays: plays,
  });
  if (error) {
    console.error("[musclewiki] usage not recorded", error.message);
    return lastUsage;
  }
  const row = Array.isArray(data) ? data[0] : data;
  if (!row) return lastUsage;
  lastUsage = { periodStart: row.period_start, used: Number(row.used) || 0, quota: Number(row.quota) || 0 };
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
      ? "Demo videos now show as unavailable until the allowance resets. Exercise steps and logging carry on as normal. Buy a top-up or upgrade the MuscleWiki plan, then raise the allowance on the admin page."
      : "Videos keep playing. If this keeps rising, consider a top-up or a bigger MuscleWiki plan before the limit is reached.",
  ];
  await sendEmail({
    to,
    subject: heading,
    html: simpleEmailHtml({ brand: "VIS BUILD", heading, paragraphs }),
    text: `${heading}\n\n${paragraphs.join("\n\n")}`,
  });
}

// ── API calls ────────────────────────────────────────────────────────────────

/** Statuses MuscleWiki doesn't count (bad key, unpaid, over quota, their outage). */
function counted(status: number): boolean {
  return ![401, 402, 403, 429, 503].includes(status);
}

async function mwFetch(path: string, orgId: string | null, init: { range?: string | null; plays?: number } = {}): Promise<Response> {
  const key = process.env.MUSCLEWIKI_API_KEY;
  if (!key) throw new ProviderError("MuscleWiki isn't connected yet (MUSCLEWIKI_API_KEY missing).", 503);
  const headers: Record<string, string> = { "X-API-Key": key };
  if (init.range) headers.Range = init.range;
  const res = await fetch(`${baseUrl()}${path}`, { headers, cache: "no-store" });
  const cost = counted(res.status) ? Number(res.headers.get("x-api-calls-cost")) || 1 : 0;
  if (cost || init.plays) await recordUsage(orgId, cost, init.plays ?? 0);
  if (res.status === 429) lastUsage = lastUsage ? { ...lastUsage, used: Math.max(lastUsage.used, lastUsage.quota) } : lastUsage;
  return res;
}

async function mwJson<T>(path: string, orgId: string | null, plays = 0): Promise<T> {
  const res = await mwFetch(path, orgId, { plays });
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    throw new ProviderError(body?.detail || body?.message || `MuscleWiki error (${res.status})`, res.status);
  }
  return res.json() as Promise<T>;
}

// ── Videos ───────────────────────────────────────────────────────────────────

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

// Short-lived, in-memory only (transient, as the terms require): saves a
// call when several athletes open the same exercise within the hour.
const videoCache = new Map<string, { at: number; videos: ProviderVideo[] }>();
const VIDEO_CACHE_MS = 60 * 60 * 1000;

export function streamPathFromUrl(url: string): string | null {
  const i = url.indexOf("/stream/");
  if (i < 0) return null;
  const p = decodeURIComponent(url.slice(i + "/stream/".length).split("?")[0]);
  return isAllowedStreamPath(p) ? p : null;
}

export function isAllowedStreamPath(p: string): boolean {
  return /^videos\/branded\/[^/\\]{1,200}$/.test(p) && !p.includes("..");
}

/** The exercise's videos. Counts as one play (and one call unless cached). */
export async function getExerciseVideos(id: string, orgId: string): Promise<ProviderVideo[]> {
  const hit = videoCache.get(id);
  if (hit && Date.now() - hit.at < VIDEO_CACHE_MS) {
    await recordUsage(orgId, 0, 1);
    return hit.videos;
  }
  const body = await mwJson<MwVideo[] | { videos?: MwVideo[] }>(`/exercises/${encodeURIComponent(id)}/videos`, orgId, 1);
  const list = Array.isArray(body) ? body : body.videos ?? [];
  const videos: ProviderVideo[] = [];
  for (const v of list) {
    const streamPath = v.url ? streamPathFromUrl(v.url) : null;
    if (streamPath) videos.push({ angle: v.angle || "front", gender: v.gender || "male", streamPath });
  }
  videoCache.set(id, { at: Date.now(), videos });
  return videos;
}

const HOP_BY_HOP = new Set(["connection", "keep-alive", "transfer-encoding", "content-encoding", "upgrade", "proxy-authenticate", "proxy-authorization", "te", "trailer"]);

/**
 * Streams one video (or one part of it, for a Range request) from
 * MuscleWiki to the viewer. Nothing is stored; MuscleWiki's headers
 * (including Cache-Control: no-store) are passed through unchanged.
 */
export async function proxyStream(streamPath: string, range: string | null, orgId: string): Promise<Response> {
  const encoded = streamPath.split("/").map(encodeURIComponent).join("/");
  const upstream = await mwFetch(`/stream/${encoded}`, orgId, { range });
  const headers = new Headers();
  upstream.headers.forEach((value, name) => {
    if (!HOP_BY_HOP.has(name.toLowerCase())) headers.set(name, value);
  });
  return new Response(upstream.body, { status: upstream.status, headers });
}

// ── Catalogue sync ───────────────────────────────────────────────────────────

interface MwExercise {
  id: number | string;
  name: string;
  primary_muscles?: string[] | null;
  secondary_muscles?: string[] | null;
  category?: string | null;
  force?: string | null;
  mechanic?: string | null;
  difficulty?: string | null;
  steps?: string[] | null;
  videos?: MwVideo[] | null;
  video_count?: number | null;
}

const LIST_EVERY_DAYS = 7;   // re-read the full list (new/removed exercises)
const REFRESH_AFTER_DAYS = 25; // refresh each exercise's details before the 30-day limit
const KEEP_DAYS = 30;          // MuscleWiki's text-caching limit

function daysAgo(n: number): string {
  return new Date(Date.now() - n * 86400000).toISOString();
}

export interface SyncResult {
  listed: number;
  refreshed: number;
  cleared: number;
  removed: number;
  total: number;
  errors: string[];
}

/**
 * Keeps exercise_catalogue current. Run daily (a slice at a time so it
 * fits in one function run) and from the admin page's "Sync now".
 * About 2,000 exercises -> ~20 calls for the list each week plus one per
 * exercise every 25 days: roughly 2,500 calls a month in total.
 */
export async function syncCatalogue(opts: { maxDetail?: number; forceList?: boolean } = {}): Promise<SyncResult> {
  const supabase = createServiceRoleClient();
  const out: SyncResult = { listed: 0, refreshed: 0, cleared: 0, removed: 0, total: 0, errors: [] };
  const maxDetail = opts.maxDetail ?? 150;

  const { data: settings } = await supabase.from("exercise_provider_settings").select("last_list_sync_at").eq("provider", PROVIDER).maybeSingle();
  const { count: existing } = await supabase.from("exercise_catalogue").select("provider_id", { count: "exact", head: true }).eq("provider", PROVIDER);
  const listDue = opts.forceList || !existing || !settings?.last_list_sync_at || settings.last_list_sync_at < daysAgo(LIST_EVERY_DAYS);

  if (musclewikiConfigured()) {
    if (listDue) {
      try {
        const now = new Date().toISOString();
        for (let offset = 0; offset < 10000; offset += 100) {
          const page = await mwJson<{ total: number; results: { id: number | string; name: string }[] }>(`/exercises?limit=100&offset=${offset}`, PLATFORM_ORG);
          const rows = (page.results ?? []).filter((r) => r.name).map((r) => ({ provider: PROVIDER, provider_id: String(r.id), name: r.name.trim(), listed_at: now }));
          if (rows.length) {
            const { error } = await supabase.from("exercise_catalogue").upsert(rows, { onConflict: "provider,provider_id" });
            if (error) throw error;
            out.listed += rows.length;
          }
          if (!page.results?.length || offset + 100 >= (page.total ?? 0)) break;
        }
        await supabase.from("exercise_provider_settings").update({ last_list_sync_at: now, updated_at: now }).eq("provider", PROVIDER);
      } catch (e) {
        out.errors.push(`list: ${e instanceof Error ? e.message : String(e)}`);
      }
    }

    const { data: due } = await supabase
      .from("exercise_catalogue")
      .select("provider_id")
      .eq("provider", PROVIDER)
      .or(`detail_synced_at.is.null,detail_synced_at.lt.${daysAgo(REFRESH_AFTER_DAYS)}`)
      .order("detail_synced_at", { ascending: true, nullsFirst: true })
      .limit(maxDetail);
    const ids = (due ?? []).map((r) => r.provider_id);
    for (let i = 0; i < ids.length; i += 6) {
      if (overQuota()) {
        out.errors.push("allowance used up - details not refreshed");
        break;
      }
      await Promise.all(ids.slice(i, i + 6).map(async (id) => {
        try {
          const ex = await mwJson<MwExercise>(`/exercises/${encodeURIComponent(id)}`, PLATFORM_ORG);
          const { error } = await supabase.from("exercise_catalogue").update({
            name: (ex.name || "").trim() || undefined,
            category: ex.category ?? null,
            primary_muscles: ex.primary_muscles ?? [],
            secondary_muscles: ex.secondary_muscles ?? [],
            difficulty: ex.difficulty ?? null,
            force: ex.force ?? null,
            mechanic: ex.mechanic ?? null,
            steps: (ex.steps ?? []).filter((s) => typeof s === "string" && s.trim()),
            video_count: ex.video_count ?? (Array.isArray(ex.videos) ? ex.videos.filter((v) => v?.url).length : null),
            detail_synced_at: new Date().toISOString(),
          }).eq("provider", PROVIDER).eq("provider_id", id);
          if (error) throw error;
          out.refreshed++;
        } catch (e) {
          if (e instanceof ProviderError && e.status === 404) {
            await supabase.from("exercise_catalogue").delete().eq("provider", PROVIDER).eq("provider_id", id);
            out.removed++;
          } else {
            out.errors.push(`${id}: ${e instanceof Error ? e.message : String(e)}`);
          }
        }
      }));
    }
  }

  // The 30-day rule applies whether or not we're still connected:
  // exercises gone from the list are removed, and details not refreshed
  // in time are cleared until the next refresh.
  const { count: removedCount } = await supabase
    .from("exercise_catalogue")
    .delete({ count: "exact" })
    .eq("provider", PROVIDER)
    .lt("listed_at", daysAgo(KEEP_DAYS));
  out.removed += removedCount ?? 0;
  const { count: clearedCount } = await supabase
    .from("exercise_catalogue")
    .update({ steps: [], primary_muscles: [], secondary_muscles: [], category: null, difficulty: null, force: null, mechanic: null, video_count: null, detail_synced_at: null }, { count: "exact" })
    .eq("provider", PROVIDER)
    .lt("detail_synced_at", daysAgo(KEEP_DAYS));
  out.cleared = clearedCount ?? 0;

  const { count: total } = await supabase.from("exercise_catalogue").select("provider_id", { count: "exact", head: true }).eq("provider", PROVIDER);
  out.total = total ?? 0;
  if (out.errors.length > 5) out.errors = [...out.errors.slice(0, 5), `…and ${out.errors.length - 5} more`];
  return out;
}
