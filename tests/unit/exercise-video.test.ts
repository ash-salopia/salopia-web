import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanVideoTitle, nameScore, suggestMatches } from "@/lib/exercise-video/match";
import { parseVideoRef, makeVideoRef, isDirectVideoFile, athleteTokenFromPath, publicCodeFromPath, describeVideo } from "@/lib/exercise-video/refs";

test("video refs: shared-library ids, uploads and links", () => {
  assert.deepEqual(parseVideoRef("musclewiki:123"), { provider: "musclewiki", id: "123" });
  assert.equal(parseVideoRef(" musclewiki:123 ")?.id, "123");
  assert.equal(parseVideoRef("https://youtu.be/abc"), null);
  assert.equal(parseVideoRef("musclewiki:"), null);
  assert.equal(parseVideoRef("musclewiki:1/../x"), null);
  assert.equal(makeVideoRef("musclewiki", 42), "musclewiki:42");
  assert.equal(isDirectVideoFile("https://x.supabase.co/storage/v1/object/public/exercise-videos/o/a.mov"), true);
  assert.equal(isDirectVideoFile("https://cdn.example.com/clean.MP4?x=1"), true);
  assert.equal(isDirectVideoFile("https://youtu.be/abc"), false);
  assert.equal(athleteTokenFromPath("/a/tok123/session/9"), "tok123");
  assert.equal(athleteTokenFromPath("/athletes/1"), null);
  assert.equal(publicCodeFromPath("/g/ABC"), "ABC");
  assert.equal(describeVideo("musclewiki:5"), "MuscleWiki demo video");
});

test("cleanVideoTitle strips numbering, channel names and filler words", () => {
  assert.equal(cleanVideoTitle("03 - How to: Power Clean (Demo) | Ash Coaching"), "Power Clean");
  assert.equal(cleanVideoTitle("A-Skip technique.mp4"), "A-Skip");
  assert.equal(cleanVideoTitle("hang_snatch_slow_motion.mov"), "hang snatch");
  assert.equal(cleanVideoTitle("Barbell Back Squat [HD] #legs"), "Barbell Back Squat");
  assert.equal(cleanVideoTitle("Push Press"), "Push Press");
});

test("nameScore: same exercise = 1, similar names below 1", () => {
  assert.equal(nameScore("DB RDL", "Dumbbell Romanian Deadlift"), 1);
  assert.equal(nameScore("Power Cleans", "power clean"), 1);
  const hang = nameScore("Hang Power Clean", "Power Clean");
  assert.ok(hang >= 0.6 && hang < 1, String(hang));
  assert.ok(nameScore("Bench Press", "Power Clean") < 0.6);
});

test("suggestMatches: sure match first, never a different exercise as sure", () => {
  const lib = [{ name: "Power Clean" }, { name: "Hang Power Clean" }, { name: "Back Squat" }, { name: "A Skip" }];
  const m = suggestMatches("01 Power Clean - coaching cues | VIS", lib);
  assert.equal(m[0].entry.name, "Power Clean");
  assert.equal(m[0].score, 1);
  assert.ok(m.slice(1).every((x) => x.score < 1));
  assert.equal(suggestMatches("A-Skips.mp4", lib)[0].entry.name, "A Skip");
  assert.deepEqual(suggestMatches("Nordic Curl", lib), []);
});

import { platformFromUA } from "@/lib/exercise-video/platform";

test("platformFromUA groups devices for calls-per-play", () => {
  assert.equal(platformFromUA("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1"), "ios");
  assert.equal(platformFromUA("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1"), "ios");
  assert.equal(platformFromUA("Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36"), "android");
  assert.equal(platformFromUA("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36"), "chrome-desktop");
  assert.equal(platformFromUA("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15"), "safari-desktop");
  assert.equal(platformFromUA("Mozilla/5.0 (Windows NT 10.0) Chrome/131.0 Safari/537.36 Edg/131.0"), "edge");
  assert.equal(platformFromUA(null), "other");
});
