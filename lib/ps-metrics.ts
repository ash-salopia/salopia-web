// Multi-metric logging for Power/Speed exercises.
//
// A coach toggles which metrics an exercise tracks
// (PSExercise.tracked_metrics). The coach card, the athlete view and the
// reports all render / read one value per tracked metric:
//   - "set" metrics (load, reps, box height) — one value for the whole set
//   - "rep" metrics (time, distance, height, …) — one value per rep
//
// Pure module (no "use client", no Supabase) so lib/report-calc.ts can
// import it. Values are stored as strings — an input box's raw text —
// same convention as SetLog / the cardio metric system.

export type PSQuality =
  | "acceleration" | "max_velocity" | "power" | "plyometric"
  | "cod" | "deceleration" | "";

// Legacy single-measurement selector (pre-0096). Kept for reading old
// session_exercises rows + old library entries.
export type MeasurementType =
  | "time_s" | "height_cm" | "distance_m" | "rsi" | "power_w" | "velocity_ms" | "none";

export type PSMetricKey =
  | "load" | "reps" | "box_height"
  | "time" | "distance" | "distance_cm" | "height" | "velocity" | "power" | "rsi" | "contact_time";

export interface PSMetricMeta {
  key: PSMetricKey;
  label: string;
  short: string;
  unit: string;
  placeholder: string;
  scope: "set" | "rep";
  lowerBetter: boolean;
}

export const PS_METRIC_ORDER: PSMetricKey[] = [
  "load", "reps", "box_height", "time", "distance", "distance_cm", "height", "velocity", "power", "rsi", "contact_time",
];

export const PS_METRIC_META: Record<PSMetricKey, PSMetricMeta> = {
  load:         { key: "load",         label: "Load",         short: "Load", unit: "kg",  placeholder: "40",   scope: "set", lowerBetter: false },
  reps:         { key: "reps",         label: "Reps",         short: "Reps", unit: "",    placeholder: "5",    scope: "set", lowerBetter: false },
  // Box/drop height for box jumps, depth jumps, drop jumps etc. - one
  // value per set (same box for every rep), so it's a set metric like
  // load. Logged as a condition of the set rather than a result, but
  // "higher" still reads as progression in history/reports.
  box_height:   { key: "box_height",   label: "Box height",   short: "Box",  unit: "cm",  placeholder: "30",   scope: "set", lowerBetter: false },
  time:         { key: "time",         label: "Time",         short: "Time", unit: "s",   placeholder: "4.20", scope: "rep", lowerBetter: true },
  // Two distance metrics, deliberately kept separate rather than one
  // metric with a switchable unit: different P/S exercises need
  // different scales (a 20m sprint vs. a 220cm broad jump), and a coach
  // tracking one shouldn't have to convert or fight the other's
  // decimal-place precision. "distance" = metres (sprints, flying
  // splits); "distance_cm" = centimetres (jumps, throws) (0104).
  // Label stays plain "Distance" (not "Distance (m)") - every render
  // site already appends "(unit)" itself, so baking it into the label
  // too produced a literal "Distance (m) (m)" (reported live). Same
  // reasoning for `short` - both stay the plain "Dist" every other
  // metric's short uses unadorned (no unit folded in, e.g. "Ht" not
  // "HtCm"); a first attempt at "DistCm" here read as "DistCm cm"
  // wherever short+unit are shown together (reported live) - the
  // appended `unit` (m vs cm) is what actually disambiguates the two
  // wherever it's shown alongside, in both the label and the short form.
  distance:     { key: "distance",     label: "Distance", short: "Dist", unit: "m",   placeholder: "20",   scope: "rep", lowerBetter: false },
  distance_cm:  { key: "distance_cm",  label: "Distance", short: "Dist", unit: "cm",  placeholder: "220",  scope: "rep", lowerBetter: false },
  height:       { key: "height",       label: "Height",       short: "Ht",   unit: "cm",  placeholder: "45",   scope: "rep", lowerBetter: false },
  velocity:     { key: "velocity",     label: "Velocity",     short: "Vel",  unit: "m/s", placeholder: "2.40", scope: "rep", lowerBetter: false },
  power:        { key: "power",        label: "Power",        short: "Pwr",  unit: "W",   placeholder: "800",  scope: "rep", lowerBetter: false },
  rsi:          { key: "rsi",          label: "RSI",          short: "RSI",  unit: "",    placeholder: "2.10", scope: "rep", lowerBetter: false },
  contact_time: { key: "contact_time", label: "Contact time", short: "GCT",  unit: "ms",  placeholder: "180",  scope: "rep", lowerBetter: true },
};

export const PS_SET_METRICS: PSMetricKey[] = PS_METRIC_ORDER.filter((k) => PS_METRIC_META[k].scope === "set");
export const PS_REP_METRICS: PSMetricKey[] = PS_METRIC_ORDER.filter((k) => PS_METRIC_META[k].scope === "rep");

export function isPSMetricKey(v: unknown): v is PSMetricKey {
  return typeof v === "string" && v in PS_METRIC_META;
}

// ── Log shape ────────────────────────────────────────────────────────────────

export interface PSSetLog {
  done: boolean;
  set_metrics: Partial<Record<PSMetricKey, string>>;   // load / reps / box_height
  rep_metrics: Partial<Record<PSMetricKey, string>>[]; // one entry per rep
  single_value: boolean;   // one rep_metrics entry applies to every rep
  rpe: string;
  pain: string;
  set_notes: string;
}

export interface PSExercise {
  id: string;
  name: string;
  order: string;
  quality: PSQuality;
  tracked_metrics: PSMetricKey[];
  completion_only: boolean;
  sets: number;
  reps: number;             // prescribed reps per set
  distance: string;         // prescribed distance e.g. "10m"
  rest: string;
  // Plyometric-only. Total contacts is auto-calculated as sets × reps
  // (PowerSpeedSummaryBar) - this field is an optional per-rep
  // multiplier for when one "rep" is actually several ground contacts
  // (e.g. a rapid multi-hop drill), toggled via "Additional contacts
  // per rep". null = not enabled = multiplier of 1 (0104 - previously
  // held the whole prescribed contacts total, typed in separately;
  // nothing ever populated it for a PDF-imported session, so the "Plyo
  // contacts" total silently always read "-").
  contacts: number | null;
  // Plyometric-only. Whether this exercise's reps count toward the
  // session's "Plyo contacts" total at all - default true (a jump/hop/
  // bound genuinely is ground contacts), unticked for a plyometric
  // movement with no landing impact (e.g. a Med Ball Rotational Throw)
  // so its reps don't inflate a total that's meant to track landing
  // load (0104).
  count_contacts: boolean;
  surface: string;
  notes: string;
  video_url: string; // 0108 — demo/technique clip, same field strength exercises already use
  // 0143 — logged as sprint attempts (sprint_attempts) instead of the
  // metric grid. undefined = column not loaded (migration not run).
  sprint_kind?: import("@/lib/sprint").SprintKind | null;
  log: PSSetLog[];
  sort_order: number;
}

/**
 * Whether a session_exercises row logs as Power/Speed: every exercise in a
 * power_speed session, or one flagged is_power_speed (0157) inside any
 * other session - e.g. a box jump paired with a squat in a Strength session.
 */
export function isPSRow(ex: { is_power_speed?: boolean | null } | null | undefined, sessionType: string | null | undefined): boolean {
  return sessionType === "power_speed" || !!ex?.is_power_speed;
}

// ── Quality defaults ─────────────────────────────────────────────────────────

export const QUALITY_META: Record<string, { label: string; color: string; icon: string; defaultMetrics: PSMetricKey[] }> = {
  acceleration:  { label: "Acceleration",  color: "#F59E0B", icon: "⚡", defaultMetrics: ["time"] },
  max_velocity:  { label: "Max Velocity",  color: "#EF4444", icon: "🏃", defaultMetrics: ["time"] },
  // Distinct from "plyometric" (0104) - Power is ballistic/concentric-
  // dominant explosive work (CMJ, broad jump, med ball throw, a loaded
  // jump squat), not the fast reactive stretch-shortening-cycle work
  // "plyometric" properly refers to (depth jumps, hurdle hops, repeated
  // pogo bounds - short ground-contact time, elastic energy return).
  // Not every jump is truly plyometric; this gives those a home that
  // isn't "General". No default metrics - what's actually logged varies
  // too much across Power exercises (height for a CMJ, distance for a
  // broad jump, load for a jump squat) to guess one sensibly.
  power:         { label: "Power",         color: "#EAB308", icon: "💥", defaultMetrics: [] },
  plyometric:    { label: "Plyometric",    color: "#8B5CF6", icon: "🦘", defaultMetrics: ["height", "contact_time"] },
  cod:           { label: "COD",           color: "#3B82F6", icon: "🔄", defaultMetrics: ["time"] },
  deceleration:  { label: "Deceleration",  color: "#10B981", icon: "🛑", defaultMetrics: ["time"] },
  "":            { label: "General",       color: "#6B7280", icon: "•",  defaultMetrics: [] },
};

// ── Migration helpers ────────────────────────────────────────────────────────

export function migrateMeasurementType(mt: string | null | undefined): PSMetricKey[] {
  switch (mt) {
    case "time_s": return ["time"];
    case "height_cm": return ["height"];
    case "distance_m": return ["distance"];
    case "rsi": return ["rsi"];
    case "power_w": return ["power"];
    case "velocity_ms": return ["velocity"];
    case "none": return [];
    default: return [];
  }
}

// Resolve an exercise's tracked metrics from whatever's on the DB row:
// the new ps_tracked_metrics column, else the legacy measurement in
// `tempo`, else the quality default.
export function resolveTrackedMetrics(
  psTracked: unknown,
  legacyTempo: string | null | undefined,
  quality: string | null | undefined,
): PSMetricKey[] {
  if (Array.isArray(psTracked)) {
    const clean = psTracked.filter(isPSMetricKey);
    if (clean.length || psTracked.length === 0) return clean;
  }
  const fromLegacy = migrateMeasurementType(legacyTempo);
  if (fromLegacy.length) return fromLegacy;
  return QUALITY_META[quality ?? ""]?.defaultMetrics ?? [];
}

export function emptyPSSetLog(reps: number): PSSetLog {
  const n = Math.max(1, reps);
  return {
    done: false,
    set_metrics: {},
    rep_metrics: Array.from({ length: n }, () => ({})),
    single_value: false,
    rpe: "",
    pain: "",
    set_notes: "",
  };
}

export function buildPSLog(sets: number, reps: number): PSSetLog[] {
  return Array.from({ length: Math.max(1, sets) }, () => emptyPSSetLog(reps));
}

// Read any historical log shape into the current PSSetLog[]:
//   - current shape  (rep_metrics present) — kept, resized to `reps`
//   - legacy shape   (rep_results: string[] + set.rsi/contact_time) — converted,
//     with each rep_results value landing under the exercise's first tracked
//     rep-metric (or `time` if none).
export function normalizePSLog(rawLog: unknown, reps: number, tracked: PSMetricKey[]): PSSetLog[] {
  const n = Math.max(1, reps);
  const repMetric = tracked.find((k) => PS_METRIC_META[k].scope === "rep") ?? "time";
  if (!Array.isArray(rawLog) || rawLog.length === 0) return buildPSLog(1, reps);

  return rawLog.map((raw): PSSetLog => {
    const s = (raw ?? {}) as Record<string, unknown>;
    if (Array.isArray(s.rep_metrics)) {
      const rm = (s.rep_metrics as Partial<Record<PSMetricKey, string>>[])
        .slice(0, n)
        .map((r) => ({ ...(r ?? {}) }));
      while (rm.length < n) rm.push({});
      return {
        done: !!s.done,
        set_metrics: { ...((s.set_metrics as Partial<Record<PSMetricKey, string>>) ?? {}) },
        rep_metrics: rm,
        single_value: !!s.single_value,
        rpe: String(s.rpe ?? ""),
        pain: String(s.pain ?? ""),
        set_notes: String(s.set_notes ?? ""),
      };
    }
    // Legacy: rep_results: string[]
    const results = Array.isArray(s.rep_results) ? (s.rep_results as unknown[]).map((v) => String(v ?? "")) : [];
    const rm: Partial<Record<PSMetricKey, string>>[] = Array.from({ length: n }, (_, i) => {
      const entry: Partial<Record<PSMetricKey, string>> = {};
      if (results[i]) entry[repMetric] = results[i];
      if (s.rsi && tracked.includes("rsi")) entry.rsi = String(s.rsi);
      return entry;
    });
    const setMetrics: Partial<Record<PSMetricKey, string>> = {};
    if (s.contact_time && tracked.includes("contact_time")) {
      // legacy contact_time was per-set — spread onto rep 1
      rm[0].contact_time = String(s.contact_time);
    }
    return {
      done: !!s.done,
      set_metrics: setMetrics,
      rep_metrics: rm,
      single_value: !!s.single_value,
      rpe: String(s.rpe ?? ""),
      pain: String(s.pain ?? ""),
      set_notes: String(s.set_notes ?? ""),
    };
  });
}

// The best logged value for one metric across a set's reps (or its
// set-level value). Applies the metric's better-direction.
export function bestPSValue(set: PSSetLog, key: PSMetricKey): number | null {
  const meta = PS_METRIC_META[key];
  const vals: number[] = [];
  if (meta.scope === "set") {
    const v = parseFloat(set.set_metrics[key] ?? "");
    if (isFinite(v)) vals.push(v);
  } else {
    for (const rep of set.rep_metrics) {
      const v = parseFloat(rep[key] ?? "");
      if (isFinite(v)) vals.push(v);
    }
  }
  if (!vals.length) return null;
  return meta.lowerBetter ? Math.min(...vals) : Math.max(...vals);
}
