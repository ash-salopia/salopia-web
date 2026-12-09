// Gym Screen (0149) slide loop.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildScreenSlides, mergeScreenSettings, countdownParts, screenName, noticesShowing,
  summariseSession, pickSessionToShow, sessionState, mergeDisplayConfig, boardsForPick, isKeyCompound, strengthBoardId, tvBoardMetricAllowed, hiddenAsMinor, type SessionExerciseRow,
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

test("Live Group view: on from a set logged until 15 minutes after the last", () => {
  const now = new Date("2026-12-09T10:00:00Z");
  const st = mergeScreenSettings({});
  const at = (minsAgo: number) => new Date(now.getTime() - minsAgo * 60e3).toISOString();
  assert.equal(sessionState(st, [{ id: "a", lastLoggedAt: null }], now).status, "off");
  const running = sessionState(st, [{ id: "a", lastLoggedAt: at(3) }, { id: "b", lastLoggedAt: null }], now);
  assert.equal(running.status, "running");
  assert.equal(running.showAuto, true);
  assert.deepEqual(running.recentIds, ["a"]);
  assert.equal(sessionState(st, [{ id: "a", lastLoggedAt: at(16) }], now).showAuto, false);
});

test("Live Group view: Show now, and Hide this session (a later session still shows)", () => {
  const now = new Date("2026-12-09T10:00:00Z");
  const at = (minsAgo: number) => new Date(now.getTime() - minsAgo * 60e3).toISOString();
  const shown = sessionState(mergeScreenSettings({ sessionUntil: at(-10) }), [], now);
  assert.equal(shown.status, "shown");
  assert.equal(shown.showAuto, true);
  const hide = mergeScreenSettings({ sessionHide: { date: "2026-12-09", ids: ["am"] } });
  const hidden = sessionState(hide, [{ id: "am", lastLoggedAt: at(2) }], now);
  assert.equal(hidden.status, "hidden");
  assert.equal(hidden.showAuto, false);
  assert.equal(hidden.showCoach, true); // coaches still see it
  assert.equal(sessionState(hide, [{ id: "am", lastLoggedAt: at(2) }, { id: "pm", lastLoggedAt: at(1) }], now).showAuto, true);
  // yesterday's hide doesn't count today
  assert.equal(sessionState(mergeScreenSettings({ sessionHide: { date: "2026-12-08", ids: ["am"] } }), [{ id: "am", lastLoggedAt: at(2) }], now).showAuto, true);
});

test("TV leaderboards: defaults are key compound lifts in kg plus every test", () => {
  assert.equal(isKeyCompound("Barbell Back Squat"), true);
  assert.equal(isKeyCompound("Trap Bar Deadlift"), true);
  assert.equal(isKeyCompound("Romanian Deadlift"), false);
  assert.equal(isKeyCompound("Dumbbell Bench Press"), false);
  assert.equal(isKeyCompound("Bulgarian Split Squat"), false);
  const lifts = ["Barbell Back Squat", "Bicep Curl", "Bench Press"];
  const d = boardsForPick({ squad: null, boards: null }, lifts, ["m1", "m2"]);
  assert.deepEqual(d.lifts.map((l) => l.name), ["Barbell Back Squat", "Bench Press"]);
  assert.deepEqual(d.metricIds, ["m1", "m2"]);
  const picked = boardsForPick({ squad: "U16", boards: [strengthBoardId("Bench Press", "relative"), "testing:m2"] }, lifts, ["m1", "m2"]);
  assert.deepEqual(picked.lifts, [{ name: "Bench Press", absolute: false, relative: true }]);
  assert.deepEqual(picked.metricIds, ["m2"]);
  const cfg = mergeDisplayConfig({ sections: ["leaderboards"], leaderboards: [{ squad: " U16 ", boards: null }] });
  assert.deepEqual(cfg.leaderboards, [{ squad: "U16", boards: null }]);
  assert.deepEqual(mergeDisplayConfig({}).leaderboards, [{ squad: null, boards: null }]);
});

test("TV leaderboards: estimated 1RM from either PB lane", async () => {
  const { e1rmOfPB } = await import("@/lib/leaderboards");
  assert.equal(e1rmOfPB({ pb_type: "e1rm", e1rm_kg: 112.5, weight_kg: 100, reps: 4 }), 112.5);
  assert.equal(e1rmOfPB({ pb_type: "weight", weight_kg: 100, reps: 5 }), 116.7);
  assert.equal(e1rmOfPB({ pb_type: "weight", weight_kg: 60, reps: 20 }), null); // too many reps to estimate
  assert.equal(e1rmOfPB({ pb_type: "weight", weight_kg: null, reps: 5 }), null);
});

test("TV leaderboards: movement screens and ratios stay off", () => {
  assert.equal(tvBoardMetricAllowed({ name: "Countermovement Jump", screening_only: false, is_bilateral: false }), true);
  assert.equal(tvBoardMetricAllowed({ name: "FMS Deep Squat", screening_only: false, is_bilateral: false }), false);
  assert.equal(tvBoardMetricAllowed({ name: "FMS Shoulder Clearing Test", screening_only: true, is_bilateral: false }), false);
  assert.equal(tvBoardMetricAllowed({ name: "DSI (CMJ/IMTP)", screening_only: false, is_bilateral: false }), false);
  assert.equal(tvBoardMetricAllowed({ name: "Side Plank", screening_only: false, is_bilateral: true }), true);
  assert.equal(tvBoardMetricAllowed({ name: "505 Change of Direction", screening_only: false, is_bilateral: true }), false);
});

test("TV under-18 setting: new TVs hide them, older TVs keep showing them", () => {
  assert.equal(hiddenAsMinor("2009-12-10", "2026-12-09"), true);  // 16, turns 17 tomorrow
  assert.equal(hiddenAsMinor("2008-12-09", "2026-12-09"), false); // 18 today
  assert.equal(hiddenAsMinor(null, "2026-12-09"), true);          // no date of birth - might be a child
  assert.equal(mergeDisplayConfig({}).hideMinors, false);
  assert.equal(mergeDisplayConfig({ hideMinors: true }).hideMinors, true);
});
