"use client";

// Squad meeting deck - the Squad Report as slides for a team meeting.
// Built from the squad report already generated on the Reporting tab (each
// athlete's ReportData + the squad boards), plus the community leaderboards
// and the latest challenge, loaded here. Positive slides only - no
// "bottom 5" - names shown as first name + surname initial, and athletes
// who hide themselves from the PB feed / leaderboards are left out of
// those slides.

import { useEffect, useState } from "react";
import { getLeaderboards } from "@/lib/data/leaderboards";
import { listChallenges, listChallengeResults } from "@/lib/data/challenges";
import { listAthletes } from "@/lib/data/athletes";
import { createClient } from "@/lib/supabase-browser";
import { rankChallengeResults } from "@/lib/challenges";
import { challengeMetricUnit } from "@/lib/cardio-metrics";
import type { LeaderboardBoard } from "@/lib/leaderboards";
import type { SquadReport, SquadAthleteInput } from "@/lib/squad-report";
import type { ReportPB } from "@/lib/report-visuals";
import type { Slide } from "@/components/present/PresentDeck";

export function shortName(full: string): string {
  const parts = full.replace(/\s*\(.*\)\s*$/, "").trim().split(/\s+/);
  return parts.length > 1 ? `${parts[0]} ${parts[parts.length - 1][0]}.` : parts[0];
}

export interface SquadExtras {
  hidden: Set<string>; // athletes who hide themselves from the PB feed / leaderboards
  boards: LeaderboardBoard[];
  challenge: { name: string; unit: string; rows: { name: string; value: number; attempts: number }[] } | null;
  // PBs set in range across the squad (one query - the squad report
  // itself doesn't carry them).
  pbs: (ReportPB & { athleteId: string })[];
}

export function useSquadExtras(athleteIds: string[] | null, range: { start: string | null; end: string | null }): SquadExtras | null {
  const [extras, setExtras] = useState<SquadExtras | null>(null);
  const key = `${(athleteIds ?? []).join(",")}|${range.start}|${range.end}`;
  useEffect(() => {
    if (!athleteIds?.length) return;
    let alive = true;
    (async () => {
      const ids = new Set(athleteIds);
      const [athletes, lb, challenges] = await Promise.all([
        listAthletes(),
        getLeaderboards().catch(() => null),
        listChallenges().catch(() => []),
      ]);
      const hidden = new Set(athletes.filter((a) => a.hide_pbs_from_feed).map((a) => a.id));
      const names = Object.fromEntries(athletes.map((a) => [a.id, a.name]));
      const boards = (lb?.enabled ? lb.boards : []).map((b) => ({ ...b, entries: b.entries.filter((e) => ids.has(e.athleteId)) })).filter((b) => b.entries.length);
      // The most recent challenge any of this squad has a result in.
      let challenge: SquadExtras["challenge"] = null;
      for (const c of [...challenges].sort((a, b) => b.created_at.localeCompare(a.created_at))) {
        const results = (await listChallengeResults(c.id).catch(() => [])).filter((r) => ids.has(r.athlete_id) && !hidden.has(r.athlete_id));
        if (!results.length) continue;
        const ranked = rankChallengeResults(results, names, c.direction).slice(0, 5);
        challenge = { name: c.name, unit: challengeMetricUnit(c.metric_key), rows: ranked.map((r) => ({ name: shortName(r.athleteName), value: r.value, attempts: r.attempts })) };
        break;
      }
      let pbQ = createClient().from("personal_bests").select("athlete_id, exercise_name, weight_kg, reps, time_seconds, date, pb_type")
        .in("athlete_id", athleteIds).in("pb_type", ["weight", "bw_reps", "bw_time"]);
      if (range.start) pbQ = pbQ.gte("date", range.start);
      if (range.end) pbQ = pbQ.lte("date", range.end);
      const { data: pbRows } = await pbQ;
      const pbs = (pbRows ?? []).map((r: any) => ({
        athleteId: r.athlete_id as string,
        exercise: r.exercise_name as string,
        date: r.date as string,
        kind: (r.pb_type === "bw_reps" ? "bw_reps" : r.pb_type === "bw_time" ? "bw_time" : "weight") as ReportPB["kind"],
        weightKg: r.weight_kg != null ? Number(r.weight_kg) : null,
        reps: r.reps ?? null,
        timeSeconds: r.time_seconds != null ? Number(r.time_seconds) : null,
      }));
      if (alive) setExtras({ hidden, boards, challenge, pbs });
    })().catch(() => {});
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return extras;
}

function pbValue(pb: ReportPB): string {
  if (pb.kind === "weight" && pb.weightKg != null) return `${pb.weightKg}kg${pb.reps ? ` × ${pb.reps}` : ""}`;
  if (pb.kind === "bw_reps" && pb.reps != null) return `${pb.reps} reps`;
  if (pb.kind === "bw_time" && pb.timeSeconds != null) return `${pb.timeSeconds}s`;
  return "PB";
}

export function buildSquadMeetingSlides(p: {
  squadName: string;
  rangeLabel: string;
  athletes: SquadAthleteInput[];
  report: SquadReport;
  extras: SquadExtras | null;
  focus: string;
  onFocusChange: (v: string) => void;
  accent: string;
}): Slide[] {
  const hidden = p.extras?.hidden ?? new Set<string>();
  const slides: Slide[] = [];
  // Team totals straight from each athlete's report: programmed sessions
  // completed (every session type) and strength tonnage.
  const stats = p.athletes.flatMap((a) => Object.values(a.data.sessionTypeStats ?? {}));
  const sessions = stats.reduce((t, x) => t + x.completedCount, 0);
  const prescribed = stats.reduce((t, x) => t + x.prescribedCount, 0);
  const avgCompletion = prescribed ? Math.round((sessions / prescribed) * 100) : null;
  const tonnes = Math.round(p.athletes.reduce((t, a) => t + Object.values(a.data.exMap ?? {}).flat().reduce((u, r) => u + (r.ttl || 0), 0), 0) / 1000);
  const names = new Map(p.athletes.map((a) => [a.athleteId, a.athleteName]));
  // One card per athlete per lift: their latest PB on it in the range
  // (a lift PB'd three times shows once, at its newest best).
  const latestPb = new Map<string, NonNullable<typeof p.extras>["pbs"][number]>();
  for (const pb of p.extras?.pbs ?? []) {
    if (hidden.has(pb.athleteId)) continue;
    const k = `${pb.athleteId}|${pb.exercise.toLowerCase()}`;
    const cur = latestPb.get(k);
    if (!cur || pb.date > cur.date) latestPb.set(k, pb);
  }
  const pbs = [...latestPb.values()]
    .map((pb) => ({ ...pb, who: shortName(names.get(pb.athleteId) ?? "") }))
    .sort((a, b) => b.date.localeCompare(a.date));
  const pbTotal = p.extras?.pbs.length ?? 0;

  slides.push({
    id: "title", label: "Title", bare: true,
    notes: "Welcome everyone. Today: what we've done as a group, PBs, top movers, then the focus for the next block.",
    render: () => (
      <div style={sx.titleWrap}>
        <div style={{ ...sx.kicker, color: p.accent }}>Squad meeting</div>
        <div style={sx.bigName}>{p.squadName}</div>
        <div style={sx.titleSub}>{p.rangeLabel} · {p.athletes.length} athletes</div>
      </div>
    ),
  });

  slides.push({
    id: "snapshot", label: "Team snapshot", title: "What we did together",
    notes: "The group's work as a whole - credit the consistency.",
    render: () => (
      <div style={sx.tiles}>
        <Tile label="Sessions completed" value={String(sessions)} accent={p.accent} />
        <Tile label="Average completion" value={avgCompletion == null ? "-" : `${avgCompletion}%`} accent={p.accent} />
        <Tile label="Tonnes lifted" value={`${tonnes}t`} accent={p.accent} />
        <Tile label="Personal bests" value={p.extras ? String(pbTotal) : "…"} accent={p.accent} />
      </div>
    ),
  });

  if (pbs.length) {
    slides.push({
      id: "pbs", label: "PBs this block", title: `${pbs.length} personal best${pbs.length === 1 ? "" : "s"}`,
      notes: "Read these out - a round of applause works.",
      render: () => (
        <div style={sx.pbGrid}>
          {pbs.slice(0, 12).map((pb, i) => (
            <div key={i} style={sx.pbCard}>
              <div style={sx.pbWho}>{pb.who}</div>
              <div style={sx.pbEx}>{pb.exercise}</div>
              <div style={{ ...sx.pbVal, color: p.accent }}>{pbValue(pb)}</div>
            </div>
          ))}
        </div>
      ),
    });
  }

  const improved = p.report.e1rmImproved.length ? p.report.e1rmImproved : p.report.ttlImproved;
  if (improved.length) {
    slides.push({
      id: "improved", label: "Top movers", title: "Top movers",
      notes: "Biggest improvement on each athlete's best-progressed lift.",
      render: () => (
        <Ranked rows={improved.slice(0, 5).map((r) => ({ name: shortName(r.athleteName), detail: r.exerciseName, value: `+${r.pct.toFixed(1)}%` }))} accent={p.accent} />
      ),
    });
  }
  if (p.report.completionTop.length) {
    slides.push({
      id: "consistent", label: "Most consistent", title: "Most consistent",
      notes: "Turning up wins. Credit the athletes who completed the most of their programme.",
      render: () => (
        <Ranked rows={p.report.completionTop.slice(0, 5).map((r) => ({ name: shortName(r.athleteName), detail: `${r.completedSessions} of ${r.totalSessions} sessions`, value: `${Math.round(r.pct)}%` }))} accent={p.accent} />
      ),
    });
  }
  // Leaderboards are split by sex, so each card is one board for one sex.
  const cards = (p.extras?.boards ?? []).flatMap((b) => (["male", "female"] as const).map((sex) => ({
    id: `${b.id}-${sex}`,
    title: `${b.title}${b.mode === "relative" ? " · ×BW" : b.mode === "absolute" ? " · kg" : ""}`,
    sex: sex === "male" ? "Male" : "Female",
    lowerIsBetter: b.lowerIsBetter,
    entries: b.entries.filter((e) => e.sex === sex),
  }))).filter((c) => c.entries.length >= 2).slice(0, 6);
  if (cards.length) {

    slides.push({
      id: "leaderboards", label: "Leaderboards", title: "Leaderboards",
      notes: "Top 3 in the squad on each leaderboard (age group and sex as on the Community leaderboards).",
      render: () => (
        <div style={sx.boardGrid}>
          {cards.map((b) => {
            const top = [...b.entries].sort((x, y) => (b.lowerIsBetter ? x.value - y.value : y.value - x.value)).slice(0, 3);
            return (
              <div key={b.id} style={sx.boardCard}>
                <div style={sx.boardTitle}>{b.title}<span style={sx.boardSex}> · {b.sex}</span></div>
                {top.map((e, i) => (
                  <div key={e.athleteId} style={sx.boardRow}>
                    <span style={{ ...sx.boardRank, color: i === 0 ? p.accent : "var(--mute)" }}>{i + 1}</span>
                    <span style={{ flex: 1 }}>{shortName(e.name)}</span>
                    <span style={{ fontWeight: 800 }}>{e.displayValue}</span>
                  </div>
                ))}
              </div>
            );
          })}
        </div>
      ),
    });
  }
  if (p.extras?.challenge) {
    const c = p.extras.challenge;
    slides.push({
      id: "challenge", label: "Challenge", title: c.name,
      notes: "Latest challenge - who's leading, and the next chance to beat it.",
      render: () => <Ranked rows={c.rows.map((r) => ({ name: r.name, detail: r.attempts > 1 ? `${r.attempts} attempts` : "", value: `${r.value}${c.unit ? ` ${c.unit}` : ""}` }))} accent={p.accent} />,
    });
  }
  slides.push({
    id: "focus", label: "Next block focus", title: "Focus for the next block",
    notes: "Type the focus live, or before the meeting.",
    maxZoom: 1.3,
    render: () => (
      <textarea
        value={p.focus}
        onChange={(e) => p.onFocusChange(e.target.value)}
        placeholder="e.g. Sprint mechanics twice a week · every session logged · sleep 8+ hours before matches"
        style={sx.focus}
      />
    ),
  });
  return slides;
}

function Tile({ label, value, accent }: { label: string; value: string; accent: string }) {
  return (
    <div style={sx.tile}>
      <div style={{ ...sx.tileValue, color: accent }}>{value}</div>
      <div style={sx.tileLabel}>{label}</div>
    </div>
  );
}

function Ranked({ rows, accent }: { rows: { name: string; detail: string; value: string }[]; accent: string }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      {rows.map((r, i) => (
        <div key={i} style={sx.rankRow}>
          <span style={{ ...sx.rankNum, color: i === 0 ? accent : "var(--mute)" }}>{i + 1}</span>
          <span style={sx.rankName}>{r.name}</span>
          <span style={sx.rankDetail}>{r.detail}</span>
          <span style={{ ...sx.rankValue, color: accent }}>{r.value}</span>
        </div>
      ))}
    </div>
  );
}

const sx: Record<string, React.CSSProperties> = {
  titleWrap: { flex: 1, display: "flex", flexDirection: "column", justifyContent: "center", gap: 18 },
  kicker: { fontSize: 22, fontWeight: 800, letterSpacing: "0.18em", textTransform: "uppercase" },
  bigName: { fontSize: 88, fontWeight: 900, lineHeight: 1 },
  titleSub: { fontSize: 26, color: "var(--mute)" },
  tiles: { display: "grid", gridTemplateColumns: "repeat(2, 1fr)", gap: 14 },
  tile: { background: "var(--panel)", border: "1px solid var(--line)", borderRadius: 14, padding: "20px 22px" },
  tileValue: { fontSize: 44, fontWeight: 900, lineHeight: 1 },
  tileLabel: { fontSize: 14, color: "var(--mute)", marginTop: 8, textTransform: "uppercase", letterSpacing: "0.06em", fontWeight: 700 },
  pbGrid: { display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 10 },
  pbCard: { background: "var(--panel)", border: "1px solid var(--line)", borderTop: "3px solid #e0b43a", borderRadius: 12, padding: "12px 14px" },
  pbWho: { fontSize: 16, fontWeight: 800 },
  pbEx: { fontSize: 12, color: "var(--mute)", marginTop: 2 },
  pbVal: { fontSize: 22, fontWeight: 900, marginTop: 6 },
  rankRow: { display: "flex", alignItems: "center", gap: 14, background: "var(--panel)", border: "1px solid var(--line)", borderRadius: 12, padding: "12px 16px" },
  rankNum: { fontSize: 26, fontWeight: 900, width: 28 },
  rankName: { fontSize: 20, fontWeight: 800, flex: "0 0 auto" },
  rankDetail: { fontSize: 14, color: "var(--mute)", flex: 1 },
  rankValue: { fontSize: 22, fontWeight: 900 },
  boardGrid: { display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 10 },
  boardCard: { background: "var(--panel)", border: "1px solid var(--line)", borderRadius: 12, padding: "12px 14px" },
  boardTitle: { fontSize: 12, fontWeight: 800, textTransform: "uppercase", letterSpacing: "0.05em", color: "var(--mute)", marginBottom: 8 },
  boardRow: { display: "flex", gap: 10, fontSize: 15, padding: "3px 0" },
  boardRank: { fontWeight: 900, width: 16 },
  boardSex: { fontWeight: 600, textTransform: "none", letterSpacing: 0 },
  focus: { width: "100%", minHeight: 260, boxSizing: "border-box", background: "var(--panel)", color: "var(--text)", border: "1px solid var(--line)", borderRadius: 14, padding: 18, fontSize: 22, lineHeight: 1.5, fontFamily: "inherit", resize: "none" },
};
