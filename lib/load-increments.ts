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
  box: number; // cm between plyo box heights (box / drop / depth jumps)
}

export const DEFAULT_INCREMENTS: LoadIncrements = { dumbbell: "1-2", kettlebell: 4, plate: 1.25, machine: 2.5, box: 15 };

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
export const BOX_OPTIONS = [5, 10, 15].map((v) => ({ value: v, label: `Every ${v}cm (${v}, ${v * 2}, ${v * 3}cm…)` }));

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
  for (const k of ["kettlebell", "plate", "machine", "box"] as const) {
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
  // Usually done with dumbbells even when the name doesn't say so
  // ("Lat Raise", "Hammer Curl") - a cable / machine / barbell version
  // was already caught above.
  if (/\blat(eral)?s? raise|front raise|rear delt|\bfl(y|ye|ies)\b|\bcurls?\b|arnold|renegade|farmer|suitcase|\bshrugs?\b|skull ?crusher|kickback|pullover|\bw raise|\by raise|\bt raise/.test(n)) return "dumbbell";
  return "other";
}

/**
 * The real weights either side of `kg` for this exercise in this gym:
 * [one lighter, the middle, one heavier].
 *
 * `exact` (a weight someone actually lifted or the coach typed): the middle
 * is `kg` itself - it exists, they used it - and either side is the next
 * real weight down / up. So 7.5kg on 1kg-step dumbbells offers 7 / 7.5 / 8,
 * never 6 / 7 / 8.
 * Not exact (a worked-out %1RM / RIR target): the middle is snapped to a
 * weight that exists - 10.4kg on dumbbells that go 1kg to 10kg then 2.5kg
 * offers 9 / 10 / 12.5, never 9.4 / 10.4 / 11.4.
 * Unknown kit ("other") isn't snapped - we don't know its steps.
 */
export function neighbourLoads(name: string, kg: number, inc: LoadIncrements = DEFAULT_INCREMENTS, exact = false): [number, number, number] {
  const r = (n: number) => Math.round(n * 100) / 100;
  const kit = kitFor(name);
  if (kit === "other") {
    const step = kg < 12 ? 1 : inc.plate * 2;
    return [r(kg - step), r(kg), r(kg + step)];
  }
  // Every weight that exists for this kit, lightest first.
  let grid: number[];
  if (kit === "dumbbell") grid = dumbbellLadder(inc.dumbbell);
  else {
    const step = kit === "kettlebell" ? inc.kettlebell : kit === "barbell" ? inc.plate * 2 : inc.machine;
    grid = [];
    for (let w = step, i = 1; w <= Math.max(kg * 1.5, step * 3) + step; i++, w = r(step * i)) grid.push(w);
  }
  if (exact) {
    const lighter = [...grid].reverse().find((w) => w < kg - 0.001) ?? 0;
    const heavier = grid.find((w) => w > kg + 0.001) ?? r(kg + (grid[grid.length - 1] - (grid[grid.length - 2] ?? 0)));
    return [lighter, r(kg), heavier];
  }
  let idx = 0;
  for (let i = 1; i < grid.length; i++) if (Math.abs(grid[i] - kg) < Math.abs(grid[idx] - kg)) idx = i;
  return [grid[idx - 1] ?? 0, grid[idx], grid[idx + 1] ?? r(grid[idx] + (grid[idx] - (grid[idx - 1] ?? 0)))];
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
