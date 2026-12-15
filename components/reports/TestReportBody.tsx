"use client";

// Presentational body of a single athlete's Test Report — shared by
// TestReportModal (on-screen preview), the sequential viewer, and the
// combined "print all" page. Always a light, printable palette (hard
// hex, no CSS vars) so it renders identically inside the dark app
// chrome, in a print window, and stacked on a batch page.
//
// Derivation lives in lib/data/testing.ts's buildTestReportView — this
// file only lays the numbers out.

import { logoBacking } from "@/lib/logo-tone";
import { RAG_COLOR, RAG_LABEL, RAG_ORDER, ragCommentary, progressCommentary, formatTestValue, isSingleLeg, groupRowsByMetric, type TestReportView, type RatingScope } from "@/lib/data/testing";
import type { RagStatus } from "@/types";
import type { ResolvedBranding } from "@/types/branding";
import { DEFAULT_BRANDING } from "@/types/branding";
import { REPORT_CREDIT_TEXT } from "@/lib/report-branding";
import { testChange, deltaText, pctText, changeColour, noiseNote, CHANGE_COLOUR } from "@/lib/test-change";

const ASYM_COLOR: Record<string, string> = { normal: "#2E9E5B", monitor: "#FB8C00", concern: "#E53935" };

function fmtDate(iso: string): string {
  return new Date(iso + "T12:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

export interface TestReportBodyProps {
  athleteName: string;
  athleteGroup?: string | null;
  athleteSex: "male" | "female" | null;
  view: TestReportView;
  mode?: "full" | "progress";
  ratingScope?: RatingScope;
  branding?: ResolvedBranding;
  /** Rendered on its own printable page (adds page-break + top margin). */
  pageBreak?: boolean;
}

export default function TestReportBody({
  athleteName, athleteGroup, athleteSex, view, mode = "full", ratingScope = "both",
  branding = DEFAULT_BRANDING, pageBreak = false,
}: TestReportBodyProps) {
  const { athleteAge, latestSession, ratedRows, asymmetryRows, compare, sources = [] } = view;
  const accent = branding.primaryColor || "#1f6fd6";
  const full = mode === "full";
  // Plans without norm ratings (view.normsLocked): no rating columns or
  // key; each result is explained by its progress instead. DSI zones stay.
  const locked = !!view.normsLocked;
  const showElite = !locked && ratingScope !== "population";
  const showPop = !locked && ratingScope !== "elite";
  const zoneCol = locked && ratedRows.some((r) => r.zone);
  // commentary keys off whichever rating is shown (elite when both)
  const scopeRag = (r: { eliteRag: unknown; popRag: unknown }) => (ratingScope === "population" ? r.popRag : r.eliteRag);

  return (
    <div className="trb-wrap" style={{ ...s.wrap, ...(pageBreak ? s.pageBreak : null) }}>
      {/* Phones: tighter padding and badges so the results table fits; if it
          still doesn't, it scrolls inside the white page instead of spilling
          past it. Print is unaffected. */}
      <style>{`@media screen and (max-width: 600px) {
        .trb-wrap { padding: 14px 10px !important; }
        .trb-wrap table { font-size: 10.5px !important; }
        .trb-wrap th, .trb-wrap td { padding-left: 2px !important; padding-right: 2px !important; }
        .trb-wrap th { font-size: 8px !important; white-space: normal !important; }
        .trb-wrap .trb-badge { padding: 2px 4px !important; font-size: 7px !important; letter-spacing: 0 !important; }
      }
      @media print { .trb-scroll { overflow: visible !important; } }`}</style>
      <div style={s.brandRow}>
        {branding.logoUrl
          ? <img src={branding.logoUrl} alt={branding.displayName} style={{ ...s.logo, ...(logoBacking(branding, "light") ? { background: logoBacking(branding, "light")!, borderRadius: 8, padding: "5px 9px", WebkitPrintColorAdjust: "exact", printColorAdjust: "exact" } : {}) }} />
          : <div style={{ ...s.brand, color: accent }}>{branding.displayName}</div>}
        <div style={s.athleteLine}>
          {athleteName}{athleteGroup ? ` · ${athleteGroup}` : ""} — Physical Testing Report
        </div>
      </div>

      <div style={s.metaBar}>
        <Meta label="ATHLETE" value={athleteName} accent={accent} />
        <Meta label="AGE AT TEST" value={athleteAge != null ? `${athleteAge} yrs` : "—"} accent={accent} />
        <Meta label="SEX" value={athleteSex ? (athleteSex === "male" ? "Male" : "Female") : "—"} accent={accent} />
        <Meta label="BODY MASS" value={latestSession?.bodyweight_kg ? `${latestSession.bodyweight_kg}kg` : "Not recorded"} accent={accent} />
        <Meta label="TEST DATE" value={latestSession ? fmtDate(latestSession.date) : "—"} accent={accent} />
      </div>

      {compare && (
        <div style={s.compareNote}>
          <b>{compare.shortLabel}</b> = {compare.label.replace(/^vs /, "")} · <b>Now</b> = this test · <b>Δ</b> = change and % change (green = improvement, red = drop, grey = within normal day-to-day variation for that test)
        </div>
      )}

      {full && !locked && (
        <div style={s.legendBar}>
          <span style={{ ...s.legendLabel, color: accent }}>RATING KEY</span>
          {RAG_ORDER.map((r) => (
            <span key={r} style={{ ...s.legendBadge, background: RAG_COLOR[r] }}>{RAG_LABEL[r].toUpperCase()}</span>
          ))}
          {ratingScope === "both" && <span style={s.legendNote}>Same colour scale for Elite and Population ratings.</span>}
        </div>
      )}

      <div style={{ ...s.disclaimer, borderLeftColor: accent }}>
        <b>Please note:</b> These results represent a snapshot on a single testing day. Physical performance can be
        influenced by fatigue, sleep, nutrition, hydration, and time of day. Where scores appear to have declined
        between sessions, this may reflect day-to-day variation rather than a genuine change in fitness. Interpret
        alongside the athlete&apos;s training load and overall wellbeing.
      </div>

      {ratedRows.length === 0 ? (
        <div style={s.emptyNote}>{locked ? "No test results logged yet." : "No rated test results logged yet."}</div>
      ) : (
        <>
          <div className="trb-scroll" style={{ overflowX: "auto", WebkitOverflowScrolling: "touch" }}>
          <table style={s.table}>
            <thead>
              <tr style={s.theadRow}>
                <th style={{ ...s.th, textAlign: "left" }}>Test</th>
                {compare
                  ? <>
                      <th style={s.th}>{compare.shortLabel}</th>
                      <th style={s.th}>Now</th>
                      <th style={s.th}>Δ</th>
                    </>
                  : <th style={s.th}>Result</th>}
                {full && showElite && <th style={s.th}>{ratingScope === "elite" ? "Rating" : "Elite Rating"}</th>}
                {full && showPop && <th style={s.th}>{ratingScope === "population" ? "Rating" : "Pop. Rating"}</th>}
                {full && zoneCol && <th style={s.th}>Zone</th>}
              </tr>
            </thead>
            <tbody>
              {ratedRows.map(({ metric, key, label, latest, prev, eliteRag, popRag, unratedNote, zone, sparse }) => {
                const change = testChange(metric, latest, prev);
                return (
                  <tr key={key} style={s.tr}>
                    <td style={{ ...s.td, textAlign: "left", fontWeight: 700 }}>
                      {label}
                      {full && sparse && <span style={s.sparseMark} title="Limited research data for this age group">*</span>}
                    </td>
                    {compare
                      ? <>
                          <td style={{ ...s.td, color: "#6b7684" }}>{prev === null ? "—" : formatTestValue(prev, metric.unit)}</td>
                          <td style={{ ...s.td, fontWeight: 700 }}>{formatTestValue(latest, metric.unit)}</td>
                          <td style={{ ...s.td, color: changeColour(change, { ...CHANGE_COLOUR, neutral: "#6b7684" }), fontWeight: 600 }} title={noiseNote(change)}>
                            {change === null ? "—" : deltaText(change)}
                            {change?.pct != null && change.delta !== 0 && <div style={s.pctLine}>{pctText(metric, change)}</div>}
                          </td>
                        </>
                      : <td style={s.td}>{formatTestValue(latest, metric.unit)}</td>}
                    {full && zoneCol ? (
                      <td style={s.td}>{zone ? <span className="trb-badge" style={{ ...s.ragBadge, background: zone.colour }}>{zone.label.toUpperCase()}</span> : null}</td>
                    ) : full && zone && !locked ? (
                      // DSI: one zone badge across the rating columns.
                      <td style={s.td} colSpan={(showElite ? 1 : 0) + (showPop ? 1 : 0)}>
                        <span className="trb-badge" style={{ ...s.ragBadge, background: zone.colour }}>{zone.label.toUpperCase()}</span>
                      </td>
                    ) : (
                      <>
                        {full && showElite && <td style={s.td}>{eliteRag ? <RagBadge rag={eliteRag} /> : <span style={s.na}>{unratedNote ?? "N/A"}</span>}</td>}
                        {full && showPop && <td style={s.td}>{popRag ? <RagBadge rag={popRag} /> : <span style={s.na}>{unratedNote ?? "N/A"}</span>}</td>}
                      </>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
          </div>
          {full && ratedRows.some((r) => r.sparse) && (
            <div style={s.sparseNote}>
              * Limited research data for this age group - the rating is estimated from the nearest available studies, so
              treat it as a guide.
            </div>
          )}

          {full && asymmetryRows.map(({ metric, left, right, pct, status, prevAsym }) => (
            <div key={metric.id} style={s.asymBlock} data-keep="true">
              <div style={s.asymTitle}>{metric.name} — Asymmetry Screening</div>
              <div style={s.asymGrid}>
                <div style={s.asymCell}><div style={s.asymCellLabel}>Left</div><div style={s.asymCellValue}>{formatTestValue(left, metric.unit)}</div></div>
                <div style={s.asymCell}><div style={s.asymCellLabel}>Right</div><div style={s.asymCellValue}>{formatTestValue(right, metric.unit)}</div></div>
              </div>
              <div style={{ ...s.asymSummary, color: ASYM_COLOR[status] }}>
                Asymmetry index: <b>{pct.toFixed(1)}%</b>
                {prevAsym && ` (was ${prevAsym.pct.toFixed(1)}%)`} — {status === "normal" ? "Normal range" : status === "monitor" ? "Monitor" : "Clinical concern"}
              </div>
              <div style={s.asymNote}>
                {metric.screening_only
                  ? "Shown for asymmetry screening only — no published youth norms exist for this test. "
                  : `Each ${isSingleLeg(metric) ? "leg" : "side"} is rated separately in the table above. `}
                {isSingleLeg(metric)
                  ? <>Asymmetry benchmarks: &lt;10% normal, 10–15% monitor, &gt;15% clinical concern (Donskov et al. 2021).</>
                  : <>Asymmetry guide: &lt;10% normal, 10–15% monitor, &gt;15% worth a closer look.</>}
              </div>
            </div>
          ))}

          {full && (
            <>
              <div data-section-title="true" style={{ ...s.sectionHeader, background: accent }}>Test Explanations &amp; Personalised Commentary</div>
              {groupRowsByMetric(ratedRows).map((rows) => {
                const { metric } = rows[0];
                // One "your result" line per side for a per-side test; just
                // one when both sides read the same.
                const results = rows.map((row) => {
                  const rag = scopeRag(row) as RagStatus | null;
                  const text = row.zone ? row.zone.commentary
                    : locked ? progressCommentary(metric, row.latest, row.prev, compare?.label ?? null)
                    : ragCommentary(metric, rag);
                  return { side: row.side, text, tint: row.zone ? row.zone.colour : rag ? RAG_COLOR[rag] : null };
                }).filter((x) => x.text);
                const same = results.length > 1 && results.every((x) => x.text === results[0].text);
                const shown = same ? [{ ...results[0], side: undefined }] : results;
                if (!metric.what_it_measures && !shown.length) return null;
                return (
                  <div key={metric.id} style={s.explainBlock} data-keep="true">
                    <div style={{ ...s.explainName, color: accent, background: `${accent}18` }}>{metric.name.toUpperCase()}</div>
                    {metric.what_it_measures && (
                      <div style={s.explainRow}><span style={{ ...s.explainLabel, color: accent }}>WHAT IT MEASURES</span><span>{metric.what_it_measures}</span></div>
                    )}
                    {metric.why_it_matters && (
                      <div style={s.explainRow}><span style={{ ...s.explainLabel, color: accent }}>WHY IT MATTERS</span><span>{metric.why_it_matters}</span></div>
                    )}
                    {shown.map((x) => (
                      <div key={x.side ?? "all"} style={{ ...s.explainRow, background: x.tint ? x.tint + "18" : "transparent" }}>
                        <span style={{ ...s.explainLabel, color: accent }}>{x.side ? `YOUR RESULT - ${x.side.toUpperCase()}` : same ? "YOUR RESULT - BOTH SIDES" : "YOUR RESULT"}</span><span>{x.text}</span>
                      </div>
                    ))}
                  </div>
                );
              })}
              <div style={s.sourceNote}>
                {showElite && "Elite ratings compare against trained youth athletes of the same age and sex. "}
                {showPop && "Population ratings compare against general school-age children of the same age and sex. "}
                {locked
                  ? "Results are compared against this athlete's own previous tests. Interpret them alongside physical maturity, training age, and sport context."
                  : "All benchmarks are indicative and should be interpreted alongside physical maturity, training age, and sport context."}
                {sources.length > 0 && (
                  <>
                    <br />
                    <b>Sources:</b> {sources.join("; ")}.
                  </>
                )}
              </div>
            </>
          )}
        </>
      )}

      {branding.showReportCredit && (
        <div style={s.credit}>
          <span style={s.creditMark}>VIS BUILD</span>
          <span>{REPORT_CREDIT_TEXT}</span>
        </div>
      )}
    </div>
  );
}

function Meta({ label, value, accent }: { label: string; value: string; accent: string }) {
  return (
    <div style={s.metaCell}>
      <div style={{ ...s.metaLabel, color: accent }}>{label}</div>
      <div style={s.metaValue}>{value}</div>
    </div>
  );
}

function RagBadge({ rag }: { rag: RagStatus }) {
  return <span className="trb-badge" style={{ ...s.ragBadge, background: RAG_COLOR[rag] }}>{RAG_LABEL[rag].toUpperCase()}</span>;
}

const s: Record<string, React.CSSProperties> = {
  wrap: { background: "#ffffff", color: "#16202a", padding: 24, fontFamily: '-apple-system, BlinkMacSystemFont, "Inter", sans-serif', fontSize: 12 },
  pageBreak: { breakAfter: "page", pageBreakAfter: "always" },
  brandRow: { marginBottom: 12 },
  brand: { fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 22, letterSpacing: 2 },
  logo: { height: 28, objectFit: "contain" },
  credit: { marginTop: 28, paddingTop: 9, borderTop: "1px solid #d8dde3", display: "flex", alignItems: "center", gap: 6, fontSize: 9.5, color: "#6b7684" },
  creditMark: { fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, letterSpacing: "1.5px", color: "#1f6fd6" },
  athleteLine: { fontSize: 13, fontWeight: 600, marginTop: 2 },
  metaBar: { display: "flex", gap: 8, background: "#f7f8fa", border: "1px solid #d8dde3", borderRadius: 10, padding: "10px 8px", marginBottom: 12, flexWrap: "wrap" },
  metaCell: { flex: 1, minWidth: 90, textAlign: "center" },
  metaLabel: { fontSize: 9, fontWeight: 700, letterSpacing: "0.05em" },
  metaValue: { fontSize: 13, fontWeight: 700, marginTop: 2 },
  legendBar: { display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap", background: "#f7f8fa", border: "1px solid #d8dde3", borderRadius: 10, padding: "8px 10px", marginBottom: 10 },
  legendLabel: { fontSize: 9, fontWeight: 700, letterSpacing: "0.05em", marginRight: 4 },
  legendBadge: { fontSize: 9, fontWeight: 700, color: "#fff", padding: "3px 8px", borderRadius: 5 },
  legendNote: { fontSize: 10, color: "#6b7684", marginLeft: "auto" },
  compareNote: { fontSize: 11, color: "#6b7684", marginBottom: 10 },
  disclaimer: { fontSize: 11, background: "#eef4fb", borderLeft: "3px solid #1f6fd6", borderRadius: 6, padding: "8px 12px", marginBottom: 14, lineHeight: 1.5 },
  emptyNote: { color: "#6b7684", fontSize: 14, padding: "20px 0" },
  table: { width: "100%", borderCollapse: "collapse", fontSize: 12, marginBottom: 16 },
  theadRow: { background: "#f7f8fa" },
  th: { textAlign: "center", padding: "6px 6px", fontWeight: 700, fontSize: 10, color: "#6b7684", textTransform: "uppercase" },
  tr: { borderBottom: "1px solid #d8dde3", pageBreakInside: "avoid" },
  td: { padding: "8px 6px", textAlign: "center" },
  pctLine: { fontSize: 10, fontWeight: 500, marginTop: 1, whiteSpace: "nowrap" },
  na: { fontSize: 10, color: "#6b7684" },
  sparseMark: { color: "#6b7684", marginLeft: 2 },
  sparseNote: { fontSize: 10, color: "#6b7684", marginTop: -10, marginBottom: 14 },
  ragBadge: { fontSize: 9, fontWeight: 700, color: "#fff", padding: "3px 8px", borderRadius: 5, whiteSpace: "nowrap" },
  asymBlock: { background: "#f7f8fa", border: "1px solid #d8dde3", borderRadius: 10, padding: 14, marginBottom: 14 },
  asymTitle: { fontSize: 13, fontWeight: 700, marginBottom: 8 },
  asymGrid: { display: "flex", gap: 10, marginBottom: 8 },
  asymCell: { flex: 1, background: "#fff", border: "1px solid #d8dde3", borderRadius: 8, padding: "8px 10px", textAlign: "center" },
  asymCellLabel: { fontSize: 10, color: "#6b7684" },
  asymCellValue: { fontSize: 16, fontWeight: 700 },
  asymSummary: { fontSize: 12, fontWeight: 600, marginBottom: 4 },
  asymNote: { fontSize: 10, color: "#6b7684", lineHeight: 1.4 },
  sectionHeader: { color: "#fff", fontWeight: 700, fontSize: 12, padding: "7px 12px", borderRadius: 6, marginBottom: 10, marginTop: 6 },
  explainBlock: { marginBottom: 14, border: "1px solid #d8dde3", borderRadius: 10, overflow: "hidden" },
  explainName: { fontWeight: 700, fontSize: 11, padding: "6px 12px" },
  explainRow: { display: "flex", flexDirection: "column", gap: 2, padding: "8px 12px", fontSize: 12, lineHeight: 1.5, borderTop: "1px solid #d8dde3" },
  explainLabel: { fontSize: 9, fontWeight: 700, letterSpacing: "0.05em" },
  sourceNote: { fontSize: 10, color: "#6b7684", lineHeight: 1.5, borderTop: "1px solid #d8dde3", paddingTop: 10, marginTop: 10 },
};
