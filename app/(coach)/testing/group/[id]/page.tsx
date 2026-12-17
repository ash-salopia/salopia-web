"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import {
  getGroupTestSession, addAthletesToGroupTestSession, removeGroupTestAthlete,
  updateGroupTestSession, listBenchmarksForMetric,
  sessionAge, matchBothBenchmarks, ragStatus, RAG_COLOR,
  isDerivedMetric, derivedMetricValue, derivedMetricHint, isDsi, dsiZone,
  type GroupTestSessionDetail, type GroupTestAthlete,
} from "@/lib/data/testing";
import { listAthletes, listArchivedAthletes, createTestingOnlyPerson } from "@/lib/data/athletes";
import { useIsMobile } from "@/lib/use-is-mobile";
import { getOrganisationBilling } from "@/lib/data/billing";
import { getMyBranding } from "@/lib/data/branding";
import { planReportCapabilities, type ReportCapability } from "@/lib/billing/entitlements";
import GroupTestReports from "@/components/GroupTestReports";
import {
  saveWithRetry, flushSaveQueue, initSaveQueue, usePendingSaveCount, useFailedSaveCount,
} from "@/lib/save-queue";
import { DEFAULT_BRANDING, type ResolvedBranding } from "@/types/branding";
import type { Athlete, TestBenchmark, TestMetric } from "@/types";

const SAVE_URL = "/api/group-testing/cell";
const DEBOUNCE_MS = 400;
// Stable identity for an empty cell so React.memo can skip untouched cells.
const EMPTY_TRIALS: string[] = [""];

type CellStatus = "saving" | "saved" | "pending" | "error";
type Side = "left" | "right" | null;

interface Col {
  key: string;
  metric: TestMetric;
  side: Side;
  label: string;
}

function cellKey(sessionId: string, metricId: string, side: Side) {
  return `${sessionId}::${metricId}::${side ?? ""}`;
}
function saveKey(sessionId: string, metricId: string, side: Side) {
  return `grouptest:${cellKey(sessionId, metricId, side)}`;
}
function fmtDate(iso: string) {
  return new Date(iso + "T12:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}
function bestTrialIdx(vals: string[], dir: "higher" | "lower"): number {
  let bi = -1;
  let bv: number | null = null;
  vals.forEach((v, i) => {
    const n = parseFloat(v);
    if (!isFinite(n)) return;
    if (bv === null || (dir === "lower" ? n < bv : n > bv)) { bv = n; bi = i; }
  });
  return bi;
}

export default function GroupTestGridPage() {
  const params = useParams();
  const router = useRouter();
  const id = params?.id as string;
  const isMobile = useIsMobile();
  // Only the athlete name column stays frozen; BW scrolls with the
  // metric columns. Narrower name column on mobile to show more sheet.
  const NAME_W = isMobile ? 96 : 150;

  const [detail, setDetail] = useState<GroupTestSessionDetail | null>(null);
  const [benchmarksByMetric, setBenchmarksByMetric] = useState<Record<string, TestBenchmark[]>>({});
  const [values, setValues] = useState<Record<string, string[]>>({});
  const valuesRef = useRef(values);
  useEffect(() => { valuesRef.current = values; }, [values]);
  const [bw, setBw] = useState<Record<string, string>>({});
  const [ages, setAges] = useState<Record<string, string>>({});
  // Sex column: shown when an athlete in the session had none on their
  // profile at load, and kept on screen while the coach fills it in.
  const [showSex, setShowSex] = useState(false);
  const [cellStatus, setCellStatus] = useState<Record<string, CellStatus>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [name, setName] = useState("");
  const [addOpen, setAddOpen] = useState(false);
  const [branding, setBranding] = useState<ResolvedBranding>(DEFAULT_BRANDING);
  const [capabilities, setCapabilities] = useState<Set<ReportCapability>>(() => planReportCapabilities("trial"));

  const pending = usePendingSaveCount();
  const failed = useFailedSaveCount();

  // key -> pending debounce timer
  const timers = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  // key -> the latest body waiting to be flushed
  const pendingBodies = useRef<Map<string, Record<string, unknown>>>(new Map());

  // After a quick-added person: pull the new row in without a full reload
  // (a reload would close the Add modal and reset cells still saving).
  const mergeNewRows = useCallback(async () => {
    const d = await getGroupTestSession(id);
    setDetail((prev) => prev ? { ...prev, sessions: d.sessions, athletes: d.athletes } : d);
    setBw((prev) => {
      const n = { ...prev };
      for (const s of d.sessions) if (!(s.id in n)) n[s.id] = s.bodyweight_kg != null ? String(s.bodyweight_kg) : "";
      return n;
    });
    setAges((prev) => {
      const n = { ...prev };
      for (const s of d.sessions) if (!(s.id in n)) n[s.id] = s.age_years != null ? String(s.age_years) : "";
      return n;
    });
    if (d.athletes.some((a) => !a.sex)) setShowSex(true);
  }, [id]);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const d = await getGroupTestSession(id);
      setDetail(d);
      setName(d.groupSession.name);

      const initVals: Record<string, string[]> = {};
      const initBw: Record<string, string> = {};
      const initAges: Record<string, string> = {};
      for (const s of d.sessions) {
        initBw[s.id] = s.bodyweight_kg != null ? String(s.bodyweight_kg) : "";
        initAges[s.id] = s.age_years != null ? String(s.age_years) : "";
        for (const r of s.results ?? []) {
          const k = cellKey(s.id, r.test_metric_id, (r.side ?? null) as Side);
          (initVals[k] ??= []);
        }
        // fill in trial order
        for (const r of (s.results ?? []).slice().sort((a, b) => a.trial_number - b.trial_number)) {
          const k = cellKey(s.id, r.test_metric_id, (r.side ?? null) as Side);
          initVals[k].push(String(r.value));
        }
      }
      setValues(initVals);
      setBw(initBw);
      setAges(initAges);
      setShowSex(d.athletes.some((a) => !a.sex));

      const metrics = d.battery?.metrics ?? [];
      const entries = await Promise.all(
        metrics.map(async (m) => [m.id, await listBenchmarksForMetric(m.id)] as const)
      );
      setBenchmarksByMetric(Object.fromEntries(entries));

      // Branding + plan for the Reports menu (non-fatal if either fails).
      getMyBranding().then(setBranding).catch(() => {});
      getOrganisationBilling()
        .then((b) => setCapabilities(planReportCapabilities(b.plan)))
        .catch(() => {});
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load group session");
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => { initSaveQueue(); }, []);

  // Flush every pending debounced save (used on unmount / tab hide / unload).
  const flushAll = useCallback(() => {
    for (const [key, timer] of timers.current.entries()) {
      clearTimeout(timer);
      const body = pendingBodies.current.get(key);
      if (body) void doSave(key, body);
    }
    timers.current.clear();
    pendingBodies.current.clear();
    void flushSaveQueue();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const onHide = () => { if (document.visibilityState === "hidden") flushAll(); };
    window.addEventListener("beforeunload", flushAll);
    document.addEventListener("visibilitychange", onHide);
    return () => {
      window.removeEventListener("beforeunload", flushAll);
      document.removeEventListener("visibilitychange", onHide);
      flushAll();
    };
  }, [flushAll]);

  async function doSave(key: string, body: Record<string, unknown>) {
    pendingBodies.current.delete(key);
    setCellStatus((p) => ({ ...p, [key]: "saving" }));
    const r = await saveWithRetry(key, SAVE_URL, body);
    setCellStatus((p) => ({
      ...p,
      [key]: r.ok ? "saved" : r.queued ? "pending" : "error",
    }));
  }

  const scheduleSave = useCallback((key: string, body: Record<string, unknown>) => {
    pendingBodies.current.set(key, body);
    const existing = timers.current.get(key);
    if (existing) clearTimeout(existing);
    timers.current.set(
      key,
      setTimeout(() => {
        timers.current.delete(key);
        const b = pendingBodies.current.get(key);
        if (b) void doSave(key, b);
      }, DEBOUNCE_MS)
    );
  }, []);

  const flushKey = useCallback((key: string) => {
    const t = timers.current.get(key);
    if (t) {
      clearTimeout(t);
      timers.current.delete(key);
      const b = pendingBodies.current.get(key);
      if (b) void doSave(key, b);
    }
  }, []);

  // ── Cell handlers ──────────────────────────────────────────────────────────
  const saveTrialsCell = useCallback((sessionId: string, metricId: string, side: Side, arr: string[], immediate = false) => {
    const sk = saveKey(sessionId, metricId, side);
    const body = { kind: "trials", testSessionId: sessionId, testMetricId: metricId, side, values: arr };
    scheduleSave(sk, body);
    if (immediate) flushKey(sk);
  }, [scheduleSave, flushKey]);

  const onTrialChange = useCallback((sessionId: string, metricId: string, side: Side, idx: number, val: string) => {
    const k = cellKey(sessionId, metricId, side);
    const arr = (valuesRef.current[k] ?? [""]).slice();
    arr[idx] = val;
    setValues((prev) => ({ ...prev, [k]: arr }));
    saveTrialsCell(sessionId, metricId, side, arr);
  }, [saveTrialsCell]);

  const onTrialBlur = useCallback((sessionId: string, metricId: string, side: Side) => {
    flushKey(saveKey(sessionId, metricId, side));
  }, [flushKey]);

  const addTrial = useCallback((sessionId: string, metricId: string, side: Side) => {
    const k = cellKey(sessionId, metricId, side);
    const arr = [...(valuesRef.current[k] ?? [""]), ""];
    setValues((prev) => ({ ...prev, [k]: arr }));
  }, []);

  const removeTrial = useCallback((sessionId: string, metricId: string, side: Side) => {
    const k = cellKey(sessionId, metricId, side);
    const arr = (valuesRef.current[k] ?? [""]).slice();
    if (arr.length <= 1) return;
    arr.pop();
    setValues((prev) => ({ ...prev, [k]: arr }));
    saveTrialsCell(sessionId, metricId, side, arr, true);
  }, [saveTrialsCell]);

  const onBwChange = useCallback((sessionId: string, val: string) => {
    setBw((prev) => ({ ...prev, [sessionId]: val }));
    scheduleSave(`grouptest:bw:${sessionId}`, { kind: "bodyweight", testSessionId: sessionId, bodyweightKg: val });
  }, [scheduleSave]);

  const onBwBlur = useCallback((sessionId: string) => flushKey(`grouptest:bw:${sessionId}`), [flushKey]);

  // Only for athletes with no DOB on their profile - with one, the age
  // column is calculated and read-only (see sessionAge).
  const onAgeChange = useCallback((sessionId: string, val: string) => {
    setAges((prev) => ({ ...prev, [sessionId]: val }));
    const n = parseInt(val, 10);
    if (val !== "" && !(n >= 3 && n <= 100)) return;
    scheduleSave(`grouptest:age:${sessionId}`, { kind: "age", testSessionId: sessionId, ageYears: val === "" ? null : n });
  }, [scheduleSave]);

  const onAgeBlur = useCallback((sessionId: string) => flushKey(`grouptest:age:${sessionId}`), [flushKey]);

  // Saved on the athlete's profile (it doesn't change between tests), so
  // it counts for every report, past and future.
  const onSexChange = useCallback((sessionId: string, athleteId: string, val: string) => {
    const sex = val === "male" || val === "female" ? val : null;
    setDetail((d) => d && { ...d, athletes: d.athletes.map((a) => (a.id === athleteId ? { ...a, sex } : a)) });
    const key = `grouptest:sex:${athleteId}`;
    scheduleSave(key, { kind: "sex", testSessionId: sessionId, sex });
    flushKey(key);
  }, [scheduleSave, flushKey]);

  // ── Session meta ───────────────────────────────────────────────────────────
  const saveName = async () => {
    if (!detail || name === detail.groupSession.name) return;
    try {
      await updateGroupTestSession(id, { name: name.trim() });
      setDetail((d) => d && { ...d, groupSession: { ...d.groupSession, name: name.trim() } });
    } catch (e) { setError(e instanceof Error ? e.message : "Could not rename"); }
  };
  const saveDate = async (date: string) => {
    try {
      await updateGroupTestSession(id, { date });
      setDetail((d) => d && { ...d, groupSession: { ...d.groupSession, date } });
    } catch (e) { setError(e instanceof Error ? e.message : "Could not update date"); }
  };

  const removeAthlete = async (sessionId: string, athleteName: string) => {
    if (!confirm(`Remove ${athleteName} from this group session? Their values in this session are deleted.`)) return;
    try {
      await removeGroupTestAthlete(sessionId);
      await load();
    } catch (e) { setError(e instanceof Error ? e.message : "Could not remove athlete"); }
  };

  const cols: Col[] = useMemo(() => {
    const metrics = detail?.battery?.metrics ?? [];
    // A left/right test with values saved before it was split by side
    // (Side Plank / Grip, 0150) also gets a "no side" column, so those
    // values stay visible and editable.
    const hasNoSide = (metricId: string) =>
      (detail?.sessions ?? []).some((s) => (s.results ?? []).some((r) => r.test_metric_id === metricId && r.side == null));
    return metrics.flatMap((m) =>
      m.is_bilateral
        ? [
            { key: `${m.id}:L`, metric: m, side: "left" as Side, label: `${m.name} — L` },
            { key: `${m.id}:R`, metric: m, side: "right" as Side, label: `${m.name} — R` },
            ...(hasNoSide(m.id) ? [{ key: `${m.id}:N`, metric: m, side: null as Side, label: `${m.name} — no side` }] : []),
          ]
        : [{ key: m.id, metric: m, side: null as Side, label: m.name }]
    );
  }, [detail]);

  const anySaving = Object.values(cellStatus).some((s) => s === "saving");

  if (loading) return <div style={st.pad}>Loading…</div>;
  if (error && !detail) return <div style={st.pad}><div style={st.errorBox}>{error}</div></div>;
  if (!detail) return null;

  const { groupSession, battery, sessions, athletes } = detail;
  const athleteById = new Map(athletes.map((a) => [a.id, a]));

  return (
    <div style={st.page}>
      <button style={st.back} onClick={() => { flushAll(); router.push("/testing"); }}>← Testing</button>

      <div style={st.headRow}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <input
            style={st.nameInput}
            value={name}
            onChange={(e) => setName(e.target.value)}
            onBlur={saveName}
            placeholder={`Testing — ${fmtDate(groupSession.date)}`}
          />
          <div style={st.subMeta}>
            <input type="date" style={st.dateInput} value={groupSession.date} onChange={(e) => saveDate(e.target.value)} />
            <span>{battery ? battery.name : "No battery"}</span>
            <span>· {sessions.length} athlete{sessions.length === 1 ? "" : "s"}</span>
          </div>
        </div>
        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <SaveBanner anySaving={anySaving} pending={pending} failed={failed} />
          {sessions.length > 0 && (
            <GroupTestReports
              groupSession={groupSession}
              sessions={sessions}
              athletes={athletes}
              branding={branding}
              capabilities={capabilities}
            />
          )}
          <button style={st.ghostBtn} onClick={() => setAddOpen(true)}>+ Add athletes</button>
          <button style={st.primaryBtn} onClick={() => { flushAll(); router.push("/testing"); }}>Done</button>
        </div>
      </div>

      {error && <div style={st.errorBox}>{error}</div>}

      {!battery || cols.length === 0 ? (
        <div style={st.empty}>
          This session&apos;s battery has no metrics. Add some in the Batteries tab, then reopen.
        </div>
      ) : sessions.length === 0 ? (
        <div style={st.empty}>No athletes in this session yet — use “+ Add athletes”.</div>
      ) : (
        <div style={st.scroll}>
          <table style={st.table}>
            <thead>
              <tr>
                <th style={{ ...st.th, ...st.cornerName, width: NAME_W, minWidth: NAME_W, maxWidth: NAME_W }}>Athlete</th>
                <th style={{ ...st.th, ...st.bwHead }}>BW (kg)</th>
                <th style={{ ...st.th, ...st.bwHead }} title="Worked out from date of birth where the profile has one">Age</th>
                {showSex && <th style={{ ...st.th, ...st.bwHead }} title="Saved on their profile - the norms are split by sex, so ratings need it">Sex</th>}
                {cols.map((c) => (
                  <th key={c.key} style={{ ...st.th, ...st.colHead }}>
                    <div style={st.colHeadName}>{c.label}</div>
                    <div style={st.colHeadUnit}>{c.metric.unit || "—"}</div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {sessions.map((s) => {
                const a = athleteById.get(s.athlete_id);
                const typedAge = parseInt(ages[s.id] ?? "", 10);
                const age = a?.date_of_birth
                  ? sessionAge(a.date_of_birth, { date: groupSession.date })
                  : typedAge >= 3 && typedAge <= 100 ? typedAge : null;
                return (
                  <tr key={s.id}>
                    <td style={{ ...st.td, ...st.nameCell, width: NAME_W, minWidth: NAME_W, maxWidth: NAME_W, padding: isMobile ? "6px 4px" : "6px 8px" }}>
                      <div style={st.nameCellInner}>
                        <span style={{ ...st.athleteName, ...(isMobile ? st.athleteNameMobile : {}) }}>{a?.name ?? "Athlete"}</span>
                        <button style={st.removeBtn} title="Remove from session" onClick={() => removeAthlete(s.id, a?.name ?? "athlete")}>✕</button>
                      </div>
                    </td>
                    <td style={{ ...st.td, ...st.bwCell }}>
                      <input
                        style={st.bwInput}
                        inputMode="decimal"
                        value={bw[s.id] ?? ""}
                        onChange={(e) => onBwChange(s.id, e.target.value)}
                        onBlur={() => onBwBlur(s.id)}
                      />
                    </td>
                    <td style={{ ...st.td, ...st.bwCell }}>
                      {a?.date_of_birth ? (
                        <div style={st.ageAuto} title="From their date of birth">{age ?? "—"}</div>
                      ) : (
                        <input
                          style={st.bwInput}
                          inputMode="numeric"
                          placeholder="—"
                          title="No date of birth on their profile - type their age"
                          value={ages[s.id] ?? ""}
                          onChange={(e) => onAgeChange(s.id, e.target.value)}
                          onBlur={() => onAgeBlur(s.id)}
                        />
                      )}
                    </td>
                    {showSex && (
                      <td style={{ ...st.td, ...st.bwCell }}>
                        <select
                          style={{ ...st.bwInput, padding: "4px 0", ...(a?.sex ? {} : { borderColor: "var(--warn)" }) }}
                          title={a?.sex ? "Saved on their profile" : "No sex on their profile - needed for norm ratings"}
                          value={a?.sex ?? ""}
                          onChange={(e) => a && onSexChange(s.id, a.id, e.target.value)}
                        >
                          <option value="">—</option>
                          <option value="male">M</option>
                          <option value="female">F</option>
                        </select>
                      </td>
                    )}
                    {cols.map((c) => {
                      const k = cellKey(s.id, c.metric.id, c.side);
                      const trials = values[k] ?? EMPTY_TRIALS;
                      // IMTP N/kg and DSI fill themselves in once what they're
                      // worked out from is entered (same sum as the report).
                      if (isDerivedMetric(c.metric)) {
                        const bestOf = (m: TestMetric) => {
                          const t = values[cellKey(s.id, m.id, null)] ?? [];
                          const i = bestTrialIdx(t, m.better_direction);
                          return i < 0 ? null : parseFloat(t[i]);
                        };
                        const bwNum = parseFloat(bw[s.id] ?? "");
                        const auto = derivedMetricValue(c.metric, battery?.metrics ?? [], bestOf, bwNum > 0 ? bwNum : null);
                        if (auto !== null) {
                          const tint = isDsi(c.metric)
                            ? dsiZone(auto).colour
                            : ragForCell([String(auto)], c.metric, benchmarksByMetric[c.metric.id] ?? [], a ?? null, age, false);
                          return (
                            <td key={c.key} style={{ ...st.td, ...st.cell, borderLeft: tint ? `3px solid ${tint}` : "3px solid transparent" }}>
                              <div style={st.autoCell} title={derivedMetricHint(c.metric) ?? ""}>
                                <span style={st.autoValue}>{auto}</span>
                                <span style={st.autoTag}>{isDsi(c.metric) ? dsiZone(auto).label : "auto"}</span>
                              </div>
                            </td>
                          );
                        }
                      }
                      const rag = ragForCell(trials, c.metric, benchmarksByMetric[c.metric.id] ?? [], a ?? null, age, parseFloat(bw[s.id] ?? "") > 0);
                      return (
                        <Cell
                          key={c.key}
                          sessionId={s.id}
                          metricId={c.metric.id}
                          side={c.side}
                          trials={trials}
                          status={cellStatus[saveKey(s.id, c.metric.id, c.side)]}
                          dir={c.metric.better_direction}
                          ragColor={rag}
                          onChange={onTrialChange}
                          onBlur={onTrialBlur}
                          onAdd={addTrial}
                          onRemove={removeTrial}
                        />
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {addOpen && (
        <AddAthletesModal
          currentAthleteIds={new Set(sessions.map((s) => s.athlete_id))}
          onClose={() => setAddOpen(false)}
          onAdd={async (picked) => {
            await addAthletesToGroupTestSession(id, picked.map((p) => ({ id: p.id, bodyweightKg: p.bodyweight_kg })));
            setAddOpen(false);
            await load();
          }}
          onAddNew={async (person) => {
            await addAthletesToGroupTestSession(id, [{ id: person.id, bodyweightKg: null }]);
            await mergeNewRows();
          }}
        />
      )}
    </div>
  );
}

// ── RAG for a cell (elite rating on the best trial) ───────────────────────────
function ragForCell(
  trials: string[],
  metric: TestMetric,
  benchmarks: TestBenchmark[],
  athlete: GroupTestAthlete | null,
  age: number | null,
  hasBodyweight: boolean
): string | null {
  if (metric.screening_only || !athlete) return null;
  // With a bodyweight, IMTP is rated on N/kg in the report, not raw kg.
  if (hasBodyweight && metric.name.toLowerCase().includes("imtp") && metric.unit.toLowerCase() === "kg") return null;
  const idx = bestTrialIdx(trials, metric.better_direction);
  if (idx < 0) return null;
  const best = parseFloat(trials[idx]);
  if (!isFinite(best)) return null;
  const { elite } = matchBothBenchmarks(benchmarks, athlete.sex, age);
  if (!elite) return null;
  return RAG_COLOR[ragStatus(best, metric, elite)];
}

// ── Cell ─────────────────────────────────────────────────────────────────────
interface CellProps {
  sessionId: string;
  metricId: string;
  side: Side;
  trials: string[];
  status: CellStatus | undefined;
  dir: "higher" | "lower";
  ragColor: string | null;
  onChange: (sessionId: string, metricId: string, side: Side, idx: number, v: string) => void;
  onBlur: (sessionId: string, metricId: string, side: Side) => void;
  onAdd: (sessionId: string, metricId: string, side: Side) => void;
  onRemove: (sessionId: string, metricId: string, side: Side) => void;
}

const Cell = React.memo(function Cell({
  sessionId, metricId, side, trials, status, dir, ragColor, onChange, onBlur, onAdd, onRemove,
}: CellProps) {
  const best = bestTrialIdx(trials, dir);
  return (
    <td style={{ ...st.td, ...st.cell, borderLeft: ragColor ? `3px solid ${ragColor}` : "3px solid transparent" }}>
      <div style={st.cellInner}>
        {trials.map((v, i) => (
          <input
            key={i}
            style={{ ...st.trialInput, ...(i === best && trials.length > 1 ? st.trialBest : {}) }}
            inputMode="decimal"
            value={v}
            onChange={(e) => onChange(sessionId, metricId, side, i, e.target.value)}
            onBlur={() => onBlur(sessionId, metricId, side)}
          />
        ))}
        <div style={st.cellFoot}>
          <button style={st.trialBtn} title="Add trial" onClick={() => onAdd(sessionId, metricId, side)}>＋</button>
          {trials.length > 1 && (
            <button style={st.trialBtn} title="Remove last trial" onClick={() => onRemove(sessionId, metricId, side)}>－</button>
          )}
          <span style={st.cellStatus}>{statusGlyph(status)}</span>
        </div>
      </div>
    </td>
  );
});

function statusGlyph(s: CellStatus | undefined): string {
  if (s === "saving") return "⟳";
  if (s === "saved") return "✓";
  if (s === "pending") return "⧗";
  if (s === "error") return "⚠";
  return "";
}

// ── Save banner ──────────────────────────────────────────────────────────────
function SaveBanner({ anySaving, pending, failed }: { anySaving: boolean; pending: number; failed: number }) {
  let text = "All changes saved";
  let color = "var(--good, #2E9E5B)";
  if (failed > 0) { text = `${failed} didn’t save`; color = "#E53935"; }
  else if (pending > 0) { text = `${pending} unsaved — will retry`; color = "#FB8C00"; }
  else if (anySaving) { text = "Saving…"; color = "var(--mute)"; }
  return <span style={{ ...st.banner, color, borderColor: color }}>{text}</span>;
}

// ── Add athletes modal ───────────────────────────────────────────────────────
// Three ways in: a new testing-only person (visiting group, one-off
// screening - saved archived so they never clutter the athlete list or
// use a seat), an active athlete, or someone archived / testing-only from
// an earlier session (so a visiting group can be retested later).
function AddAthletesModal({ currentAthleteIds, onClose, onAdd, onAddNew }: {
  currentAthleteIds: Set<string>;
  onClose: () => void;
  onAdd: (picked: Athlete[]) => Promise<void>;
  onAddNew: (person: Athlete) => Promise<void>;
}) {
  const [allAthletes, setAllAthletes] = useState<Athlete[]>([]);
  const [archived, setArchived] = useState<Athlete[]>([]);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [search, setSearch] = useState("");
  const [newOpen, setNewOpen] = useState(false);
  const [nName, setNName] = useState("");
  const [nSex, setNSex] = useState<"" | "male" | "female">("");
  const [nDob, setNDob] = useState("");
  const [nGroup, setNGroup] = useState("");
  const [nBusy, setNBusy] = useState(false);
  const [nError, setNError] = useState("");
  const [added, setAdded] = useState<string[]>([]);
  const nameRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    listAthletes().then(setAllAthletes).catch(() => {});
    listArchivedAthletes().then(setArchived).catch(() => {});
  }, []);

  const q = search.trim().toLowerCase();
  const matches = (a: Athlete) => !q || a.name.toLowerCase().includes(q) || (a.group ?? "").toLowerCase().includes(q);
  const athletes = allAthletes.filter((x) => !currentAthleteIds.has(x.id) && matches(x));
  const archivedList = archived.filter((x) => !currentAthleteIds.has(x.id) && matches(x));
  const pickable = [...athletes, ...archivedList];
  const archivedGroups = [...new Set(archived.filter((x) => !currentAthleteIds.has(x.id)).map((a) => (a.group ?? "").trim()).filter(Boolean))].sort();

  const toggle = (aid: string) => setPicked((p) => {
    const n = new Set(p);
    n.has(aid) ? n.delete(aid) : n.add(aid);
    return n;
  });
  const pickGroup = (g: string) => setPicked((p) => {
    const n = new Set(p);
    const ids = archived.filter((a) => (a.group ?? "").trim() === g && !currentAthleteIds.has(a.id)).map((a) => a.id);
    const allIn = ids.every((x) => n.has(x));
    for (const x of ids) allIn ? n.delete(x) : n.add(x);
    return n;
  });

  const addNew = async () => {
    const name = nName.trim();
    if (!name || nBusy) return;
    setNBusy(true); setNError("");
    try {
      const person = await createTestingOnlyPerson({ name, group: nGroup.trim(), sex: nSex || null, dateOfBirth: nDob || null });
      await onAddNew(person);
      setAdded((a) => [...a, name]);
      setNName(""); setNSex(""); setNDob("");
      nameRef.current?.focus();
    } catch (e) {
      setNError(e instanceof Error ? e.message : "Could not add");
    } finally {
      setNBusy(false);
    }
  };

  const row = (a: Athlete) => (
    <label key={a.id} style={st.athleteRow}>
      <input type="checkbox" checked={picked.has(a.id)} onChange={() => toggle(a.id)} />
      <span>{a.name}</span>
      {a.group && <span style={st.groupTag}>{a.group}</span>}
    </label>
  );

  return (
    <div style={st.overlay} onClick={onClose}>
      <div style={st.modal} onClick={(e) => e.stopPropagation()}>
        <div style={st.modalHead}>
          <div style={st.modalTitle}>Add athletes</div>
          <button style={st.closeBtn} onClick={onClose}>✕</button>
        </div>

        <div style={st.newBox}>
          {!newOpen ? (
            <button style={{ ...st.ghostBtn, width: "100%" }} onClick={() => { setNewOpen(true); setTimeout(() => nameRef.current?.focus(), 0); }}>
              + New person (testing only)
            </button>
          ) : (
            <>
              <div style={st.newTitle}>New person — testing only</div>
              <div style={st.newHint}>
                For people you test but don&apos;t coach. They go straight onto this sheet and are kept out of
                your athlete list, sessions and seat count; their results and reports are saved for future testing.
              </div>
              <input
                ref={nameRef} style={st.newInput} placeholder="Name" value={nName}
                onChange={(e) => setNName(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter") addNew(); }}
              />
              <div style={{ display: "flex", gap: 6 }}>
                <select style={{ ...st.newInput, flex: "0 0 92px" }} value={nSex} onChange={(e) => setNSex(e.target.value as "" | "male" | "female")}>
                  <option value="">Sex</option>
                  <option value="male">Male</option>
                  <option value="female">Female</option>
                </select>
                <input type="date" style={{ ...st.newInput, flex: 1 }} value={nDob} onChange={(e) => setNDob(e.target.value)} title="Date of birth (or type their age on the sheet)" />
              </div>
              <input style={st.newInput} placeholder="Group (e.g. club or school)" value={nGroup} onChange={(e) => setNGroup(e.target.value)} />
              <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                <button
                  style={{ ...st.primaryBtn, whiteSpace: "nowrap", opacity: !nName.trim() || nBusy ? 0.5 : 1 }}
                  disabled={!nName.trim() || nBusy}
                  onClick={addNew}
                >
                  {nBusy ? "Adding…" : "Add to sheet"}
                </button>
                <span style={st.newHint}>Sex and date of birth are needed for norms - age can also go on the sheet.</span>
              </div>
              {nError && <div style={{ ...st.newHint, color: "#FF6B6B" }}>{nError}</div>}
              {added.length > 0 && <div style={{ ...st.newHint, color: "var(--accent)" }}>Added: {added.join(", ")}</div>}
            </>
          )}
        </div>

        <input style={{ ...st.newInput, marginBottom: 8 }} placeholder="Search name or group" value={search} onChange={(e) => setSearch(e.target.value)} />
        {pickable.length === 0 ? (
          <div style={{ ...st.empty, padding: "12px 0" }}>{q ? "No one matches." : "Every athlete is already in this session."}</div>
        ) : (
          <div style={st.modalList}>
            {athletes.map(row)}
            {archivedList.length > 0 && (
              <>
                <div style={st.sectionLabel}>Archived &amp; testing-only</div>
                {!q && archivedGroups.length > 0 && (
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 4, marginBottom: 4 }}>
                    {archivedGroups.map((g) => (
                      <button key={g} style={st.trialBtn} onClick={() => pickGroup(g)}>{g}</button>
                    ))}
                  </div>
                )}
                {archivedList.map(row)}
              </>
            )}
          </div>
        )}
        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 12 }}>
          <button style={st.ghostBtn} onClick={onClose}>{added.length ? "Close" : "Cancel"}</button>
          <button
            style={{ ...st.primaryBtn, opacity: picked.size === 0 || busy ? 0.5 : 1 }}
            disabled={picked.size === 0 || busy}
            onClick={async () => { setBusy(true); await onAdd(pickable.filter((a) => picked.has(a.id))); }}
          >
            {busy ? "Adding…" : `Add ${picked.size}`}
          </button>
        </div>
      </div>
    </div>
  );
}

// ── Styles ───────────────────────────────────────────────────────────────────
const st: Record<string, React.CSSProperties> = {
  page: { padding: "20px 20px 40px" },
  pad: { padding: 24, color: "var(--mute)" },
  back: { background: "transparent", border: "none", color: "var(--mute)", fontSize: 13, cursor: "pointer", padding: 0, marginBottom: 14 },
  headRow: { display: "flex", gap: 16, alignItems: "flex-start", justifyContent: "space-between", flexWrap: "wrap", marginBottom: 14 },
  nameInput: { background: "transparent", border: "1px solid transparent", color: "var(--text)", fontSize: 22, fontWeight: 700, fontFamily: "'Barlow Condensed', sans-serif", padding: "2px 4px", borderRadius: 6, width: "100%", maxWidth: 420 },
  subMeta: { display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", fontSize: 12, color: "var(--mute)", marginTop: 4 },
  dateInput: { background: "var(--ink)", border: "1px solid var(--line)", color: "var(--text)", borderRadius: 6, padding: "4px 8px", fontSize: 12 },
  primaryBtn: { background: "var(--accent)", color: "#0a1420", border: "none", borderRadius: 8, padding: "9px 16px", fontSize: 13, fontWeight: 700, cursor: "pointer" },
  ghostBtn: { background: "transparent", border: "1px solid var(--line)", color: "var(--mute)", borderRadius: 8, padding: "8px 14px", fontSize: 13, fontWeight: 600, cursor: "pointer" },
  banner: { fontSize: 11, fontWeight: 700, border: "1px solid", borderRadius: 999, padding: "4px 10px", whiteSpace: "nowrap" },
  errorBox: { background: "#2a0c0c", border: "1px solid #FF6B6B44", color: "#FF6B6B", borderRadius: 8, padding: "10px 14px", fontSize: 13, marginBottom: 12 },
  empty: { color: "var(--mute)", fontSize: 14, padding: "28px 0" },

  scroll: { overflow: "auto", maxHeight: "calc(100vh - 210px)", border: "1px solid var(--line)", borderRadius: 12 },
  table: { borderCollapse: "separate", borderSpacing: 0, fontSize: 12 },

  th: { background: "var(--ink)", position: "sticky", top: 0, zIndex: 3, padding: "8px 8px", borderBottom: "1px solid var(--line)", borderRight: "1px solid var(--line)", boxSizing: "border-box" },
  colHead: { minWidth: 96, textAlign: "center", verticalAlign: "bottom" },
  colHeadName: { fontWeight: 700, color: "var(--text)", fontSize: 11, lineHeight: 1.2 },
  colHeadUnit: { fontWeight: 400, color: "var(--mute)", fontSize: 10, marginTop: 2 },
  // Only the athlete name column is frozen (left: 0). Its width is set
  // inline (NAME_W) so it can shrink on mobile. BW is a normal scrolling
  // column, same as every metric column.
  cornerName: { left: 0, zIndex: 5, textAlign: "left" },
  bwHead: { width: 64, minWidth: 64, maxWidth: 64, textAlign: "center" },

  td: { borderBottom: "1px solid var(--line)", borderRight: "1px solid var(--line)", background: "var(--panel)", boxSizing: "border-box" },
  nameCell: { position: "sticky", left: 0, zIndex: 2, padding: "6px 8px" },
  nameCellInner: { display: "flex", alignItems: "center", gap: 6, justifyContent: "space-between" },
  athleteName: { fontWeight: 700, color: "var(--text)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
  athleteNameMobile: { whiteSpace: "normal", overflow: "visible", textOverflow: "clip", lineHeight: 1.15, fontSize: 11, wordBreak: "break-word" },
  removeBtn: { background: "transparent", border: "none", color: "var(--mute)", fontSize: 11, cursor: "pointer", flexShrink: 0 },
  bwCell: { padding: 4, width: 64, minWidth: 64, maxWidth: 64 },
  ageAuto: { textAlign: "center", fontSize: 12, color: "var(--mute)", padding: "5px 4px" },
  bwInput: { width: "100%", boxSizing: "border-box", background: "var(--ink)", border: "1px solid var(--line)", color: "var(--text)", borderRadius: 5, padding: "5px 4px", fontSize: 12, textAlign: "center" },

  cell: { padding: 3, verticalAlign: "top" },
  cellInner: { display: "flex", flexDirection: "column", gap: 3, minWidth: 90 },
  autoCell: { display: "flex", flexDirection: "column", alignItems: "center", gap: 2, minWidth: 90, padding: "5px 0" },
  autoValue: { fontSize: 13, fontWeight: 700, color: "var(--text)" },
  autoTag: { fontSize: 10, color: "var(--mute)" },
  trialInput: { width: "100%", boxSizing: "border-box", background: "var(--ink)", border: "1px solid var(--line)", color: "var(--text)", borderRadius: 5, padding: "5px 6px", fontSize: 12, textAlign: "center" },
  trialBest: { borderColor: "var(--accent)", background: "var(--accent-dim, rgba(120,200,255,.12))", fontWeight: 700 },
  cellFoot: { display: "flex", alignItems: "center", gap: 4 },
  trialBtn: { background: "transparent", border: "1px solid var(--line)", color: "var(--mute)", borderRadius: 4, fontSize: 11, lineHeight: 1, padding: "2px 5px", cursor: "pointer" },
  cellStatus: { marginLeft: "auto", fontSize: 11, color: "var(--mute)", width: 12, textAlign: "center" },

  overlay: { position: "fixed", inset: 0, background: "rgba(0,0,0,0.7)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 100, padding: 16 },
  modal: { background: "var(--panel)", border: "1px solid var(--line)", borderRadius: 16, padding: 20, width: "100%", maxWidth: 420, maxHeight: "80vh", display: "flex", flexDirection: "column" },
  modalHead: { display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 },
  modalTitle: { fontSize: 16, fontWeight: 700, color: "var(--text)" },
  closeBtn: { background: "transparent", border: "none", color: "var(--mute)", fontSize: 18, cursor: "pointer" },
  modalList: { display: "flex", flexDirection: "column", gap: 4, overflowY: "auto", border: "1px solid var(--line)", borderRadius: 8, padding: 8 },
  athleteRow: { display: "flex", alignItems: "center", gap: 8, fontSize: 13, color: "var(--text)" },
  groupTag: { fontSize: 10, color: "var(--mute)", marginLeft: "auto" },
  sectionLabel: { fontSize: 10, fontWeight: 700, letterSpacing: 0.6, textTransform: "uppercase", color: "var(--mute)", margin: "8px 0 2px", paddingTop: 6, borderTop: "1px solid var(--line)" },
  newBox: { display: "flex", flexDirection: "column", gap: 6, marginBottom: 10, paddingBottom: 10, borderBottom: "1px solid var(--line)" },
  newTitle: { fontSize: 13, fontWeight: 700, color: "var(--text)" },
  newHint: { fontSize: 11, color: "var(--mute)", lineHeight: 1.4 },
  newInput: { width: "100%", boxSizing: "border-box", background: "var(--ink)", border: "1px solid var(--line)", color: "var(--text)", borderRadius: 6, padding: "8px 10px", fontSize: 13 },
};
