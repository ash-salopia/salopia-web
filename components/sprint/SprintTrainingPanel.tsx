"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  attemptFeedback, averageVelocity, attemptReduction, dailyBests, personalBest, zoneFor, addedFromTotal, findBaseline, cautionPct,
  REDUCTION_LABEL, fmtDist,
  type SprintAttempt, type SprintKind, type SprintPrescription, type SprintSettings, type AttemptFeedback, type ExternalBaseline, type SprintGuideline,
} from "@/lib/sprint";
import { psNeighbours } from "@/lib/quick-ps";

// Training mode for one athlete and one sprint condition (0143/0144) -
// used by the coach's Sprint Station (shared tablet), the formal sled test
// on the athlete's profile, and the athlete's own app.
//
// Shows the sled, previous session, PB, target and unresisted baseline,
// then time boxes for rapid entry with instant feedback. Several gates
// (e.g. 5m, 10m, 20m) can be timed in the same sprint - leave a distance
// blank if it wasn't timed on that rep. The sled weight can be changed
// for a different sled.
//
// Coach mode adds Competent / Not yet competent (technique) and Valid /
// Invalid timing (the time can be trusted), plus a comment. Athlete
// entries are saved as "awaiting coach check".

export interface SaveInput {
  times: { distance_m: number; time_s: number }[];
  added_kg: number;
  sled_mass_kg: number;
  competent: boolean;
  valid: boolean;
  coach_comment: string;
}

const fmt = (n: number | null | undefined, d = 2) => (n == null || !isFinite(n) ? "-" : n.toFixed(d));
const kg = (n: number) => `${Number.isInteger(n) ? n : n.toFixed(1)} kg`;
const signed = (n: number | null) => (n == null ? "" : `${n > 0 ? "+" : ""}${n.toFixed(2)}s`);
const shortDate = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short" });

export default function SprintTrainingPanel({
  mode,
  kind,
  date,
  settings,
  prescription,
  history,
  external = [],
  guideline = "adult",
  prescribedAttempts,
  onSave,
  onDelete,
  totalKg,
  defaultDistances,
}: {
  mode: "coach" | "athlete";
  kind: SprintKind;
  date: string;
  settings: SprintSettings;
  prescription: SprintPrescription | null;
  history: SprintAttempt[]; // this athlete's attempts (all dates)
  external?: ExternalBaseline[]; // unresisted times from Testing
  guideline?: SprintGuideline;
  prescribedAttempts?: number;
  onSave: (input: SaveInput) => Promise<SprintAttempt[]>;
  onDelete?: (rep: SprintAttempt[]) => Promise<void>; // every split of one sprint
  totalKg?: number; // a fixed sled load (formal testing) instead of the prescription
  defaultDistances?: number[]; // distances written on the programmed exercise (metres)
}) {
  const sledKind = kind !== "unresisted";
  const u = settings.distance_unit;
  const dl = (m: number) => fmtDist(m, u);
  const defaultSled = prescription?.empty_sled_kg ?? settings.empty_sled_kg;
  const mainDefault = prescription?.distance_m ?? settings.distance_m;
  const targetTotal = sledKind ? (totalKg ?? prescription?.total_kg ?? defaultSled) : 0;

  const [sledInput, setSledInput] = useState(String(defaultSled));
  const sled = sledKind ? Math.max(0, parseFloat(sledInput) || 0) : 0;
  const [added, setAdded] = useState(String(addedFromTotal(targetTotal, defaultSled)));
  const [dists, setDists] = useState<number[]>(defaultDistances?.length ? [...defaultDistances].sort((a, b) => a - b) : [mainDefault]);
  const [times, setTimes] = useState<Record<number, string>>({});
  const [competent, setCompetent] = useState(true);
  const [valid, setValid] = useState(true);
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [last, setLast] = useState<{ attempt: SprintAttempt; fb: AttemptFeedback }[] | null>(null);
  const firstInput = useRef<HTMLInputElement>(null);
  const [addedFocus, setAddedFocus] = useState(false);

  // A different fixed test load keeps the sled and changes the plates.
  useEffect(() => { setAdded(String(addedFromTotal(targetTotal, sled || defaultSled))); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [targetTotal]);

  const addedKg = sledKind ? Math.max(0, parseFloat(added) || 0) : 0;
  const total = sledKind ? sled + addedKg : 0;
  const offered = [...new Set([...settings.distances, mainDefault, ...dists])].sort((a, b) => a - b);
  const main = dists.includes(mainDefault) ? mainDefault : dists[0];
  const like = { kind, distance_m: main, total_kg: total };
  const sameLoad = (a: SprintAttempt) => (sledKind ? a.kind !== "unresisted" && Number(a.total_kg) === total : a.kind === "unresisted");

  const todayReps = useMemo(() => {
    const groups = new Map<string, SprintAttempt[]>();
    for (const a of history.filter((x) => x.date === date && sameLoad(x))) {
      const k = a.rep_group ?? a.id;
      groups.set(k, [...(groups.get(k) ?? []), a]);
    }
    return [...groups.values()].map((g) => g.sort((x, y) => Number(x.distance_m) - Number(y.distance_m)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [history, date, total, sledKind]);
  const prevDays = dailyBests(history.filter((a) => a.date < date), like);
  const prev = prevDays[prevDays.length - 1] ?? null;
  const pb = personalBest(history, like);
  const latest = [...history].filter(sameLoad).filter((a) => Number(a.distance_m) === main)
    .sort((a, b) => b.date.localeCompare(a.date) || b.created_at.localeCompare(a.created_at))[0] ?? null;
  // Unresisted: the latest Testing result at this distance (e.g. "10m
  // Sprint", best trial that day) - shown for reference and as the target
  // until a sprint PB is logged here. Kept apart from sprint PBs.
  const lastTest = sledKind ? null : external
    .filter((e) => Number(e.distance_m) === main && e.date <= date)
    .sort((a, b) => b.date.localeCompare(a.date) || a.time_s - b.time_s)[0] ?? null;
  const target = prescription?.target_time_s && Number(prescription.total_kg) === total && main === prescription.distance_m
    ? prescription.target_time_s : pb ? Number(pb.time_s) : lastTest ? lastTest.time_s : null;
  const zoneMin = prescription?.zone_min_pct ?? (guideline === "youth" ? settings.youth_zone_min : settings.default_zone_min);
  const zoneMax = prescription?.zone_max_pct ?? (guideline === "youth" ? settings.youth_zone_max : settings.default_zone_max);
  const baseline = sledKind ? findBaseline(history, { date, distance_m: main }, settings.baseline_days, external) : null;
  const caution = cautionPct(guideline, settings);

  const toggleDist = (d: number) => setDists((cur) => (cur.includes(d) ? (cur.length > 1 ? cur.filter((x) => x !== d) : cur) : [...cur, d].sort((a, b) => a - b)));

  const save = async () => {
    const entered = dists
      .map((d) => ({ distance_m: d, time_s: parseFloat(times[d] ?? "") }))
      .filter((t) => t.time_s > 0);
    if (!entered.length) { setError(dists.length > 1 ? "Enter at least one split time." : "Enter the sprint time in seconds, e.g. 2.45"); return; }
    if (entered.some((t) => t.time_s >= 60)) { setError("Times are in seconds, e.g. 2.45"); return; }
    if (sledKind && !(sled > 0)) { setError("Enter the sled weight."); return; }
    setBusy(true);
    setError("");
    try {
      const saved = await onSave({ times: entered, added_kg: addedKg, sled_mass_kg: sledKind ? sled : 0, competent, valid, coach_comment: comment.trim() });
      const all = [...history.filter((a) => !saved.some((s) => s.id === a.id)), ...saved];
      setLast(saved.sort((a, b) => Number(a.distance_m) - Number(b.distance_m)).map((attempt) => ({ attempt, fb: attemptFeedback(attempt, all, settings) })));
      setTimes({});
      setComment("");
      setCompetent(true);
      setValid(true);
      firstInput.current?.focus();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save");
    } finally {
      setBusy(false);
    }
  };

  const goal = prescribedAttempts ?? prescription?.attempts ?? null;
  const anyPB = last?.some((l) => l.fb.newPB);

  return (
    <div style={s.wrap}>
      <div style={s.cards}>
        {sledKind && <Card label="Sled" value={kg(total)} sub={`${kg(sled)} sled + ${kg(addedKg)}`} strong />}
        <Card label={`Previous · ${dl(main)}`} value={prev ? `${fmt(Number(prev.best.time_s))}s` : "-"} sub={prev ? shortDate(prev.date) : "no previous"} />
        <Card label={`PB · ${dl(main)}`} value={pb ? `${fmt(Number(pb.time_s))}s` : "-"} sub={pb ? shortDate(pb.date) : "first time"} />
        <Card label="Target" value={target ? `${fmt(target)}s` : "-"} sub={sledKind ? `${zoneMin}-${zoneMax}% reduction` : pb || !lastTest ? "beat your best" : "beat your test"} />
        {lastTest && <Card label={`Testing · ${dl(main)}`} value={`${fmt(lastTest.time_s)}s`} sub={shortDate(lastTest.date)} />}
        {sledKind && (
          <Card
            label={`Unresisted ${dl(main)}`}
            value={baseline ? `${fmt(baseline.time_s)}s` : "none"}
            sub={baseline ? `${baseline.source === "testing" ? "Testing" : "sprint"} · ${shortDate(baseline.date)}` : `none in ${settings.baseline_days} days`}
          />
        )}
        <Card label="Attempts" value={goal ? `${todayReps.length} / ${goal}` : String(todayReps.length)} sub="today" />
        <Card label={`Latest · ${dl(main)}`} value={latest ? `${fmt(Number(latest.time_s))}s` : "-"} sub={latest ? shortDate(latest.date) : ""} />
      </div>

      {sledKind && (
        <div style={s.loadRow}>
          <label style={s.smallField}>
            <span style={s.mutedSmall}>Sled (kg)</span>
            <input style={s.smallInput} inputMode="decimal" value={sledInput} onChange={(e) => setSledInput(e.target.value)} />
          </label>
          <span style={s.plus}>+</span>
          <label style={s.smallField}>
            <span style={s.mutedSmall}>Added plates (kg)</span>
            <input style={s.smallInput} inputMode="decimal" value={added} onFocus={() => setAddedFocus(true)} onChange={(e) => setAdded(e.target.value)} />
          </label>
          <span style={s.plus}>=</span>
          <div style={s.totalBox}><span style={s.mutedSmall}>Total</span><b>{kg(total)}</b></div>
          {(prescription || totalKg != null) && Math.abs(total - targetTotal) > 0.01 && (
            <span style={s.warn}>{totalKg != null ? "Test load" : "Prescribed"}: {kg(targetTotal)} total</span>
          )}
        </div>
      )}
      {sledKind && addedFocus && (() => {
        // Quick picks for the added plates (lib/quick-ps.ts): last time's plates,
        // and a plate step either side of what's in the box now.
        const lastAdded = [...history].filter((a) => a.kind === kind && a.date < date).sort((a, b) => (a.date < b.date ? 1 : -1))[0]?.added_kg;
        const picks = [...new Set([...(addedKg > 0 ? psNeighbours("load", "sled", addedKg) : [5, 10]), ...(lastAdded ? [Number(lastAdded)] : [])])]
          .filter((n) => n > 0 && n !== addedKg).sort((a, b) => a - b);
        if (!picks.length) return null;
        return (
          <div style={s.quickPicks}>
            <span style={s.mutedSmall}>Quick pick:</span>
            {picks.map((v) => (
              <button key={v} type="button" style={s.quickPickBtn} onClick={() => { setAdded(String(v)); setAddedFocus(false); }}>
                +{v}kg{v === Number(lastAdded) ? " (last)" : ""}
              </button>
            ))}
          </div>
        );
      })()}

      <div style={s.distRow}>
        <span style={s.mutedSmall}>Timed distances</span>
        {offered.map((d) => (
          <button key={d} style={{ ...s.distBtn, ...(dists.includes(d) ? s.distOn : {}) }} onClick={() => toggleDist(d)}>{dl(d)}</button>
        ))}
      </div>

      <div style={s.entry}>
        {dists.map((d, i) => (
          <label key={d} style={{ ...s.timeField, flexBasis: dists.length > 1 ? 110 : 180 }}>
            {dists.length > 1 && <span style={s.timeLabel}>{dl(d)}</span>}
            <input
              ref={i === 0 ? firstInput : undefined}
              style={{ ...s.timeInput, fontSize: dists.length > 2 ? 22 : 30 }}
              inputMode="decimal"
              placeholder={dists.length > 1 ? "s" : "Time (s)"}
              value={times[d] ?? ""}
              onChange={(e) => setTimes((t) => ({ ...t, [d]: e.target.value }))}
              onKeyDown={(e) => { if (e.key === "Enter") save(); }}
              aria-label={`${dl(d)} time in seconds`}
            />
          </label>
        ))}
        <button style={{ ...s.saveBtn, opacity: busy ? 0.6 : 1 }} disabled={busy} onClick={save}>{busy ? "Saving…" : `Save attempt ${todayReps.length + 1}`}</button>
      </div>
      {dists.length > 1 && <div style={s.mutedSmall}>Leave a distance blank if it wasn&apos;t timed on this rep.</div>}

      {mode === "coach" && (
        <>
          <div style={s.toggles}>
            <Toggle on={competent} onLabel="Competent" offLabel="Not yet competent" onChange={setCompetent} />
            <Toggle on={valid} onLabel="Valid timing" offLabel="Invalid timing" onChange={setValid} />
            <input style={s.comment} placeholder="Comment (optional)" value={comment} onChange={(e) => setComment(e.target.value)} />
          </div>
          <div style={s.mutedSmall}>
            <b>Competent</b> = technique held (posture, mechanics, no breakdown). <b>Valid</b> = the time can be trusted (clean start, gates fired properly, sled ran freely).
          </div>
        </>
      )}

      {error && <div style={s.error}>{error}</div>}

      {last && (
        <div style={{ ...s.feedback, borderColor: anyPB ? "#22C55E" : "var(--line)" }}>
          {anyPB && <div style={s.pb}>🏆 New PB{mode === "athlete" ? " - your coach will check it" : ""}!</div>}
          {!anyPB && last.some((l) => l.fb.firstAtLoad) && <div style={s.first}>First recorded sprint at this load - that&apos;s the mark to beat.</div>}
          {!(last[0].attempt.valid && last[0].attempt.competent) && (
            <div style={s.warn}>Saved, but not counted for PBs ({!last[0].attempt.valid ? "invalid timing" : "not yet competent"}).</div>
          )}
          {last.map(({ attempt, fb }) => (
            <div key={attempt.id} style={s.fbRow}>
              <span><b>{dl(Number(attempt.distance_m))} {fmt(Number(attempt.time_s))}s</b></span>
              <span>{fmt(fb.velocity)} m/s</span>
              {fb.reductionPct != null && <span style={{ color: fb.zone?.color }}>{fb.reductionPct}% reduction · {fb.zone?.label}</span>}
              {fb.vsPreviousS != null && <span>{signed(fb.vsPreviousS)} vs last session</span>}
              {fb.vsPBS != null && !fb.newPB && <span>{signed(fb.vsPBS)} vs PB</span>}
              {fb.newPB && <span style={{ color: "#22C55E", fontWeight: 700 }}>PB</span>}
            </div>
          ))}
          {caution != null && last.some((l) => (l.fb.reductionPct ?? 0) > caution) && (
            <div style={s.warn}>Above the youth guideline of {caution}% reduction - check technique and consider a lighter load.</div>
          )}
          {sledKind && last.every((l) => l.fb.reductionPct == null) && (
            <div style={s.mutedSmall}>No unresisted sprint at this distance in the last {settings.baseline_days} days (logged or in Testing), so {REDUCTION_LABEL.toLowerCase()} can&apos;t be worked out.</div>
          )}
          {sledKind && last.some((l) => l.attempt.baseline_time_s != null) && (
            <div style={s.mutedSmall}>
              Compared with unresisted{" "}
              {last.filter((l) => l.attempt.baseline_time_s != null).map(({ attempt: x }) =>
                `${dl(Number(x.distance_m))} ${fmt(Number(x.baseline_time_s))}s (${x.baseline_source === "testing" ? "Testing" : "sprint"}, ${x.baseline_date ? shortDate(x.baseline_date) : ""})`
              ).join(", ")}.
              {last.some((l) => l.attempt.baseline_time_s == null) && ` No recent unresisted ${last.filter((l) => l.attempt.baseline_time_s == null).map((l) => dl(Number(l.attempt.distance_m))).join("/")} to compare with.`}
            </div>
          )}
        </div>
      )}

      {todayReps.length > 0 && (
        <div style={s.list}>
          <div style={s.listHead}>Today at this load</div>
          {todayReps.map((rep) => {
            const a = rep[0];
            const canDelete = onDelete && (mode === "coach" || (a.entered_by === "athlete" && !a.verified));
            return (
              <div key={a.rep_group ?? a.id} style={s.attempt}>
                <span style={s.attNo}>#{a.attempt_no}</span>
                {rep.map((x) => {
                  const red = attemptReduction(x);
                  const z = zoneFor(red, settings.zones);
                  return (
                    <span key={x.id} style={s.split}>
                      {rep.length > 1 && <span style={s.mutedSmall}>{dl(Number(x.distance_m))} </span>}
                      <b>{fmt(Number(x.time_s))}s</b>
                      <span style={s.mutedSmall}> {fmt(averageVelocity(Number(x.distance_m), Number(x.time_s)))} m/s</span>
                      {red != null && <span style={{ ...s.mutedSmall, color: z?.color }}> {red}%</span>}
                    </span>
                  );
                })}
                {!a.competent && <span style={s.tagWarn}>Not yet competent</span>}
                {!a.valid && <span style={s.tagWarn}>Invalid</span>}
                {!a.verified && <span style={s.tag}>Awaiting check</span>}
                {canDelete && (
                  <button
                    style={s.del}
                    onClick={async () => {
                      try { await onDelete!(rep); } catch (e) { setError(e instanceof Error ? e.message : "Couldn't remove"); }
                    }}
                    aria-label="Remove attempt"
                  >✕</button>
                )}
              </div>
            );
          })}
        </div>
      )}
      <div style={s.mutedSmall}>Quality first: stop when technique or intent drops. Fewer, maximal sprints beat lots of moderate ones.</div>
    </div>
  );
}

function Card({ label, value, sub, strong }: { label: string; value: string; sub?: string; strong?: boolean }) {
  return (
    <div style={{ ...s.card, ...(strong ? s.cardStrong : {}) }}>
      <div style={s.cardLabel}>{label}</div>
      <div style={s.cardValue}>{value}</div>
      {sub && <div style={s.mutedSmall}>{sub}</div>}
    </div>
  );
}

function Toggle({ on, onLabel, offLabel, onChange }: { on: boolean; onLabel: string; offLabel: string; onChange: (v: boolean) => void }) {
  return (
    <div style={s.toggle}>
      <button style={{ ...s.toggleBtn, ...(on ? s.toggleOn : {}) }} onClick={() => onChange(true)}>{onLabel}</button>
      <button style={{ ...s.toggleBtn, ...(!on ? s.toggleOff : {}) }} onClick={() => onChange(false)}>{offLabel}</button>
    </div>
  );
}

const s: Record<string, React.CSSProperties> = {
  quickPicks: { display: "flex", alignItems: "center", flexWrap: "wrap", gap: 6, margin: "-4px 0 10px 0" },
  quickPickBtn: { background: "var(--accent-dim)", border: "1px solid var(--accent)", color: "var(--text)", borderRadius: 8, padding: "7px 10px", fontSize: 13, fontWeight: 700, cursor: "pointer", whiteSpace: "nowrap" },
  wrap: { display: "flex", flexDirection: "column", gap: 10 },
  cards: { display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(118px, 1fr))", gap: 8 },
  card: { background: "var(--ink)", border: "1px solid var(--line)", borderRadius: 10, padding: "8px 10px", minWidth: 0 },
  cardStrong: { borderColor: "var(--accent)" },
  cardLabel: { fontSize: 10.5, fontWeight: 700, color: "var(--mute)", textTransform: "uppercase", letterSpacing: "0.05em" },
  cardValue: { fontSize: 20, fontWeight: 800, color: "var(--text)", marginTop: 2 },
  mutedSmall: { fontSize: 12, color: "var(--mute)", lineHeight: 1.4 },
  loadRow: { display: "flex", alignItems: "flex-end", gap: 8, flexWrap: "wrap" },
  smallField: { display: "flex", flexDirection: "column", gap: 3 },
  smallInput: { width: 90, background: "var(--ink)", border: "1px solid var(--line)", color: "var(--text)", borderRadius: 8, padding: "8px 10px", fontSize: 16 },
  plus: { fontSize: 16, color: "var(--mute)", paddingBottom: 9 },
  totalBox: { display: "flex", flexDirection: "column", gap: 3, fontSize: 18, paddingBottom: 6 },
  distRow: { display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" },
  distBtn: { background: "var(--ink)", border: "1px solid var(--line)", color: "var(--mute)", borderRadius: 999, padding: "8px 14px", fontSize: 14, fontWeight: 700, cursor: "pointer", minHeight: 40 },
  distOn: { borderColor: "var(--accent)", color: "var(--accent)", background: "#4DC3FF14" },
  entry: { display: "flex", gap: 8, flexWrap: "wrap", alignItems: "flex-end" },
  timeField: { display: "flex", flexDirection: "column", gap: 3, flexGrow: 1, flexShrink: 1, minWidth: 0 },
  timeLabel: { fontSize: 12, fontWeight: 700, color: "var(--accent)" },
  timeInput: { width: "100%", minWidth: 0, boxSizing: "border-box", background: "var(--ink)", border: "2px solid var(--accent)", color: "var(--text)", borderRadius: 12, padding: "12px 10px", fontWeight: 800, textAlign: "center" },
  saveBtn: { flex: "1 1 160px", background: "var(--accent)", color: "#0a1420", border: "none", borderRadius: 12, padding: "14px 16px", fontSize: 17, fontWeight: 800, cursor: "pointer", minHeight: 58 },
  toggles: { display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" },
  toggle: { display: "flex", border: "1px solid var(--line)", borderRadius: 10, overflow: "hidden" },
  toggleBtn: { background: "var(--ink)", color: "var(--mute)", border: "none", padding: "10px 12px", fontSize: 13, fontWeight: 700, cursor: "pointer", minHeight: 44 },
  toggleOn: { background: "#22C55E22", color: "#22C55E" },
  toggleOff: { background: "#F59E0B22", color: "#F59E0B" },
  comment: { flex: "1 1 180px", minWidth: 0, background: "var(--ink)", border: "1px solid var(--line)", color: "var(--text)", borderRadius: 10, padding: "10px 12px", fontSize: 14 },
  error: { color: "#FF6B6B", fontSize: 13 },
  feedback: { border: "2px solid var(--line)", borderRadius: 12, padding: "10px 12px", display: "flex", flexDirection: "column", gap: 6, background: "var(--ink)" },
  pb: { fontSize: 18, fontWeight: 800, color: "#22C55E" },
  first: { fontSize: 13, fontWeight: 700, color: "var(--accent)" },
  warn: { fontSize: 12, color: "#F59E0B", fontWeight: 600 },
  fbRow: { display: "flex", gap: 14, flexWrap: "wrap", fontSize: 14, color: "var(--text)" },
  list: { display: "flex", flexDirection: "column", gap: 4 },
  listHead: { fontSize: 11, fontWeight: 700, color: "var(--mute)", textTransform: "uppercase", letterSpacing: "0.05em" },
  attempt: { display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", background: "var(--ink)", border: "1px solid var(--line)", borderRadius: 8, padding: "6px 10px", fontSize: 14 },
  attNo: { fontSize: 12, color: "var(--mute)", width: 26 },
  split: { whiteSpace: "nowrap" },
  tag: { fontSize: 11, fontWeight: 700, color: "var(--accent)", border: "1px solid var(--accent)", borderRadius: 999, padding: "1px 7px" },
  tagWarn: { fontSize: 11, fontWeight: 700, color: "#F59E0B", border: "1px solid #F59E0B", borderRadius: 999, padding: "1px 7px" },
  del: { marginLeft: "auto", background: "none", border: "none", color: "var(--mute)", fontSize: 16, cursor: "pointer", padding: "4px 8px" },
};
