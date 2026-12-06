"use client";

// Shared exercise-library create/edit form — used by the Library page
// itself, and by ExerciseCard's "+ Add to library" flow so a coach can
// save a new preset without leaving the session they're building.

import { useState } from "react";
import type { LibraryEntry } from "@/types";
import { MetricToggles, DistanceUnitPills } from "@/components/MetricBoxes";
import { METRIC_META, EQUIPMENT_ORDER, EQUIPMENT_META, metricsForEquipment, type MetricKey, type EquipmentType, type DistanceUnit } from "@/lib/cardio-metrics";
import { PS_METRIC_META, PS_METRIC_ORDER, migrateMeasurementType, type PSMetricKey } from "@/lib/ps-metrics";
import RepsTimeField from "@/components/RepsTimeField";
import LibraryVideoField from "@/components/LibraryVideoField";

const MAX_KEY_METRICS = 5;

// Which metrics show as ticked-visible checkboxes by default everywhere
// this exercise is used (the rest tucked behind "More") - independent
// of default_tracked_metrics above (a metric can be key without being
// pre-ticked, and vice versa). A flat capped picker rather than
// MetricToggles itself, since MetricToggles' own "key metrics" collapse
// behaviour doesn't make sense applied recursively to the control that
// picks what "key" even means (0076).
function KeyMetricsPicker({ selected, onChange, available }: {
  selected: MetricKey[]; onChange: (next: MetricKey[]) => void; available: MetricKey[];
}) {
  const toggle = (key: MetricKey) => {
    if (selected.includes(key)) { onChange(selected.filter((k) => k !== key)); return; }
    if (selected.length >= MAX_KEY_METRICS) return;
    onChange([...selected, key]);
  };
  return (
    <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
      {available.map((key) => {
        const on = selected.includes(key);
        const disabled = !on && selected.length >= MAX_KEY_METRICS;
        return (
          <button
            key={key}
            type="button"
            onClick={() => toggle(key)}
            disabled={disabled}
            style={{
              background: on ? "var(--accent-dim)" : "var(--ink)",
              border: `1px solid ${on ? "var(--accent)" : "var(--line)"}`,
              color: on ? "var(--accent)" : disabled ? "var(--line)" : "var(--mute)",
              borderRadius: 6, padding: "5px 10px", fontSize: 12, fontWeight: 600,
              cursor: disabled ? "not-allowed" : "pointer",
            }}
          >
            {METRIC_META[key].label}
          </button>
        );
      })}
    </div>
  );
}

// Sensible starting distance unit per equipment, applied when a coach
// picks that equipment (still freely overridable) - an Erg is
// conventionally read in metres, a Treadmill/Bike in km (or miles, a
// tap away). No suggestion for equipment where distance rarely applies.
const EQUIPMENT_DISTANCE_UNIT: Partial<Record<EquipmentType, DistanceUnit>> = {
  erg: "m", treadmill: "km", bike: "km",
};

// `value` is the string actually persisted into library_entries.types
// (and checked everywhere else in the app, e.g. cardioFields below) -
// kept as "Hyrox" so every existing library entry's stored data still
// matches. `label` is display-only ("Hybrid") - the rename to Hybrid is
// cosmetic, not a data migration (see the wider Hyrox->Hybrid rename).
const SESSION_TYPES: { value: string; label: string }[] = [
  { value: "Strength", label: "Strength" },
  { value: "Power/Speed", label: "Power/Speed" },
  { value: "Cardio", label: "Cardio" },
  { value: "Hyrox", label: "Hybrid" },
];

// Power/Speed movement type preset (mirrors PowerSpeedExerciseCard's PSQuality).
const PS_QUALITIES: { value: string; label: string }[] = [
  { value: "", label: "General" },
  { value: "acceleration", label: "Acceleration" },
  { value: "max_velocity", label: "Max Velocity" },
  { value: "power", label: "Power" },
  { value: "plyometric", label: "Plyometric" },
  { value: "cod", label: "COD" },
  { value: "deceleration", label: "Deceleration" },
];

export default function LibraryEntryForm({
  entry,
  initialName,
  initialTypes,
  title,
  onSave,
  onClose,
  inline,
}: {
  entry: LibraryEntry | null;
  initialName?: string;
  initialTypes?: string[];
  title?: string;
  onSave: (entry: Partial<LibraryEntry> & { name: string }) => void;
  onClose: () => void;
  /** Full width, in the page flow (phone library: opens under the tapped row). */
  inline?: boolean;
}) {
  const [name, setName] = useState(entry?.name ?? initialName ?? "");
  const [videoUrl, setVideoUrl] = useState(entry?.video_url ?? "");
  const [sets, setSets] = useState(entry?.sets ?? "");
  const [reps, setReps] = useState(entry?.reps ?? "");
  const [time, setTime] = useState(entry?.time ?? ""); // e.g. "30-40s" for a hold
  const [rest, setRest] = useState(entry?.rest ?? "");
  const [targetLoad, setTargetLoad] = useState(entry?.target_load ?? "");
  const [tempo, setTempo] = useState(entry?.tempo ?? "2-0-2");
  const [notes, setNotes] = useState(entry?.notes ?? "");
  const [types, setTypes] = useState<string[]>(entry?.types ?? initialTypes ?? []);
  const [isBodyweight, setIsBodyweight] = useState(entry?.is_bodyweight ?? false);
  const [eachSide, setEachSide] = useState(entry?.each_side ?? false);
  const [usePercent1rm, setUsePercent1rm] = useState(entry?.use_percent_1rm ?? false);
  const [defaultTrackedMetrics, setDefaultTrackedMetrics] = useState<MetricKey[]>(entry?.default_tracked_metrics ?? []);
  const [defaultKeyMetrics, setDefaultKeyMetrics] = useState<MetricKey[]>(entry?.default_key_metrics ?? []);
  const [equipment, setEquipment] = useState<EquipmentType | null>(entry?.equipment ?? null);
  const [defaultDistanceUnit, setDefaultDistanceUnit] = useState<DistanceUnit>(entry?.default_distance_unit ?? "km");
  const [defaultPsQuality, setDefaultPsQuality] = useState<string>(entry?.default_ps_quality ?? "");
  const [defaultCompletionOnly, setDefaultCompletionOnly] = useState<boolean>(entry?.default_completion_only ?? false);
  const [defaultSprintKind, setDefaultSprintKind] = useState<string>(entry?.default_sprint_kind ?? "");
  const [defaultCountContacts, setDefaultCountContacts] = useState<boolean>(entry?.default_count_contacts ?? true);
  const [defaultPsMetrics, setDefaultPsMetrics] = useState<PSMetricKey[]>(() => {
    const stored = entry?.default_ps_metrics;
    if (Array.isArray(stored) && stored.length) return stored.filter((k): k is PSMetricKey => k in PS_METRIC_META);
    return migrateMeasurementType(entry?.default_measurement_type); // one-time carry-over from the old single picker
  });
  const togglePsMetric = (k: PSMetricKey) =>
    setDefaultPsMetrics((prev) => {
      const next = prev.includes(k) ? prev.filter((x) => x !== k) : [...prev, k];
      return PS_METRIC_ORDER.filter((x) => next.includes(x));
    });

  const handleEquipmentChange = (next: EquipmentType | null) => {
    setEquipment(next);
    // Picking a concrete equipment type auto-ticks every metric it
    // supports (e.g. Erg -> distance/pace/watts/cadence/HR/calories) so
    // the right boxes show up immediately rather than the coach having
    // to tick each one by hand - they can still untick individually.
    // Reverting to "None" leaves whatever was already ticked alone
    // (nothing to prune - None allows everything).
    if (next) {
      setDefaultTrackedMetrics(metricsForEquipment(next));
      setDefaultKeyMetrics(metricsForEquipment(next).slice(0, MAX_KEY_METRICS));
      const suggestedUnit = EQUIPMENT_DISTANCE_UNIT[next];
      if (suggestedUnit) setDefaultDistanceUnit(suggestedUnit);
    }
  };
  const strengthFields = types.includes("Strength") || types.includes("Power/Speed");
  const cardioFields = types.includes("Cardio") || types.includes("Hyrox");
  const psFields = types.includes("Power/Speed");

  const toggleType = (t: string) =>
    setTypes((prev) => (prev.includes(t) ? prev.filter((x) => x !== t) : [...prev, t]));

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    onSave({
      id: entry?.id,
      name: name.trim(),
      video_url: videoUrl.trim(),
      sets,
      reps,
      time,
      rest,
      target_load: targetLoad,
      tempo,
      notes,
      types,
      is_bodyweight: isBodyweight,
      each_side: eachSide,
      use_percent_1rm: isBodyweight ? false : usePercent1rm,
      default_tracked_metrics: cardioFields ? defaultTrackedMetrics : [],
      default_key_metrics: cardioFields ? defaultKeyMetrics : [],
      equipment: cardioFields ? equipment : null,
      default_distance_unit: cardioFields && defaultTrackedMetrics.includes("distance") ? defaultDistanceUnit : null,
      default_ps_quality: psFields && defaultPsQuality ? defaultPsQuality : null,
      default_completion_only: psFields ? defaultCompletionOnly : false,
      // Only sent once set or changed, so saving works before 0143 is run.
      ...(psFields && (defaultSprintKind || entry?.default_sprint_kind) ? { default_sprint_kind: (defaultSprintKind || null) as LibraryEntry["default_sprint_kind"] } : {}),
      default_ps_metrics: psFields && !defaultCompletionOnly ? defaultPsMetrics : [],
      default_count_contacts: psFields && defaultPsQuality === "plyometric" ? defaultCountContacts : true,
    } as Partial<LibraryEntry> & { name: string });
  };

  return (
    <form onSubmit={handleSubmit} style={inline ? { ...s.editorPane, ...s.editorInline } : s.editorPane}>
      <div style={s.headerRow}>
        <h2 style={s.editorTitle}>{title ?? (entry ? "Edit exercise" : "New exercise")}</h2>
        <button type="button" style={s.closeBtn} onClick={onClose}>
          ×
        </button>
      </div>
      <FieldRow label="Name">
        <input autoFocus value={name} onChange={(e) => setName(e.target.value)} style={s.input} />
      </FieldRow>
      <FieldRow label="Session types">
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          {SESSION_TYPES.map((t) => (
            <button
              key={t.value}
              type="button"
              onClick={() => toggleType(t.value)}
              style={{
                background: types.includes(t.value) ? "var(--accent-dim)" : "var(--ink)",
                border: `1px solid ${types.includes(t.value) ? "var(--accent)" : "var(--line)"}`,
                color: types.includes(t.value) ? "var(--accent)" : "var(--mute)",
                borderRadius: 6,
                padding: "5px 10px",
                fontSize: 12,
                fontWeight: 600,
                cursor: "pointer",
              }}
            >
              {t.label}
            </button>
          ))}
        </div>
        <div style={{ fontSize: 11, color: "var(--mute)", marginTop: 4 }}>
          Determines which fields below apply - e.g. Cardio/Hybrid hide the strength-only fields
        </div>
      </FieldRow>
      <FieldRow label="Video">
        <LibraryVideoField value={videoUrl} onChange={setVideoUrl} catalogueRef={entry?.catalogue_ref} title={name} inputStyle={s.input} />
      </FieldRow>
      <FieldRow label="Notes">
        <textarea value={notes} onChange={(e) => setNotes(e.target.value)} style={{ ...s.input, minHeight: 70 }} />
      </FieldRow>
      {strengthFields && (
        <>
          <div style={{ display: "flex", gap: 8 }}>
            <FieldRow label="Sets"><input value={sets} onChange={(e) => setSets(e.target.value)} style={s.input} /></FieldRow>
            <div style={{ flex: 1, marginBottom: 12 }}>
              {/* # = reps, ⏱ = time (e.g. 3 x 30-40s for a hold) - same switch as the session editor */}
              <RepsTimeField
                reps={reps}
                time={time}
                onChange={(patch) => {
                  if (patch.reps !== undefined) setReps(patch.reps);
                  if (patch.time !== undefined) setTime(patch.time);
                }}
                inputStyle={s.input}
                labelStyle={s.fieldLabel}
              />
            </div>
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            <FieldRow label="Rest"><input value={rest} onChange={(e) => setRest(e.target.value)} style={s.input} /></FieldRow>
            <FieldRow label="Tempo">
              <input
                value={tempo}
                onChange={(e) => setTempo(e.target.value.replace(/[^0-9-]/g, ""))}
                style={s.input}
              />
            </FieldRow>
          </div>
          <FieldRow label="Default load">
            <input value={targetLoad} onChange={(e) => setTargetLoad(e.target.value)} placeholder="e.g. 60kg" style={s.input} />
          </FieldRow>
          <FieldRow label="Defaults when added to a session">
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              <label style={s.checkRow}>
                <input
                  type="checkbox"
                  checked={isBodyweight}
                  onChange={(e) => setIsBodyweight(e.target.checked)}
                  style={{ accentColor: "var(--accent)" }}
                />
                <span style={{ color: isBodyweight ? "var(--accent)" : "var(--text)" }}>Bodyweight only</span>
              </label>
              <label style={s.checkRow}>
                <input
                  type="checkbox"
                  checked={eachSide}
                  onChange={(e) => setEachSide(e.target.checked)}
                  style={{ accentColor: "var(--accent)" }}
                />
                <span style={{ color: eachSide ? "var(--accent)" : "var(--text)" }}>Each side</span>
              </label>
              {!isBodyweight && (
                <label style={s.checkRow}>
                  <input
                    type="checkbox"
                    checked={usePercent1rm}
                    onChange={(e) => setUsePercent1rm(e.target.checked)}
                    style={{ accentColor: "var(--accent)" }}
                  />
                  <span style={{ color: usePercent1rm ? "var(--accent)" : "var(--text)" }}>Use %1RM</span>
                </label>
              )}
            </div>
            <div style={{ fontSize: 11, color: "var(--mute)", marginTop: 4 }}>
              Pre-ticked whenever this exercise is added from the library
            </div>
          </FieldRow>
        </>
      )}
      {psFields && (
        <>
          <FieldRow label="Movement type (Power/Speed)">
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              {PS_QUALITIES.map((q) => (
                <button
                  key={q.value || "general"}
                  type="button"
                  onClick={() => setDefaultPsQuality(q.value)}
                  style={{
                    background: defaultPsQuality === q.value ? "var(--accent-dim)" : "var(--ink)",
                    border: `1px solid ${defaultPsQuality === q.value ? "var(--accent)" : "var(--line)"}`,
                    color: defaultPsQuality === q.value ? "var(--accent)" : "var(--mute)",
                    borderRadius: 6, padding: "5px 10px", fontSize: 12, fontWeight: 600, cursor: "pointer",
                  }}
                >
                  {q.label}
                </button>
              ))}
            </div>
            <div style={{ fontSize: 11, color: "var(--mute)", marginTop: 4 }}>
              The quality set when this exercise is added to a Power/Speed session.
            </div>
          </FieldRow>
          {defaultPsQuality === "plyometric" && (
            <FieldRow label="Count contacts (Power/Speed)">
              <label style={s.checkRow}>
                <input
                  type="checkbox"
                  checked={defaultCountContacts}
                  onChange={(e) => setDefaultCountContacts(e.target.checked)}
                  style={{ accentColor: "var(--accent)" }}
                />
                <span style={{ color: defaultCountContacts ? "var(--accent)" : "var(--text)" }}>
                  Reps count toward a session's "Plyo contacts" total
                </span>
              </label>
              <div style={{ fontSize: 11, color: "var(--mute)", marginTop: 4 }}>
                On for a genuine landing movement (jump/hop/bound). Turn off for a plyometric exercise
                with no ground contact, e.g. a med ball throw, so its reps aren&apos;t counted as contacts.
              </div>
            </FieldRow>
          )}
          <FieldRow label="Sprint tracking (Power/Speed)">
            <select value={defaultSprintKind} onChange={(e) => setDefaultSprintKind(e.target.value)} style={s.sprintSelect}>
              <option value="">Off</option>
              <option value="unresisted">Unresisted sprint</option>
              <option value="resisted">Resisted sled sprint</option>
              <option value="lv_assessment">Sled load-velocity assessment</option>
            </select>
            <div style={{ fontSize: 11, color: "var(--mute)", marginTop: 4 }}>
              Athletes log it attempt by attempt with their sled load, PB and target; results feed their sprint profile.
            </div>
          </FieldRow>
          <FieldRow label="Completion only (Power/Speed)">
            <label style={s.checkRow}>
              <input
                type="checkbox"
                checked={defaultCompletionOnly}
                onChange={(e) => setDefaultCompletionOnly(e.target.checked)}
                style={{ accentColor: "var(--accent)" }}
              />
              <span style={{ color: defaultCompletionOnly ? "var(--accent)" : "var(--text)" }}>
                No metric to log — just a done tick per set
              </span>
            </label>
          </FieldRow>
          {!defaultCompletionOnly && (
            <FieldRow label="Metrics logged (Power/Speed)">
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                {PS_METRIC_ORDER.map((k) => {
                  const m = PS_METRIC_META[k];
                  const on = defaultPsMetrics.includes(k);
                  return (
                    <button
                      key={k}
                      type="button"
                      onClick={() => togglePsMetric(k)}
                      style={{
                        background: on ? "var(--accent-dim)" : "var(--ink)",
                        border: `1px solid ${on ? "var(--accent)" : "var(--line)"}`,
                        color: on ? "var(--accent)" : "var(--mute)",
                        borderRadius: 6, padding: "5px 10px", fontSize: 12, fontWeight: 600, cursor: "pointer",
                      }}
                    >
                      {m.label}{m.unit ? ` (${m.unit})` : ""}
                      <span style={{ fontSize: 9, opacity: 0.7, marginLeft: 4 }}>{m.scope === "set" ? "/set" : "/rep"}</span>
                    </button>
                  );
                })}
              </div>
              <div style={{ fontSize: 11, color: "var(--mute)", marginTop: 4 }}>
                Which boxes show when this exercise is added to a session. <b>Load</b> / <b>Reps</b> are one value per set;
                the rest one per rep. Leave empty for &ldquo;just tick done&rdquo;.
              </div>
            </FieldRow>
          )}
        </>
      )}
      {cardioFields && (
        <>
          <FieldRow label="Equipment">
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              <button
                type="button"
                onClick={() => handleEquipmentChange(null)}
                style={{
                  background: equipment === null ? "var(--accent-dim)" : "var(--ink)",
                  border: `1px solid ${equipment === null ? "var(--accent)" : "var(--line)"}`,
                  color: equipment === null ? "var(--accent)" : "var(--mute)",
                  borderRadius: 6, padding: "5px 10px", fontSize: 12, fontWeight: 600, cursor: "pointer",
                }}
              >
                None
              </button>
              {EQUIPMENT_ORDER.filter((eq) => eq !== "other").map((eq) => (
                <button
                  key={eq}
                  type="button"
                  onClick={() => handleEquipmentChange(eq)}
                  style={{
                    background: equipment === eq ? "var(--accent-dim)" : "var(--ink)",
                    border: `1px solid ${equipment === eq ? "var(--accent)" : "var(--line)"}`,
                    color: equipment === eq ? "var(--accent)" : "var(--mute)",
                    borderRadius: 6, padding: "5px 10px", fontSize: 12, fontWeight: 600, cursor: "pointer",
                  }}
                >
                  {EQUIPMENT_META[eq].label}
                </button>
              ))}
            </div>
            <div style={{ fontSize: 11, color: "var(--mute)", marginTop: 4 }}>
              Picking equipment auto-ticks the metrics it supports below - restricts what can be ticked to just those. Leave as "None" for no restriction.
            </div>
          </FieldRow>
          <FieldRow label="Key metrics (shown by default, up to 5)">
            <KeyMetricsPicker selected={defaultKeyMetrics} onChange={setDefaultKeyMetrics} available={metricsForEquipment(equipment ?? undefined)} />
            <div style={{ fontSize: 11, color: "var(--mute)", marginTop: 4 }}>
              These show as checkboxes straight away wherever this exercise is used — everything
              else sits behind a &quot;More&quot; toggle to keep the session builder uncluttered.
              Doesn&apos;t need to match what&apos;s pre-ticked below.
            </div>
          </FieldRow>
          <FieldRow label="Tracking metrics">
            <MetricToggles tracked={defaultTrackedMetrics} onChange={setDefaultTrackedMetrics} available={metricsForEquipment(equipment ?? undefined)} keyMetrics={defaultKeyMetrics} />
            <div style={{ fontSize: 11, color: "var(--mute)", marginTop: 4 }}>
              Pre-ticked whenever this exercise is added to a Hybrid/Cardio session — a
              coach can still adjust it for an individual exercise from there
            </div>
          </FieldRow>
          {defaultTrackedMetrics.includes("distance") && (
            <FieldRow label="Default distance unit">
              <DistanceUnitPills value={defaultDistanceUnit} onChange={setDefaultDistanceUnit} />
              <div style={{ fontSize: 11, color: "var(--mute)", marginTop: 4 }}>
                Starting unit for this exercise's distance box, e.g. Ergs default to metres, a Treadmill to km
              </div>
            </FieldRow>
          )}
        </>
      )}
      <button type="submit" style={s.primaryBtn}>
        Save
      </button>
    </form>
  );
}

function FieldRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div style={{ marginBottom: 12, flex: 1 }}>
      <div style={s.fieldLabel}>{label}</div>
      {children}
    </div>
  );
}

const s: Record<string, React.CSSProperties> = {
  editorPane: {
    width: 320,
    flexShrink: 0,
    background: "var(--panel)",
    border: "1px solid var(--line)",
    borderRadius: 12,
    padding: 16,
    height: "fit-content",
    // Equipment + Tracking metrics made this taller than a lot of
    // screens - without this the Save button ends up below the fold
    // with no way to reach it (the overlay that centers this pane
    // doesn't scroll on its own). Sticky header keeps the close button
    // reachable too while scrolled down.
    maxHeight: "min(85vh, 720px)",
    overflowY: "auto" as const,
  },
  editorInline: { width: "100%", maxHeight: "none", overflowY: "visible" as const, margin: "2px 0 8px" },
  headerRow: {
    display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16,
    position: "sticky" as const, top: -16, background: "var(--panel)", paddingTop: 16, marginTop: -16, zIndex: 1,
  },
  editorTitle: { fontFamily: "'Barlow Condensed', sans-serif", fontSize: 18, fontWeight: 700, margin: 0 },
  closeBtn: { background: "transparent", border: "none", color: "var(--mute)", fontSize: 18, cursor: "pointer" },
  input: {
    width: "100%",
    background: "var(--ink)",
    border: "1px solid var(--line)",
    color: "var(--text)",
    borderRadius: 8,
    padding: "9px 12px",
    fontSize: 14,
  },
  fieldLabel: { fontSize: 11, color: "var(--mute)", marginBottom: 4, fontWeight: 600 },
  checkRow: { display: "flex", alignItems: "center", gap: 8, fontSize: 13, cursor: "pointer" },
  sprintSelect: { background: "var(--ink)", border: "1px solid var(--line)", color: "var(--text)", borderRadius: 6, padding: "7px 8px", fontSize: 13 },
  primaryBtn: {
    background: "var(--accent)",
    color: "#0a1420",
    border: "none",
    borderRadius: 10,
    padding: "9px 14px",
    fontSize: 13,
    fontWeight: 700,
    cursor: "pointer",
  },
};
