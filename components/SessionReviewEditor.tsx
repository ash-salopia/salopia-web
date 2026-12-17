"use client";

// ─────────────────────────────────────────────────────────────────────────────
// SessionReviewEditor
//
// Shared review/edit component used by VoiceSessionModal and NotesSessionModal.
// Handles:
//   • ✓ / ⚠️ library match indicators per exercise
//   • Click exercise name → library search picker or "Create new"
//   • Click sets / reps / load / rest / tempo → inline edit
//   • Multi-session propagation prompt ("apply to all X sessions?")
//   • Blocks save while any exercise is unmatched (returns hasUnresolved)
// ─────────────────────────────────────────────────────────────────────────────

import { useState, useRef } from "react";
import { saveLibraryEntry } from "@/lib/data/library";
import { sameExerciseName, exerciseMatchesQuery } from "@/lib/exercise-name-match";
import SessionNotesBlock from "@/components/SessionNotesBlock";
import type { LibraryEntry } from "@/types";
import { defaultDose } from "@/lib/exercise-dose";
import Icon from "@/components/ui/Icon";

// ── Exported types - used by both modals ──────────────────────────────────────

export interface ReviewExercise {
  name: string;
  order: string;        // superset/position label e.g. "1", "1A", "1B"
  libraryId: string | null;
  matched: boolean;
  video_url: string;
  sets: number;
  reps: string;
  rest: string;
  target_load: string;
  tempo: string;
  notes: string;
  time: string;
  each_side: boolean;
  pause?: string; // "5" = 5s pause each rep, "yes" = paused with no length; saved as Pause (s)
  is_bodyweight?: boolean;
  use_percent_1rm?: boolean;
  // From the parse ("@70/75/80%", "2 RIR", "VBT", "primer", "tick when done")
  set_percents?: string[];
  use_rir?: boolean;
  set_rir?: string[];
  track_velocity?: boolean;
  target_velocity?: string;
  is_primer?: boolean;
  completion_only?: boolean;
  rpe?: number | null;
  percent_1rm?: number | null;
  // Power/Speed-only — set by the notes/PDF parse for a "power_speed"
  // session's exercises (see notes-parse route's "Power/Speed exercise
  // setup" prompt section); undefined for every other session type and
  // for VoiceSessionModal's sessions, which never set these.
  ps_quality?: string;
  ps_distance?: string;
  ps_contacts?: number | null;
  ps_tracked_metrics?: string[];
  ps_count_contacts?: boolean;
  // Power/Speed exercise inside a Strength session (0157).
  ps?: boolean;
}

export interface ReviewSession {
  name: string;
  type: string;          // "strength" | "power_speed" | "cardio" | "hyrox"
  dayOffset: number;
  weekNumber: number;
  exercises: ReviewExercise[];
  // Optional — only ever populated by the notes/PDF parse flow, when the
  // source described general session notes, a warm-up, and/or a
  // cool-down that got summarised instead of added as individual
  // exercises. sessionNotes lands in the general session_notes column
  // (0112 — was missing entirely; the AI parse had no concept of a
  // general notes section separate from warm-up at all); warmupNotes in
  // warmup_notes (renders near the top); cooldownNotes in cooldown_notes
  // (bottom). Undefined for VoiceSessionModal's sessions, which never
  // sets these — all three render conditionally so that's a no-op there.
  sessionNotes?: string;
  warmupNotes?: string;
  cooldownNotes?: string;
}

export const SESSION_TYPE_META: Record<string, { label: string; color: string }> = {
  strength:     { label: "Strength",      color: "#3B8BEB" },
  hyrox:        { label: "Hybrid",        color: "#B388FF" },
  cardio:       { label: "Cardio",        color: "#4DC3FF" },
  power_speed:  { label: "Power / Speed", color: "#A855F7" },
  recovery:     { label: "Recovery",      color: "#2DD4BF" },
};

// ── Exported helpers - call these when converting Claude output ───────────────

// Save order: by the 1/1A/1B labels when every exercise has one,
// otherwise exactly as parsed (sorting would push unlabelled ones first).
export function sortByOrderLabel<T extends { order?: string | null }>(exercises: T[]): T[] {
  if (!exercises.every((e) => String(e.order ?? "").trim())) return [...exercises];
  return [...exercises].sort((a, b) => String(a.order).localeCompare(String(b.order), undefined, { numeric: true }));
}

export function enrichWithLibrary(
  exercises: Array<{
    name: string;
    sets: number | null;
    reps: string;
    rest: string;
    target_load: string;
    tempo: string;
    notes: string;
    time: string;
    each_side: boolean;
    [key: string]: any;
  }>,
  library: LibraryEntry[],
  sessionType?: string
): ReviewExercise[] {
  return exercises.map((e) => {
    let lib = library.find(
      (l) => l.name.toLowerCase() === e.name.toLowerCase().trim()
    );
    // Fall back to a normalized match (abbreviations like DB/BB/KB/SL/SA
    // expanded, simple trailing-s plurals stripped) - catches names a
    // coach would consider obviously the same exercise (e.g. "DB Lateral
    // Raises" vs "Dumbbell Lateral Raise") without exact string equality.
    if (!lib) {
      lib = library.find((l) => sameExerciseName(l.name, e.name));
    }
    const dose = defaultDose(e, lib, sessionType);
    return {
      name: lib?.name ?? e.name,
      order: String((e as any).order ?? ""),   // preserve superset label
      libraryId: lib?.id ?? null,
      matched: !!lib,
      video_url: lib?.video_url ?? "",
      sets: dose.sets,
      reps: dose.reps,
      rest: e.rest || lib?.rest || "",
      target_load: e.target_load,
      tempo: e.tempo || lib?.tempo || "",
      notes: e.notes,
      time: dose.time,
      // What the coach said wins; otherwise the library exercise's own
      // defaults (an SL RDL saved as "each side" stays each side).
      each_side: !!e.each_side || !!lib?.each_side,
      pause: typeof e.pause === "string" ? e.pause : "",
      ...reviewPrescription(e, lib),
      rpe: e.rpe ?? null,
      percent_1rm: e.percent_1rm ?? null,
      ps_quality: e.ps_quality ?? "",
      ps_distance: e.ps_distance ?? "",
      ps_contacts: e.ps_contacts ?? null,
      ps_tracked_metrics: Array.isArray(e.ps_tracked_metrics) ? e.ps_tracked_metrics : [],
      ps_count_contacts: e.ps_count_contacts ?? true,
      ps: e.ps === true,
    };
  });
}

// ── Internal state types ──────────────────────────────────────────────────────

type EditingCell = { si: number; ei: number; field: string; value: string } | null;
type PickerOpen = { si: number; ei: number } | null;
type PropagationState = {
  si: number;
  ei: number;
  field: string;
  value: string | number | null;
  matchCount: number;
} | null;

// ── Props ─────────────────────────────────────────────────────────────────────

interface Props {
  sessions: ReviewSession[];
  onChange: (sessions: ReviewSession[]) => void;
  library: LibraryEntry[];
  onLibraryEntryCreated: (entry: LibraryEntry) => void;
}

// ── Component ─────────────────────────────────────────────────────────────────

export default function SessionReviewEditor({
  sessions,
  onChange,
  library,
  onLibraryEntryCreated,
}: Props) {
  const [pickerOpen, setPickerOpen] = useState<PickerOpen>(null);
  const [pickerSearch, setPickerSearch] = useState("");
  const [editingCell, setEditingCell] = useState<EditingCell>(null);
  const [propagation, setPropagation] = useState<PropagationState>(null);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState("");
  const [flash, setFlash] = useState("");

  const multiSession = sessions.length > 1;

  // ── Drag-to-reorder exercises ─────────────────────────────────────────────
  const dragSrc = useRef<{ si: number; ei: number } | null>(null);

  // After drag, renumber exercises whose order label is a plain integer
  // (e.g. "1", "2", "3") to match the new position. Superset labels
  // ("1A", "1B", "2A" etc.) are left untouched.
  function renumberOrders(exs: typeof sessions[0]["exercises"]) {
    let counter = 1;
    return exs.map((ex) => {
      const isPlainInt = /^\d+$/.test((ex.order ?? "").trim());
      if (isPlainInt) {
        const updated = { ...ex, order: String(counter) };
        counter++;
        return updated;
      }
      // Non-integer label (superset like "1A") - still advance counter if
      // it's a new base number so that the next plain exercise gets the
      // right number.
      const baseNum = parseInt(ex.order ?? "");
      if (!isNaN(baseNum)) counter = baseNum + 1;
      return ex;
    });
  }

  const handleDragStart = (si: number, ei: number) => { dragSrc.current = { si, ei }; };

  const handleDragOver = (e: React.DragEvent, si: number, ei: number) => {
    e.preventDefault();
    const src = dragSrc.current;
    if (!src || src.si !== si || src.ei === ei) return;
    const exs = [...sessions[si].exercises];
    const [moved] = exs.splice(src.ei, 1);
    exs.splice(ei, 0, moved);
    dragSrc.current = { si, ei };
    onChange(sessions.map((sess, idx) =>
      idx === si ? { ...sess, exercises: renumberOrders(exs) } : sess
    ));
  };

  const handleDragEnd = () => { dragSrc.current = null; };

  // ── Update helpers ──────────────────────────────────────────────────────────

  const updateExercise = (
    si: number,
    ei: number,
    updates: Partial<ReviewExercise>,
    applyToAll = false
  ) => {
    const targetName = sessions[si].exercises[ei].name;
    onChange(
      sessions.map((session, sIdx) => ({
        ...session,
        exercises: session.exercises.map((ex, eIdx) => {
          const isTarget = sIdx === si && eIdx === ei;
          const isMatch = applyToAll && ex.name === targetName;
          if (isTarget || isMatch) return { ...ex, ...updates };
          return ex;
        }),
      }))
    );
  };

  const removeExercise = (si: number, ei: number) => {
    onChange(
      sessions.map((session, sIdx) =>
        sIdx === si
          ? { ...session, exercises: renumberOrders(session.exercises.filter((_, eIdx) => eIdx !== ei)) }
          : session
      )
    );
  };

  const countMatches = (si: number, ei: number): number => {
    const targetName = sessions[si].exercises[ei].name;
    let count = 0;
    sessions.forEach((session, sIdx) => {
      session.exercises.forEach((ex, eIdx) => {
        if (ex.name === targetName && !(sIdx === si && eIdx === ei)) count++;
      });
    });
    return count;
  };

  // ── Library picker ──────────────────────────────────────────────────────────

  const openPicker = (si: number, ei: number) => {
    setPickerOpen({ si, ei });
    setPickerSearch(sessions[si].exercises[ei].name);
    setPropagation(null);
    setEditingCell(null);
  };

  const closePicker = () => {
    setPickerOpen(null);
    setPickerSearch("");
    setCreateError("");
  };

  const selectLibraryEntry = (si: number, ei: number, entry: LibraryEntry) => {
    const ex = sessions[si].exercises[ei];
    updateExercise(si, ei, {
      name: entry.name,
      libraryId: entry.id,
      matched: true,
      video_url: entry.video_url,
      tempo: ex.tempo || entry.tempo || "",
      each_side: ex.each_side || !!entry.each_side,
      ...reviewPrescription(ex, entry),
    });
    closePicker();
  };

  const createNewEntry = async (si: number, ei: number, name: string) => {
    if (!name.trim()) return;
    setCreating(true);
    setCreateError("");
    try {
      const entry = await saveLibraryEntry({ name: name.trim() });
      onLibraryEntryCreated(entry);
      updateExercise(si, ei, {
        name: entry.name,
        libraryId: entry.id,
        matched: true,
        video_url: "",
      });
      closePicker();
      setFlash(`"${entry.name}" added to your library`);
      setTimeout(() => setFlash(""), 3000);
    } catch (e) {
      setCreateError(e instanceof Error ? e.message : "Could not create exercise");
    } finally {
      setCreating(false);
    }
  };

  const filteredLibrary = library.filter((e) => exerciseMatchesQuery(e.name, pickerSearch));

  // ── Inline cell editing ─────────────────────────────────────────────────────

  const startEditing = (si: number, ei: number, field: string) => {
    const ex = sessions[si].exercises[ei];
    const value = String((ex as any)[field] ?? "");
    setEditingCell({ si, ei, field, value });
    setPropagation(null);
    setPickerOpen(null);
  };

  const commitEdit = (si: number, ei: number, field: string, raw: string) => {
    setEditingCell(null);
    let value: string | number | null;
    if (field === "sets") {
      value = Math.max(1, parseInt(raw, 10) || 1);
    } else if (field === "rpe" || field === "percent_1rm") {
      const trimmed = raw.trim();
      value = trimmed === "" ? null : parseFloat(trimmed);
      if (typeof value === "number" && isNaN(value)) value = null;
    } else {
      value = raw.trim();
    }
    const matchCount = multiSession ? countMatches(si, ei) : 0;

    if (matchCount > 0) {
      setPropagation({ si, ei, field, value, matchCount });
    } else {
      updateExercise(si, ei, { [field]: value } as Partial<ReviewExercise>);
    }
  };

  const applyPropagation = (applyToAll: boolean) => {
    if (!propagation) return;
    const { si, ei, field, value } = propagation;
    updateExercise(si, ei, { [field]: value } as Partial<ReviewExercise>, applyToAll);
    setPropagation(null);
  };

  // ── Render ────────────────────────────────────────────────────────────────────

  const hasUnresolved = sessions.some((s) => s.exercises.some((e) => !e.matched));

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      {flash && <div style={s.flashBox}>{flash}</div>}

      {hasUnresolved && (
        <div style={s.unresolvedBanner}>
          <Icon name="alert" size={14} style={{ marginRight: 6 }} />Link or create unmatched exercises before saving - historical reporting depends on library links
        </div>
      )}

      {sessions.map((session, si) => {
        const typeMeta = SESSION_TYPE_META[session.type] ?? SESSION_TYPE_META.strength;
        return (
        <div key={si} style={s.sessionBlock}>
          {/* Session header - name (multi-session only) + type selector (always) */}
          <div style={s.sessionHeaderRow}>
            {multiSession && (
              <div style={s.sessionLabel}>{session.name}</div>
            )}
            <div style={s.typeSelectWrap}>
              <span style={{ ...s.typeDot, background: typeMeta.color }} />
              <select
                value={session.type}
                onChange={(e) => {
                  const next = sessions.map((sess, idx) => idx === si ? { ...sess, type: e.target.value } : sess);
                  onChange(next);
                }}
                style={{ ...s.typeSelect, color: typeMeta.color, borderColor: typeMeta.color + "55" }}
              >
                {Object.entries(SESSION_TYPE_META).map(([key, meta]) => (
                  <option key={key} value={key}>{meta.label}</option>
                ))}
              </select>
            </div>
          </div>

          {/* General Session Notes - separate from Warm-up, positioned
              above it (0112 - the parse previously had no concept of a
              general notes section at all, so a source PDF's own
              "Session Notes" block above its warm-up was silently
              dropped, reported live). */}
          {session.sessionNotes !== undefined && (
            <SessionNotesBlock
              value={session.sessionNotes}
              onChange={(v) => onChange(sessions.map((sess, idx) => idx === si ? { ...sess, sessionNotes: v } : sess))}
              label="Session Notes"
              icon="clipboard"
              placeholder="Nothing detected in the source — type here to add"
              sessionType={session.type}
            />
          )}

          {/* Warm-up — only shown when the parse actually populated it
              (undefined for VoiceSessionModal sessions, which never set
              this field at all). Lands in warmup_notes on save (0105).
              Uses the real SessionNotesBlock (not a plain textarea) so
              "Load template" is available here too - this screen
              previously had no way to load a note template at all,
              only the post-creation session detail page did (reported
              live: "still not loading the notes into the session"). */}
          {session.warmupNotes !== undefined && (
            <SessionNotesBlock
              value={session.warmupNotes}
              onChange={(v) => onChange(sessions.map((sess, idx) => idx === si ? { ...sess, warmupNotes: v } : sess))}
              label="Warm-up (top of session)"
              icon="flame"
              placeholder="Nothing detected in the source — type here to add"
              sessionType={session.type}
              noteKind="warmup"
            />
          )}

          {session.exercises.length === 0 && (
            <div style={s.empty}>No exercises in this session</div>
          )}

          {session.exercises.map((ex, ei) => {
            const isPicking = pickerOpen?.si === si && pickerOpen?.ei === ei;
            const isPropTarget =
              propagation?.si === si && propagation?.ei === ei;

            return (
              <div
                key={ei}
                style={s.exCard}
                draggable
                onDragStart={() => handleDragStart(si, ei)}
                onDragOver={(e) => handleDragOver(e, si, ei)}
                onDragEnd={handleDragEnd}
              >
                {/* ── Exercise name row ── */}
                <div style={s.exNameRow}>
                  {/* Drag handle */}
                  <span style={s.dragHandle} title="Drag to reorder">⠿</span>
                  {/* Order / superset label */}
                  {ex.order && (
                    <span style={s.orderLabel}>{ex.order}</span>
                  )}
                  {/* Match badge */}
                  <div
                    style={{
                      ...s.badge,
                      background: ex.matched ? "#0a2a0a" : "#2a1a00",
                      color: ex.matched ? "var(--good)" : "#f5a623",
                      border: `1px solid ${ex.matched ? "#1a4a1a" : "#4a3000"}`,
                    }}
                    title={ex.matched ? "Linked to library" : "Not in library - click name to link"}
                  >
                    {ex.matched ? "✓" : "⚠"}
                  </div>

                  {/* Exercise name - click to open picker */}
                  <button
                    style={{
                      ...s.nameBtn,
                      color: ex.matched ? "var(--text)" : "#f5a623",
                    }}
                    onClick={() => openPicker(si, ei)}
                  >
                    {ex.name || "Unnamed"}
                    <span style={s.nameCaret}>▾</span>
                  </button>

                  <button
                    style={s.removeExBtn}
                    title="Remove this exercise"
                    onClick={() => removeExercise(si, ei)}
                  >
                    ×
                  </button>
                </div>

                {/* ── Library picker ── */}
                {isPicking && (
                  <div style={s.picker}>
                    <input
                      autoFocus
                      value={pickerSearch}
                      onChange={(e) => setPickerSearch(e.target.value)}
                      placeholder="Search library…"
                      style={s.pickerSearch}
                      onKeyDown={(e) => {
                        if (e.key === "Escape") closePicker();
                        if (e.key === "Enter" && filteredLibrary.length === 0) {
                          createNewEntry(si, ei, pickerSearch);
                        }
                      }}
                    />
                    <div style={s.pickerList}>
                      {filteredLibrary.slice(0, 8).map((entry) => (
                        <button
                          key={entry.id}
                          style={s.pickerItem}
                          onClick={() => selectLibraryEntry(si, ei, entry)}
                        >
                          {entry.name}
                          {entry.video_url && (
                            <span style={s.pickerVideoTag}><Icon name="video" size={12} /></span>
                          )}
                        </button>
                      ))}
                      {filteredLibrary.length === 0 && pickerSearch.trim() && (
                        <div style={s.pickerNoMatch}>
                          No matches for "{pickerSearch}"
                        </div>
                      )}
                    </div>
                    {pickerSearch.trim() && (
                      <button
                        style={s.createNewBtn}
                        disabled={creating}
                        onClick={() => createNewEntry(si, ei, pickerSearch)}
                      >
                        {creating
                          ? "Creating…"
                          : `+ Create "${pickerSearch}" as new exercise`}
                      </button>
                    )}
                    {createError && (
                      <div style={s.createError}>{createError}</div>
                    )}
                    <button style={s.pickerCancel} onClick={closePicker}>
                      Cancel
                    </button>
                  </div>
                )}

                {/* ── Value chips ── */}
                {!isPicking && (
                  <div style={s.chips}>
                    {/* Sets */}
                    <EditChip
                      label={`${ex.sets} sets`}
                      isEditing={
                        editingCell?.si === si &&
                        editingCell?.ei === ei &&
                        editingCell?.field === "sets"
                      }
                      value={editingCell?.si === si && editingCell?.ei === ei && editingCell?.field === "sets"
                        ? editingCell.value
                        : String(ex.sets)}
                      onStartEdit={() => startEditing(si, ei, "sets")}
                      onChange={(v) =>
                        setEditingCell((c) => c ? { ...c, value: v } : c)
                      }
                      onCommit={(v) => commitEdit(si, ei, "sets", v)}
                      width={52}
                    />

                    {/* Reps */}
                    {(ex.reps || ex.time) && (
                      <>
                        <span style={s.chipSep}>×</span>
                        <EditChip
                          label={ex.time ? `${ex.time}` : ex.reps}
                          isEditing={
                            editingCell?.si === si &&
                            editingCell?.ei === ei &&
                            editingCell?.field === (ex.time ? "time" : "reps")
                          }
                          value={
                            editingCell?.si === si && editingCell?.ei === ei &&
                            editingCell?.field === (ex.time ? "time" : "reps")
                              ? editingCell.value
                              : ex.time || ex.reps
                          }
                          onStartEdit={() =>
                            startEditing(si, ei, ex.time ? "time" : "reps")
                          }
                          onChange={(v) =>
                            // "A"/"a" typed as the whole reps chip = AMRAP (same as the exercise card).
                            setEditingCell((c) => c ? { ...c, value: !ex.time && !/^a/i.test(c.value.trim()) && /^a$/i.test(v) ? "AMRAP" : v } : c)
                          }
                          onCommit={(v) =>
                            commitEdit(si, ei, ex.time ? "time" : "reps", v)
                          }
                          width={64}
                        />
                      </>
                    )}

                    {/* Load */}
                    {ex.target_load && (
                      <>
                        <span style={s.chipSep}>·</span>
                        <EditChip
                          label={ex.target_load}
                          isEditing={
                            editingCell?.si === si &&
                            editingCell?.ei === ei &&
                            editingCell?.field === "target_load"
                          }
                          value={
                            editingCell?.si === si && editingCell?.ei === ei &&
                            editingCell?.field === "target_load"
                              ? editingCell.value
                              : ex.target_load
                          }
                          onStartEdit={() =>
                            startEditing(si, ei, "target_load")
                          }
                          onChange={(v) =>
                            setEditingCell((c) => c ? { ...c, value: v } : c)
                          }
                          onCommit={(v) =>
                            commitEdit(si, ei, "target_load", v)
                          }
                          width={80}
                        />
                      </>
                    )}

                    {/* Rest */}
                    {ex.rest && (
                      <>
                        <span style={s.chipSep}>· rest</span>
                        <EditChip
                          label={ex.rest}
                          isEditing={
                            editingCell?.si === si &&
                            editingCell?.ei === ei &&
                            editingCell?.field === "rest"
                          }
                          value={
                            editingCell?.si === si && editingCell?.ei === ei &&
                            editingCell?.field === "rest"
                              ? editingCell.value
                              : ex.rest
                          }
                          onStartEdit={() => startEditing(si, ei, "rest")}
                          onChange={(v) =>
                            setEditingCell((c) => c ? { ...c, value: v } : c)
                          }
                          onCommit={(v) => commitEdit(si, ei, "rest", v)}
                          width={64}
                        />
                      </>
                    )}

                    {/* Tempo */}
                    {ex.tempo && (
                      <>
                        <span style={s.chipSep}>·</span>
                        <EditChip
                          label={ex.tempo}
                          isEditing={
                            editingCell?.si === si &&
                            editingCell?.ei === ei &&
                            editingCell?.field === "tempo"
                          }
                          value={
                            editingCell?.si === si && editingCell?.ei === ei &&
                            editingCell?.field === "tempo"
                              ? editingCell.value
                              : ex.tempo
                          }
                          onStartEdit={() => startEditing(si, ei, "tempo")}
                          onChange={(v) =>
                            setEditingCell((c) => c ? { ...c, value: v } : c)
                          }
                          onCommit={(v) => commitEdit(si, ei, "tempo", v)}
                          width={72}
                        />
                      </>
                    )}

                    {/* RPE */}
                    {ex.rpe != null && (
                      <>
                        <span style={s.chipSep}>· RPE</span>
                        <EditChip
                          label={String(ex.rpe)}
                          isEditing={
                            editingCell?.si === si &&
                            editingCell?.ei === ei &&
                            editingCell?.field === "rpe"
                          }
                          value={
                            editingCell?.si === si && editingCell?.ei === ei &&
                            editingCell?.field === "rpe"
                              ? editingCell.value
                              : String(ex.rpe)
                          }
                          onStartEdit={() => startEditing(si, ei, "rpe")}
                          onChange={(v) =>
                            setEditingCell((c) => c ? { ...c, value: v } : c)
                          }
                          onCommit={(v) => commitEdit(si, ei, "rpe", v)}
                          width={40}
                        />
                      </>
                    )}

                    {/* % 1RM */}
                    {ex.percent_1rm != null && (
                      <>
                        <span style={s.chipSep}>·</span>
                        <EditChip
                          label={`${ex.percent_1rm}%1RM`}
                          isEditing={
                            editingCell?.si === si &&
                            editingCell?.ei === ei &&
                            editingCell?.field === "percent_1rm"
                          }
                          value={
                            editingCell?.si === si && editingCell?.ei === ei &&
                            editingCell?.field === "percent_1rm"
                              ? editingCell.value
                              : String(ex.percent_1rm)
                          }
                          onStartEdit={() => startEditing(si, ei, "percent_1rm")}
                          onChange={(v) =>
                            setEditingCell((c) => c ? { ...c, value: v } : c)
                          }
                          onCommit={(v) => commitEdit(si, ei, "percent_1rm", v)}
                          width={60}
                        />
                      </>
                    )}

                    {ex.each_side && (
                      <span style={{ ...s.chipSep, fontSize: 10 }}>· each side</span>
                    )}
                    {ex.pause && (
                      <span style={{ ...s.chipSep, fontSize: 10 }}>· {ex.pause === "yes" ? "paused" : `${ex.pause}s pause`}</span>
                    )}
                    {prescriptionTags(ex).map((t) => (
                      <span key={t} style={{ ...s.chipSep, fontSize: 10 }}>· {t}</span>
                    ))}
                  </div>
                )}

                {ex.notes && !isPicking && (
                  <div style={s.exNotes}>{ex.notes}</div>
                )}

                {/* ── Propagation prompt ── */}
                {isPropTarget && propagation && (
                  <div style={s.propagation}>
                    <span style={s.propagationMsg}>
                      Apply this change to all {propagation.matchCount + 1} sessions with "{ex.name}"?
                    </span>
                    <div style={s.propagationBtns}>
                      <button
                        style={s.propagationYes}
                        onClick={() => applyPropagation(true)}
                      >
                        Yes, update all
                      </button>
                      <button
                        style={s.propagationNo}
                        onClick={() => applyPropagation(false)}
                      >
                        Just this session
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}

          {session.cooldownNotes !== undefined && (
            <SessionNotesBlock
              value={session.cooldownNotes}
              onChange={(v) => onChange(sessions.map((sess, idx) => idx === si ? { ...sess, cooldownNotes: v } : sess))}
              label="Cool-down (bottom of session)"
              icon="snowflake"
              placeholder="Nothing detected in the source — type here to add"
              sessionType={session.type}
              noteKind="cooldown"
            />
          )}
        </div>
        );
      })}
    </div>
  );
}

// ── EditChip - a value that turns into an input on click ──────────────────────

function EditChip({
  label,
  isEditing,
  value,
  onStartEdit,
  onChange,
  onCommit,
  width,
}: {
  label: string;
  isEditing: boolean;
  value: string;
  onStartEdit: () => void;
  onChange: (v: string) => void;
  onCommit: (v: string) => void;
  width: number;
}) {
  if (isEditing) {
    return (
      <input
        autoFocus
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onBlur={(e) => onCommit(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") onCommit((e.target as HTMLInputElement).value);
          if (e.key === "Escape") onCommit(label); // revert
        }}
        style={{ ...chipInputStyle, width }}
      />
    );
  }
  return (
    <button style={chipBtnStyle} onClick={onStartEdit} title="Click to edit">
      {label}
    </button>
  );
}

const chipBtnStyle: React.CSSProperties = {
  background: "var(--panel2)",
  border: "1px solid var(--line)",
  color: "var(--text)",
  borderRadius: 5,
  padding: "2px 7px",
  fontSize: 12,
  cursor: "pointer",
  fontWeight: 600,
};

const chipInputStyle: React.CSSProperties = {
  background: "var(--ink)",
  border: "1px solid var(--accent)",
  color: "var(--text)",
  borderRadius: 5,
  padding: "2px 6px",
  fontSize: 12,
  fontWeight: 600,
  outline: "none",
};

// ── Styles ────────────────────────────────────────────────────────────────────

const s: Record<string, React.CSSProperties> = {
  unresolvedBanner: {
    background: "#1a1200",
    border: "1px solid #f5a62344",
    color: "#f5a623",
    borderRadius: 8,
    padding: "10px 12px",
    fontSize: 12,
    lineHeight: 1.5,
  },
  sessionBlock: {
    display: "flex",
    flexDirection: "column",
    gap: 6,
  },
  sessionLabel: {
    fontSize: 11,
    fontWeight: 700,
    color: "var(--mute)",
    textTransform: "uppercase",
    letterSpacing: "0.06em",
    paddingBottom: 2,
    borderBottom: "1px solid var(--line)",
    marginBottom: 2,
  },
  sessionHeaderRow: {
    display: "flex",
    justifyContent: "space-between",
    alignItems: "center",
    gap: 8,
    marginBottom: 4,
  },
  typeSelectWrap: {
    display: "flex",
    alignItems: "center",
    gap: 6,
    marginLeft: "auto",
  },
  typeDot: {
    width: 7,
    height: 7,
    borderRadius: "50%",
    flexShrink: 0,
  },
  typeSelect: {
    background: "var(--ink)",
    border: "1px solid var(--line)",
    borderRadius: 6,
    padding: "3px 8px",
    fontSize: 11,
    fontWeight: 700,
    cursor: "pointer",
  },
  empty: {
    fontSize: 12,
    color: "var(--mute)",
    fontStyle: "italic",
    padding: "8px 0",
  },
  exCard: {
    background: "var(--ink)",
    border: "1px solid var(--line)",
    borderRadius: 10,
    padding: "10px 12px",
    display: "flex",
    flexDirection: "column",
    gap: 6,
    cursor: "grab",
  },
  dragHandle: {
    fontSize: 16,
    color: "var(--mute)",
    cursor: "grab",
    flexShrink: 0,
    userSelect: "none" as const,
    lineHeight: 1,
  },
  orderLabel: {
    fontSize: 12,
    fontWeight: 800,
    color: "var(--accent)",
    background: "var(--accent-dim)",
    borderRadius: 5,
    padding: "2px 6px",
    flexShrink: 0,
    fontFamily: "'Barlow Condensed', sans-serif",
    letterSpacing: "0.02em",
  },
  exNameRow: {
    display: "flex",
    alignItems: "center",
    gap: 8,
  },
  badge: {
    width: 20,
    height: 20,
    borderRadius: 5,
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    fontSize: 10,
    fontWeight: 700,
    flexShrink: 0,
  },
  nameBtn: {
    background: "transparent",
    border: "none",
    fontSize: 14,
    fontWeight: 700,
    cursor: "pointer",
    padding: 0,
    display: "flex",
    alignItems: "center",
    gap: 4,
    textAlign: "left" as const,
    flex: 1,
    minWidth: 0,
  },
  nameCaret: {
    fontSize: 9,
    color: "var(--mute)",
    opacity: 0.6,
  },
  removeExBtn: {
    background: "transparent",
    border: "none",
    color: "var(--mute)",
    fontSize: 18,
    lineHeight: 1,
    cursor: "pointer",
    padding: "0 2px",
    flexShrink: 0,
  },
  // Picker
  picker: {
    display: "flex",
    flexDirection: "column",
    gap: 6,
    background: "var(--panel)",
    border: "1px solid var(--accent)",
    borderRadius: 10,
    padding: 10,
  },
  pickerSearch: {
    width: "100%",
    background: "var(--ink)",
    border: "1px solid var(--line)",
    color: "var(--text)",
    borderRadius: 7,
    padding: "8px 10px",
    fontSize: 13,
  },
  pickerList: {
    display: "flex",
    flexDirection: "column",
    gap: 2,
    maxHeight: 180,
    overflowY: "auto",
  },
  pickerItem: {
    background: "transparent",
    border: "none",
    color: "var(--text)",
    borderRadius: 6,
    padding: "7px 10px",
    fontSize: 13,
    cursor: "pointer",
    textAlign: "left" as const,
    display: "flex",
    justifyContent: "space-between",
    alignItems: "center",
  },
  pickerVideoTag: {
    fontSize: 11,
    opacity: 0.6,
  },
  pickerNoMatch: {
    fontSize: 12,
    color: "var(--mute)",
    padding: "6px 10px",
    fontStyle: "italic",
  },
  createNewBtn: {
    background: "var(--accent-dim)",
    border: "1px dashed var(--accent)",
    color: "var(--accent)",
    borderRadius: 7,
    padding: "8px 10px",
    fontSize: 12,
    fontWeight: 700,
    cursor: "pointer",
    textAlign: "left" as const,
  },
  createError: {
    background: "#2a0c0c",
    border: "1px solid #FF6B6B44",
    color: "#FF6B6B",
    borderRadius: 8,
    padding: "8px 10px",
    fontSize: 12,
  },
  flashBox: {
    background: "var(--good-dim)",
    border: "1px solid var(--good)",
    color: "var(--good)",
    borderRadius: 8,
    padding: "10px 12px",
    fontSize: 13,
  },
  pickerCancel: {
    background: "transparent",
    border: "none",
    color: "var(--mute)",
    fontSize: 12,
    cursor: "pointer",
    padding: "4px 0",
    textAlign: "left" as const,
  },
  // Value chips row
  chips: {
    display: "flex",
    alignItems: "center",
    gap: 4,
    flexWrap: "wrap" as const,
  },
  chipSep: {
    fontSize: 12,
    color: "var(--mute)",
    userSelect: "none" as const,
  },
  exNotes: {
    fontSize: 11,
    color: "var(--mute)",
    fontStyle: "italic",
  },
  // Propagation
  propagation: {
    background: "var(--panel2)",
    border: "1px solid var(--line)",
    borderRadius: 8,
    padding: "10px 12px",
    display: "flex",
    flexDirection: "column",
    gap: 8,
  },
  propagationMsg: {
    fontSize: 12,
    color: "var(--mute)",
    lineHeight: 1.4,
  },
  propagationBtns: {
    display: "flex",
    gap: 8,
  },
  propagationYes: {
    background: "var(--accent)",
    color: "#0a1420",
    border: "none",
    borderRadius: 7,
    padding: "7px 14px",
    fontSize: 12,
    fontWeight: 700,
    cursor: "pointer",
  },
  propagationNo: {
    background: "transparent",
    border: "1px solid var(--line)",
    color: "var(--mute)",
    borderRadius: 7,
    padding: "7px 14px",
    fontSize: 12,
    fontWeight: 600,
    cursor: "pointer",
  },
};

// The parsed switches, falling back to the library exercise's defaults
// (bodyweight, %1RM) when the coach didn't say. Only one of %1RM / RIR /
// bodyweight / completion at a time, as on the exercise card.
function reviewPrescription(
  e: Record<string, any>,
  lib?: Pick<LibraryEntry, "is_bodyweight" | "use_percent_1rm"> | null
) {
  const completion_only = !!e.completion_only;
  const is_bodyweight = !completion_only && (!!e.is_bodyweight || (!e.use_percent_1rm && !e.use_rir && !!lib?.is_bodyweight));
  const use_percent_1rm = !completion_only && !is_bodyweight && (!!e.use_percent_1rm || (!e.use_rir && !!lib?.use_percent_1rm));
  const use_rir = !completion_only && !is_bodyweight && !use_percent_1rm && !!e.use_rir;
  return {
    completion_only,
    is_bodyweight,
    use_percent_1rm,
    set_percents: use_percent_1rm && Array.isArray(e.set_percents) ? e.set_percents : [],
    use_rir,
    set_rir: use_rir && Array.isArray(e.set_rir) ? e.set_rir : [],
    track_velocity: !completion_only && !!e.track_velocity,
    target_velocity: typeof e.target_velocity === "string" ? e.target_velocity : "",
    is_primer: !!e.is_primer,
  };
}

/** Short labels for the review row: "70/75/80% 1RM", "2 RIR", "bar speed 0.8 m/s"... */
export function prescriptionTags(ex: ReviewExercise): string[] {
  const tags: string[] = [];
  const same = (l: string[]) => l.length > 0 && l.every((x) => x === l[0]);
  if (ex.use_percent_1rm) tags.push(ex.set_percents?.length ? `${same(ex.set_percents) ? ex.set_percents[0] : ex.set_percents.join("/")}% 1RM` : "%1RM");
  if (ex.use_rir) tags.push(ex.set_rir?.length ? `${same(ex.set_rir) ? ex.set_rir[0] : ex.set_rir.join("/")} RIR` : "RIR");
  if (ex.is_bodyweight) tags.push("bodyweight");
  if (ex.track_velocity) tags.push(ex.target_velocity ? `bar speed ${ex.target_velocity} m/s` : "bar speed");
  if (ex.is_primer) tags.push("primer");
  if (ex.completion_only) tags.push("tick when done");
  return tags;
}

/** The prescription fields to save with a reviewed exercise (createSession / addExercisesToSession). */
/** A jump / sprint / sled in a Strength session (0157) - empty for everything else, so other saves are unchanged. */
export function psInput(ex: Partial<ReviewExercise>) {
  if (!ex.ps) return {};
  return {
    is_power_speed: true,
    tempo: "",
    quality: ex.ps_quality || undefined,
    tracked_metrics: ex.ps_tracked_metrics ?? [],
    distance: ex.ps_distance || undefined,
    count_contacts: ex.ps_count_contacts ?? true,
  };
}

export function prescriptionInput(ex: Partial<ReviewExercise>) {
  return {
    is_bodyweight: !!ex.is_bodyweight,
    use_percent_1rm: !!ex.use_percent_1rm,
    set_percents: ex.use_percent_1rm ? ex.set_percents ?? [] : [],
    use_rir: !!ex.use_rir,
    set_rir: ex.use_rir ? ex.set_rir ?? [] : [],
    track_velocity: !!ex.track_velocity,
    target_velocity: ex.target_velocity ?? "",
    is_primer: !!ex.is_primer,
    completion_only: !!ex.completion_only,
  };
}
