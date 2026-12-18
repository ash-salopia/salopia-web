import { test } from "node:test";
import assert from "node:assert/strict";
import { guessPSValues, lastPSValuesByExercise, psNeighbours, isPSPickKey } from "@/lib/quick-ps";
import { DEFAULT_INCREMENTS, resolveIncrements } from "@/lib/load-increments";
import type { PSSetLog } from "@/lib/ps-metrics";

const set = (m: Record<string, string>, done = true): PSSetLog => ({ done, set_metrics: m, rep_metrics: [], single_value: false, rpe: "", pain: "", set_notes: "" });
const empty = (n: number) => Array.from({ length: n }, () => set({}, false));

test("box height: last time's box in the middle, the gym's boxes either side", () => {
  assert.deepEqual(guessPSValues("box_height", { name: "Drop Jump" }, empty(3), 0, { box_height: [30, 30, 30] }), [15, 30, 45]);
  // an odd height stays as it was used; neighbours snap to the box steps
  assert.deepEqual(psNeighbours("box_height", "Box Jump", 40, DEFAULT_INCREMENTS), [30, 40, 45]);
  assert.deepEqual(psNeighbours("box_height", "Box Jump", 30, { ...DEFAULT_INCREMENTS, box: 10 }), [20, 30, 40]);
  // never a 0cm box
  assert.deepEqual(psNeighbours("box_height", "Box Jump", 15, DEFAULT_INCREMENTS), [15, 30]);
});

test("today beats last time; the set before carries forward", () => {
  const log = [set({ box_height: "45" }), set({}, false), set({}, false)];
  assert.deepEqual(guessPSValues("box_height", { name: "Drop Jump" }, log, 1, { box_height: [30] }), [30, 45, 60]);
});

test("reps: the prescription, one either side", () => {
  assert.deepEqual(guessPSValues("reps", { name: "Box Jump", reps: "5" }, empty(3), 0), [4, 5, 6]);
  assert.deepEqual(guessPSValues("reps", { name: "Box Jump", reps: "1" }, empty(3), 0), [1, 2]);
});

test("load: gym weight steps, sleds in 5kg plates", () => {
  assert.deepEqual(guessPSValues("load", { name: "Sled Push" }, empty(2), 0, { load: [40] }), [35, 40, 45]);
  assert.deepEqual(guessPSValues("load", { name: "Trap Bar Jump" }, empty(2), 0, { load: [40] }), [37.5, 40, 42.5]);
  assert.deepEqual(guessPSValues("load", { name: "Med Ball Slam" }, empty(2), 0, { load: [4] }), [3, 4, 5]);
});

test("nothing to go on - no picks", () => {
  assert.deepEqual(guessPSValues("box_height", { name: "Drop Jump" }, empty(3), 0), []);
});

test("measured results never get picks", () => {
  for (const k of ["time", "height", "distance", "distance_cm", "rsi", "contact_time", "power", "velocity"] as const) assert.equal(isPSPickKey(k), false);
  for (const k of ["load", "box_height", "reps"] as const) assert.equal(isPSPickKey(k), true);
});

test("last values per key come from the latest session that logged them", () => {
  const sessions = [
    { id: "a", date: "2026-12-01", exercises: [{ name: "Drop Jump", log: [set({ box_height: "30", reps: "5" })] }] },
    { id: "b", date: "2026-12-08", exercises: [{ name: "Drop Jump", log: [set({ reps: "6" }), set({ box_height: "99" }, false)] }] },
    { id: "c", date: "2026-12-15", exercises: [{ name: "Drop Jump", log: [set({ box_height: "60" })] }] },
  ];
  const m = lastPSValuesByExercise(sessions, { id: "c", date: "2026-12-15" }).get("drop jump");
  assert.deepEqual(m, { reps: [6], box_height: [30] }); // not-done 99 ignored, today's session excluded
});

test("box step setting survives resolveIncrements; bad values fall back", () => {
  assert.equal(resolveIncrements(null, null).box, 15);
  assert.equal(resolveIncrements({ box: 10 } as any, null).box, 10);
  assert.equal(resolveIncrements({ box: -3 } as any, { box: 5 } as any).box, 5);
});
