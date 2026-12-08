// Gym Screen (0149) slide loop.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildScreenSlides, mergeScreenSettings, countdownParts, screenName, noticesShowing,
  summariseSession, pickSessionToShow, sessionViewOn, type SessionExerciseRow,
  BOARDS_PER_LOOP, DEFAULT_SCREEN_SETTINGS, type ScreenData, type ScreenNotice,
} from "@/lib/gym-screen";
import { planAllows } from "@/lib/billing/features";

const notice = (o: Partial<ScreenNotice>): ScreenNotice => ({
  id: o.id ?? "n", kind: "notice", title: "T", body: "", icon: null, event_at: null,
  show_from: null, show_until: null, active: true, sort_order: 0, ...o,
});
const data = (o: Partial<ScreenData> = {}): ScreenData => ({
  orgName: "Club", branding: { displayName: "Club", logoUrl: null, primaryColor: "#1CCFF2", showCredit: true },
  settings: DEFAULT_SCREEN_SETTINGS, boards: [], pbs: [], challenge: null, competitions: [], announcements: [], notices: [], ...o,
});
const NOW = new Date("2026-12-06T12:00:00Z");

test("settings: defaults, clamps and unknown sections dropped", () => {
  const s = mergeScreenSettings({ secondsPerSlide: 2, pbDays: 500, sections: ["pbs", "bogus", "notices"], firstNamesOnly: false });
  assert.equal(s.secondsPerSlide, DEFAULT_SCREEN_SETTINGS.secondsPerSlide);
  assert.equal(s.pbDays, DEFAULT_SCREEN_SETTINGS.pbDays);
  assert.deepEqual(s.sections, ["pbs", "notices"]);
  assert.equal(s.firstNamesOnly, false);
  assert.equal(mergeScreenSettings(null).firstNamesOnly, true);
});

test("slides follow the coach's section order and skip empty sections", () => {
  const d = data({
    settings: { ...DEFAULT_SCREEN_SETTINGS, sections: ["notices", "pbs", "challenge"] },
    pbs: [{ name: "Jake", exercise: "Squat", value: "140kg × 3", date: "2026-12-05" }],
    notices: [notice({ id: "a", title: "Refuel" })],
  });
  assert.deepEqual(buildScreenSlides(d, NOW).map((s) => s.kind), ["notice", "pbs"]);
});

test("leaderboards rotate across loops so every board gets shown", () => {
  const boards = Array.from({ length: BOARDS_PER_LOOP + 3 }, (_, i) => ({ id: `b${i}`, title: `B${i}`, subtitle: "", columns: [] }));
  const d = data({ settings: { ...DEFAULT_SCREEN_SETTINGS, sections: ["leaderboards"] }, boards });
  const first = buildScreenSlides(d, NOW, 0).map((s) => s.key);
  const second = buildScreenSlides(d, NOW, 1).map((s) => s.key);
  assert.equal(first.length, BOARDS_PER_LOOP);
  assert.notDeepEqual(first, second);
  assert.ok(second.includes(`board:b${BOARDS_PER_LOOP}`));
});

test("notices respect their date window and the active switch", () => {
  const list = [
    notice({ id: "now" }),
    notice({ id: "future", show_from: "2026-12-10" }),
    notice({ id: "past", show_until: "2026-12-01" }),
    notice({ id: "off", active: false }),
  ];
  assert.deepEqual(noticesShowing(list, "2026-12-06").map((n) => n.id), ["now"]);
});

test("countdowns: past events drop off a day later; parts add up", () => {
  const d = data({
    settings: { ...DEFAULT_SCREEN_SETTINGS, sections: ["countdowns"] },
    notices: [
      notice({ id: "final", kind: "countdown", event_at: "2026-12-18T15:00:00Z" }),
      notice({ id: "old", kind: "countdown", event_at: "2026-12-01T15:00:00Z" }),
    ],
  });
  assert.deepEqual(buildScreenSlides(d, NOW).map((s) => s.key), ["countdown:final"]);
  const c = countdownParts("2026-12-18T15:00:00Z", NOW);
  assert.deepEqual([c.days, c.hours, c.minutes, c.done], [12, 3, 0, false]);
  assert.equal(countdownParts("2026-12-01T00:00:00Z", NOW).done, true);
});

test("PB wall pages at nine and never runs past three slides", () => {
  const pbs = Array.from({ length: 40 }, (_, i) => ({ name: `A${i}`, exercise: "Squat", value: "1kg", date: "2026-12-05" }));
  const slides = buildScreenSlides(data({ settings: { ...DEFAULT_SCREEN_SETTINGS, sections: ["pbs"] }, pbs }), NOW);
  assert.equal(slides.length, 3);
});

test("nothing to show gives one friendly empty slide", () => {
  assert.deepEqual(buildScreenSlides(data(), NOW).map((s) => s.kind), ["empty"]);
});

test("names: first name only unless the coach allows surnames and the athlete hasn't opted out", () => {
  assert.equal(screenName("Jake Morrison", true, false), "Jake");
  assert.equal(screenName("Jake Morrison", false, false), "Jake M");
  assert.equal(screenName("Jake Morrison", false, true), "Jake");
});

test("Gym Screen is Squad and up (beta keeps it)", () => {
  assert.equal(planAllows("coach", "gym_screen"), false);
  assert.equal(planAllows("squad", "gym_screen"), true);
  assert.equal(planAllows("trial", "gym_screen"), true);
});

// ── Session view ──────────────────────────────────────────────────────────────
const ex = (o: Partial<SessionExerciseRow>): SessionExerciseRow => ({
  name: "Squat", order: "A1", sort_order: 0, log: [], opted_out: false, use_percent_1rm: false, ...o,
});

test("Session view counts sets like the athlete app", () => {
  const r = summariseSession({ name: "Lower A", rpe: null }, [
    ex({ name: "Squat", order: "A1", sort_order: 0, log: [{ done: true }, { done: false, weight: "80" }, { done: false }] }),
    // %1RM pre-filled weight doesn't count until ticked
    ex({ name: "RDL", order: "B1", sort_order: 1, use_percent_1rm: true, log: [{ done: false, weight: "60" }, { done: false }] }),
    // skipped exercise left out
    ex({ name: "Lunge", order: "C1", sort_order: 2, opted_out: true, log: [{ done: false }] }),
  ]);
  assert.equal(r.doneSets, 2);
  assert.equal(r.totalSets, 5);
  assert.equal(r.pct, 40);
  assert.equal(r.status, "in_progress");
  assert.equal(r.current, "A1 Squat");
  assert.deepEqual(r.exercises.map((e) => e.label), ["A1 Squat", "B1 RDL"]);
});

test("Session view status: not started, finished, and set-less sessions by RPE", () => {
  assert.equal(summariseSession({ name: "", rpe: null }, [ex({ log: [{ done: false }] })]).status, "not_started");
  const done = summariseSession({ name: "", rpe: 7 }, [ex({ log: [{ done: true }] })]);
  assert.equal(done.status, "done");
  assert.equal(done.current, null);
  assert.equal(summariseSession({ name: "Run", rpe: 6 }, []).pct, 100);
  assert.equal(summariseSession({ name: "Run", rpe: null }, []).status, "not_started");
});

test("Session view shows the first unfinished session of the day", () => {
  const list = [{ id: "am", done: true }, { id: "pm", done: false }];
  assert.equal(pickSessionToShow(list, (x) => x.done)?.id, "pm");
  assert.equal(pickSessionToShow([{ id: "a", done: true }, { id: "b", done: true }], (x) => x.done)?.id, "b");
  assert.equal(pickSessionToShow([], () => true), null);
});

test("Session view switches itself off", () => {
  const now = new Date("2026-12-08T18:00:00Z");
  assert.equal(sessionViewOn(mergeScreenSettings({ sessionUntil: "2026-12-08T19:00:00Z" }), now), true);
  assert.equal(sessionViewOn(mergeScreenSettings({ sessionUntil: "2026-12-08T17:00:00Z" }), now), false);
  assert.equal(sessionViewOn(mergeScreenSettings({ sessionUntil: "nonsense" }), now), false);
  const d = mergeScreenSettings({});
  assert.equal(d.sessionWho, "live");
  assert.equal(d.sessionLiveGroup, null);
  assert.equal(mergeScreenSettings({ sessionWho: "screen", sessionLiveGroup: " U16 " }).sessionLiveGroup, "U16");
});
