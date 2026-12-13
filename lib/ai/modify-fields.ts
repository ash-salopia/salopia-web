// "Modify" AI (app/api/session-modify): the exercise fields it may change,
// and how each one becomes the actual column update. The model proposes
// { field, new_value } as plain strings; the server turns that into a
// checked `patch` here, so a made-up field name never reaches the database
// and a switch like %1RM sets every column it needs (and turns off the
// ones it can't be combined with), as the exercise card does.
import { normalisePause, normalisePrescription } from "@/lib/ai/session-parse-rules";

export const MODIFY_FIELDS = [
  "name", "order", "sets", "reps", "time", "target_load", "rest", "tempo", "notes",
  "each_side", "pause", "percent_1rm", "rir", "bodyweight", "bar_speed", "primer", "completion_only",
] as const;
export type ModifyField = (typeof MODIFY_FIELDS)[number];

export const MODIFY_FIELD_LABELS: Record<ModifyField, string> = {
  name: "Exercise", order: "Order", sets: "Sets", reps: "Reps", time: "Time", target_load: "Load", rest: "Rest", tempo: "Tempo", notes: "Notes",
  each_side: "Each side", pause: "Pause", percent_1rm: "%1RM", rir: "Target RIR", bodyweight: "Bodyweight only",
  bar_speed: "Bar speed", primer: "Primer", completion_only: "Completion only",
};

const yes = (v: string) => /^(true|yes|on|1|y)$/i.test(v.trim());
const list = (v: string) => v.split(/[/,;\s]+|-(?=\d)/).map((x) => x.trim()).filter(Boolean);

/** The column update for one proposed change, or null if the field isn't one Modify may change. */
export function modifyPatch(field: string, value: string, sets: number | null): Record<string, unknown> | null {
  const v = String(value ?? "").trim();
  switch (field as ModifyField) {
    case "name": case "order": case "reps": case "time": case "rest": case "tempo": case "notes":
      return { [field]: v };
    case "sets": {
      const n = parseInt(v, 10);
      return { sets: Number.isFinite(n) && n > 0 ? n : 3 };
    }
    case "target_load": {
      // A real load (kg, a band, bodyweight +kg) replaces %1RM / RIR - otherwise
      // the card keeps hiding the load box behind the old switch.
      const isLoad = /\d|band/i.test(v) && !/rpe|rir|%/i.test(v);
      return isLoad ? { target_load: v, use_percent_1rm: false, set_percents: [], use_rir: false, set_rir: [] } : { target_load: v };
    }
    case "each_side":
      return { each_side: yes(v) };
    case "pause": {
      const p = normalisePause(/^(false|off|no|none)$/i.test(v) ? "" : v);
      return { track_pause: p !== "", target_pause: p === "yes" ? "" : p };
    }
    case "percent_1rm": {
      const p = normalisePrescription({ set_percents: list(v.replace(/%/g, "")) }, sets);
      return p.use_percent_1rm
        ? { use_percent_1rm: true, set_percents: p.set_percents, use_rir: false, set_rir: [], is_bodyweight: false, completion_only: false, target_load: "" }
        : { use_percent_1rm: false, set_percents: [] };
    }
    case "rir": {
      const p = normalisePrescription({ set_rir: list(v.replace(/rir/gi, "")) }, sets);
      return p.use_rir
        ? { use_rir: true, set_rir: p.set_rir, use_percent_1rm: false, set_percents: [], is_bodyweight: false, completion_only: false, target_load: "" }
        : { use_rir: false, set_rir: [] };
    }
    case "bodyweight":
      return yes(v) ? { is_bodyweight: true, use_percent_1rm: false, set_percents: [], use_rir: false, set_rir: [], completion_only: false } : { is_bodyweight: false };
    case "bar_speed": {
      if (/^(false|off|no|none)$/i.test(v) || v === "") return { track_velocity: false, target_velocity: "" };
      const n = v.replace(/[^\d.]/g, "");
      return { track_velocity: true, target_velocity: n && Number(n) > 0 && Number(n) < 5 ? n : "" };
    }
    case "primer":
      return { is_primer: yes(v) };
    case "completion_only":
      return yes(v) ? { completion_only: true, is_bodyweight: false, use_percent_1rm: false, set_percents: [], use_rir: false, set_rir: [], track_velocity: false } : { completion_only: false };
    default:
      return null;
  }
}

/** How an exercise's current settings are shown to the model (same words as the fields above). */
export function modifyContext(e: Record<string, any>) {
  const join = (l: unknown) => (Array.isArray(l) ? l.join("/") : "");
  return {
    id: e.id, name: e.name, order: e.order, sets: e.sets, reps: e.reps, time: e.time || undefined,
    target_load: e.target_load, rest: e.rest, tempo: e.tempo,
    ...(e.each_side ? { each_side: true } : {}),
    ...(e.track_pause ? { pause: e.target_pause || "yes" } : {}),
    ...(e.use_percent_1rm ? { percent_1rm: join(e.set_percents) || "on" } : {}),
    ...(e.use_rir ? { rir: join(e.set_rir) || "on" } : {}),
    ...(e.is_bodyweight ? { bodyweight: true } : {}),
    ...(e.track_velocity ? { bar_speed: e.target_velocity || "on" } : {}),
    ...(e.is_primer ? { primer: true } : {}),
    ...(e.completion_only ? { completion_only: true } : {}),
  };
}
