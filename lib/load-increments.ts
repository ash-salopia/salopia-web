// How far apart the weights are in a gym - used by the quick-pick load
// buttons (lib/quick-loads.ts) to offer the next weight down / up that
// actually exists. One gym's dumbbells go up in 2kg, another's in 2.5kg;
// one has 1.25kg change plates, another only 2.5kg.
//
// The coach sets the default for the organisation (Settings -> Gym
// weights, stored in org settings `load_increments`); an athlete who
// trains somewhere else can set their own gym in the athlete app
// (athletes.load_increments, 0133). Theirs wins, then the coach's, then
// DEFAULT_INCREMENTS.

export type DumbbellSteps = "1" | "2" | "2.5" | "1-2" | "1-2.5";

export interface LoadIncrements {
  dumbbell: DumbbellSteps; // "1-2" = 1kg up to 10kg, then 2kg
  kettlebell: number; // kg between bells
  plate: number; // smallest plate - a barbell goes up by two of them
  machine: number; // pin-stack / cable steps
}

export const DEFAULT_INCREMENTS: LoadIncrements = { dumbbell: "1-2", kettlebell: 4, plate: 1.25, machine: 2.5 };

export const DUMBBELL_OPTIONS: { value: DumbbellSteps; label: string }[] = [
  { value: "1-2", label: "1kg up to 10kg, then 2kg" },
  { value: "1-2.5", label: "1kg up to 10kg, then 2.5kg" },
  { value: "1", label: "Every 1kg" },
  { value: "2", label: "Every 2kg" },
  { value: "2.5", label: "Every 2.5kg" },
];
export const KETTLEBELL_OPTIONS = [2, 4].map((v) => ({ value: v, label: `Every ${v}kg` }));
export const PLATE_OPTIONS = [0.5, 1, 1.25, 2.5].map((v) => ({ value: v, label: `${v}kg plates (bar +${v * 2}kg)` }));
export const MACHINE_OPTIONS = [1, 2.5, 5].map((v) => ({ value: v, label: `Every ${v}kg` }));

export function resolveIncrements(
  athlete: Partial<LoadIncrements> | null | undefined,
  org: Partial<LoadIncrements> | null | undefined
): LoadIncrements {
  return { ...DEFAULT_INCREMENTS, ...clean(org), ...clean(athlete) };
}

// Drops unset / invalid fields so a partial object never blanks a default.
function clean(v: Partial<LoadIncrements> | null | undefined): Partial<LoadIncrements> {
  if (!v || typeof v !== "object") return {};
  const out: Partial<LoadIncrements> = {};
  if (DUMBBELL_OPTIONS.some((o) => o.value === v.dumbbell)) out.dumbbell = v.dumbbell;
  for (const k of ["kettlebell", "plate", "machine"] as const) {
    const n = Number(v[k]);
    if (Number.isFinite(n) && n > 0) out[k] = n;
  }
  return out;
}

export type Kit = "dumbbell" | "kettlebell" | "barbell" | "machine" | "other";

/** What an exercise is loaded with, from its name. */
export function kitFor(name: string): Kit {
  const n = name.toLowerCase();
  if (/kettlebell|\bkb\b/.test(n)) return "kettlebell";
  if (/dumbbell|\bdb\b|goblet/.test(n)) return "dumbbell";
  if (/machine|cable|pulldown|pull-down|leg press|leg extension|leg curl|pec deck|smith|seated row|lat pull/.test(n)) return "machine";
  if (/barbell|\bbb\b|trap bar|hex bar|squat|deadlift|bench press|overhead press|military press|clean|snatch|jerk|hip thrust|good morning|rdl|romanian/.test(n)) return "barbell";
  return "other";
}

/**
 * The real weights either side of `kg` for this exercise in this gym:
 * [one lighter, `kg` snapped to a weight that exists, one heavier].
 * Snapping matters - a %1RM target of 10.4kg on dumbbells that go
 * 1kg to 10kg then 2.5kg must offer 9 / 10 / 12.5, never 9.4 / 10.4 / 11.4
 * or 10.5. Unknown kit ("other") isn't snapped - we don't know its steps.
 */
export function neighbourLoads(name: string, kg: number, inc: LoadIncrements = DEFAULT_INCREMENTS): [number, number, number] {
  const r = (n: number) => Math.round(n * 100) / 100;
  const kit = kitFor(name);
  if (kit === "dumbbell") {
    const ladder = dumbbellLadder(inc.dumbbell);
    let idx = 0;
    for (let i = 1; i < ladder.length; i++) if (Math.abs(ladder[i] - kg) < Math.abs(ladder[idx] - kg)) idx = i;
    return [ladder[idx - 1] ?? 0, ladder[idx], ladder[idx + 1] ?? r(ladder[idx] + (ladder[idx] - (ladder[idx - 1] ?? 0)))];
  }
  if (kit === "other") {
    const step = kg < 12 ? 1 : inc.plate * 2;
    return [r(kg - step), r(kg), r(kg + step)];
  }
  const step = kit === "kettlebell" ? inc.kettlebell : kit === "barbell" ? inc.plate * 2 : inc.machine;
  const snapped = r(Math.max(step, Math.round(kg / step) * step));
  return [r(snapped - step), snapped, r(snapped + step)];
}

/** Every dumbbell weight that exists with these steps, lightest first. */
export function dumbbellLadder(steps: DumbbellSteps): number[] {
  const [light, heavy] = steps.includes("-") ? steps.split("-").map(Number) : [Number(steps), Number(steps)];
  const out: number[] = [];
  if (light === heavy) {
    for (let w = light; w <= 120; w = Math.round((w + light) * 100) / 100) out.push(w);
    return out;
  }
  for (let w = light; w <= 10; w += light) out.push(w);
  for (let w = 10 + heavy; w <= 120; w = Math.round((w + heavy) * 100) / 100) out.push(w);
  return out;
}
