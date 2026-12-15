"use client";

// Athlete review deck - the Training Report as slides for a 1:1 review.
// Everything comes from the report already on screen (ReportModal passes
// its own computed data in), plus the athlete's latest test, loaded here.
// Coach-only slides (skipped/swapped sessions, availability) hide while
// the deck is "athlete-facing".

import { testChange, deltaText, pctText, changeColour, noiseNote } from "@/lib/test-change";
import { useEffect, useState } from "react";
import { createClient } from "@/lib/supabase-browser";
import { listTestMetrics, listTestSessions, listBenchmarksForMetric, buildTestReportView, formatTestValue, progressCommentary, RAG_COLOR, RAG_LABEL, type TestReportView } from "@/lib/data/testing";
import { usePlanAllows } from "@/lib/billing/use-plan";
import {
  HeadlineCards, PBWall, ProgressBars, SmallMultiples, ConsistencyCalendar, WeeklySessionsChart,
  CompetitionStrip, CoachVerdict, GoalProgressList, ReadinessPanel, AdherenceList,
  type ProgressRow, type TrendSeries, type Verdict,
} from "@/components/reports/ReportVisuals";
import type { VisualSummary } from "@/lib/report-visuals";
import type { Slide } from "@/components/present/PresentDeck";

function fmtRange(start: string | null, end: string | null): string {
  const f = (iso: string) => new Date(iso + "T12:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
  return start && end ? `${f(start)} - ${f(end)}` : "All time";
}

/** The athlete's latest test against the one before, rated where the plan includes norms. */
export function useAthleteTesting(athleteId: string | undefined): TestReportView | null {
  const allows = usePlanAllows();
  const normsOn = allows("norms");
  const [view, setView] = useState<TestReportView | null>(null);
  useEffect(() => {
    if (!athleteId) return;
    let alive = true;
    (async () => {
      const supabase = createClient();
      const [{ data: athlete }, metrics, sessions] = await Promise.all([
        supabase.from("athletes").select("sex, date_of_birth").eq("id", athleteId).single(),
        listTestMetrics(),
        listTestSessions(athleteId),
      ]);
      if (!alive || !athlete || sessions.length === 0) return;
      const used = new Set(sessions.flatMap((s) => (s.results ?? []).map((r) => r.test_metric_id)));
      const usedMetrics = metrics.filter((m) => used.has(m.id) || m.name.toLowerCase().includes("relative"));
      const bms = await Promise.all(usedMetrics.map(async (m) => [m.id, await listBenchmarksForMetric(m.id)] as const));
      if (!alive) return;
      setView(buildTestReportView(athlete, sessions, usedMetrics, Object.fromEntries(bms), { kind: "previous" }, { norms: normsOn }));
    })().catch(() => {});
    return () => { alive = false; };
  }, [athleteId, normsOn]);
  return view;
}

export function buildAthleteReviewSlides(p: {
  athleteName: string;
  athleteGroup?: string;
  rangeStart: string | null;
  rangeEnd: string | null;
  visual: VisualSummary | undefined;
  previousLabel: string | null;
  progressRows: ProgressRow[];
  trendSeries: TrendSeries[];
  unit: string;
  decimals: number;
  verdict: Verdict;
  onVerdictChange: (v: Verdict) => void;
  verdictLoading?: boolean;
  testing: TestReportView | null;
  availability?: string | null; // RTP status line, coach-only
  accent: string;
}): Slide[] {
  const v = p.visual;
  const slides: Slide[] = [];
  const first = p.athleteName.split(/\s+/)[0];

  slides.push({
    id: "title",
    label: "Title",
    bare: true,
    notes: `Welcome ${first}. Set the scene: this is a review of ${fmtRange(p.rangeStart, p.rangeEnd)}.`,
    render: () => (
      <div style={sx.titleWrap}>
        <div style={{ ...sx.kicker, color: p.accent }}>Training review</div>
        <div style={sx.bigName}>{p.athleteName}</div>
        <div style={sx.titleSub}>{p.athleteGroup ? `${p.athleteGroup} · ` : ""}{fmtRange(p.rangeStart, p.rangeEnd)}</div>
        {v?.competitions?.[0] && (
          <div style={{ ...sx.chip, borderColor: p.accent }}>
            Next up: {v.competitions[0].title} in {v.competitions[0].daysAway} days
          </div>
        )}
      </div>
    ),
  });

  if (v?.headline) {
    slides.push({
      id: "headline", label: "The block in numbers",
      notes: "Start with the big picture: sessions, completion, PBs and effort - and how that compares with the block before.",
      render: () => <HeadlineCards headline={v.headline} previous={v.previous} previousLabel={p.previousLabel} />,
    });
  }
  if (v?.pbs?.length) {
    slides.push({
      id: "pbs", label: "Personal bests", title: `${v.pbs.length} personal best${v.pbs.length === 1 ? "" : "s"}`,
      notes: "Celebrate these. Ask which one they're proudest of.",
      render: () => <PBWall pbs={v.pbs} max={9} />,
    });
  }
  if (p.progressRows.length) {
    slides.push({
      id: "progress", label: "Strength progress",
      notes: "Top movers first. Where something has stalled, ask how it has felt before deciding what to change.",
      // Lifts that moved, when there are enough of them - a wall of 0.0% rows
      // (one session in range) says nothing on a big screen.
      render: () => {
        const moved = p.progressRows.filter((r) => Math.abs(r.pct) >= 0.05);
        return <ProgressBars rows={(moved.length >= 3 ? moved : p.progressRows).slice(0, 8)} unit={p.unit} decimals={p.decimals} />;
      },
    });
  }
  if (p.trendSeries.length) {
    slides.push({
      id: "trends", label: "Exercise trends",
      notes: "Week-by-week shape of the main lifts.",
      render: () => <SmallMultiples series={p.trendSeries.slice(0, 6)} unit={p.unit} decimals={p.decimals} />,
    });
  }
  if (p.testing && p.testing.ratedRows.length) {
    const t = p.testing;
    slides.push({
      id: "testing", label: "Testing",
      title: t.compare ? `Testing ${t.compare.label.replace(/\s*\(.*\)$/, "")}` : "Testing",
      notes: "Latest test against the one before. Green = better. Link any drop back to training load or how they felt on the day.",
      render: () => <TestingTable view={t} />,
    });
  }
  if (v?.readiness) {
    slides.push({
      id: "readiness", label: "Readiness and recovery",
      notes: "How sleep, energy and soreness tracked against training. Anything to adjust day to day?",
      render: () => <ReadinessPanel readiness={v.readiness!} />,
    });
  }
  if (v?.days?.length) {
    slides.push({
      id: "consistency", label: "Consistency",
      notes: "Turning up is the foundation. Point out the good streaks first.",
      render: () => (
        <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          <ConsistencyCalendar days={v.days} />
          {v.weekly?.length ? <WeeklySessionsChart weekly={v.weekly} /> : null}
        </div>
      ),
    });
  }
  if (v?.adherence?.length) {
    slides.push({
      id: "adherence", label: "Skipped & swapped", coachOnly: true,
      notes: "Coach-only: which programmed exercises get skipped or swapped most.",
      render: () => <AdherenceList rows={v.adherence} max={8} />,
    });
  }
  if (p.availability) {
    slides.push({
      id: "availability", label: "Availability", coachOnly: true,
      notes: "Coach-only: current availability / return-to-play status.",
      render: () => <div style={sx.statement}>{p.availability}</div>,
    });
  }
  slides.push({
    id: "verdict", label: "Coach's summary",
    notes: "Agree these together - you can edit the boxes live on the slide.",
    render: () => <CoachVerdict value={p.verdict} onChange={p.onVerdictChange} loading={p.verdictLoading} />,
  });
  if (v?.goals?.length || v?.competitions?.length) {
    slides.push({
      id: "next", label: "Goals and what's next",
      notes: "Finish on the goals and the next block. What's the one focus?",
      render: () => (
        <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          {v.competitions?.length ? <CompetitionStrip competitions={v.competitions} /> : null}
          {v.goals?.length ? <GoalProgressList goals={v.goals} /> : null}
        </div>
      ),
    });
  }
  return slides;
}

function TestingTable({ view }: { view: TestReportView }) {
  const rows = view.ratedRows.slice(0, 9);
  const locked = !!view.normsLocked;
  return (
    <table style={sx.table}>
      <thead>
        <tr>
          <th style={{ ...sx.th, textAlign: "left" }}>Test</th>
          {view.compare && <th style={sx.th}>{view.compare.shortLabel}</th>}
          <th style={sx.th}>Now</th>
          {view.compare && <th style={sx.th}>Change</th>}
          <th style={sx.th}>{locked ? "" : "Rating"}</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => {
          const change = testChange(r.metric, r.latest, r.prev);
          const rag = r.eliteRag ?? r.popRag;
          return (
            <tr key={r.key} style={sx.tr}>
              <td style={{ ...sx.td, textAlign: "left", fontWeight: 700 }}>{r.label}</td>
              {view.compare && <td style={{ ...sx.td, color: "var(--mute)" }}>{r.prev == null ? "-" : formatTestValue(r.prev, r.metric.unit)}</td>}
              <td style={{ ...sx.td, fontWeight: 800 }}>{formatTestValue(r.latest, r.metric.unit)}</td>
              {view.compare && (
                <td style={{ ...sx.td, fontWeight: 700, color: changeColour(change, { better: "#1baf7a", worse: "#e0566b", neutral: "var(--mute)" }) }} title={noiseNote(change)}>
                  {change == null ? "-" : deltaText(change)}
                  {change?.pct != null && change.delta !== 0 && <span style={{ fontSize: "0.75em", fontWeight: 600, marginLeft: 6 }}>{pctText(r.metric, change)}</span>}
                </td>
              )}
              <td style={sx.td}>
                {r.zone ? <span style={{ ...sx.badge, background: r.zone.colour }}>{r.zone.label}</span>
                  : rag ? <span style={{ ...sx.badge, background: RAG_COLOR[rag] }}>{RAG_LABEL[rag]}</span>
                  : locked ? <span style={{ color: "var(--mute)", fontSize: 11 }}>{progressCommentary(r.metric, r.latest, r.prev, null).split(" - ")[0]}</span> : null}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

const sx: Record<string, React.CSSProperties> = {
  titleWrap: { flex: 1, display: "flex", flexDirection: "column", justifyContent: "center", gap: 18 },
  kicker: { fontSize: 22, fontWeight: 800, letterSpacing: "0.18em", textTransform: "uppercase" },
  bigName: { fontSize: 88, fontWeight: 900, lineHeight: 1, letterSpacing: "-0.01em" },
  titleSub: { fontSize: 26, color: "var(--mute)" },
  chip: { alignSelf: "flex-start", fontSize: 20, fontWeight: 700, border: "2px solid", borderRadius: 999, padding: "8px 18px" },
  statement: { fontSize: 22, lineHeight: 1.5 },
  table: { width: "100%", borderCollapse: "collapse", fontSize: 14 },
  th: { fontSize: 10, textTransform: "uppercase", color: "var(--mute)", padding: "6px 8px", textAlign: "center" },
  tr: { borderTop: "1px solid var(--line)" },
  td: { padding: "7px 8px", textAlign: "center" },
  badge: { color: "#fff", fontSize: 10, fontWeight: 800, borderRadius: 5, padding: "3px 8px", textTransform: "uppercase", whiteSpace: "nowrap" },
};
