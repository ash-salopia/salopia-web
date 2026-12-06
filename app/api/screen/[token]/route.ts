import { NextResponse } from "next/server";
import { unstable_noStore as noStore } from "next/cache";
import { createServiceRoleClient } from "@/lib/supabase-service";
import { planAllows } from "@/lib/billing/features";
import { selectOrgSettingsRow, mergeOrgSettings } from "@/lib/data/settings";
import { buildLeaderboards, ageInYears, type LbAthlete, type LeaderboardBoard } from "@/lib/leaderboards";
import { challengeMetricUnit, type MetricKey } from "@/lib/cardio-metrics";
import { resolveBranding, DEFAULT_BRANDING } from "@/types/branding";
import {
  mergeScreenSettings, screenName,
  type ScreenData, type ScreenBoard, type ScreenPB, type ScreenChallenge, type ScreenCompetition, type ScreenNotice,
} from "@/lib/gym-screen";

// Data for the Gym Screen TV display (0149). Public - the TV has no login -
// so the private token in the URL is the only key: it resolves to exactly
// one organisation, and every read below is scoped to that organisation
// (and to the chosen group). Read-only, first names by default, and
// nothing an athlete has hidden from the feed.

export const dynamic = "force-dynamic";

// Bands are "12–13", "16–17", "18+": 18+ is adults, everything else youth.
function columnLabel(sex: "male" | "female", band: string): string {
  const adult = band.startsWith("18");
  return adult ? (sex === "male" ? "Men" : "Women") : sex === "male" ? "Boys" : "Girls";
}

/** One TV slide per (board, age band) with at least two people on it. */
function toScreenBoards(boards: LeaderboardBoard[], firstNamesOnly: boolean): ScreenBoard[] {
  const out: ScreenBoard[] = [];
  for (const b of boards) {
    const bands = Array.from(new Set(b.entries.map((e) => e.bandLabel)));
    for (const band of bands) {
      const inBand = b.entries.filter((e) => e.bandLabel === band);
      if (inBand.length < 2) continue;
      const columns = (["male", "female"] as const)
        .map((sex) => ({
          label: columnLabel(sex, band),
          rows: inBand
            .filter((e) => e.sex === sex)
            .sort((x, y) => x.rank - y.rank)
            .slice(0, 5)
            .map((e) => ({ rank: e.rank, name: firstNamesOnly || !e.lastInitial ? e.firstName : `${e.firstName} ${e.lastInitial}`, value: e.displayValue })),
        }))
        .filter((c) => c.rows.length > 0);
      out.push({
        id: `${b.id}:${band}`,
        title: b.title,
        subtitle: [b.mode === "relative" ? "Relative to bodyweight" : b.mode === "absolute" ? "Heaviest lift" : null, band === "18+" ? "Senior (18+)" : `Ages ${band}`].filter(Boolean).join(" · "),
        columns,
      });
    }
  }
  return out;
}

function pbValue(p: { pb_type: string; weight_kg: number | null; reps: number | null; time_seconds: number | null }): string {
  if (p.time_seconds != null) {
    const m = Math.floor(p.time_seconds / 60);
    const s = Math.round(p.time_seconds % 60);
    return m > 0 ? `${m}m ${s}s` : `${p.time_seconds}s`;
  }
  if (p.weight_kg != null) return `${p.weight_kg}kg${p.reps ? ` × ${p.reps}` : ""}`;
  if (p.reps != null) return `${p.reps} reps`;
  return "";
}

function addDays(iso: string, n: number): string {
  const d = new Date(iso + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export async function GET(_req: Request, ctx: { params: Promise<{ token: string }> }) {
  noStore();
  const { token } = await ctx.params;
  if (!/^[a-f0-9]{32,64}$/.test(token ?? "")) return NextResponse.json({ error: "Screen not found" }, { status: 404 });

  const sb = createServiceRoleClient();
  const { data: screen } = await sb.from("gym_screens").select("organisation_id, settings").eq("token", token).maybeSingle();
  if (!screen) return NextResponse.json({ error: "Screen not found" }, { status: 404 });
  const orgId = screen.organisation_id as string;

  const { data: org } = await sb.from("organisations").select("name, tier, branding, plan").eq("id", orgId).single();
  const b = org ? resolveBranding({ name: org.name, tier: org.tier ?? "standard", branding: org.branding ?? {}, plan: org.plan }) : DEFAULT_BRANDING;
  const branding = { displayName: b.isPremium ? b.displayName : org?.name ?? b.displayName, logoUrl: b.logoUrl, primaryColor: b.primaryColor, showCredit: b.showReportCredit };
  const settings = mergeScreenSettings(screen.settings);

  const base: ScreenData = { orgName: org?.name ?? "", branding, settings, boards: [], pbs: [], challenge: null, competitions: [], announcements: [], notices: [] };
  if (!planAllows(org?.plan, "gym_screen")) return NextResponse.json({ ...base, locked: true }, { headers: { "Cache-Control": "no-store" } });

  const row = await selectOrgSettingsRow(sb, orgId);
  const orgSettings = mergeOrgSettings(row?.settings ?? null, row?.plan ?? null);
  const today = new Date().toISOString().slice(0, 10);
  const on = new Set(settings.sections);

  // Athletes in scope: the org's active roster, narrowed to the chosen group.
  const { data: athleteRows } = await sb
    .from("athletes")
    .select("id, name, sex, date_of_birth, bodyweight_kg, hide_pbs_from_feed, feed_first_name_only, pb_hidden")
    .eq("organisation_id", orgId)
    .eq("archived", false);
  let athletes = athleteRows ?? [];
  if (settings.groupId) {
    const { data: group } = await sb.from("groups").select("id").eq("id", settings.groupId).eq("organisation_id", orgId).maybeSingle();
    if (group) {
      const { data: members } = await sb.from("group_members").select("athlete_id").eq("group_id", group.id);
      const ids = new Set((members ?? []).map((m) => m.athlete_id as string));
      athletes = athletes.filter((a) => ids.has(a.id as string));
    }
  }
  const byId = new Map(athletes.map((a) => [a.id as string, a]));
  const ids = athletes.map((a) => a.id as string);
  const nameOf = (id: string) => {
    const a = byId.get(id);
    return a ? screenName(a.name as string, settings.firstNamesOnly, !!a.feed_first_name_only) : "";
  };
  const none = ["00000000-0000-0000-0000-000000000000"];
  const idsOrNone = ids.length ? ids : none;

  const jobs: Promise<void>[] = [];

  if (on.has("leaderboards") && orgSettings.leaderboards_enabled && ids.length) {
    jobs.push((async () => {
      const lbAthletes: LbAthlete[] = athletes.map((a) => ({
        id: a.id as string,
        name: (a.name as string) ?? "",
        sex: (a.sex as "male" | "female" | null) ?? null,
        age: ageInYears(a.date_of_birth as string | null, today),
        bodyweightKg: (a.bodyweight_kg as number | null) ?? null,
        hideFromFeed: !!a.hide_pbs_from_feed,
        firstNameOnly: settings.firstNamesOnly || !!a.feed_first_name_only,
      }));
      const { data: metrics } = await sb.from("test_metrics").select("id").eq("organisation_id", orgId);
      const picked = orgSettings.leaderboards.test_metrics;
      let metricIds = (metrics ?? []).map((m) => m.id as string);
      if (picked) metricIds = metricIds.filter((id) => picked.includes(id));
      const { boards } = await buildLeaderboards(
        sb,
        { strengthExercises: orgSettings.leaderboards.strength_exercises, testMetrics: picked },
        lbAthletes,
        { athleteIds: ids, metricIds: metricIds.length ? metricIds : none },
      );
      base.boards = toScreenBoards(boards, settings.firstNamesOnly);
    })());
  }

  if (on.has("pbs") && orgSettings.pb_enabled !== false) {
    jobs.push((async () => {
      const { data } = await sb
        .from("personal_bests")
        .select("athlete_id, exercise_name, pb_type, weight_kg, reps, time_seconds, date, created_at")
        .in("athlete_id", idsOrNone)
        .in("pb_type", ["weight", "bw_reps", "bw_time"])
        .gte("date", addDays(today, -settings.pbDays))
        .order("date", { ascending: false })
        .order("created_at", { ascending: false })
        .limit(300);
      const seen = new Set<string>();
      const pbs: ScreenPB[] = [];
      for (const p of data ?? []) {
        const a = byId.get(p.athlete_id as string);
        if (!a || a.hide_pbs_from_feed) continue;
        const hidden = ((a.pb_hidden as string[] | null) ?? []).map((x) => x.toLowerCase());
        const ex = (p.exercise_name as string) ?? "";
        if (hidden.includes(ex.toLowerCase())) continue;
        const k = `${p.athlete_id}::${ex.toLowerCase()}`;
        if (seen.has(k)) continue;
        seen.add(k);
        pbs.push({ name: nameOf(p.athlete_id as string), exercise: ex, value: pbValue(p as never), date: p.date as string });
        if (pbs.length >= 27) break;
      }
      base.pbs = pbs;
    })());
  }

  if (on.has("challenge") && orgSettings.challenges_enabled !== false) {
    jobs.push((async () => {
      const { data: recent } = await sb
        .from("challenge_results")
        .select("challenge_id")
        .eq("organisation_id", orgId)
        .in("athlete_id", idsOrNone)
        .gte("logged_at", new Date(Date.now() - 30 * 864e5).toISOString())
        .order("logged_at", { ascending: false })
        .limit(1);
      const challengeId = recent?.[0]?.challenge_id as string | undefined;
      if (!challengeId) return;
      const [{ data: ch }, { data: results }] = await Promise.all([
        sb.from("challenges").select("name, metric_key, direction").eq("id", challengeId).eq("organisation_id", orgId).single(),
        sb.from("challenge_results").select("athlete_id, value").eq("challenge_id", challengeId).in("athlete_id", idsOrNone),
      ]);
      if (!ch) return;
      const lower = ch.direction === "lower";
      const best = new Map<string, number>();
      for (const r of results ?? []) {
        const v = Number(r.value);
        const cur = best.get(r.athlete_id as string);
        if (cur == null || (lower ? v < cur : v > cur)) best.set(r.athlete_id as string, v);
      }
      const unit = challengeMetricUnit(ch.metric_key as MetricKey);
      const ranked = [...best.entries()].sort((x, y) => (lower ? x[1] - y[1] : y[1] - x[1])).slice(0, 8);
      const challenge: ScreenChallenge = {
        name: ch.name as string,
        unit,
        rows: ranked.map(([id, v], i) => ({ rank: i + 1, name: nameOf(id), value: `${Number.isInteger(v) ? v : v.toFixed(2)}${unit ? ` ${unit}` : ""}` })),
      };
      base.challenge = challenge;
    })());
  }

  if (on.has("competitions")) {
    jobs.push((async () => {
      const { data } = await sb
        .from("competitions")
        .select("athlete_id, title, competition_date, location")
        .eq("organisation_id", orgId)
        .in("athlete_id", idsOrNone)
        .gte("competition_date", today)
        .lte("competition_date", addDays(today, 60))
        .order("competition_date")
        .limit(12);
      base.competitions = (data ?? []).map((c): ScreenCompetition => ({
        name: nameOf(c.athlete_id as string), title: c.title as string, date: c.competition_date as string, location: (c.location as string | null) ?? null,
      }));
    })());
  }

  if (on.has("announcements")) {
    jobs.push((async () => {
      let q = sb.from("announcements").select("title, body, group_id").eq("organisation_id", orgId).eq("pinned", true).order("created_at", { ascending: false }).limit(5);
      if (settings.groupId) q = q.or(`group_id.is.null,group_id.eq.${settings.groupId}`);
      else q = q.is("group_id", null);
      const { data } = await q;
      base.announcements = (data ?? []).map((a) => ({ title: a.title as string, body: (a.body as string) ?? "" }));
    })());
  }

  if (on.has("notices") || on.has("countdowns")) {
    jobs.push((async () => {
      const { data } = await sb
        .from("gym_screen_slides")
        .select("id, kind, title, body, icon, event_at, show_from, show_until, active, sort_order")
        .eq("organisation_id", orgId)
        .eq("active", true)
        .order("sort_order");
      base.notices = (data ?? []) as ScreenNotice[];
    })());
  }

  await Promise.all(jobs);
  return NextResponse.json(base, { headers: { "Cache-Control": "no-store" } });
}
