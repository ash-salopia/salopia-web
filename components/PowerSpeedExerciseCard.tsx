"use client";

// ============================================================
// PowerSpeedExerciseCard — v3 (multi-metric)
// A coach picks which metrics the exercise tracks (0096):
//   • set metrics  (Load, Reps) — one value per set
//   • rep metrics  (Time, Distance, Height, Velocity, Power, RSI, GCT)
//     — one value per rep
// e.g. a sled sprint = Load + Time + Distance; a med-ball throw =
// Load + Reps + Distance. "Completion only" hides all boxes.
// ============================================================

import { useState, useRef } from "react";
import type { LibraryEntry } from "@/types";
import { saveLibraryEntry } from "@/lib/data/library";
import LibraryEntryForm from "@/components/LibraryEntryForm";
import VideoModal from "@/components/VideoModal";
import { exerciseMatchesQuery } from "@/lib/exercise-name-match";
import { startTouchReorder } from "@/lib/touch-reorder";
import { fmtDist, formatDistances, parseDistances, type SprintSettings } from "@/lib/sprint";
import {
  PS_METRIC_META, PS_METRIC_ORDER, QUALITY_META,
  buildPSLog, emptyPSSetLog, normalizePSLog,
  type PSMetricKey, type PSQuality, type PSExercise, type PSSetLog,
} from "@/lib/ps-metrics";

export type { PSExercise, PSSetLog } from "@/lib/ps-metrics";

const SURFACES = ["Grass", "Artificial Turf", "Track", "Gym Floor", "Sand", "Road", "Court"];
const DISTANCE_PRESETS = ["5m", "10m", "15m", "20m", "30m", "40m", "60m", "100m"];
const VALID_QUALITIES: PSQuality[] = ["acceleration", "max_velocity", "power", "plyometric", "cod", "deceleration", ""];

function calcRSI(heightCm: string, contactMs: string): string {
  const h = parseFloat(heightCm);
  const ct = parseFloat(contactMs);
  if (!h || !ct || ct === 0) return "";
  return ((h / 100) / (ct / 1000)).toFixed(2);
}

interface Props {
  exercise: PSExercise;
  onChange: (updated: PSExercise) => void;
  onDelete: () => void;
  library?: LibraryEntry[];
  // Reordering - optional so nothing breaks if a caller doesn't wire
  // them up, but the coach session builder always does (0107 - P/S
  // exercises previously had no way to reorder at all, unlike the
  // strength builder's ExerciseCard, which this mirrors).
  onMoveUp?: () => void;
  onMoveDown?: () => void;
  onDragStart?: (e: React.DragEvent) => void;
  reorderIndex?: number; // touch/pen drag-to-reorder (lib/touch-reorder.ts)
  onReorderTo?: (toIndex: number) => void;
  onDragOver?: (e: React.DragEvent) => void;
  onDragLeave?: (e: React.DragEvent) => void;
  onDrop?: (e: React.DragEvent) => void;
  // Sprint settings (distances offered, unit) for the sprint-tracking
  // distance picker. Falls back to 5/10/20m.
  sprintSettings?: Pick<SprintSettings, "distances" | "distance_unit" | "distance_m"> | null;
  // Only inside a Strength session (0157): turn back into a kg x reps lift.
  onSwitchToStrength?: () => void;
  // Programme builder: prescription only, no set logging.
  prescribeOnly?: boolean;
}

export default function PowerSpeedExerciseCard({
  exercise, onChange, onDelete, library = [], sprintSettings = null, onSwitchToStrength, prescribeOnly = false,
  onMoveUp, onMoveDown, onDragStart, onDragOver, onDragLeave, onDrop, reorderIndex, onReorderTo,
}: Props) {
  const [showCues, setShowCues] = useState(!!exercise.notes);
  const [showLog, setShowLog] = useState(false);
  const [videoOpen, setVideoOpen] = useState(false);
  const [nameQuery, setNameQuery] = useState(exercise.name);
  const [showDropdown, setShowDropdown] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [addError, setAddError] = useState("");
  const nameRef = useRef<HTMLInputElement>(null);

  const [localSets, setLocalSets] = useState(exercise.sets || 3);
  const [localReps, setLocalReps] = useState(exercise.reps || 4);
  const [localLog, setLocalLog] = useState<PSSetLog[]>(
    () => normalizePSLog(exercise.log, exercise.reps || 4, exercise.tracked_metrics),
  );
  const [showMetricPicker, setShowMetricPicker] = useState(false);

  const qMeta = QUALITY_META[exercise.quality] ?? QUALITY_META[""];
  const completionOnly = !!exercise.completion_only;
  const tracked = exercise.tracked_metrics ?? [];
  const setMetrics = tracked.filter((k) => PS_METRIC_META[k].scope === "set");
  const repMetrics = tracked.filter((k) => PS_METRIC_META[k].scope === "rep");
  const isPlyo = exercise.quality === "plyometric";
  const doneSets = localLog.filter((s) => s.done).length;

  // ── Library autocomplete ──────────────────────────────────────────────────
  const trimmedName = nameQuery.trim();
  const libraryMatches = trimmedName.length > 0
    ? library
        .filter((e) => exerciseMatchesQuery(e.name, nameQuery))
        .sort((a, b) => {
          const aPS = (a.types ?? []).includes("Power/Speed");
          const bPS = (b.types ?? []).includes("Power/Speed");
          return aPS === bPS ? 0 : aPS ? -1 : 1;
        })
        .slice(0, 8)
    : [];
  const hasExactMatch = library.some((e) => e.name.toLowerCase() === trimmedName.toLowerCase());

  // ── Mutations ─────────────────────────────────────────────────────────────
  function commit(fields: Partial<PSExercise>, log: PSSetLog[]) {
    onChange({ ...exercise, sets: localSets, reps: localReps, ...fields, log });
  }

  function update(fields: Partial<PSExercise>) {
    const newSets = fields.sets ?? localSets;
    const newReps = fields.reps ?? localReps;
    if (fields.sets !== undefined) setLocalSets(newSets);
    if (fields.reps !== undefined) setLocalReps(newReps);

    // Resize the log grid from localLog (parent state can be stale)
    const log = [...localLog];
    while (log.length < newSets) log.push(emptyPSSetLog(newReps));
    const newLog = log.slice(0, Math.max(1, newSets)).map((s) => {
      const rm = s.rep_metrics.slice(0, Math.max(1, newReps)).map((r) => ({ ...r }));
      while (rm.length < Math.max(1, newReps)) rm.push({});
      return { ...s, rep_metrics: rm };
    });
    setLocalLog(newLog);
    onChange({ ...exercise, ...fields, sets: newSets, reps: newReps, log: newLog });
  }

  function toggleMetric(key: PSMetricKey) {
    const next = tracked.includes(key) ? tracked.filter((k) => k !== key) : [...tracked, key];
    // keep in canonical order
    update({ tracked_metrics: PS_METRIC_ORDER.filter((k) => next.includes(k)) });
  }

  function setDone(si: number, done: boolean) {
    const newLog = localLog.map((s, i) => (i === si ? { ...s, done } : s));
    setLocalLog(newLog);
    commit({}, newLog);
  }

  function updateSetField(si: number, patch: Partial<PSSetLog>) {
    const newLog = localLog.map((s, i) => (i === si ? { ...s, ...patch } : s));
    setLocalLog(newLog);
    commit({}, newLog);
  }

  function updateSetMetric(si: number, key: PSMetricKey, value: string) {
    const newLog = localLog.map((s, i) => {
      if (i !== si) return s;
      const set_metrics = { ...s.set_metrics, [key]: value };
      const anyVal = anyLogged({ ...s, set_metrics });
      return { ...s, set_metrics, done: anyVal || s.done };
    });
    setLocalLog(newLog);
    commit({}, newLog);
  }

  function updateRepMetric(si: number, ri: number, key: PSMetricKey, value: string) {
    const newLog = localLog.map((s, i) => {
      if (i !== si) return s;
      const rep_metrics = s.rep_metrics.map((r, idx) => (idx === ri ? { ...r, [key]: value } : r));
      // auto-RSI when height + contact time are both present and RSI is tracked
      if (tracked.includes("rsi") && (key === "height" || key === "contact_time")) {
        const rep = rep_metrics[ri];
        const rsi = calcRSI(rep.height ?? "", rep.contact_time ?? "");
        if (rsi) rep_metrics[ri] = { ...rep, rsi };
      }
      const updated = { ...s, rep_metrics };
      return { ...updated, done: anyLogged(updated) || s.done };
    });
    setLocalLog(newLog);
    commit({}, newLog);
  }

  function handleAddToLibrary(entry: Partial<LibraryEntry> & { name: string }) {
    setAddError("");
    saveLibraryEntry(entry)
      .then((saved) => { setAddOpen(false); selectLibraryEntry(saved); })
      .catch((e) => setAddError(e instanceof Error ? e.message : "Could not save to library"));
  }

  function selectLibraryEntry(entry: LibraryEntry) {
    setNameQuery(entry.name);
    setShowDropdown(false);
    // Was never carried over before (0108) - a P/S exercise's demo
    // video had no way to get set at all, coach or athlete side.
    const patch: Partial<PSExercise> = { name: entry.name, video_url: entry.video_url ?? "" };
    const q = entry.default_ps_quality;
    if (q != null && VALID_QUALITIES.includes(q as PSQuality)) patch.quality = q as PSQuality;
    const metrics = Array.isArray(entry.default_ps_metrics)
      ? entry.default_ps_metrics.filter((k): k is PSMetricKey => k in PS_METRIC_META)
      : [];
    if (metrics.length) patch.tracked_metrics = PS_METRIC_ORDER.filter((k) => metrics.includes(k));
    else if (entry.default_measurement_type) {
      const legacy = { time_s: "time", height_cm: "height", distance_m: "distance", rsi: "rsi", power_w: "power", velocity_ms: "velocity", none: null } as Record<string, PSMetricKey | null>;
      const m = legacy[entry.default_measurement_type];
      patch.tracked_metrics = m ? [m] : [];
    }
    if (entry.default_completion_only) patch.completion_only = true;
    // Library default for "Count contacts" - lets a coach make the
    // no-landing-impact call once per exercise (e.g. Med Ball Rotational
    // Throw) rather than every time it's added to a session. Undefined
    // on an older library row reads as true via the ?? below anyway, so
    // this only needs setting when the library explicitly says false.
    if (entry.default_count_contacts === false) patch.count_contacts = false;
    if (entry.default_sprint_kind) patch.sprint_kind = entry.default_sprint_kind;
    update(patch);
  }

  return (
    <div style={card.wrap} data-reorder-index={reorderIndex} onDragOver={onDragOver} onDragLeave={onDragLeave} onDrop={onDrop}>
      {/* ── Header ── */}
      <div style={card.header}>
        <span draggable onDragStart={onDragStart} onPointerDown={(e) => startTouchReorder(e, onReorderTo)} style={card.dragHandle} title="Drag to reorder">⠿</span>
        <div style={card.moveBtnCol}>
          <button style={{ ...card.moveBtn, opacity: onMoveUp ? 1 : 0.25 }} onClick={onMoveUp} disabled={!onMoveUp} title="Move up">▴</button>
          <button style={{ ...card.moveBtn, opacity: onMoveDown ? 1 : 0.25 }} onClick={onMoveDown} disabled={!onMoveDown} title="Move down">▾</button>
        </div>
        <select
          value={exercise.quality}
          onChange={(e) => {
            const nextQ = e.target.value as PSQuality;
            const patch: Partial<PSExercise> = { quality: nextQ };
            // seed metrics from the quality default only when nothing's tracked yet
            if (tracked.length === 0) {
              patch.tracked_metrics = QUALITY_META[nextQ]?.defaultMetrics ?? [];
            }
            update(patch);
          }}
          style={{ ...card.qualityChip, background: qMeta.color + "22", color: qMeta.color, border: `1px solid ${qMeta.color}55` }}
        >
          {Object.entries(QUALITY_META).filter(([k]) => k !== "").map(([k, v]) => (
            <option key={k} value={k}>{v.icon} {v.label}</option>
          ))}
          <option value="">• General</option>
        </select>

        <input
          value={exercise.order}
          onChange={(e) => update({ order: e.target.value })}
          placeholder="#"
          title="1, 1A/1B for a superset, Complex A for French Contrast"
          style={card.orderInput}
        />

        {/* Name + autocomplete */}
        <div style={{ flex: 1, position: "relative" as const }}>
          <input
            ref={nameRef}
            value={nameQuery}
            onChange={(e) => { setNameQuery(e.target.value); update({ name: e.target.value }); setShowDropdown(true); }}
            onFocus={() => setShowDropdown(true)}
            onBlur={() => setTimeout(() => setShowDropdown(false), 150)}
            placeholder="Exercise name…"
            style={card.nameInput}
          />
          {showDropdown && trimmedName.length > 0 && (libraryMatches.length > 0 || !hasExactMatch) && (
            <div style={card.dropdown}>
              {libraryMatches.map((e) => (
                <button key={e.id} style={card.dropdownItem}
                  onMouseDown={(ev) => { ev.preventDefault(); selectLibraryEntry(e); }}>
                  <span>{e.name}</span>
                  {(e.types ?? []).includes("Power/Speed") && (
                    <span style={{ fontSize: 10, color: "#A855F7", marginLeft: 6 }}>P/S</span>
                  )}
                </button>
              ))}
              {!hasExactMatch && (
                <button style={card.dropdownAdd}
                  onMouseDown={(ev) => { ev.preventDefault(); setAddOpen(true); }}>
                  + Add &quot;{trimmedName}&quot; to library
                </button>
              )}
            </div>
          )}
        </div>

        {exercise.video_url && (
          <button style={card.videoBtn} onClick={() => setVideoOpen(true)} title="Watch demo video">
            ▶
          </button>
        )}

        {localLog.length > 0 && (
          <span style={{ ...card.badge, background: doneSets === localLog.length ? "#10B98122" : "var(--ink)", color: doneSets === localLog.length ? "#10B981" : "var(--mute)" }}>
            {doneSets}/{localLog.length}
          </span>
        )}

        {onSwitchToStrength && (
          <button style={card.switchBtn} onClick={onSwitchToStrength} title="Log as a strength lift (kg × reps) instead">kg</button>
        )}
        <button style={card.deleteBtn} onClick={() => { if (confirm(`Delete "${exercise.name || "this exercise"}"? This can't be undone.`)) onDelete(); }}>×</button>
      </div>

      {videoOpen && exercise.video_url && (
        <VideoModal videoUrl={exercise.video_url} title={exercise.name} onClose={() => setVideoOpen(false)} />
      )}

      {/* ── Metrics tracked ── */}
      {!completionOnly && (
        <div>
          <button style={card.metricSummary} onClick={() => setShowMetricPicker((v) => !v)}>
            {showMetricPicker ? "▾" : "▸"} Metrics:{" "}
            {tracked.length
              ? tracked.map((k) => PS_METRIC_META[k].short).join(" · ")
              : <span style={{ color: "var(--mute)" }}>none — just tick done</span>}
          </button>
          {showMetricPicker && (
            <div style={card.metricPicker}>
              {PS_METRIC_ORDER.map((key) => {
                const m = PS_METRIC_META[key];
                const on = tracked.includes(key);
                return (
                  <button key={key} type="button" onClick={() => toggleMetric(key)}
                    style={{
                      ...card.metricChip,
                      background: on ? "var(--accent-dim)" : "var(--ink)",
                      borderColor: on ? "var(--accent)" : "var(--line)",
                      color: on ? "var(--accent)" : "var(--mute)",
                    }}>
                    {m.label}{m.unit ? ` (${m.unit})` : ""}
                    <span style={{ fontSize: 9, opacity: 0.7, marginLeft: 4 }}>{m.scope === "set" ? "per set" : "per rep"}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ── Prescribed fields ── */}
      <div style={card.fields}>
        <Field label="Sets">
          <input type="number" value={localSets || ""} min={1}
            onChange={(e) => { const v = parseInt(e.target.value); if (!isNaN(v) && v > 0) update({ sets: v }); else if (e.target.value === "") setLocalSets(0); }}
            onBlur={() => { if (!localSets || localSets < 1) { setLocalSets(1); update({ sets: 1 }); } }}
            style={card.miniInput} />
        </Field>
        {!completionOnly && (
          <Field label="Reps">
            <input type="number" value={localReps || ""} min={1}
              onChange={(e) => { const v = parseInt(e.target.value); if (!isNaN(v) && v > 0) update({ reps: v }); else if (e.target.value === "") setLocalReps(0); }}
              onBlur={() => { if (!localReps || localReps < 1) { setLocalReps(1); update({ reps: 1 }); } }}
              style={card.miniInput} />
          </Field>
        )}
        {!completionOnly && (
          <Field label="Distance">
            <div style={{ display: "flex", gap: 2 }}>
              <input value={exercise.distance} onChange={(e) => update({ distance: e.target.value })}
                placeholder="10m" style={{ ...card.miniInput, flex: 1 }} />
              <select value="" onChange={(e) => update({ distance: e.target.value })}
                style={{ ...card.miniInput, width: 28, padding: "4px 2px" }}>
                <option value="">↓</option>
                {DISTANCE_PRESETS.map((d) => <option key={d} value={d}>{d}</option>)}
              </select>
            </div>
          </Field>
        )}
        <Field label="Rest">
          <input value={exercise.rest} onChange={(e) => update({ rest: e.target.value })}
            placeholder="90s / 3min" style={card.miniInput} />
        </Field>
        {!completionOnly && (
          <Field label="Surface">
            <select value={exercise.surface} onChange={(e) => update({ surface: e.target.value })} style={card.miniInput}>
              <option value=""> - </option>
              {SURFACES.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          </Field>
        )}
      </div>

      {/* 0143/0144 - which distances the athlete times on this sprint
          (one or several gates). Written into the Distance box, which is
          what the athlete's sprint logger and the Sprint Station read. */}
      {exercise.sprint_kind && (() => {
        const unit = sprintSettings?.distance_unit ?? "m";
        const chosen = parseDistances(exercise.distance, unit);
        const offered = [...new Set([...(sprintSettings?.distances ?? [5, 10, 20]), ...chosen])].sort((a, b) => a - b);
        const toggle = (d: number) => {
          const next = chosen.some((x) => Math.abs(x - d) < 0.01) ? chosen.filter((x) => Math.abs(x - d) >= 0.01) : [...chosen, d];
          update({ distance: formatDistances(next, unit) });
        };
        return (
          <div style={card.sprintDistRow}>
            <span style={{ color: "var(--mute)", fontSize: 12, fontWeight: 600 }}>Timed distances</span>
            {offered.map((d) => {
              const on = chosen.some((x) => Math.abs(x - d) < 0.01);
              return <button key={d} style={{ ...card.sprintDist, ...(on ? card.sprintDistOn : {}) }} onClick={() => toggle(d)}>{fmtDist(d, unit)}</button>;
            })}
            <span style={{ color: "var(--mute)", fontSize: 11 }}>
              {chosen.length > 1 ? `${chosen.length} gates timed in each sprint` : chosen.length ? "" : "none ticked - the main distance is used"} · {Math.max(1, localSets) * Math.max(1, localReps)} sprints prescribed
            </span>
          </div>
        );
      })()}

      {/* One wrapping row rather than stacked ones - Additional contacts
          per rep used to sit on its own line underneath, which forced
          extra scrolling on every plyo exercise for a control most
          exercises never need to touch (reported live). Contacts total
          automatically as sets × reps (PowerSpeedSummaryBar); "Count
          contacts" opts a plyometric exercise with no landing impact
          (e.g. a med ball throw) out of that total entirely, and
          "Additional contacts per rep" only matters when count_contacts
          is on and a single rep is itself more than one ground contact
          (e.g. a rapid multi-hop drill). */}
      <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap" as const, gap: 14 }}>
        <label style={card.completionRow} title="Sprint exercises are logged attempt by attempt (time, sled load, competency) and feed the athlete's sprint profile, PBs and reports.">
          <span style={{ color: exercise.sprint_kind ? "var(--accent)" : "var(--mute)" }}>Sprint tracking</span>
          <select
            value={exercise.sprint_kind ?? ""}
            onChange={(e) => {
              const k = (e.target.value || null) as PSExercise["sprint_kind"];
              update(k
                ? {
                    sprint_kind: k, completion_only: false, tracked_metrics: k === "unresisted" ? ["time"] : ["load", "time"],
                    distance: exercise.distance || fmtDist(sprintSettings?.distance_m ?? 10, sprintSettings?.distance_unit ?? "m"),
                  }
                : { sprint_kind: null });
            }}
            style={card.sprintSelect}
          >
            <option value="">Off</option>
            <option value="unresisted">Unresisted sprint</option>
            <option value="resisted">Resisted sled sprint</option>
            <option value="lv_assessment">Sled load-velocity assessment</option>
          </select>
        </label>

        <label style={card.completionRow} title="No metric to log — the athlete just ticks each set done.">
          <input type="checkbox" checked={completionOnly}
            onChange={(e) => update({ completion_only: e.target.checked })}
            style={{ accentColor: "var(--accent)" }} />
          <span style={{ color: completionOnly ? "var(--accent)" : "var(--mute)" }}>Completion only</span>
        </label>

        {isPlyo && (
          <label style={card.completionRow} title="On by default - a jump/hop/bound's reps count toward the session's Plyo contacts total. Untick for a plyometric exercise with no landing impact, e.g. a med ball throw.">
            <input type="checkbox" checked={exercise.count_contacts}
              onChange={(e) => update({ count_contacts: e.target.checked })}
              style={{ accentColor: "var(--accent)" }} />
            <span style={{ color: exercise.count_contacts ? "var(--accent)" : "var(--mute)" }}>Count contacts</span>
          </label>
        )}

        {isPlyo && exercise.count_contacts && (
          <label style={card.completionRow} title="Ticked off, contacts total automatically as sets × reps. Tick this only if each rep itself is more than one ground contact.">
            <input type="checkbox" checked={exercise.contacts != null}
              onChange={(e) => update({ contacts: e.target.checked ? 1 : null })}
              style={{ accentColor: "var(--accent)" }} />
            <span style={{ color: exercise.contacts != null ? "var(--accent)" : "var(--mute)" }}>Additional contacts per rep</span>
          </label>
        )}
        {isPlyo && exercise.count_contacts && exercise.contacts != null && (
          <span style={{ display: "flex", alignItems: "center", gap: 4, fontSize: 12, color: "var(--mute)" }}>
            1 rep =
            <input type="number" min={1} value={exercise.contacts}
              onChange={(e) => update({ contacts: parseInt(e.target.value) || 1 })}
              style={{ ...card.miniInput, width: 48 }} />
            contacts
          </span>
        )}
      </div>

      {/* ── Coaching cues ── */}
      <button style={card.toggleBtn} onClick={() => setShowCues((v) => !v)}>
        {showCues ? "▾ Hide cues" : "▸ Coaching cues"}
      </button>
      {showCues && (
        <textarea value={exercise.notes} onChange={(e) => update({ notes: e.target.value })}
          placeholder="Technical focus, progressions, constraints…" rows={2} style={card.cuesInput} />
      )}

      {/* ── Live log ── */}
      {!prescribeOnly && <button
        style={{ ...card.toggleBtn, color: doneSets > 0 ? "#10B981" : "var(--mute)" }}
        onClick={() => setShowLog((v) => !v)}
      >
        {showLog ? "▾ Hide log" : `▸ Log sets${doneSets > 0 ? ` (${doneSets}/${localLog.length})` : ""}`}
      </button>}

      {showLog && (
        <div style={card.logWrap}>
          {localLog.map((set, si) => (
            <div key={si} style={{ ...card.setBlock, ...(set.done ? card.setBlockDone : {}) }}>
              <div style={card.setHeader}>
                <span style={card.setLabel}>Set {si + 1}</span>
                {!completionOnly && repMetrics.length > 0 && (
                  <label style={card.toggleLabel}>
                    <input type="checkbox" checked={set.single_value}
                      onChange={(e) => updateSetField(si, { single_value: e.target.checked })}
                      style={{ accentColor: "var(--accent)" }} />
                    <span style={{ fontSize: 11, color: "var(--mute)" }}>One value for all reps</span>
                  </label>
                )}
                <div style={{ display: "flex", gap: 6, alignItems: "center", marginLeft: "auto" }}>
                  <span style={card.metaLabel}>RPE</span>
                  <input value={set.rpe} onChange={(e) => updateSetField(si, { rpe: e.target.value })}
                    placeholder="-" inputMode="numeric" style={card.metaInput} />
                  {/* Pain input hidden for the beta (pain/injury tracking is
                      being held back app-wide alongside the health-data
                      toggle) - `set.pain` stays in the data model untouched
                      so nothing is lost, just not shown/loggable here. */}
                  <button style={{ ...card.doneBtn, ...(set.done ? card.doneBtnOn : {}) }}
                    onClick={() => setDone(si, !set.done)}>✓</button>
                </div>
              </div>

              {/* Set-level metric boxes (Load / Reps) */}
              {!completionOnly && setMetrics.length > 0 && (
                <div style={card.setMetricRow}>
                  {setMetrics.map((key) => (
                    <div key={key} style={card.setMetricBox}>
                      <span style={card.repLabelWide}>{PS_METRIC_META[key].label}{PS_METRIC_META[key].unit ? ` (${PS_METRIC_META[key].unit})` : ""}</span>
                      <input value={set.set_metrics[key] ?? ""}
                        onChange={(e) => updateSetMetric(si, key, e.target.value)}
                        placeholder={PS_METRIC_META[key].placeholder}
                        inputMode="decimal" style={card.repInput} />
                    </div>
                  ))}
                </div>
              )}

              {/* Per-rep metric boxes */}
              {!completionOnly && repMetrics.length > 0 && (
                set.single_value ? (
                  <div style={card.repGrid}>
                    <span style={card.repLabel}>All</span>
                    {repMetrics.map((key) => (
                      <div key={key} style={card.repRow}>
                        <input value={set.rep_metrics[0]?.[key] ?? ""}
                          onChange={(e) => {
                            const v = e.target.value;
                            // write to every rep
                            const newLog = localLog.map((s, i) => {
                              if (i !== si) return s;
                              const rm = s.rep_metrics.map((r) => ({ ...r, [key]: v }));
                              return { ...s, rep_metrics: rm, done: v.trim().length > 0 || s.done };
                            });
                            setLocalLog(newLog); commit({}, newLog);
                          }}
                          placeholder={PS_METRIC_META[key].placeholder}
                          inputMode="decimal" style={card.repInput} />
                        <span style={card.unitLabel}>{PS_METRIC_META[key].short}{PS_METRIC_META[key].unit ? ` ${PS_METRIC_META[key].unit}` : ""}</span>
                      </div>
                    ))}
                  </div>
                ) : (
                  Array.from({ length: Math.max(1, set.rep_metrics.length) }).map((_, ri) => (
                    <div key={ri} style={card.repGrid}>
                      <span style={card.repLabel}>R{ri + 1}</span>
                      {repMetrics.map((key) => (
                        <div key={key} style={card.repRow}>
                          <input value={set.rep_metrics[ri]?.[key] ?? ""}
                            onChange={(e) => updateRepMetric(si, ri, key, e.target.value)}
                            placeholder={PS_METRIC_META[key].placeholder}
                            inputMode="decimal" style={card.repInput} />
                          <span style={card.unitLabel}>{PS_METRIC_META[key].short}{PS_METRIC_META[key].unit ? ` ${PS_METRIC_META[key].unit}` : ""}</span>
                        </div>
                      ))}
                    </div>
                  ))
                )
              )}

              <input value={set.set_notes} onChange={(e) => updateSetField(si, { set_notes: e.target.value })}
                placeholder="Set notes…" style={card.setNotesInput} />
            </div>
          ))}
        </div>
      )}

      {addOpen && (
        <div style={card.addOverlay} onClick={() => setAddOpen(false)}>
          <div onClick={(e) => e.stopPropagation()}>
            {addError && <div style={card.addError}>{addError}</div>}
            <LibraryEntryForm
              entry={null}
              initialName={trimmedName}
              initialTypes={["Power/Speed"]}
              title={`Add "${trimmedName}" to library`}
              onSave={handleAddToLibrary}
              onClose={() => setAddOpen(false)}
            />
          </div>
        </div>
      )}
    </div>
  );
}

// Any logged metric value in the set (used to auto-mark it done)
function anyLogged(set: PSSetLog): boolean {
  if (Object.values(set.set_metrics).some((v) => (v ?? "").trim().length > 0)) return true;
  return set.rep_metrics.some((r) => Object.values(r).some((v) => (v ?? "").trim().length > 0));
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div style={{ flex: 1, minWidth: 60 }}>
      <div style={{ fontSize: 10, color: "var(--mute)", marginBottom: 3, textTransform: "uppercase" as const }}>{label}</div>
      {children}
    </div>
  );
}

const card: Record<string, React.CSSProperties> = {
  wrap: { background: "var(--panel)", border: "1px solid var(--line)", borderRadius: 12, padding: 14, display: "flex", flexDirection: "column", gap: 8 },
  header: { display: "flex", alignItems: "center", gap: 6 },
  dragHandle: { cursor: "grab", color: "var(--mute)", fontSize: 20, lineHeight: 1, flexShrink: 0, padding: "8px 8px", margin: "-4px 0", userSelect: "none" as const, WebkitUserSelect: "none" as const, touchAction: "none" as const },
  videoBtn: { background: "var(--accent-dim)", border: "none", color: "var(--accent)", fontSize: 14, cursor: "pointer", borderRadius: 8, width: 34, height: 34, flexShrink: 0 },
  moveBtnCol: { display: "flex", flexDirection: "column" as const, flexShrink: 0, gap: 2 },
  moveBtn: { background: "transparent", border: "none", color: "var(--mute)", cursor: "pointer", fontSize: 22, lineHeight: 1, padding: "4px 8px" },
  qualityChip: { borderRadius: 6, padding: "4px 8px", fontSize: 11, fontWeight: 700, cursor: "pointer", flexShrink: 0 },
  // Same format as the strength card's order box (width/padding/radius/
  // weight) - purple instead of neutral grey, matching this app's
  // Power/Speed brand colour used everywhere else (#A855F7).
  orderInput: { width: 36, textAlign: "center" as const, background: "#A855F722", border: "1px solid #A855F755", color: "#A855F7", borderRadius: 8, padding: "8px 4px", fontSize: 13, fontWeight: 700, flexShrink: 0 },
  nameInput: { width: "100%", background: "var(--ink)", border: "1px solid var(--line)", color: "var(--text)", borderRadius: 8, padding: "7px 10px", fontSize: 14, fontWeight: 700 },
  dropdown: { position: "absolute" as const, top: "calc(100% + 4px)", left: 0, right: 0, zIndex: 30, background: "var(--panel2)", border: "1px solid var(--line)", borderRadius: 10, padding: 4, maxHeight: 200, overflowY: "auto" as const, boxShadow: "0 8px 24px rgba(0,0,0,0.4)" },
  dropdownItem: { display: "flex", justifyContent: "space-between", alignItems: "center", width: "100%", padding: "7px 10px", border: "none", background: "transparent", color: "var(--text)", fontSize: 13, fontWeight: 600, cursor: "pointer", textAlign: "left" as const, borderRadius: 6 },
  dropdownAdd: { display: "block", width: "100%", padding: "8px 10px", marginTop: 4, borderRadius: 7, border: "1px dashed var(--accent)", background: "var(--accent-dim)", color: "var(--accent)", fontSize: 12, fontWeight: 700, cursor: "pointer", textAlign: "left" as const },
  addOverlay: { position: "fixed" as const, inset: 0, background: "rgba(6,9,12,.82)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 80, padding: 16 },
  addError: { background: "#2a0c0c", border: "1px solid #FF6B6B44", color: "#FF6B6B", borderRadius: 8, padding: "10px 12px", fontSize: 13, marginBottom: 8 },
  completionRow: { display: "flex", alignItems: "center", gap: 8, fontSize: 12, fontWeight: 600, cursor: "pointer", marginTop: 2 },
  sprintDistRow: { display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap", marginTop: 6 },
  sprintDist: { background: "var(--ink)", border: "1px solid var(--line)", color: "var(--mute)", borderRadius: 999, padding: "4px 10px", fontSize: 12, fontWeight: 700, cursor: "pointer" },
  sprintDistOn: { borderColor: "var(--accent)", color: "var(--accent)" },
  sprintSelect: { background: "var(--ink)", border: "1px solid var(--line)", color: "var(--text)", borderRadius: 6, padding: "4px 6px", fontSize: 12 },
  badge: { fontSize: 11, fontWeight: 700, borderRadius: 6, padding: "2px 7px", flexShrink: 0 },
  switchBtn: { background: "transparent", border: "1px solid var(--line)", color: "var(--mute)", borderRadius: 6, fontSize: 11, fontWeight: 700, padding: "3px 7px", cursor: "pointer", flexShrink: 0 },
  deleteBtn: { background: "rgba(239, 68, 68, 0.1)", border: "1px solid #ef4444", color: "#ef4444", borderRadius: 8, width: 30, height: 30, padding: 0, fontSize: 17, fontWeight: 700, lineHeight: 1, cursor: "pointer", flexShrink: 0, display: "inline-flex", alignItems: "center", justifyContent: "center" },
  metricSummary: { background: "transparent", border: "none", color: "var(--text)", fontSize: 12, fontWeight: 700, cursor: "pointer", padding: "2px 0", textAlign: "left" as const },
  metricPicker: { display: "flex", flexWrap: "wrap" as const, gap: 5, marginTop: 6, padding: 8, background: "var(--ink)", borderRadius: 8 },
  metricChip: { display: "flex", alignItems: "center", border: "1px solid", borderRadius: 6, padding: "4px 8px", fontSize: 11, fontWeight: 700, cursor: "pointer" },
  fields: { display: "flex", gap: 8, flexWrap: "wrap" as const },
  miniInput: { width: "100%", background: "var(--ink)", border: "1px solid var(--line)", color: "var(--text)", borderRadius: 6, padding: "5px 7px", fontSize: 13 },
  toggleBtn: { background: "transparent", border: "none", color: "var(--mute)", fontSize: 12, fontWeight: 600, cursor: "pointer", padding: "2px 0", textAlign: "left" as const },
  cuesInput: { width: "100%", background: "var(--ink)", border: "1px solid var(--line)", color: "var(--mute)", borderRadius: 8, padding: "8px 10px", fontSize: 12, fontStyle: "italic" as const, resize: "vertical" as const, fontFamily: "inherit" },
  logWrap: { display: "flex", flexDirection: "column" as const, gap: 8 },
  setBlock: { background: "var(--ink)", borderRadius: 8, padding: 10, display: "flex", flexDirection: "column" as const, gap: 6 },
  setBlockDone: { boxShadow: "inset 0 0 0 1px #10B98144" },
  setHeader: { display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" as const },
  setLabel: { fontSize: 12, fontWeight: 700, color: "var(--mute)", flexShrink: 0 },
  toggleLabel: { display: "flex", alignItems: "center", gap: 4, cursor: "pointer" },
  metaLabel: { fontSize: 10, color: "var(--mute)", fontWeight: 600, textTransform: "uppercase" as const, flexShrink: 0 },
  metaInput: { width: 44, background: "var(--panel)", border: "1px solid var(--line)", color: "var(--text)", borderRadius: 5, padding: "4px 6px", fontSize: 12, textAlign: "center" as const },
  doneBtn: { width: 26, height: 26, borderRadius: 5, border: "1px solid var(--line)", background: "transparent", color: "var(--mute)", cursor: "pointer", flexShrink: 0, fontSize: 12 },
  doneBtnOn: { background: "#10B98122", color: "#10B981", borderColor: "#10B981" },
  setMetricRow: { display: "flex", flexWrap: "wrap" as const, gap: 8 },
  setMetricBox: { display: "flex", flexDirection: "column" as const, gap: 2 },
  repGrid: { display: "flex", flexWrap: "wrap" as const, gap: 6, alignItems: "center" },
  repRow: { display: "flex", alignItems: "center", gap: 3 },
  repLabel: { fontSize: 10, color: "var(--mute)", fontWeight: 700, width: 22, flexShrink: 0 },
  repLabelWide: { fontSize: 10, color: "var(--mute)", fontWeight: 700, textTransform: "uppercase" as const },
  repInput: { width: 64, background: "var(--panel)", border: "1px solid var(--line)", color: "var(--text)", borderRadius: 5, padding: "5px 7px", fontSize: 13, fontWeight: 700 },
  unitLabel: { fontSize: 10, color: "var(--mute)", flexShrink: 0 },
  setNotesInput: { width: "100%", background: "transparent", border: "none", borderTop: "1px solid var(--line)", color: "var(--mute)", padding: "6px 0 0", fontSize: 11, fontStyle: "italic" as const },
};
