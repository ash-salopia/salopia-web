"use client";

import { PRINT_FLOW_CSS, tagPrintSections } from "@/lib/print-flow";
import { useState } from "react";
import EmailReportDialog from "@/components/reports/EmailReportDialog";
import { getAthleteContact, type AthleteContact } from "@/lib/data/athlete-contact";
import { useCoachPermissions } from "@/lib/use-coach-permissions";
import { EXPORT_BLOCKED_MESSAGE } from "@/lib/coach-permissions";
import { buildTestReportView, testResultsToCSV, downloadCSV, RATING_SCOPE_LABEL, type CompareBasis, type RatingScope } from "@/lib/data/testing";
import TestReportBody from "@/components/reports/TestReportBody";
import PlanLock from "@/components/PlanLock";
import { usePlanAllows } from "@/lib/billing/use-plan";
import type { TestSession, TestMetric, TestBenchmark } from "@/types";
import { DEFAULT_BRANDING, type ResolvedBranding } from "@/types/branding";
import Icon from "@/components/ui/Icon";

function fmtShortDate(iso: string) {
  return new Date(iso + "T12:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}
// Serialise a CompareBasis to/from a <select> value.
function basisValue(b: CompareBasis): string {
  return b.kind === "session" ? `session:${b.sessionId}` : b.kind;
}
function parseBasis(v: string): CompareBasis {
  if (v.startsWith("session:")) return { kind: "session", sessionId: v.slice(8) };
  return { kind: v as "previous" | "best" | "first" };
}

type ReportMode = "full" | "progress" | "csv";

// Only the fields the report actually reads — lets the group-session
// viewer pass a lightweight athlete without the full Athlete row.
export interface ReportAthlete {
  id?: string; // enables "Email report"
  name: string;
  group?: string | null;
  sex: "male" | "female" | null;
  date_of_birth: string | null;
}

interface Props {
  athlete: ReportAthlete;
  sessions: TestSession[];       // newest-first
  metrics: TestMetric[];
  benchmarksByMetric: Record<string, TestBenchmark[]>;
  branding?: ResolvedBranding;
  onClose: () => void;
  // Optional chrome for the group-session sequential viewer.
  nav?: { index: number; total: number; onPrev: () => void; onNext: () => void };
  // Preselected comparison basis (e.g. from the group Reports menu).
  initialCompareTo?: CompareBasis;
  // Preselected norm set(s) to rate against (from the group Reports menu).
  initialRatingScope?: RatingScope;
}

// Opens the report body in a fresh window with a light print stylesheet
// and triggers the browser print dialog — same robust pattern as
// ReportModal (an embedded print is unreliable across browsers; a real
// tab's native PDF viewer always works). TestReportBody is already a
// hard light palette, so almost no CSS is needed here.
// The report as a standalone document - printed, or saved as the shared
// /r/<id> page by "Email report".
function buildTestReportDoc(title: string): string | null {
  const el = document.getElementById("testing-report-content");
  if (!el) return null;
  const esc = (x: string) => x.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const clone = el.cloneNode(true) as HTMLElement;
  tagPrintSections(clone);
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title>
<style>*{box-sizing:border-box;-webkit-print-color-adjust:exact;print-color-adjust:exact}body{margin:0 auto;max-width:900px;background:#fff}@page{margin:14mm}${PRINT_FLOW_CSS}</style>
</head><body>${clone.innerHTML}</body></html>`;
}

function printReport(title: string) {
  const doc = buildTestReportDoc(title);
  if (!doc) return;
  const w = window.open("", "_blank", "width=900,height=1200");
  if (!w) return;
  w.document.write(doc);
  w.document.close();
  w.onload = () => { w.focus(); w.print(); };
}

export default function TestReportModal({ athlete, sessions, metrics, benchmarksByMetric, branding = DEFAULT_BRANDING, onClose, nav, initialCompareTo, initialRatingScope }: Props) {
  const { canExport } = useCoachPermissions();
  const [mode, setMode] = useState<ReportMode>("full");
  const [compareTo, setCompareTo] = useState<CompareBasis>(initialCompareTo ?? { kind: "previous" });
  const [ratingScope, setRatingScope] = useState<RatingScope>(initialRatingScope ?? "both");

  // Norm ratings are a Squad-and-up feature (lib/billing/features.ts).
  const planAllows = usePlanAllows();
  const normsOn = planAllows("norms");
  const view = buildTestReportView(athlete, sessions, metrics, benchmarksByMetric, compareTo, { norms: normsOn });
  const [emailOpen, setEmailOpen] = useState(false);
  const [contact, setContact] = useState<AthleteContact | null>(null);
  const openEmail = () => {
    setEmailOpen(true);
    if (athlete.id && !contact) getAthleteContact(athlete.id).then(setContact).catch(() => {});
  };
  const testLabel = view.latestSession ? `test on ${fmtShortDate(view.latestSession.date)}` : "latest test";

  const handleExportCSV = () => {
    const csv = testResultsToCSV(sessions, metrics, athlete.name);
    downloadCSV(csv, `${athlete.name.replace(/\s+/g, "_")}_testing_data.csv`);
  };

  return (
    <div style={s.overlay} onClick={onClose}>
      <div style={s.modal} onClick={(e) => e.stopPropagation()}>
        <div style={s.header} className="no-print">
          <div>
            <div style={s.brand}>{branding.displayName}</div>
            <div style={s.athleteLine}>{athlete.name} · Physical Testing Report</div>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            {nav && (
              <div style={s.nav}>
                <button style={s.navBtn} disabled={nav.index <= 0} onClick={nav.onPrev}>‹ Prev</button>
                <span style={s.navCount}>{nav.index + 1} / {nav.total}</span>
                <button style={s.navBtn} disabled={nav.index >= nav.total - 1} onClick={nav.onNext}>Next ›</button>
              </div>
            )}
            <button style={s.closeBtn} onClick={onClose}>✕</button>
          </div>
        </div>

        <div style={s.modeBar} className="no-print">
          <div style={s.modeTabs}>
            <button style={{ ...s.modeTab, ...(mode === "full" ? s.modeTabActive : {}) }} onClick={() => setMode("full")}>{normsOn ? "Full report + norms" : "Full report"}</button>
            <button style={{ ...s.modeTab, ...(mode === "progress" ? s.modeTabActive : {}) }} onClick={() => setMode("progress")}>Progress only</button>
            <button style={{ ...s.modeTab, ...(mode === "csv" ? s.modeTabActive : {}) }} onClick={() => setMode("csv")}>Raw data export</button>
          </div>
          <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
            {mode === "full" && normsOn && (
              <label style={s.compareWrap}>
                <span style={s.compareLabel}>Ratings</span>
                <select
                  style={s.compareSelect}
                  value={ratingScope}
                  onChange={(e) => setRatingScope(e.target.value as RatingScope)}
                >
                  {(Object.keys(RATING_SCOPE_LABEL) as RatingScope[]).map((k) => (
                    <option key={k} value={k}>{RATING_SCOPE_LABEL[k]}</option>
                  ))}
                </select>
              </label>
            )}
            {mode !== "csv" && sessions.length >= 2 && (
              <label style={s.compareWrap}>
                <span style={s.compareLabel}>Compare to</span>
                <select
                  style={s.compareSelect}
                  value={basisValue(compareTo)}
                  onChange={(e) => setCompareTo(parseBasis(e.target.value))}
                >
                  <option value="previous">Previous test</option>
                  <option value="best">Best previous result</option>
                  <option value="first">First test</option>
                  {sessions.slice(1).map((sess) => (
                    <option key={sess.id} value={`session:${sess.id}`}>{fmtShortDate(sess.date)}</option>
                  ))}
                </select>
              </label>
            )}
          </div>
        </div>

        {/* Preview only - sits outside the report itself, so it never
            appears on a printed, saved or emailed report. */}
        {mode !== "csv" && !normsOn && (
          <div style={{ margin: "10px 20px 0" }} className="no-print">
            <PlanLock feature="norms" what="Rating every result against elite and general-population norms for the athlete's age and sex" />
          </div>
        )}

        {mode === "full" && normsOn && (!athlete.sex || view.athleteAge === null) && (
          <div style={s.ratingWarn} className="no-print">
            Ratings show N/A because the norms are set by sex and age, and{" "}
            {[
              !athlete.sex && `${athlete.name} has no sex set (pick M or F on the group testing sheet, or on their profile)`,
              view.athleteAge === null &&
                `there's no age for the latest test${view.latestSession ? ` (${new Date(view.latestSession.date + "T12:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })})` : ""} - add a date of birth on their profile, or type an age on that test`,
            ].filter(Boolean).join(", and ")}.
          </div>
        )}

        {mode === "csv" ? (
          <div style={s.csvPane}>
            <div style={{ color: "var(--mute)" }}><Icon name="file" size={40} strokeWidth={1.4} /></div>
            <div style={s.csvTitle}>Export raw testing data</div>
            <div style={s.csvDesc}>
              Downloads every logged trial across {sessions.length} test session{sessions.length !== 1 ? "s" : ""} as a CSV —
              date, metric, side, trial number, value, bodyweight, and notes. Just the numbers, ready for your own analysis.
            </div>
            {canExport ? <button style={s.primaryBtn} onClick={handleExportCSV}>⬇ Download CSV</button> : <div style={s.csvDesc}>{EXPORT_BLOCKED_MESSAGE}</div>}
          </div>
        ) : (
          <>
            <div id="testing-report-content">
              <TestReportBody
                athleteName={athlete.name}
                athleteGroup={athlete.group}
                athleteSex={athlete.sex}
                view={view}
                mode={mode === "progress" ? "progress" : "full"}
                ratingScope={ratingScope}
                branding={branding}
              />
            </div>
            <div style={s.footerBar} className="no-print">
              {athlete.id && view.latestSession && (
                <button style={s.ghostBtn} onClick={openEmail}>✉️ Email report</button>
              )}
              <button style={s.ghostBtn} onClick={() => printReport(`${athlete.name} - Testing Report`)}><Icon name="printer" size={14} style={{ marginRight: 6 }} />Print / Save PDF</button>
            </div>
            {emailOpen && athlete.id && (
              <EmailReportDialog
                kind="testing"
                athleteId={athlete.id}
                athleteName={athlete.name}
                savedEmail={contact?.email ?? null}
                contactHidden={contact ? !contact.visible : false}
                hasSavedContact={contact?.hasEmail ?? false}
                rangeLabel={testLabel}
                summary={null}
                buildHtml={() => buildTestReportDoc(`${athlete.name} - Testing Report`)}
                onSavedEmail={(email) => setContact({ visible: true, email, hasEmail: true })}
                onClose={() => setEmailOpen(false)}
              />
            )}
          </>
        )}
      </div>
    </div>
  );
}

const s: Record<string, React.CSSProperties> = {
  ratingWarn: { margin: "10px 20px 0", background: "rgba(245,158,11,.1)", border: "1px solid rgba(245,158,11,.4)", color: "#F59E0B", borderRadius: 8, padding: "8px 12px", fontSize: 13, lineHeight: 1.45 },
  overlay: { position: "fixed", inset: 0, background: "rgba(6,9,12,.75)", display: "flex", alignItems: "flex-start", justifyContent: "center", zIndex: 200, overflowY: "auto", padding: "0 0 40px" },
  modal: { background: "var(--panel)", width: "100%", maxWidth: 720, borderRadius: "0 0 16px 16px", boxShadow: "0 8px 40px rgba(0,0,0,.6)" },
  header: { background: "var(--ink)", padding: "18px 20px", display: "flex", justifyContent: "space-between", alignItems: "center", position: "sticky", top: 0, zIndex: 2 },
  brand: { fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 22, color: "var(--accent)", letterSpacing: 2 },
  athleteLine: { fontSize: 13, color: "var(--text)", fontWeight: 600 },
  nav: { display: "flex", alignItems: "center", gap: 8 },
  navBtn: { background: "var(--panel)", border: "1px solid var(--line)", color: "var(--text)", borderRadius: 8, padding: "5px 10px", fontSize: 12, fontWeight: 600, cursor: "pointer" },
  navCount: { fontSize: 12, color: "var(--mute)", fontWeight: 700, minWidth: 44, textAlign: "center" },
  closeBtn: { background: "transparent", border: "none", color: "var(--mute)", fontSize: 18, cursor: "pointer" },
  modeBar: { padding: "14px 20px 0", display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 },
  modeTabs: { display: "flex", gap: 8 },
  modeTab: { background: "var(--ink)", border: "1px solid var(--line)", color: "var(--mute)", borderRadius: 8, padding: "7px 14px", fontSize: 12, fontWeight: 600, cursor: "pointer" },
  modeTabActive: { background: "var(--accent-dim)", borderColor: "var(--accent)", color: "var(--accent)" },
  compareWrap: { display: "flex", alignItems: "center", gap: 6 },
  compareLabel: { fontSize: 11, color: "var(--mute)", fontWeight: 600 },
  compareSelect: { background: "var(--ink)", border: "1px solid var(--line)", color: "var(--text)", borderRadius: 8, padding: "6px 8px", fontSize: 12 },
  csvPane: { padding: "48px 20px", textAlign: "center", display: "flex", flexDirection: "column", alignItems: "center", gap: 8 },
  csvTitle: { fontSize: 16, fontWeight: 700, color: "var(--text)" },
  csvDesc: { fontSize: 13, color: "var(--mute)", maxWidth: 420, lineHeight: 1.5 },
  primaryBtn: { background: "var(--accent)", color: "#0a1420", border: "none", borderRadius: 8, padding: "10px 20px", fontSize: 13, fontWeight: 700, cursor: "pointer", marginTop: 8 },
  footerBar: { padding: "12px 20px 18px", display: "flex", justifyContent: "flex-end", gap: 8, flexWrap: "wrap", background: "var(--panel)" },
  ghostBtn: { background: "transparent", border: "1px solid var(--line)", color: "var(--mute)", borderRadius: 8, padding: "8px 16px", fontSize: 13, cursor: "pointer" },
};
