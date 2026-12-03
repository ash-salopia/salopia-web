"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import SprintTrainingPanel, { type SaveInput } from "@/components/sprint/SprintTrainingPanel";
import {
  getSprintSettings, listStationAthletes, listSprintAttempts, listCurrentPrescriptions, addSprintAttempt,
  removeSprintAttempt, listUnverifiedAttempts, editSprintAttempt, type StationAthlete, type UnverifiedAttempt,
} from "@/lib/data/sprints";
import { nextAttemptNo, loadLabel, SPRINT_KIND_LABEL, type SprintAttempt, type SprintKind, type SprintPrescription, type SprintSettings } from "@/lib/sprint";
import { todayISO } from "@/lib/date-utils";

// Sprint Station (0143) - the shared-tablet screen for sprint sessions.
// Logged in as a coach, but it only ever shows athletes' names and their
// sprint data (no wellness, notes, contacts or other private details),
// so the tablet can be handed round the group. Tap a name, pick the
// sprint, enter times; each attempt is saved straight away.

type Condition = { kind: SprintKind; exerciseId: string | null; sessionId: string | null; label: string };

export default function SprintStationPage() {
  const [date, setDate] = useState(todayISO());
  const [tab, setTab] = useState<"station" | "check">("station");
  const [settings, setSettings] = useState<SprintSettings | null>(null);
  const [scheduled, setScheduled] = useState<StationAthlete[]>([]);
  const [everyone, setEveryone] = useState<{ id: string; name: string; group: string }[]>([]);
  const [extra, setExtra] = useState<string[]>([]); // athletes added by hand today
  const [presc, setPresc] = useState<Map<string, SprintPrescription>>(new Map());
  const [selected, setSelected] = useState<string | null>(null);
  const [condIdx, setCondIdx] = useState(0);
  const [history, setHistory] = useState<SprintAttempt[]>([]);
  const [pending, setPending] = useState<UnverifiedAttempt[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setError("");
    try {
      const [st, sched, un] = await Promise.all([getSprintSettings(), listStationAthletes(date), listUnverifiedAttempts()]);
      setSettings(st);
      setScheduled(sched.scheduled);
      setEveryone(sched.all);
      setPending(un);
      const ids = [...new Set([...sched.scheduled.map((a) => a.id), ...extra])];
      setPresc(await listCurrentPrescriptions(ids).catch(() => new Map()));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't load");
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [date]);
  useEffect(() => { load(); }, [load]);

  const roster = useMemo(() => {
    const list = [...scheduled];
    for (const id of extra) {
      if (list.some((a) => a.id === id)) continue;
      const a = everyone.find((x) => x.id === id);
      if (a) list.push({ ...a, exercises: [] });
    }
    return list;
  }, [scheduled, extra, everyone]);

  const athlete = roster.find((a) => a.id === selected) ?? null;
  const conditions: Condition[] = useMemo(() => {
    if (!athlete) return [];
    const fromProgramme = athlete.exercises.map((e) => ({ kind: e.sprint_kind, exerciseId: e.id, sessionId: e.session_id, label: e.name }));
    const kinds = new Set(fromProgramme.map((c) => c.kind));
    const free: Condition[] = [];
    if (!kinds.has("unresisted")) free.push({ kind: "unresisted", exerciseId: null, sessionId: null, label: SPRINT_KIND_LABEL.unresisted });
    if (!kinds.has("resisted")) free.push({ kind: "resisted", exerciseId: null, sessionId: null, label: SPRINT_KIND_LABEL.resisted });
    return [...fromProgramme, ...free];
  }, [athlete]);
  const cond = conditions[Math.min(condIdx, conditions.length - 1)] ?? null;

  const pick = async (id: string) => {
    setSelected(id);
    setCondIdx(0);
    setHistory([]);
    try {
      setHistory(await listSprintAttempts(id));
      if (!presc.has(id)) {
        const p = await listCurrentPrescriptions([id]);
        setPresc((prev) => new Map([...prev, ...p]));
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't load sprints");
    }
  };

  const save = async (input: SaveInput) => {
    if (!athlete || !cond || !settings) throw new Error("Pick an athlete first");
    const p = presc.get(athlete.id) ?? null;
    const distance = p?.distance_m ?? settings.distance_m;
    const like = { kind: cond.kind, distance_m: distance, total_kg: cond.kind === "unresisted" ? 0 : input.sled_mass_kg + input.added_kg };
    const saved = await addSprintAttempt({
      athlete_id: athlete.id,
      date,
      session_id: cond.sessionId,
      session_exercise_id: cond.exerciseId,
      kind: cond.kind,
      context: cond.kind === "lv_assessment" ? "testing" : "training",
      distance_m: distance,
      sled_mass_kg: input.sled_mass_kg,
      added_kg: input.added_kg,
      time_s: input.time_s,
      attempt_no: nextAttemptNo(history, athlete.id, date, like),
      competent: input.competent,
      valid: input.valid,
      coach_comment: input.coach_comment,
    }, settings);
    setHistory(await listSprintAttempts(athlete.id));
    return saved;
  };

  const del = async (a: SprintAttempt) => {
    if (!settings || !confirm(`Remove attempt #${a.attempt_no} (${a.time_s}s)?`)) return;
    await removeSprintAttempt(a.id, settings);
    if (athlete) setHistory(await listSprintAttempts(athlete.id));
  };

  const check = async (a: UnverifiedAttempt, patch: { verified?: boolean; competent?: boolean; valid?: boolean }) => {
    if (!settings) return;
    try {
      await editSprintAttempt(a.id, { verified: true, ...patch }, settings);
      setPending((list) => list.filter((x) => x.id !== a.id));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save");
    }
  };
  const checkAll = async () => {
    for (const a of pending) await check(a, {});
  };

  if (loading || !settings) return <div style={s.page}><div style={s.muted}>Loading…</div></div>;

  const notOnRoster = everyone.filter((a) => !roster.some((r) => r.id === a.id));

  return (
    <div style={s.page}>
      <div style={s.headRow}>
        <h1 style={s.title}>Sprint Station</h1>
        <input type="date" style={s.input} value={date} onChange={(e) => { setDate(e.target.value); setSelected(null); }} />
      </div>
      <div style={s.tabs}>
        <button style={{ ...s.tab, ...(tab === "station" ? s.tabOn : {}) }} onClick={() => setTab("station")}>Station</button>
        <button style={{ ...s.tab, ...(tab === "check" ? s.tabOn : {}) }} onClick={() => setTab("check")}>
          Awaiting check{pending.length ? ` (${pending.length})` : ""}
        </button>
      </div>
      {error && <div style={s.errorBox}>{error}</div>}

      {tab === "station" && (
        <>
          <div style={s.muted}>
            {scheduled.length
              ? "Athletes with a sprint exercise in today's programme are listed. Add anyone else below."
              : "No sprint exercises in anyone's programme on this date - add athletes below to record sprints."}
            {" "}This screen only shows names and sprint results, so it's safe to pass the tablet round.
          </div>
          <div style={s.chips}>
            {roster.map((a) => (
              <button key={a.id} style={{ ...s.chip, ...(selected === a.id ? s.chipOn : {}) }} onClick={() => pick(a.id)}>
                {a.name}
                {presc.get(a.id) && <span style={s.chipSub}>{presc.get(a.id)!.total_kg}kg</span>}
              </button>
            ))}
            <select style={{ ...s.input, minWidth: 170 }} value="" onChange={(e) => { if (e.target.value) { setExtra((x) => [...x, e.target.value]); pick(e.target.value); } }}>
              <option value="">+ Add athlete…</option>
              {notOnRoster.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          </div>

          {athlete && cond && (
            <section style={s.card}>
              <div style={s.panelHead}>
                <div style={s.athName}>{athlete.name}</div>
                <Link href={`/athletes/${athlete.id}/sprints`} style={s.link}>Sprint profile →</Link>
              </div>
              <div style={s.chips}>
                {conditions.map((c, i) => (
                  <button key={`${c.kind}-${c.exerciseId ?? "free"}`} style={{ ...s.condBtn, ...(cond === c ? s.chipOn : {}) }} onClick={() => setCondIdx(i)}>
                    {c.label}{c.exerciseId ? " · in programme" : ""}
                  </button>
                ))}
              </div>
              {!presc.get(athlete.id) && cond.kind !== "unresisted" && (
                <div style={s.warn}>No sled load prescribed for {athlete.name} yet - using the empty {settings.empty_sled_kg}kg sled. Set one on their sprint profile.</div>
              )}
              <SprintTrainingPanel
                key={`${athlete.id}-${condIdx}-${date}`}
                mode="coach"
                kind={cond.kind}
                date={date}
                settings={settings}
                prescription={presc.get(athlete.id) ?? null}
                history={history}
                prescribedAttempts={athlete.exercises.find((e) => e.id === cond.exerciseId)?.sets}
                onSave={save}
                onDelete={del}
              />
            </section>
          )}
        </>
      )}

      {tab === "check" && (
        <section style={s.card}>
          <div style={s.panelHead}>
            <div style={s.muted}>Sprints athletes logged themselves. Confirm each one, or mark it not yet competent / invalid timing - only valid, competent sprints count for PBs and reports.</div>
            {pending.length > 1 && <button style={s.primary} onClick={checkAll}>Confirm all ({pending.length})</button>}
          </div>
          {!pending.length && <div style={s.muted}>Nothing waiting.</div>}
          {pending.map((a) => (
            <div key={a.id} style={s.checkRow}>
              <div style={{ flex: "1 1 200px", minWidth: 0 }}>
                <div style={{ fontWeight: 700 }}>{a.athlete_name}</div>
                <div style={s.muted}>{a.date} · {loadLabel(a)} · attempt {a.attempt_no}</div>
              </div>
              <div style={{ fontSize: 20, fontWeight: 800 }}>{a.time_s.toFixed(2)}s</div>
              <div style={s.chips}>
                <button style={s.okBtn} onClick={() => check(a, {})}>✓ Confirm</button>
                <button style={s.warnBtn} onClick={() => check(a, { competent: false })}>Not yet competent</button>
                <button style={s.warnBtn} onClick={() => check(a, { valid: false })}>Invalid timing</button>
              </div>
            </div>
          ))}
        </section>
      )}
    </div>
  );
}

const s: Record<string, React.CSSProperties> = {
  page: { maxWidth: 980, display: "flex", flexDirection: "column", gap: 12 },
  headRow: { display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap" },
  title: { fontFamily: "'Barlow Condensed', sans-serif", fontSize: 28, fontWeight: 700, margin: 0 },
  muted: { fontSize: 13, color: "var(--mute)", lineHeight: 1.45 },
  warn: { fontSize: 13, color: "#F59E0B" },
  errorBox: { background: "#2a0c0c", border: "1px solid #FF6B6B44", color: "#FF6B6B", borderRadius: 8, padding: "10px 14px", fontSize: 13 },
  input: { background: "var(--ink)", border: "1px solid var(--line)", color: "var(--text)", borderRadius: 8, padding: "10px 10px", fontSize: 15 },
  tabs: { display: "flex", gap: 6 },
  tab: { background: "var(--ink)", border: "1px solid var(--line)", color: "var(--mute)", borderRadius: 999, padding: "8px 16px", fontSize: 14, fontWeight: 700, cursor: "pointer" },
  tabOn: { borderColor: "var(--accent)", color: "var(--accent)" },
  chips: { display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" },
  chip: { background: "var(--panel)", border: "1px solid var(--line)", color: "var(--text)", borderRadius: 12, padding: "12px 16px", fontSize: 16, fontWeight: 700, cursor: "pointer", display: "flex", gap: 8, alignItems: "center", minHeight: 48 },
  chipOn: { borderColor: "var(--accent)", background: "var(--accent-dim, #4DC3FF22)", color: "var(--accent)" },
  chipSub: { fontSize: 12, color: "var(--mute)", fontWeight: 600 },
  condBtn: { background: "var(--ink)", border: "1px solid var(--line)", color: "var(--text)", borderRadius: 10, padding: "10px 12px", fontSize: 14, fontWeight: 600, cursor: "pointer", minHeight: 44 },
  card: { background: "var(--panel)", border: "1px solid var(--line)", borderRadius: 12, padding: 16, display: "flex", flexDirection: "column", gap: 12 },
  panelHead: { display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap" },
  athName: { fontSize: 22, fontWeight: 800 },
  link: { color: "var(--accent)", fontSize: 13, fontWeight: 600, textDecoration: "none" },
  checkRow: { display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap", background: "var(--ink)", border: "1px solid var(--line)", borderRadius: 10, padding: "10px 12px" },
  okBtn: { background: "#22C55E22", color: "#22C55E", border: "1px solid #22C55E66", borderRadius: 8, padding: "10px 12px", fontSize: 13, fontWeight: 700, cursor: "pointer", minHeight: 44 },
  warnBtn: { background: "#F59E0B14", color: "#F59E0B", border: "1px solid #F59E0B55", borderRadius: 8, padding: "10px 12px", fontSize: 13, fontWeight: 700, cursor: "pointer", minHeight: 44 },
  primary: { background: "var(--accent)", color: "#0a1420", border: "none", borderRadius: 8, padding: "10px 14px", fontSize: 13, fontWeight: 700, cursor: "pointer" },
};
