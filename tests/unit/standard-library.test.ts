import { test } from "node:test";
import assert from "node:assert/strict";
import { STANDARD_LIBRARY } from "@/lib/standard-library";
import { standardLibraryRow } from "@/lib/standard-library-seed";
import { normalizeExerciseName } from "@/lib/exercise-name-match";
import { parseVideoRef } from "@/lib/exercise-video/refs";
import { METRIC_ORDER, EQUIPMENT_ORDER } from "@/lib/cardio-metrics";

const PS_METRICS = ["load", "reps", "box_height", "time", "distance", "distance_cm", "height", "velocity", "power", "rsi", "contact_time"];
const TYPES = ["Strength", "Power/Speed", "Cardio", "Hyrox"];

test("standard library: no two exercises share a name", () => {
  const seen = new Map<string, string>();
  for (const e of STANDARD_LIBRARY) {
    const k = normalizeExerciseName(e.name);
    assert.ok(!seen.has(k), `${e.name} duplicates ${seen.get(k)}`);
    seen.set(k, e.name);
  }
});

test("standard library: values are ones the app understands", () => {
  for (const e of STANDARD_LIBRARY) {
    assert.ok(e.types.length && e.types.every((t) => TYPES.includes(t)), e.name);
    const v = e.video_url ?? "";
    assert.ok(v === "" || v.startsWith("https://") || parseVideoRef(v), `${e.name} video ${v}`);
    if (e.catalogue_ref) assert.ok(parseVideoRef(e.catalogue_ref), e.name);
    for (const m of e.default_ps_metrics ?? []) assert.ok(PS_METRICS.includes(m), `${e.name} ${m}`);
    for (const m of e.default_tracked_metrics ?? []) assert.ok(METRIC_ORDER.includes(m), `${e.name} ${m}`);
    if (e.equipment) assert.ok(EQUIPMENT_ORDER.includes(e.equipment), e.name);
  }
});

test("standard library: Ash's review decisions are in", () => {
  const names = new Set(STANDARD_LIBRARY.map((e) => e.name));
  for (const gone of ["Straight Arm Pulldown", "Jump Shrug", "Triple Broad Jump", "Wall Ball", "Chest Supported Row", "TRX Row", "Tibialis Raise"]) assert.ok(!names.has(gone), gone);
  for (const n of ["Dumbbell Incline Row", "Suspension Row", "Kettlebell Tibialis Raise", "Standing Tibialis Raise", "Lateral Walk", "Spiderman & Rotation"]) assert.ok(names.has(n), n);
});

test("standard library row: shared-library videos only for organisations with it on", () => {
  const e = STANDARD_LIBRARY.find((x) => parseVideoRef(x.video_url))!;
  const on = standardLibraryRow(e, "org", true);
  const off = standardLibraryRow(e, "org", false);
  assert.equal(on.video_url, e.video_url);
  assert.equal(off.video_url, "");
  assert.equal(off.catalogue_ref, e.catalogue_ref);
  assert.equal(off.organisation_id, "org");
  assert.ok(!("section" in off));
  const own = STANDARD_LIBRARY.find((x) => x.video_url?.startsWith("https://"))!;
  assert.equal(standardLibraryRow(own, "org", false).video_url, own.video_url);
});
