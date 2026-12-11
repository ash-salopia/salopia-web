import { test } from "node:test";
import assert from "node:assert/strict";
import { reviewChanges, reviewTag, isHeld, normaliseReviewSettings, asReviewMode } from "@/lib/review";

test("review settings and modes default to off", () => {
  assert.deepEqual(normaliseReviewSettings(undefined), { sessions: false, programmes: false, templates: false });
  assert.deepEqual(normaliseReviewSettings({ sessions: true, templates: "yes" }), { sessions: true, programmes: false, templates: false });
  assert.equal(asReviewMode("before"), "before");
  assert.equal(asReviewMode("nonsense"), "off");
});

test("held and tags", () => {
  assert.equal(isHeld({ review_status: "pending", review_hold: true }), true);
  assert.equal(isHeld({ review_status: "changes", review_hold: true }), true);
  assert.equal(isHeld({ review_status: "approved", review_hold: true }), false);
  assert.equal(isHeld({ review_status: "pending", review_hold: false }), false);
  assert.deepEqual(reviewTag({ review_status: "pending", review_hold: true }), { text: "Held · in review", tone: "wait" });
  assert.deepEqual(reviewTag({ review_status: "changes" }), { text: "Sent back", tone: "back" });
  assert.equal(reviewTag({ review_status: "approved" }), null);
  assert.equal(reviewTag(null), null);
});

test("what a reviewer changed in a session", () => {
  const before = {
    item: { name: "Lower A", session_notes: "" },
    parts: [
      { name: "Back Squat", sets: 4, reps: "6", target_load: "80" },
      { name: "Leg Press", sets: 3, reps: "10" },
      { name: "Plank", sets: 3, time: "30s" },
    ],
  };
  const after = {
    item: { name: "Lower A", session_notes: null },
    parts: [
      { name: "Back Squat", sets: 5, reps: "5", target_load: "75" },
      { name: "Plank", sets: 3, time: "30s" },
      { name: "Nordic Curl", sets: 3, reps: "5" },
    ],
  };
  assert.deepEqual(reviewChanges("sessions", before, after), [
    "Back Squat: sets 4 → 5; reps 6 → 5; load 80 → 75",
    "Added Nordic Curl",
    "Removed Leg Press",
  ]);
  assert.deepEqual(reviewChanges("sessions", before, before), []);
  assert.deepEqual(reviewChanges("sessions", null, after), []);
});

test("what a reviewer changed in a programme", () => {
  const before = { item: { name: "Block 1", weeks: 4 }, parts: [{ name: "Day 1", exercises: [{ name: "Squat", sets: 3 }, { name: "Row", sets: 3 }] }] };
  const after = { item: { name: "Block 1", weeks: 6 }, parts: [{ name: "Day 1", exercises: [{ name: "Squat", sets: 4 }] }, { name: "Day 2", exercises: [] }] };
  assert.deepEqual(reviewChanges("programmes", before, after), [
    "Weeks 4 → 6",
    "Day 1 - Squat: sets 3 → 4",
    "Day 1: removed Row",
    "Added Day 2",
  ]);
});
