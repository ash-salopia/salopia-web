// Voice / notes session-builder eval: feeds the real parse prompts a set of
// coach-style inputs (abbreviations, bands, pauses, %1RM, RIR, supersets,
// voice mishearings) and checks the fields that come back. Calls the AI,
// so it costs a few pence a run - not part of `npm test`.
//
//   npx tsx scripts/tests/parse-eval.ts            (all cases, voice prompt)
//   npx tsx scripts/tests/parse-eval.ts notes      (the notes/PDF prompt)
//   npx tsx scripts/tests/parse-eval.ts voice band (only cases matching "band")
//   npx tsx scripts/tests/parse-eval.ts modify     (the Modify AI on a sample session)
//
// Uses the starter library as the coach's library. Needs ANTHROPIC_API_KEY
// in .env.local.
import { config } from "dotenv";
config({ path: ".env.local", quiet: true });
import { callClaude, AI_MODEL } from "../../lib/ai/claude";
import { buildSystem as voiceSystem } from "../../lib/ai/voice-parse-prompt";
import { buildSystem as notesSystem } from "../../lib/ai/notes-parse-prompt";
import { normalisePause, normalisePrescription, normaliseOrder, positiveInt } from "../../lib/ai/session-parse-rules";
import { STANDARD_LIBRARY } from "../../lib/standard-library";
import { SYSTEM as modifySystem } from "../../lib/ai/modify-prompt";
import { modifyContext, modifyPatch } from "../../lib/ai/modify-fields";

type Ex = Record<string, any>;
type Check = [string, (xs: Ex[]) => boolean];

const lc = (v: unknown) => String(v ?? "").toLowerCase();
const first = (xs: Ex[]) => xs[0] ?? {};
const has = (xs: Ex[], word: string) => xs.find((x) => lc(x.name).includes(word.toLowerCase())) ?? {};
const eq = (a: unknown[] | undefined, b: unknown[]) => JSON.stringify(a ?? []) === JSON.stringify(b);

const CASES: { input: string; checks: Check[] }[] = [
  { input: "3x8 SL RDL EL @ 20kg", checks: [
    ["each side", (x) => first(x).each_side === true], ["3 sets", (x) => first(x).sets === 3], ["reps 8", (x) => first(x).reps === "8"], ["20kg", (x) => lc(first(x).target_load) === "20kg"],
  ] },
  { input: "Bulgarian split squat 3 x 10", checks: [["unilateral → each side", (x) => first(x).each_side === true], ["library name", (x) => first(x).name === "Bulgarian Split Squat"]] },
  { input: "Copenhagen plank 3x20s ES", checks: [["each side", (x) => first(x).each_side === true], ["time 20s", (x) => first(x).time === "20s"], ["no reps", (x) => !first(x).reps]] },
  { input: "Side plank 3 x 30s EA", checks: [["each side", (x) => first(x).each_side === true], ["time 30s", (x) => first(x).time === "30s"]] },
  { input: "Paused back squat 4x3 at 80% with 2 sec pauses", checks: [
    ["pause 2", (x) => first(x).pause === "2"], ["%1RM on", (x) => first(x).use_percent_1rm === true], ["80 x4", (x) => eq(first(x).set_percents, ["80", "80", "80", "80"])], ["no kg load", (x) => !first(x).target_load],
  ] },
  { input: "Bench press with pauses 3x5", checks: [["pause yes", (x) => first(x).pause === "yes"]] },
  { input: "band assisted pull ups 3x6 red band", checks: [["assisted name", (x) => /assist/i.test(first(x).name)], ["Red band load", (x) => first(x).target_load === "Red band"]] },
  { input: "Band pull aparts 2x15 green", checks: [["band in name", (x) => /band/i.test(first(x).name)], ["Green band load", (x) => first(x).target_load === "Green band"]] },
  { input: "Banded back squats 5x2 @ 100kg with red bands", checks: [
    ["kg load kept", (x) => lc(first(x).target_load) === "100kg"], ["band in notes", (x) => /band/i.test(first(x).notes)], ["not a band exercise name", (x) => !/band/i.test(first(x).name)],
  ] },
  { input: "Trap bar DL 5x3 @ 70/75/80/85/90%", checks: [["%1RM on", (x) => first(x).use_percent_1rm === true], ["per-set %", (x) => eq(first(x).set_percents, ["70", "75", "80", "85", "90"])], ["trap bar", (x) => /trap|hex/i.test(first(x).name)]] },
  { input: "DB bench 3x10 @ 2 RIR", checks: [["RIR on", (x) => first(x).use_rir === true], ["2 x3", (x) => eq(first(x).set_rir, ["2", "2", "2"])], ["dumbbell", (x) => /dumbbell|db/i.test(first(x).name)]] },
  { input: "Nordics 3x5 BW", checks: [["bodyweight", (x) => first(x).is_bodyweight === true], ["Nordic", (x) => /nordic/i.test(first(x).name)]] },
  { input: "Back squat 5x3 VBT at 0.8 m/s", checks: [["bar speed on", (x) => first(x).track_velocity === true], ["0.8", (x) => first(x).target_velocity === "0.8"]] },
  { input: "Primer: CMJ 2x3", checks: [["primer", (x) => first(x).is_primer === true], ["countermovement", (x) => /counter|cmj/i.test(first(x).name)]] },
  { input: "90/90 hip mobility flow - tick when done", checks: [["completion only", (x) => first(x).completion_only === true]] },
  { input: "A1 FS 4x5 @ 90kg r2', A2 CU 4x6 BW", checks: [
    ["2 exercises", (x) => x.length === 2], ["1A/1B", (x) => x[0]?.order === "1A" && x[1]?.order === "1B"], ["front squat", (x) => /front squat/i.test(x[0]?.name)], ["rest 2min", (x) => x[0]?.rest === "2min"],
    ["chin-up", (x) => /chin/i.test(x[1]?.name)], ["chin-up bodyweight", (x) => x[1]?.is_bodyweight === true],
  ] },
  { input: "SS: DB row 3x10 EA + push ups 3x12", checks: [["1A/1B", (x) => x[0]?.order === "1A" && x[1]?.order === "1B"], ["row each side", (x) => has(x, "row").each_side === true], ["push-up not each side", (x) => (has(x, "push").each_side ?? false) === false]] },
  { input: "hip trust 3 by 10 at 100 kilos rest 90", checks: [["Hip Thrust", (x) => /hip thrust/i.test(first(x).name)], ["100kg", (x) => lc(first(x).target_load) === "100kg"], ["rest 90s", (x) => first(x).rest === "90s"]] },
  { input: "RDL 3x8 31X1", checks: [["tempo 3-1-X-1", (x) => first(x).tempo === "3-1-X-1"]] },
  { input: "Step ups 3x8 each leg with 2s hold at top", checks: [["each side", (x) => first(x).each_side === true], ["pause 2", (x) => first(x).pause === "2"]] },
  { input: "mini band lateral walks 3x10 each way red band, clamshells 2x15", checks: [
    ["no band load on walks", (x) => !/band/i.test(first(x).target_load ?? "")], ["walk named", (x) => /walk/i.test(first(x).name)],
    ["no band load on clams", (x) => !/band/i.test(x[1]?.target_load ?? "")],
  ] },
  { input: "Pallof press 3x10/side green band", checks: [["each side", (x) => first(x).each_side === true], ["Green band", (x) => first(x).target_load === "Green band"]] },
  { input: "Weighted pull ups 4x5 +10kg", checks: [["+10kg", (x) => lc(first(x).target_load) === "+10kg"], ["not bodyweight-only", (x) => first(x).is_bodyweight !== true]] },
  { input: "Back squat 5,5,3,3,1", checks: [["5 sets", (x) => first(x).sets === 5], ["reps 5/5/3/3/1", (x) => first(x).reps === "5/5/3/3/1"]] },
  { input: "contrast: 1a back squat 4x3 @ 85%, 1b box jumps 4x3 off a 60cm box, 2a RDL 3x6 @ 100kg, 2b sled sprints 3x20m", checks: [
    ["stays strength", (x) => first(x)._type === "strength"], ["4 exercises", (x) => x.length === 4],
    ["squat is a lift", (x) => !has(x, "squat").ps && has(x, "squat").use_percent_1rm === true],
    ["box jump P/S", (x) => has(x, "box").ps === true], ["box height tracked", (x) => (has(x, "box").ps_tracked_metrics ?? []).includes("box_height")],
    ["box reps 3", (x) => has(x, "box").reps === "3"], ["box not a kg load", (x) => !/kg/i.test(has(x, "box").target_load ?? "")],
    ["sled P/S", (x) => has(x, "sled").ps === true], ["sled time tracked", (x) => (has(x, "sled").ps_tracked_metrics ?? []).includes("time")],
    ["RDL is a lift", (x) => !has(x, "rdl").ps && !has(x, "romanian").ps],
  ] },
  { input: "10m sprints 6 reps, pogo hops 3x10, broad jumps 3x3", checks: [["power_speed session", (x) => first(x)._type === "power_speed"]] },
  { input: "1a front squat 3x5 at 70-75%, 1b box jumps 3x3, 2 Nordic 3x4 bodyweight, 3a SL hip thrust 3x10 ES 3b side plank 3x30s", checks: [
    ["orders", (x) => x.map((e) => e.order).join(",") === "1A,1B,2,3A,3B"], ["% spread", (x) => eq(x[0]?.set_percents, ["70", "72.5", "75"])], ["SL hip thrust each side", (x) => x[3]?.each_side === true], ["SL hip thrust not matched to a bridge", (x) => /thrust/i.test(x[3]?.name) && !/bridge/i.test(x[3]?.name)], ["side plank each side", (x) => x[4]?.each_side === true],
  ] },
];

async function run(mode: "voice" | "notes", filter?: string) {
  const library = STANDARD_LIBRARY.map((e) => e.name!).filter(Boolean);
  const cases = CASES.filter((c) => !filter || c.input.toLowerCase().includes(filter.toLowerCase()));
  let pass = 0, fail = 0;
  const started = Date.now();
  await Promise.all(cases.map(async (c) => {
    const t0 = Date.now();
    const r = await callClaude({
      model: AI_MODEL.parse,
      system: mode === "voice" ? voiceSystem(library) : notesSystem(library),
      maxTokens: mode === "voice" ? 4096 : 16000,
      messages: [{ role: "user", content: c.input }],
    });
    const lines: string[] = [];
    if (!r.ok) { fail += c.checks.length; console.log(`✗ ${c.input}\n    AI error: ${r.error}`); return; }
    let raw: any;
    try { raw = JSON.parse(r.text.replace(/```json|```/g, "").trim()); } catch { fail += c.checks.length; console.log(`✗ ${c.input}\n    not JSON: ${r.text.slice(0, 200)}`); return; }
    const exs: Ex[] = (mode === "voice" ? raw.exercises : (raw.sessions ?? []).flatMap((s: any) => s.exercises)) ?? [];
    // As the review screen does: a matched library exercise's own each-side /
    // bodyweight defaults apply when the coach didn't say.
    const libBy = new Map(STANDARD_LIBRARY.map((l) => [l.name!.toLowerCase(), l]));
    const norm: Ex[] = exs.map((e) => {
      const p = normalisePrescription(e, positiveInt(e.sets));
      const lib = libBy.get(lc(e.name));
      return {
        ...e, ...p, order: normaliseOrder(e.order), sets: positiveInt(e.sets), pause: normalisePause(e.pause),
        each_side: !!e.each_side || !!lib?.each_side,
        is_bodyweight: p.is_bodyweight || (!p.use_percent_1rm && !p.use_rir && !p.completion_only && !!lib?.is_bodyweight),
        _type: mode === "voice" ? raw.session_type : raw.sessions?.[0]?.type, // session type, for the contrast checks
      };
    });
    for (const [name, fn] of c.checks) {
      let ok = false;
      try { ok = fn(norm); } catch { ok = false; }
      ok ? pass++ : fail++;
      lines.push(`    ${ok ? "✓" : "✗"} ${name}`);
    }
    const bad = lines.some((l) => l.includes("✗"));
    console.log(`${bad ? "✗" : "✓"} ${c.input}  (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
    if (bad) {
      console.log(lines.join("\n"));
      for (const e of norm) console.log("      →", JSON.stringify({ order: e.order, name: e.name, sets: e.sets, reps: e.reps, time: e.time, load: e.target_load, rest: e.rest, tempo: e.tempo, pause: e.pause, each_side: e.each_side, pct: e.set_percents, rir: e.set_rir, bw: e.is_bodyweight, vel: e.track_velocity && e.target_velocity, primer: e.is_primer, done: e.completion_only, notes: e.notes }));
    }
  }));
  console.log(`\n${mode}: ${pass} passed, ${fail} failed (${((Date.now() - started) / 1000).toFixed(0)}s for ${cases.length} cases in parallel)`);
  if (fail) process.exitCode = 1;
}

// ── Modify: instructions against one upcoming session ─────────────────
const SESSION = {
  id: "s1", name: "Lower A", date: "2099-01-05",
  exercises: [
    { id: "e1", name: "Barbell Back Squat", order: "1", sets: 4, reps: "5", target_load: "", rest: "3min", tempo: "", use_percent_1rm: true, set_percents: ["75", "75", "75", "75"] },
    { id: "e2", name: "Bulgarian Split Squat", order: "2A", sets: 3, reps: "8", target_load: "20kg", rest: "90s", tempo: "" },
    { id: "e3", name: "Barbell Bench Press", order: "2B", sets: 3, reps: "8", target_load: "60kg", rest: "90s", tempo: "" },
    { id: "e4", name: "Nordic Hamstring Curl", order: "3", sets: 3, reps: "5", target_load: "", rest: "90s", tempo: "", is_bodyweight: true },
  ],
};
type Patch = Record<string, unknown>;
const patchFor = (cs: any[], id: string): Patch => Object.assign({}, ...cs.filter((c) => c.action === "update" && c.exercise_id === id).map((c) => modifyPatch(c.field, String(c.new_value), SESSION.exercises.find((e) => e.id === id)!.sets) ?? {}));
const MODIFY: { input: string; checks: [string, (cs: any[]) => boolean][] }[] = [
  { input: "make the split squats EL", checks: [["each side on", (c) => patchFor(c, "e2").each_side === true]] },
  { input: "add 2s pauses to the bench", checks: [["pause 2", (c) => patchFor(c, "e3").track_pause === true && patchFor(c, "e3").target_pause === "2"]] },
  { input: "bench @ 2 RIR", checks: [["RIR 2 x3", (c) => eq(patchFor(c, "e3").set_rir as string[], ["2", "2", "2"])], ["kg off", (c) => patchFor(c, "e3").target_load === ""]] },
  { input: "squats 70/75/80/85%", checks: [["per-set %", (c) => eq(patchFor(c, "e1").set_percents as string[], ["70", "75", "80", "85"])]] },
  { input: "change the squats to 100kg", checks: [["100kg", (c) => lc(patchFor(c, "e1").target_load) === "100kg"], ["%1RM off", (c) => patchFor(c, "e1").use_percent_1rm === false]] },
  { input: "track bar speed on the squats, keep above 0.8", checks: [["bar speed 0.8", (c) => patchFor(c, "e1").track_velocity === true && patchFor(c, "e1").target_velocity === "0.8"]] },
  { input: "bench 4x6 @ 80% with pauses", checks: [["sets 4", (c) => patchFor(c, "e3").sets === 4], ["reps 6", (c) => patchFor(c, "e3").reps === "6"], ["80 x4 or x3", (c) => ((patchFor(c, "e3").set_percents as string[]) ?? []).every((x) => x === "80") && ((patchFor(c, "e3").set_percents as string[]) ?? []).length >= 3], ["paused", (c) => patchFor(c, "e3").track_pause === true]] },
  { input: "add SL RDL 3x8 EL @ 2 RIR to the end", checks: [
    ["one add", (c) => c.filter((x) => x.action === "add").length === 1],
    ["each side", (c) => c.find((x) => x.action === "add")?.new_exercise?.each_side === true],
    ["RIR", (c) => { const ne = c.find((x) => x.action === "add")?.new_exercise ?? {}; return eq(normalisePrescription(ne, 3).set_rir, ["2", "2", "2"]); }],
  ] },
  { input: "add box jumps 3x3 after the squats as a contrast pair", checks: [
    ["one add", (c) => c.filter((x) => x.action === "add").length === 1],
    ["P/S", (c) => c.find((x) => x.action === "add")?.new_exercise?.ps === true],
    ["box height", (c) => (c.find((x) => x.action === "add")?.new_exercise?.ps_tracked_metrics ?? []).includes("box_height")],
  ] },
  { input: "swap the bench for band assisted dips with a red band", checks: [["name dips", (c) => c.some((x) => x.field === "name" && /dip/i.test(x.new_value))], ["Red band", (c) => c.some((x) => x.field === "target_load" && x.new_value === "Red band")]] },
];

async function runModify(filter?: string) {
  const cases = MODIFY.filter((c) => !filter || c.input.toLowerCase().includes(filter.toLowerCase()));
  let pass = 0, fail = 0;
  const ctx = [{ id: SESSION.id, name: SESSION.name, date: SESSION.date, exercises: SESSION.exercises.map(modifyContext) }];
  await Promise.all(cases.map(async (c) => {
    const r = await callClaude({ model: AI_MODEL.edit, system: modifySystem, maxTokens: 4096, messages: [{ role: "user", content: `Instruction: ${c.input}\n\nUpcoming sessions:\n${JSON.stringify(ctx, null, 2)}` }] });
    if (!r.ok) { fail += c.checks.length; console.log(`✗ ${c.input}\n    AI error: ${r.error}`); return; }
    let cs: any[] = [];
    try { cs = JSON.parse(r.text.replace(/```json|```/g, "").trim()).changes ?? []; } catch { fail += c.checks.length; console.log(`✗ ${c.input}\n    not JSON`); return; }
    const lines = c.checks.map(([n, fn]) => { let ok = false; try { ok = fn(cs); } catch { ok = false; } ok ? pass++ : fail++; return `    ${ok ? "✓" : "✗"} ${n}`; });
    const bad = lines.some((l) => l.includes("✗"));
    console.log(`${bad ? "✗" : "✓"} ${c.input}`);
    if (bad) { console.log(lines.join("\n")); for (const x of cs) console.log("      →", JSON.stringify({ action: x.action, ex: x.exercise_id, field: x.field, new: x.new_value, ne: x.new_exercise })); }
  }));
  console.log(`\nmodify: ${pass} passed, ${fail} failed`);
  if (fail) process.exitCode = 1;
}

const [mode = "voice", filter] = process.argv.slice(2);
if (mode === "modify") runModify(filter);
else run(mode === "notes" ? "notes" : "voice", filter);
