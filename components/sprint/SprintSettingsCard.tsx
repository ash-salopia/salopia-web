"use client";

import { useState } from "react";
import { DEFAULT_SPRINT_SETTINGS, REDUCTION_LABEL, fmtDist, fromUnit, type DistanceUnit, type SprintSettings, type SprintZone } from "@/lib/sprint";

// Settings -> Resisted sprints (0143). Edits the page's settings state;
// the page's own Save writes it. Only the account owner can change these -
// they are the club's operational guidelines, not per-coach preferences.

export default function SprintSettingsCard({ value, onChange, canEdit, hideSaveNote }: { value: SprintSettings; onChange: (v: SprintSettings) => void; canEdit: boolean; hideSaveNote?: boolean }) {
  const set = (patch: Partial<SprintSettings>) => onChange({ ...value, ...patch });
  const setZone = (i: number, patch: Partial<SprintZone>) => set({ zones: value.zones.map((z, j) => (j === i ? { ...z, ...patch } : z)) });
  const num = (v: string) => (v.trim() === "" ? NaN : Number(v));
  const [newDist, setNewDist] = useState("");
  const u = value.distance_unit;
  const maxInUnit = u === "yd" ? 109 : 100;

  const changeUnit = (next: DistanceUnit) => {
    if (next === u) return;
    if (!confirm(`Switch sprint distances to ${next === "yd" ? "yards" : "metres"}? The distance list resets to 5, 10 and 20 ${next === "yd" ? "yards" : "metres"} - edit it afterwards. Sprints already recorded keep their distances.`)) return;
    set({ distance_unit: next, distances: [5, 10, 20].map((d) => fromUnit(d, next)), distance_m: fromUnit(10, next) });
  };
  const addDist = () => {
    const v = num(newDist);
    if (!(v > 0) || v > maxInUnit) return;
    const m = fromUnit(v, u);
    if (!value.distances.some((d) => Math.abs(d - m) < 0.01)) set({ distances: [...value.distances, m].sort((a, b) => a - b).slice(0, 8) });
    setNewDist("");
  };
  const removeDist = (m: number) => {
    if (value.distances.length <= 1 || Math.abs(m - value.distance_m) < 0.01) return;
    set({ distances: value.distances.filter((d) => d !== m) });
  };

  return (
    <div style={s.wrap}>
      <div style={s.desc}>
        {REDUCTION_LABEL} zones and sled defaults used by the Sprint Station, athletes&apos; sprint profiles and the athlete app.
        These are your club&apos;s operational guidelines{canEdit ? "" : " - only the account owner can change them"}.
      </div>

      <div style={s.label}>Sprint distances</div>
      <div style={s.distBlock}>
        <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
          <span style={s.desc}>Units</span>
          {(["m", "yd"] as DistanceUnit[]).map((x) => (
            <button key={x} disabled={!canEdit} style={{ ...s.seg, ...(u === x ? s.segOn : {}) }} onClick={() => changeUnit(x)}>{x === "m" ? "Metres" : "Yards"}</button>
          ))}
        </div>
        <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
          <span style={s.desc}>Distances to choose from</span>
          {value.distances.map((d) => {
            const isMain = Math.abs(d - value.distance_m) < 0.01;
            return (
              <span key={d} style={{ ...s.chip, ...(isMain ? s.chipMain : {}) }}>
                {fmtDist(d, u)}{isMain ? " · main" : ""}
                {canEdit && !isMain && value.distances.length > 1 && <button style={s.chipX} onClick={() => removeDist(d)} aria-label={`Remove ${fmtDist(d, u)}`}>✕</button>}
              </span>
            );
          })}
          {canEdit && value.distances.length < 8 && (
            <>
              <input style={{ ...s.input, width: 80 }} inputMode="decimal" placeholder={u === "yd" ? "e.g. 40" : "e.g. 30"} value={newDist}
                onChange={(e) => setNewDist(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") addDist(); }} />
              <button style={s.btn} onClick={addDist}>+ Add {u === "yd" ? "yards" : "metres"}</button>
            </>
          )}
        </div>
        <Field label="Main distance (prescriptions, PBs, reports)">
          <select style={{ ...s.input, maxWidth: 200 }} disabled={!canEdit} value={String(value.distance_m)} onChange={(e) => set({ distance_m: Number(e.target.value) })}>
            {value.distances.map((d) => <option key={d} value={String(d)}>{fmtDist(d, u)}</option>)}
          </select>
        </Field>
        <div style={s.desc}>
          Coaches tick which of these they&apos;re timing on each sprint (e.g. 5, 10 and 20 with three sets of gates). Up to 8 distances, {maxInUnit}{u} max.
          {u === "yd" ? " Velocity is still shown in m/s." : ""}
        </div>
      </div>

      <div style={s.grid}>
        <Field label="Default sled (kg)">
          <input style={s.input} disabled={!canEdit} inputMode="decimal" value={String(value.empty_sled_kg)} onChange={(e) => set({ empty_sled_kg: num(e.target.value) || 0 })} />
        </Field>
        <Field label="Baseline counts for (days)">
          <input style={s.input} disabled={!canEdit} inputMode="numeric" value={String(value.baseline_days)} onChange={(e) => set({ baseline_days: Math.max(1, num(e.target.value) || 1) })} />
        </Field>
        <Field label="Adult target zone (%)">
          <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
            <input style={s.input} disabled={!canEdit} inputMode="decimal" value={String(value.default_zone_min)} onChange={(e) => set({ default_zone_min: num(e.target.value) || 0 })} />
            <span style={s.desc}>to</span>
            <input style={s.input} disabled={!canEdit} inputMode="decimal" value={String(value.default_zone_max)} onChange={(e) => set({ default_zone_max: num(e.target.value) || 0 })} />
          </div>
        </Field>
      </div>
      <div style={s.grid}>
        <Field label="Youth target zone (%)">
          <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
            <input style={s.input} disabled={!canEdit} inputMode="decimal" value={String(value.youth_zone_min)} onChange={(e) => set({ youth_zone_min: num(e.target.value) || 0 })} />
            <span style={s.desc}>to</span>
            <input style={s.input} disabled={!canEdit} inputMode="decimal" value={String(value.youth_zone_max)} onChange={(e) => set({ youth_zone_max: num(e.target.value) || 0 })} />
          </div>
        </Field>
        <Field label="Youth caution above (%)">
          <input style={s.input} disabled={!canEdit} inputMode="decimal" value={String(value.youth_caution_pct)} onChange={(e) => set({ youth_caution_pct: num(e.target.value) || 0 })} />
        </Field>
        <Field label="If age unknown, use">
          <select style={s.input} disabled={!canEdit} value={value.default_guideline} onChange={(e) => set({ default_guideline: e.target.value === "adult" ? "adult" : "youth" })}>
            <option value="youth">Youth guidelines</option>
            <option value="adult">Adult guidelines</option>
          </select>
        </Field>
      </div>
      <div style={s.desc}>
        Velocity reduction already scales the load to each athlete (a smaller or slower athlete reaches the same % at fewer kg). Youth guidelines add a lighter default target and flag sprints above the caution level. Under-18s (from date of birth) use youth guidelines; coaches can switch any athlete on their prescription.
      </div>
      <Field label="Suggested test loads - total sled mass (kg), comma separated">
        <input
          style={s.input}
          disabled={!canEdit}
          defaultValue={value.test_loads.join(", ")}
          onBlur={(e) => set({ test_loads: e.target.value.split(/[,\s]+/).map(Number).filter((n) => isFinite(n) && n > 0).sort((a, b) => a - b) })}
        />
      </Field>
      <div style={s.label}>Velocity reduction zones</div>
      {value.zones.map((z, i) => {
        const from = i === 0 ? 0 : value.zones[i - 1].upToPct;
        return (
          <div key={i} style={s.zoneRow}>
            <input type="color" disabled={!canEdit} value={z.color} onChange={(e) => setZone(i, { color: e.target.value })} style={s.color} />
            <span style={s.range}>{i === 0 ? "0" : `over ${from ?? "?"}`} -</span>
            {z.upToPct == null ? (
              <span style={s.range}>and above</span>
            ) : (
              <input style={{ ...s.input, width: 70 }} disabled={!canEdit} inputMode="decimal" value={String(z.upToPct)} onChange={(e) => setZone(i, { upToPct: num(e.target.value) })} />
            )}
            <span style={s.range}>%</span>
            <input style={{ ...s.input, flex: "1 1 160px" }} disabled={!canEdit} value={z.label} onChange={(e) => setZone(i, { label: e.target.value })} />
            {canEdit && value.zones.length > 2 && (
              <button style={s.del} onClick={() => {
                const zones = value.zones.filter((_, j) => j !== i);
                zones[zones.length - 1] = { ...zones[zones.length - 1], upToPct: null };
                set({ zones });
              }} aria-label="Remove zone">✕</button>
            )}
          </div>
        );
      })}
      {canEdit && (
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button style={s.btn} onClick={() => {
            const zones = [...value.zones];
            const last = zones[zones.length - 1];
            const prevTop = zones.length > 1 ? zones[zones.length - 2].upToPct ?? 0 : 0;
            zones[zones.length - 1] = { ...last, upToPct: prevTop + 10 };
            zones.push({ upToPct: null, label: "New zone", color: "#6B7280" });
            set({ zones });
          }}>+ Add zone</button>
          <button style={s.btn} onClick={() => onChange(DEFAULT_SPRINT_SETTINGS)}>Reset to defaults</button>
        </div>
      )}
      {!hideSaveNote && <div style={s.desc}>Remember to press Save at the bottom of the page.</div>}
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label style={{ display: "flex", flexDirection: "column", gap: 4, minWidth: 0 }}>
      <span style={s.label}>{label}</span>
      {children}
    </label>
  );
}

const s: Record<string, React.CSSProperties> = {
  wrap: { display: "flex", flexDirection: "column", gap: 10 },
  desc: { fontSize: 12, color: "var(--mute)", lineHeight: 1.45 },
  grid: { display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(170px, 1fr))", gap: 10 },
  label: { fontSize: 11, fontWeight: 700, color: "var(--mute)", textTransform: "uppercase", letterSpacing: "0.05em" },
  input: { background: "var(--ink)", border: "1px solid var(--line)", color: "var(--text)", borderRadius: 6, padding: "7px 8px", fontSize: 13, minWidth: 0, width: "100%" },
  zoneRow: { display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" },
  color: { width: 30, height: 30, border: "none", background: "none", padding: 0 },
  range: { fontSize: 12, color: "var(--mute)" },
  del: { background: "none", border: "none", color: "var(--mute)", cursor: "pointer", fontSize: 14 },
  distBlock: { display: "flex", flexDirection: "column", gap: 8, background: "var(--ink)", border: "1px solid var(--line)", borderRadius: 8, padding: "10px 12px" },
  seg: { background: "var(--panel)", border: "1px solid var(--line)", color: "var(--mute)", borderRadius: 999, padding: "6px 12px", fontSize: 12, fontWeight: 700, cursor: "pointer" },
  segOn: { borderColor: "var(--accent)", color: "var(--accent)" },
  chip: { display: "inline-flex", alignItems: "center", gap: 4, background: "var(--panel)", border: "1px solid var(--line)", borderRadius: 999, padding: "4px 10px", fontSize: 12, fontWeight: 700, color: "var(--text)" },
  chipMain: { borderColor: "var(--accent)", color: "var(--accent)" },
  chipX: { background: "none", border: "none", color: "var(--mute)", cursor: "pointer", fontSize: 11, padding: "0 0 0 2px" },
  btn: { background: "var(--ink)", border: "1px solid var(--line)", color: "var(--text)", borderRadius: 8, padding: "7px 12px", fontSize: 12, fontWeight: 600, cursor: "pointer" },
};
