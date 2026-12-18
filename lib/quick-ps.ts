// Quick-pick buttons for Power/Speed set-up boxes - the same idea as the
// kg quick picks (lib/quick-loads.ts), for box height, load and reps.
// Tap a Box height box after doing 30cm drop jumps last time and it
// offers 15 / 30 / 45.
//
// Only set-up values the athlete chooses get picks. Measured results
// (time, jump height, distance, RSI, contact time, power, velocity) never
// do: a likely-looking button invites tapping it instead of reading the
// stopwatch or force plate, which would quietly corrupt PBs, testing and
// trends.
//
// The middle button is the best guess for this set: what was logged on
// this set or an earlier set today, else the coach's prescribed reps (reps
// only), else what was logged on this set last time. Either side is the
// next real step: the gym's box heights, its weight steps (kitFor in
// lib/load-increments.ts), one rep.

import { DEFAULT_INCREMENTS, neighbourLoads, type LoadIncrements } from "@/lib/load-increments";
import type { PSMetricKey, PSSetLog } from "@/lib/ps-metrics";

export type PSPickKey = "load" | "box_height" | "reps";
export const PS_PICK_KEYS: PSPickKey[] = ["load", "box_height", "reps"];
export const isPSPickKey = (k: PSMetricKey): k is PSPickKey => (PS_PICK_KEYS as PSMetricKey[]).includes(k);

export type PSLastValues = Partial<Record<PSPickKey, number[]>>;

/** Sleds and prowlers are loaded with bumper plates - 5kg steps. */
const SLED_STEP = 5;
const isSled = (name: string) => /sled|prowler/i.test(name);

const num = (v: unknown): number | null => {
  const n = parseFloat(String(v ?? "").replace(/[^0-9.]/g, ""));
  return Number.isFinite(n) && n > 0 ? n : null;
};
const r2 = (n: number) => Math.round(n * 100) / 100;

/** Per set, the box height / load / reps logged on done sets of one exercise. */
export function psSetValues(log: unknown): PSLastValues {
  const out: PSLastValues = {};
  if (!Array.isArray(log)) return out;
  for (const key of PS_PICK_KEYS) {
    const vals = (log as Partial<PSSetLog>[])
      .filter((st) => st && st.done && st.set_metrics)
      .map((st) => num(st.set_metrics?.[key]))
      .filter((n): n is number => n != null);
    if (vals.length) out[key] = vals;
  }
  return out;
}

/**
 * The most recent earlier value per exercise (by name) and per key, from
 * an athlete's sessions - box height can come from last week's session
 * even if the last one only logged reps.
 */
export function lastPSValuesByExercise(
  sessions: { id: string; date: string; exercises?: { name: string; log?: unknown }[] }[],
  current: { id: string; date: string }
): Map<string, PSLastValues> {
  const out = new Map<string, PSLastValues>();
  const earlier = sessions
    .filter((s) => s.id !== current.id && s.date <= current.date)
    .sort((a, b) => (a.date < b.date ? 1 : -1));
  for (const s of earlier) {
    for (const ex of s.exercises ?? []) {
      const name = (ex.name ?? "").trim().toLowerCase();
      if (!name) continue;
      const vals = psSetValues(ex.log);
      const have = out.get(name) ?? {};
      for (const key of PS_PICK_KEYS) if (!have[key] && vals[key]) have[key] = vals[key];
      if (Object.keys(have).length) out.set(name, have);
    }
  }
  return out;
}

/** [one lower, the value, one higher] for a set-up box. */
export function psNeighbours(key: PSPickKey, name: string, v: number, inc: LoadIncrements = DEFAULT_INCREMENTS): number[] {
  let picks: number[];
  if (key === "reps") {
    const n = Math.round(v);
    picks = [n - 1, n, n + 1];
  } else if (key === "box_height" || isSled(name)) {
    const step = key === "box_height" ? inc.box || DEFAULT_INCREMENTS.box : SLED_STEP;
    // The used value stays in the middle; either side is the next box /
    // plate step, so 40cm on 15cm boxes offers 30 / 40 / 45.
    const lower = Math.ceil(v / step - 1e-9) * step - step;
    const higher = Math.floor(v / step + 1e-9) * step + step;
    picks = [r2(lower), r2(v), r2(higher)];
  } else {
    picks = neighbourLoads(name, v, inc, true);
  }
  return picks.filter((n, i, a) => n > 0 && a.indexOf(n) === i);
}

export function guessPSValues(
  key: PSPickKey,
  ex: { name: string; reps?: unknown },
  log: PSSetLog[],
  setIndex: number,
  lastTime?: PSLastValues,
  inc: LoadIncrements = DEFAULT_INCREMENTS
): number[] {
  const at = (i: number) => num(log[i]?.set_metrics?.[key]);
  const logged = at(setIndex) ?? at(setIndex - 1) ?? log.map((_, i) => at(i)).find((n) => n != null) ?? null;
  const prescribed = key === "reps" ? num(ex.reps) : null;
  const last = lastTime?.[key];
  const base = logged ?? prescribed ?? (last?.length ? last[Math.min(setIndex, last.length - 1)] : null);
  if (!base) return [];
  return psNeighbours(key, ex.name, base, inc);
}
