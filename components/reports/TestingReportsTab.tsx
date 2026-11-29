"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import ReportTargetPicker from "@/components/reports/ReportTargetPicker";
import GroupTestReports from "@/components/GroupTestReports";
import { createClient } from "@/lib/supabase-browser";
import { listAthletes } from "@/lib/data/athletes";
import { listGroupTestSessions, getGroupTestSession, listTestSessions, type GroupTestSessionSummary, type GroupTestAthlete } from "@/lib/data/testing";
import { getMyBranding } from "@/lib/data/branding";
import { getOrganisationBilling } from "@/lib/data/billing";
import { planReportCapabilities, type ReportCapability } from "@/lib/billing/entitlements";
import { useIsMobile } from "@/lib/use-is-mobile";
import { todayISO } from "@/lib/date-utils";
import { DEFAULT_BRANDING, type ResolvedBranding } from "@/types/branding";
import type { Athlete } from "@/types";

// Reporting -> Testing Reports. A front door to the Physical Testing
// Report that otherwise lives on each athlete's Testing page and each
// group test session. Reuses GroupTestReports (athlete reports one by
// one, squad summary, print all, ZIP of PDFs) unchanged - no norms,
// ratings or commentary logic lives here.
//
// "By athlete": any athletes you pick, each reported on their own most
// recent test. "Group test sessions": a testing day, reported as of that
// day (same menu as Testing -> Group).

function fmtDate(iso: string) {
  return new Date(iso + "T12:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

const toGroupAthlete = (a: Athlete): GroupTestAthlete => ({
  id: a.id,
  name: a.name,
  sex: (a.sex as GroupTestAthlete["sex"]) ?? null,
  date_of_birth: a.date_of_birth ?? null,
  bodyweight_kg: a.bodyweight_kg ?? null,
  group: a.group ?? "",
});

export default function TestingReportsTab() {
  const router = useRouter();
  const isMobile = useIsMobile();
  const [athletes, setAthletes] = useState<Athlete[]>([]);
  const [targetIds, setTargetIds] = useState<string[]>([]);
  const [latestTest, setLatestTest] = useState<Map<string, string>>(new Map());
  const [checking, setChecking] = useState(false);
  const [groupSessions, setGroupSessions] = useState<GroupTestSessionSummary[]>([]);
  const [loadingGroups, setLoadingGroups] = useState(true);
  const [branding, setBranding] = useState<ResolvedBranding>(DEFAULT_BRANDING);
  const [capabilities, setCapabilities] = useState<Set<ReportCapability>>(() => planReportCapabilities("trial"));

  useEffect(() => {
    listAthletes().then(setAthletes).catch(() => {});
    listGroupTestSessions()
      .then((g) => setGroupSessions(g.filter((x) => x.filled_count > 0)))
      .catch(() => setGroupSessions([]))
      .finally(() => setLoadingGroups(false));
    getMyBranding().then(setBranding).catch(() => {});
    getOrganisationBilling().then((b) => setCapabilities(planReportCapabilities(b.plan))).catch(() => {});
  }, []);

  // Each picked athlete's most recent test date (or none yet).
  useEffect(() => {
    if (!targetIds.length) return setLatestTest(new Map());
    let cancelled = false;
    setChecking(true);
    createClient()
      .from("test_sessions")
      .select("athlete_id, date")
      .in("athlete_id", targetIds)
      .order("date", { ascending: false })
      .then(({ data }) => {
        if (cancelled) return;
        const m = new Map<string, string>();
        for (const r of data ?? []) if (!m.has(r.athlete_id)) m.set(r.athlete_id, r.date);
        setLatestTest(m);
      }, () => {})
      .then(() => !cancelled && setChecking(false));
    return () => { cancelled = true; };
  }, [targetIds]);

  const picked = useMemo(() => athletes.filter((a) => targetIds.includes(a.id)), [athletes, targetIds]);
  const tested = picked.filter((a) => latestTest.has(a.id));
  const untested = picked.filter((a) => !latestTest.has(a.id));

  return (
    <div style={isMobile ? st.layoutMobile : st.layout}>
      <div style={st.col}>
        <div style={st.card}>
          <div style={st.cardTitle}>By athlete</div>
          <ReportTargetPicker selectedIds={targetIds} onChange={(ids) => setTargetIds(ids)} />
        </div>
      </div>

      <div style={st.col}>
        <div style={st.card}>
          <div style={st.cardTitle}>Selected athletes</div>
          {!picked.length ? (
            <div style={st.empty}>Pick one or more athletes (or a group) on the left. Each report uses that athlete&apos;s most recent test.</div>
          ) : checking ? (
            <div style={st.empty}>Checking test results…</div>
          ) : (
            <>
              <div style={st.list}>
                {tested.map((a) => (
                  <div key={a.id} style={st.row}>
                    <span style={st.name}>{a.name}</span>
                    <span style={st.meta}>Last tested {fmtDate(latestTest.get(a.id)!)}</span>
                  </div>
                ))}
                {untested.map((a) => (
                  <div key={a.id} style={{ ...st.row, opacity: 0.55 }}>
                    <span style={st.name}>{a.name}</span>
                    <span style={st.meta}>No tests yet - left out</span>
                  </div>
                ))}
              </div>
              {tested.length > 0 ? (
                <div style={st.actions}>
                  <GroupTestReports
                    // Fresh menu whenever the selection changes.
                    key={tested.map((a) => a.id).join(",")}
                    groupSession={{
                      id: "selected-athletes",
                      organisation_id: "",
                      name: tested.length === 1 ? tested[0].name : `${tested.length} athletes`,
                      test_battery_id: null,
                      date: todayISO(),
                      created_at: new Date().toISOString(),
                    }}
                    branding={branding}
                    capabilities={capabilities}
                    detailLoader={async () => {
                      const histories = await Promise.all(tested.map((a) => listTestSessions(a.id)));
                      return {
                        athletes: tested.map(toGroupAthlete),
                        sessions: histories.map((h) => h[0]).filter(Boolean),
                      };
                    }}
                  />
                  <span style={st.meta}>
                    Athlete reports one by one, a squad summary table, print all, or a ZIP of PDFs. Each athlete report can be emailed.
                  </span>
                </div>
              ) : (
                <div style={st.empty}>None of these athletes have a test logged yet.</div>
              )}
            </>
          )}
        </div>

        <div style={st.card}>
          <div style={st.cardTitle}>Group test sessions</div>
          {loadingGroups ? (
            <div style={st.empty}>Loading…</div>
          ) : !groupSessions.length ? (
            <div style={st.empty}>
              No group testing days with results yet.{" "}
              <button style={st.link} onClick={() => router.push("/testing")}>Go to Testing</button>
            </div>
          ) : (
            <div style={st.list}>
              {groupSessions.map((g) => (
                <div key={g.id} style={st.row}>
                  <button style={st.groupMain} onClick={() => router.push(`/testing/group/${g.id}`)}>
                    <span style={st.name}>{g.name || `Testing - ${fmtDate(g.date)}`}</span>
                    <span style={st.meta}>
                      {fmtDate(g.date)}
                      {g.battery_name ? ` · ${g.battery_name}` : ""} · {g.athlete_count} athlete{g.athlete_count === 1 ? "" : "s"}
                    </span>
                  </button>
                  <GroupTestReports
                    compact
                    groupSession={{ id: g.id, organisation_id: g.organisation_id, name: g.name, test_battery_id: g.test_battery_id, date: g.date, created_at: g.created_at }}
                    branding={branding}
                    capabilities={capabilities}
                    detailLoader={async () => {
                      const d = await getGroupTestSession(g.id);
                      return { sessions: d.sessions, athletes: d.athletes };
                    }}
                  />
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

const st: Record<string, React.CSSProperties> = {
  layout: { display: "grid", gridTemplateColumns: "320px 1fr", gap: 16, alignItems: "start" },
  layoutMobile: { display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 16 },
  col: { display: "flex", flexDirection: "column", gap: 16, minWidth: 0 },
  card: { background: "var(--panel)", border: "1px solid var(--line)", borderRadius: 12, padding: 16 },
  cardTitle: { fontSize: 13, fontWeight: 700, color: "var(--text)", marginBottom: 12, textTransform: "uppercase", letterSpacing: "0.04em" },
  empty: { fontSize: 13, color: "var(--mute)", lineHeight: 1.5 },
  list: { display: "flex", flexDirection: "column", gap: 6 },
  row: { display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap", background: "var(--ink)", border: "1px solid var(--line)", borderRadius: 8, padding: "8px 10px" },
  groupMain: { display: "flex", flexDirection: "column", alignItems: "flex-start", gap: 2, background: "transparent", border: "none", padding: 0, cursor: "pointer", textAlign: "left", flex: 1, minWidth: 0 },
  name: { fontSize: 14, fontWeight: 600, color: "var(--text)" },
  meta: { fontSize: 12, color: "var(--mute)" },
  actions: { display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap", marginTop: 14 },
  link: { background: "transparent", border: "none", color: "var(--accent)", cursor: "pointer", padding: 0, fontSize: 13 },
};
