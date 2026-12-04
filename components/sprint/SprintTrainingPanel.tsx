"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  attemptFeedback, averageVelocity, attemptReduction, dailyBests, personalBest, zoneFor, addedFromTotal, REDUCTION_LABEL,
  type SprintAttempt, type SprintKind, type SprintPrescription, type SprintSettings, type AttemptFeedback,
} from "@/lib/sprint";

// Training mode for one athlete and one sprint condition (0143) - used by
// the coach's Sprint Station (shared tablet) and the athlete's own app.
// Shows the prescription, plates to add, previous session, PB and target,
// then a big time box for rapid entry with instant feedback.
//
// Coach mode adds Competent / Not Yet Competent and valid / invalid
// timing for each attempt, plus a comment. Athlete entries are saved as
// "awaiting coach check".

export interface SaveInput {
  time_s: number;
  added_kg: number;
  sled_mass_kg: number;
  competent: boolean;
  valid: boolean;
  coach_comment: string;
}

const fmt = (n: number | null | undefined, d = 2) => (n == null || !isFinite(n) ? "-" : n.toFixed(d));
const signed = (n: number | null) => (n == null ? "" : `${n > 0 ? "+" : ""}${n.toFixed(2)}s`);

export default function SprintTrainingPanel({
  mode,
  kind,
  date,
  settings,
  prescription,
  history,
  prescribedAttempts,
  onSave,
  onDelete,
  totalKg,
}: {
  mode: "coach" | "athlete";
  kind: SprintKind;
  date: string;
  settings: SprintSettings;
  prescription: SprintPrescription | null;
  history: SprintAttempt[]; // this athlete's attempts (all dates)
  prescribedAttempts?: number;
  onSave: (input: SaveInput) => Promise<SprintAttempt>;
  onDelete?: (attempt: SprintAttempt) => Promise<void>;
  totalKg?: number; // a fixed sled load (formal testing) instead of the prescription
}) {
  const sled = kind !== "unresisted";
  const emptySled = prescription?.empty_sled_kg ?? settings.empty_sled_kg;
  const distance = prescription?.distance_m ?? settings.distance_m;
  const prescribedTotal = sled ? (totalKg ?? prescription?.total_kg ?? emptySled) : 0;

  const [added, setAdded] = useState(String(addedFromTotal(prescribedTotal, emptySled)));
  const [time, setTime] = useState("");
  const [competent, setCompetent] = useState(true);
  const [valid, setValid] = useState(true);
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [last, setLast] = useState<{ attempt: SprintAttempt; fb: AttemptFeedback } | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => { setAdded(String(addedFromTotal(prescribedTotal, emptySled))); }, [prescribedTotal, emptySled]);

  const addedKg = sled ? Math.max(0, parseFloat(added) || 0) : 0;
  const total = sled ? emptySled + addedKg : 0;
  const like = { kind, distance_m: distance, total_kg: total };

  const today = useMemo(
    () => history.filter((a) => a.date === date && (sled ? a.kind !== "unresisted" && Number(a.total_kg) === total : a.kind === "unresisted") && Number(a.distance_m) === distance),
    [history, date, sled, total, distance]
  );
  const before = history.filter((a) => a.date < date);
  const prevDays = dailyBests(before, like);
  const prev = prevDays[prevDays.length - 1] ?? null;
  const pb = personalBest(history, like);
  const latest = [...history].filter((a) => (sled ? a.kind !== "unresisted" : a.kind === "unresisted")).sort((a, b) => b.date.localeCompare(a.date) || b.created_at.localeCompare(a.created_at))[0] ?? null;
  const target = prescription?.target_time_s && Number(prescription.total_kg) === total ? prescription.target_time_s : pb ? Number(pb.time_s) : null;
  const zoneMin = prescription?.zone_min_pct ?? settings.default_zone_min;
  const zoneMax = prescription?.zone_max_pct ?? settings.default_zone_max;

  const save = async () => {
    const t = parseFloat(time);
    if (!(t > 0) || t >= 60) { setError("Enter the sprint time in seconds, e.g. 2.45"); return; }
    setBusy(true);
    setError("");
    try {
      const saved = await onSave({ time_s: t, added_kg: addedKg, sled_mass_kg: sled ? emptySled : 0, competent, valid, coach_comment: comment.trim() });
      setLast({ attempt: saved, fb: attemptFeedback(saved, [...history.filter((a) => a.id !== saved.id), saved], settings) });
      setTime("");
      setComment("");
      setCompetent(true);
      setValid(true);
      inputRef.current?.focus();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save");
    } finally {
      setBusy(false);
    }
  };

  const done = today.length;
  const goal = prescribedAttempts ?? prescription?.attempts ?? null;

  return (
    <div style={s.wrap}>
      <div style={s.cards}>
        {sled && (
          <Card label="Sled" value={`${fmt(total, total % 1 ? 1 : 0)} kg`} sub={addedKg ? `add ${fmt(addedKg, addedKg % 1 ? 1 : 0)} kg to the ${emptySled} kg sled` : `empty ${emptySled} kg sled`} strong />
        )}
        <Card label="Previous session" value={prev ? `${fmt(Number(prev.best.time_s))}s` : "-"} sub={prev ? prev.date : "no previous"} />
        <Card label="PB at this load" value={pb ? `${fmt(Number(pb.time_s))}s` : "-"} sub={pb ? pb.date : "first time"} />
        <Card label="Target" value={target ? `${fmt(target)}s` : "-"} sub={sled ? `${zoneMin}-${zoneMax}% reduction` : "beat your best"} />
        <Card label="Attempts" value={goal ? `${done} / ${goal}` : String(done)} sub="today" />
        <Card label="Latest" value={latest ? `${fmt(Number(latest.time_s))}s` : "-"} sub={latest ? latest.date : ""} />
      </div>

      {sled && (
        <label style={s.addedRow}>
          <span style={s.mutedSmall}>Added weight (kg)</span>
          <input style={s.addedInput} inputMode="decimal" value={added} onChange={(e) => setAdded(e.target.value)} />
          {(prescription || totalKg != null) && addedKg !== addedFromTotal(prescribedTotal, emptySled) && <span style={s.warn}>{totalKg != null ? "Test load" : "Prescribed"}: {addedFromTotal(prescribedTotal, emptySled)} kg added</span>}
        </label>
      )}

      <div style={s.entry}>
        <input
          ref={inputRef}
          style={s.timeInput}
          inputMode="decimal"
          placeholder="Time (s)"
          value={time}
          onChange={(e) => setTime(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") save(); }}
          aria-label="Sprint time in seconds"
        />
        <button style={{ ...s.saveBtn, opacity: busy ? 0.6 : 1 }} disabled={busy} onClick={save}>{busy ? "Saving…" : `Save attempt ${done + 1}`}</button>
      </div>

      {mode === "coach" && (
        <div style={s.toggles}>
          <Toggle on={competent} onLabel="Competent" offLabel="Not yet competent" onChange={setCompetent} />
          <Toggle on={valid} onLabel="Valid timing" offLabel="Invalid timing" onChange={setValid} />
          <input style={s.comment} placeholder="Comment (optional)" value={comment} onChange={(e) => setComment(e.target.value)} />
        </div>
      )}

      {error && <div style={s.error}>{error}</div>}

      {last && (
        <div style={{ ...s.feedback, borderColor: last.fb.newPB ? "#22C55E" : "var(--line)" }}>
          {last.fb.newPB && (
            <div style={s.pb}>🏆 New PB{mode === "athlete" ? " - your coach will check it" : ""}!</div>
          )}
          {!last.fb.newPB && last.fb.firstAtLoad && <div style={s.first}>First recorded sprint at this load - that's the mark to beat.</div>}
          {!(last.attempt.valid && last.attempt.competent) && <div style={s.warn}>Saved, but not counted for PBs ({!last.attempt.valid ? "invalid timing" : "not yet competent"}).</div>}
          <div style={s.fbRow}>
            <span><b>{fmt(Number(last.attempt.time_s))}s</b></span>
            <span>{fmt(last.fb.velocity)} m/s</span>
            {last.fb.reductionPct != null && (
              <span style={{ color: last.fb.zone?.color }}>{last.fb.reductionPct}% reduction · {last.fb.zone?.label}</span>
            )}
            {last.fb.vsPreviousS != null && <span>{signed(last.fb.vsPreviousS)} vs last session</span>}
            {last.fb.vsPBS != null && !last.fb.newPB && <span>{signed(last.fb.vsPBS)} vs PB</span>}
          </div>
          {sled && last.fb.reductionPct == null && <div style={s.mutedSmall}>No recent unresisted 10m sprint, so {REDUCTION_LABEL.toLowerCase()} can't be worked out.</div>}
        </div>
      )}

      {today.length > 0 && (
        <div style={s.list}>
          <div style={s.listHead}>Today at this load</div>
          {today.map((a) => {
            const red = attemptReduction(a);
            const z = zoneFor(red, settings.zones);
            const canDelete = onDelete && (mode === "coach" || (a.entered_by === "athlete" && !a.verified));
            return (
              <div key={a.id} style={s.attempt}>
                <span style={s.attNo}>#{a.attempt_no}</span>
                <span style={{ fontWeight: 700 }}>{fmt(Number(a.time_s))}s</span>
                <span style={s.mutedSmall}>{fmt(averageVelocity(Number(a.distance_m), Number(a.time_s)))} m/s</span>
                {red != null && <span style={{ ...s.mutedSmall, color: z?.color }}>{red}%</span>}
                {!a.competent && <span style={s.tagWarn}>Not yet competent</span>}
                {!a.valid && <span style={s.tagWarn}>Invalid</span>}
                {!a.verified && <span style={s.tag}>Awaiting check</span>}
                {canDelete && (
                  <button style={s.del} onClick={() => onDelete!(a).catch((e) => setError(e instanceof Error ? e.message : "Couldn't remove"))} aria-label="Remove attempt">✕</button>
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
  wrap: { display: "flex", flexDirection: "column", gap: 10 },
  cards: { display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(118px, 1fr))", gap: 8 },
  card: { background: "var(--ink)", border: "1px solid var(--line)", borderRadius: 10, padding: "8px 10px", minWidth: 0 },
  cardStrong: { borderColor: "var(--accent)" },
  cardLabel: { fontSize: 10.5, fontWeight: 700, color: "var(--mute)", textTransform: "uppercase", letterSpacing: "0.05em" },
  cardValue: { fontSize: 20, fontWeight: 800, color: "var(--text)", marginTop: 2 },
  mutedSmall: { fontSize: 12, color: "var(--mute)", lineHeight: 1.4 },
  addedRow: { display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" },
  addedInput: { width: 90, background: "var(--ink)", border: "1px solid var(--line)", color: "var(--text)", borderRadius: 8, padding: "8px 10px", fontSize: 16 },
  entry: { display: "flex", gap: 8, flexWrap: "wrap" },
  timeInput: { flex: "1 1 160px", minWidth: 0, background: "var(--ink)", border: "2px solid var(--accent)", color: "var(--text)", borderRadius: 12, padding: "12px 14px", fontSize: 30, fontWeight: 800, textAlign: "center" },
  saveBtn: { flex: "1 1 160px", background: "var(--accent)", color: "#0a1420", border: "none", borderRadius: 12, padding: "14px 16px", fontSize: 17, fontWeight: 800, cursor: "pointer", minHeight: 56 },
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
  tag: { fontSize: 11, fontWeight: 700, color: "var(--accent)", border: "1px solid var(--accent)", borderRadius: 999, padding: "1px 7px" },
  tagWarn: { fontSize: 11, fontWeight: 700, color: "#F59E0B", border: "1px solid #F59E0B", borderRadius: 999, padding: "1px 7px" },
  del: { marginLeft: "auto", background: "none", border: "none", color: "var(--mute)", fontSize: 16, cursor: "pointer", padding: "4px 8px" },
};
