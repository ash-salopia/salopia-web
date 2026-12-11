import { test } from "node:test";
import assert from "node:assert/strict";
import { parseAiVerdict, isHiddenPost, needsLook } from "@/lib/forum-moderation";

test("reads the AI check's answer", () => {
  assert.deepEqual(parseAiVerdict('{"action":"flag","reason":"Recommends another app"}'), { action: "flag", reason: "Recommends another app" });
  assert.deepEqual(parseAiVerdict('Sure:\n{"action": "hide", "reason": "  Abusive   language "}'), { action: "hide", reason: "Abusive language" });
  assert.deepEqual(parseAiVerdict('{"action":"ok"}'), { action: "ok", reason: "" });
  assert.deepEqual(parseAiVerdict('{"action":"flag"}'), { action: "flag", reason: "Needs a look" });
  assert.equal(parseAiVerdict('{"action":"delete"}'), null);
  assert.equal(parseAiVerdict("not json"), null);
  assert.equal(parseAiVerdict("{broken"), null);
  assert.equal(parseAiVerdict(`{"action":"flag","reason":"${"x".repeat(300)}"}`)?.reason.length, 120);
});

test("hidden and needs-a-look states", () => {
  assert.equal(isHiddenPost({ mod_state: "hidden" }), true);
  assert.equal(isHiddenPost({ mod_state: "flagged" }), false);
  assert.equal(isHiddenPost(null), false);
  assert.equal(needsLook({ mod_state: "flagged" }), true);
  assert.equal(needsLook({ mod_state: "hidden" }), true);
  assert.equal(needsLook({ mod_state: "cleared" }), false);
  assert.equal(needsLook({}), false);
});
