// Vector PDF version of a single athlete's Test Report — for the group
// session's "Download all as PDF ZIP" flow (one file per athlete,
// zipped, same as the Reporting tab's bulk export). Tables only, no
// charts. Numbers come from lib/data/testing.ts's buildTestReportView,
// identical to the on-screen TestReportBody.
"use client";

import { testChange, deltaText, pctText, changeColour, CHANGE_COLOUR } from "@/lib/test-change";
import { Document, Page, View, Text, StyleSheet } from "@react-pdf/renderer";
import BrandHeader from "@/components/reports/pdf/pdf-brand-header";
import CreditFooter from "@/components/reports/pdf/pdf-credit-footer";
import { RAG_COLOR, RAG_LABEL, RAG_ORDER, ragCommentary, progressCommentary, formatTestValue, isSingleLeg, groupRowsByMetric, type TestReportView, type RatingScope } from "@/lib/data/testing";
import type { RagStatus } from "@/types";
import { DEFAULT_BRANDING, type ResolvedBranding } from "@/types/branding";

const ASYM_COLOR: Record<string, string> = { normal: "#2E9E5B", monitor: "#FB8C00", concern: "#E53935" };

function fmtDate(iso: string): string {
  return new Date(iso + "T12:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

export interface TestReportPdfProps {
  athleteName: string;
  athleteGroup?: string | null;
  athleteSex: "male" | "female" | null;
  view: TestReportView;
  ratingScope?: RatingScope;
  branding?: ResolvedBranding;
}

export default function TestReportPdf({
  athleteName, athleteGroup, athleteSex, view, ratingScope = "both", branding = DEFAULT_BRANDING,
}: TestReportPdfProps) {
  const { athleteAge, latestSession, ratedRows, asymmetryRows, compare, sources = [] } = view;
  const accent = branding.primaryColor || "#1f6fd6";
  // Plans without norm ratings: no rating columns; results explained by progress.
  const locked = !!view.normsLocked;
  const showElite = !locked && ratingScope !== "population";
  const showPop = !locked && ratingScope !== "elite";
  const zoneCol = locked && ratedRows.some((r) => r.zone);

  return (
    <Document title={`${athleteName} - Physical Testing Report`}>
      <Page size="A4" style={s.page} wrap>
        <CreditFooter branding={branding} />
        <View style={s.brandRow}>
          <BrandHeader branding={branding} />
          <Text style={s.athleteLine}>{athleteName}{athleteGroup ? ` · ${athleteGroup}` : ""} — Physical Testing Report</Text>
        </View>

        <View style={s.metaBar}>
          <Meta label="AGE AT TEST" value={athleteAge != null ? `${athleteAge} yrs` : "—"} accent={accent} />
          <Meta label="SEX" value={athleteSex ? (athleteSex === "male" ? "Male" : "Female") : "—"} accent={accent} />
          <Meta label="BODY MASS" value={latestSession?.bodyweight_kg ? `${latestSession.bodyweight_kg}kg` : "Not recorded"} accent={accent} />
          <Meta label="TEST DATE" value={latestSession ? fmtDate(latestSession.date) : "—"} accent={accent} />
        </View>

        {!locked && (
          <View style={s.legendBar}>
            <Text style={[s.legendLabel, { color: accent }]}>RATING KEY</Text>
            {RAG_ORDER.map((r) => (
              <Text key={r} style={[s.legendBadge, { backgroundColor: RAG_COLOR[r] }]}>{RAG_LABEL[r].toUpperCase()}</Text>
            ))}
          </View>
        )}

        {compare && <Text style={s.compareNote}>{compare.shortLabel} = {compare.label.replace(/^vs /, "")}. Now = this test. Change and % change: green = improvement, red = drop, grey = within normal day-to-day variation for that test.</Text>}

        <Text style={[s.disclaimer, { borderLeftColor: accent }]}>
          These results represent a snapshot on a single testing day. Physical performance can be influenced by fatigue,
          sleep, nutrition, hydration, and time of day. Where scores appear to have declined between sessions, this may
          reflect day-to-day variation. Interpret alongside training load and overall wellbeing.
        </Text>

        {ratedRows.length === 0 ? (
          <Text style={s.emptyNote}>{locked ? "No test results logged yet." : "No rated test results logged yet."}</Text>
        ) : (
          <>
            {/* Wrapped in one View so the header row can repeat ("fixed")
                on every page the table runs onto - and only those. */}
            <View>
            <View style={s.tHeadRow} fixed minPresenceAhead={30}>
              <Text style={[s.tCell, s.tHead, s.colTest]}>Test</Text>
              {compare ? (
                <>
                  <Text style={[s.tCell, s.tHead, s.colNum]}>{compare.shortLabel}</Text>
                  <Text style={[s.tCell, s.tHead, s.colNum]}>Now</Text>
                  <Text style={[s.tCell, s.tHead, s.colNum]}>Change</Text>
                </>
              ) : (
                <Text style={[s.tCell, s.tHead, s.colNum]}>Result</Text>
              )}
              {showElite && <Text style={[s.tCell, s.tHead, s.colNum]}>{ratingScope === "elite" ? "Rating" : "Elite"}</Text>}
              {showPop && <Text style={[s.tCell, s.tHead, s.colNum]}>{ratingScope === "population" ? "Rating" : "Pop."}</Text>}
              {zoneCol && <Text style={[s.tCell, s.tHead, s.colNum]}>Zone</Text>}
            </View>
            {ratedRows.map(({ metric, key, label, latest, prev, eliteRag, popRag, unratedNote, zone, sparse }) => {
              const change = testChange(metric, latest, prev);
              return (
                <View key={key} style={s.tRow} wrap={false}>
                  <Text style={[s.tCell, s.colTest, s.bold]}>{label}{sparse ? " *" : ""}</Text>
                  {compare ? (
                    <>
                      <Text style={[s.tCell, s.colNum, { color: "#6b7684" }]}>{prev === null ? "—" : formatTestValue(prev, metric.unit)}</Text>
                      <Text style={[s.tCell, s.colNum, s.bold]}>{formatTestValue(latest, metric.unit)}</Text>
                      <View style={[s.tCell, s.colNum, { alignItems: "center" }]}>
                        <Text style={{ color: changeColour(change, { ...CHANGE_COLOUR, neutral: "#6b7684" }) }}>
                          {change === null ? "—" : deltaText(change, false)}
                        </Text>
                        {change?.pct != null && change.delta !== 0 && (
                          <Text style={{ color: changeColour(change, { ...CHANGE_COLOUR, neutral: "#6b7684" }), fontSize: 7 }}>{pctText(metric, change)}</Text>
                        )}
                      </View>
                    </>
                  ) : (
                    <Text style={[s.tCell, s.colNum]}>{formatTestValue(latest, metric.unit)}</Text>
                  )}
                  {zoneCol ? (
                    <View style={[s.tCell, s.colNum]}>{zone ? <Text style={[s.ragBadge, { backgroundColor: zone.colour }]}>{zone.label.toUpperCase()}</Text> : null}</View>
                  ) : locked ? null : zone ? (
                    // DSI: one zone badge across the rating columns.
                    <View style={[s.tCell, { width: 62 * ((showElite ? 1 : 0) + (showPop ? 1 : 0)) }]}>
                      <Text style={[s.ragBadge, { backgroundColor: zone.colour }]}>{zone.label.toUpperCase()}</Text>
                    </View>
                  ) : (
                    <>
                      {showElite && <View style={[s.tCell, s.colNum]}>{eliteRag ? <RagBadge rag={eliteRag} /> : <Text style={s.na}>{unratedNote ?? "N/A"}</Text>}</View>}
                      {showPop && <View style={[s.tCell, s.colNum]}>{popRag ? <RagBadge rag={popRag} /> : <Text style={s.na}>{unratedNote ?? "N/A"}</Text>}</View>}
                    </>
                  )}
                </View>
              );
            })}
            </View>
            {ratedRows.some((r) => r.sparse) && (
              <Text style={s.sparseNote}>
                * Limited research data for this age group - the rating is estimated from the nearest available studies, so treat it as a guide.
              </Text>
            )}

            {asymmetryRows.map(({ metric, left, right, pct, status, prevAsym }) => (
              <View key={metric.id} style={s.asymBlock} wrap={false}>
                <Text style={s.asymTitle}>{metric.name} — Asymmetry Screening</Text>
                <Text style={s.asymLine}>Left {formatTestValue(left, metric.unit)}   ·   Right {formatTestValue(right, metric.unit)}</Text>
                <Text style={[s.asymLine, s.bold, { color: ASYM_COLOR[status] }]}>
                  Asymmetry index: {pct.toFixed(1)}%{prevAsym ? ` (was ${prevAsym.pct.toFixed(1)}%)` : ""} — {status === "normal" ? "Normal range" : status === "monitor" ? "Monitor" : "Clinical concern"}
                </Text>
                <Text style={s.asymNote}>{metric.screening_only ? "Screening only — no published youth norms." : `Each ${isSingleLeg(metric) ? "leg" : "side"} is rated separately in the table above.`} {isSingleLeg(metric) ? "Asymmetry: <10% normal, 10–15% monitor, >15% concern (Donskov et al. 2021)." : "Asymmetry guide: <10% normal, 10–15% monitor, >15% worth a closer look."}</Text>
              </View>
            ))}

            <Text style={[s.sectionHeader, { backgroundColor: accent }]} minPresenceAhead={90}>Test Explanations &amp; Personalised Commentary</Text>
            {groupRowsByMetric(ratedRows).map((rows) => {
              const { metric } = rows[0];
              const results = rows.map(({ side, latest, prev, eliteRag, popRag, zone }) => {
                const rag = ratingScope === "population" ? popRag : eliteRag;
                const text = zone ? zone.commentary
                  : locked ? progressCommentary(metric, latest, prev, compare?.label ?? null)
                  : ragCommentary(metric, rag);
                return { side, text };
              }).filter((x) => x.text);
              const same = results.length > 1 && results.every((x) => x.text === results[0].text);
              const shown = same ? [{ ...results[0], side: undefined }] : results;
              if (!metric.what_it_measures && !shown.length) return null;
              return (
                <View key={metric.id} style={s.explainBlock} wrap={false}>
                  <Text style={[s.explainName, { color: accent }]}>{metric.name.toUpperCase()}</Text>
                  {metric.what_it_measures ? <Text style={s.explainRow}><Text style={[s.explainLabel, { color: accent }]}>WHAT IT MEASURES  </Text>{metric.what_it_measures}</Text> : null}
                  {metric.why_it_matters ? <Text style={s.explainRow}><Text style={[s.explainLabel, { color: accent }]}>WHY IT MATTERS  </Text>{metric.why_it_matters}</Text> : null}
                  {shown.map((x) => (
                    <Text key={x.side ?? "all"} style={s.explainRow}><Text style={[s.explainLabel, { color: accent }]}>{x.side ? `YOUR RESULT - ${x.side.toUpperCase()}  ` : same ? "YOUR RESULT - BOTH SIDES  " : "YOUR RESULT  "}</Text>{x.text}</Text>
                  ))}
                </View>
              );
            })}
            <Text style={s.sourceNote}>
              {showElite ? "Elite ratings compare against trained youth athletes of the same age and sex. " : ""}
              {showPop ? "Population ratings compare against general school-age children of the same age and sex. " : ""}
              {locked
                ? "Results are compared against this athlete's own previous tests. Interpret them alongside physical maturity, training age, and sport context."
                : "All benchmarks are indicative and should be interpreted alongside physical maturity, training age, and sport context."}
              {sources.length > 0 ? `\nSources: ${sources.join("; ")}.` : ""}
            </Text>
          </>
        )}
      </Page>
    </Document>
  );
}

function Meta({ label, value, accent }: { label: string; value: string; accent: string }) {
  return (
    <View style={s.metaCell}>
      <Text style={[s.metaLabel, { color: accent }]}>{label}</Text>
      <Text style={s.metaValue}>{value}</Text>
    </View>
  );
}

function RagBadge({ rag }: { rag: RagStatus }) {
  return <Text style={[s.ragBadge, { backgroundColor: RAG_COLOR[rag] }]}>{RAG_LABEL[rag].toUpperCase()}</Text>;
}

const s = StyleSheet.create({
  page: { padding: 34, paddingBottom: 46, fontFamily: "Helvetica", fontSize: 9, color: "#16202a" },
  brandRow: { marginBottom: 10 },
  athleteLine: { fontSize: 11, fontFamily: "Helvetica-Bold", marginTop: 3 },
  metaBar: { flexDirection: "row", flexWrap: "wrap", gap: 6, backgroundColor: "#f7f8fa", border: "1 solid #d8dde3", borderRadius: 6, padding: 8, marginBottom: 8 },
  metaCell: { minWidth: 90, flexGrow: 1, alignItems: "center" },
  metaLabel: { fontSize: 7, fontFamily: "Helvetica-Bold" },
  metaValue: { fontSize: 10, fontFamily: "Helvetica-Bold", marginTop: 2 },
  legendBar: { flexDirection: "row", alignItems: "center", gap: 4, flexWrap: "wrap", marginBottom: 8 },
  legendLabel: { fontSize: 7, fontFamily: "Helvetica-Bold", marginRight: 3 },
  legendBadge: { fontSize: 7, fontFamily: "Helvetica-Bold", color: "#fff", paddingVertical: 2, paddingHorizontal: 5, borderRadius: 3 },
  compareNote: { fontSize: 7.5, color: "#6b7684", marginBottom: 6 },
  disclaimer: { fontSize: 8, backgroundColor: "#eef4fb", borderLeft: "3 solid #1f6fd6", borderRadius: 3, padding: 7, marginBottom: 10, lineHeight: 1.4 },
  emptyNote: { color: "#6b7684", fontSize: 10, paddingVertical: 14 },
  tHeadRow: { flexDirection: "row", backgroundColor: "#f7f8fa", borderBottom: "1 solid #d8dde3" },
  tRow: { flexDirection: "row", borderBottom: "1 solid #eef0f3", alignItems: "center" },
  tCell: { paddingVertical: 5, paddingHorizontal: 4 },
  tHead: { fontSize: 7, fontFamily: "Helvetica-Bold", color: "#6b7684", textTransform: "uppercase" },
  colTest: { flexGrow: 1, flexBasis: 0 },
  colNum: { width: 62, textAlign: "center" },
  bold: { fontFamily: "Helvetica-Bold" },
  na: { fontSize: 7, color: "#6b7684", textAlign: "center" },
  sparseNote: { fontSize: 7, color: "#6b7684", marginTop: 4 },
  ragBadge: { fontSize: 6.5, fontFamily: "Helvetica-Bold", color: "#fff", paddingVertical: 2, paddingHorizontal: 4, borderRadius: 3, textAlign: "center" },
  asymBlock: { backgroundColor: "#f7f8fa", border: "1 solid #d8dde3", borderRadius: 6, padding: 8, marginTop: 10 },
  asymTitle: { fontSize: 9, fontFamily: "Helvetica-Bold", marginBottom: 3 },
  asymLine: { fontSize: 8, marginBottom: 2 },
  asymNote: { fontSize: 7, color: "#6b7684", marginTop: 2 },
  sectionHeader: { color: "#fff", fontFamily: "Helvetica-Bold", fontSize: 9, padding: 5, borderRadius: 3, marginTop: 10, marginBottom: 6 },
  explainBlock: { border: "1 solid #d8dde3", borderRadius: 6, padding: 6, marginBottom: 6 },
  explainName: { fontFamily: "Helvetica-Bold", fontSize: 8, marginBottom: 3 },
  explainRow: { fontSize: 8, lineHeight: 1.4, marginBottom: 2 },
  explainLabel: { fontSize: 6.5, fontFamily: "Helvetica-Bold" },
  sourceNote: { fontSize: 7, color: "#6b7684", lineHeight: 1.4, borderTop: "1 solid #d8dde3", paddingTop: 6, marginTop: 6 },
});
