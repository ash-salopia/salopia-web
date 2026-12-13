import { test } from "node:test";
import assert from "node:assert/strict";
import { normalisePrescription, normalisePause, normaliseOrder } from "@/lib/ai/session-parse-rules";
import { safeNext } from "@/lib/safe-next";

test("voice/notes parse: %1RM and RIR become one value per set", () => {
  const p = normalisePrescription({ use_percent_1rm: true, set_percents: ["80"] }, 4);
  assert.equal(p.use_percent_1rm, true);
  assert.deepEqual(p.set_percents, ["80", "80", "80", "80"]);
  assert.deepEqual(normalisePrescription({ set_percents: ["70", "75%", 80] }, 3).set_percents, ["70", "75", "80"]);
  const r = normalisePrescription({ use_rir: true, set_rir: [2] }, 3);
  assert.equal(r.use_rir, true);
  assert.deepEqual(r.set_rir, ["2", "2", "2"]);
});

test("voice/notes parse: only one of %1RM / RIR / bodyweight / completion", () => {
  const both = normalisePrescription({ set_percents: ["75"], set_rir: ["2"] }, 3);
  assert.equal(both.use_percent_1rm, true);
  assert.equal(both.use_rir, false);
  assert.deepEqual(both.set_rir, []);
  const bw = normalisePrescription({ is_bodyweight: true, set_percents: ["75"] }, 3);
  assert.equal(bw.is_bodyweight, true);
  assert.equal(bw.use_percent_1rm, false);
  const done = normalisePrescription({ completion_only: true, is_bodyweight: true, track_velocity: true }, 2);
  assert.deepEqual([done.completion_only, done.is_bodyweight, done.track_velocity], [true, false, false]);
  // "use" with no values isn't usable - stays off
  assert.equal(normalisePrescription({ use_percent_1rm: true, set_percents: [] }, 3).use_percent_1rm, false);
});

test("voice/notes parse: bar speed, primer and junk", () => {
  assert.deepEqual(
    [normalisePrescription({ target_velocity: "0.8 m/s" }, 3).track_velocity, normalisePrescription({ target_velocity: "0.8 m/s" }, 3).target_velocity],
    [true, "0.8"]
  );
  assert.equal(normalisePrescription({ track_velocity: true, target_velocity: "fast" }, 3).target_velocity, "");
  assert.equal(normalisePrescription({ is_primer: true }, 2).is_primer, true);
  assert.deepEqual(normalisePrescription({ set_percents: ["abc", "-5", "999"] }, 3).set_percents, []);
  const none = normalisePrescription({}, null);
  assert.deepEqual(Object.values(none).filter((v) => v === true), []);
});

test("voice/notes parse: pause and order labels", () => {
  assert.equal(normalisePause("3s"), "3");
  assert.equal(normalisePause(true), "yes");
  assert.equal(normalisePause("paused"), "yes");
  assert.equal(normalisePause(""), "");
  assert.equal(normaliseOrder("a1"), "1A");
  assert.equal(normaliseOrder("1b)"), "1B");
});

test("sign-in links only go to pages on this site", () => {
  assert.equal(safeNext("/athletes"), "/athletes");
  assert.equal(safeNext(null), "/");
  for (const bad of ["//evil.com", "@evil.com", "/\\evil.com", "https://evil.com", "evil.com"]) assert.equal(safeNext(bad), "/");
});
