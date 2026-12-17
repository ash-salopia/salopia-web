// Prompt rules shared by the two "build a session" parsers - voice
// (app/api/voice-parse) and typed notes / PDF (app/api/notes-parse) -
// so both handle exercise order (1A/1B supersets), library names
// (DB = Dumbbell) and unstated sets/reps the same way.

export function libraryRules(libraryNames: string[]): string {
  return `${libraryNames.length > 0 ? `The coach's exercise library contains these exercises (use EXACT names when matching):
${libraryNames.join(", ")}` : "The coach has no library entries yet."}

Library matching rules:
- Only match an exercise to a library entry if it is genuinely the SAME exercise under a different name — an abbreviation, plural, or equipment-naming variant of the identical movement (e.g. "dumbbell lateral raises" = "DB Lateral Raise", "barbell hip thrust" = "BB Hip Thrust", "RDL" = "Romanian Deadlift").
- Equipment abbreviations are always interchangeable with the full word, in either direction: DB = Dumbbell, BB = Barbell, KB = Kettlebell, SL = Single Leg, SA = Single Arm, BW = Bodyweight, RB = Resistance Band, SB / EB = Swiss Ball = Exercise Ball = Stability Ball, Med Ball = Medicine Ball. MB means Medicine Ball OR Mini Band - pick by the movement (slams, throws, chest passes = Medicine Ball; clamshells, crab/monster walks, glute bridges, squats with a band round the knees = Mini Band), or whichever the library has. If the coach says "dumbbell bench press" and the library has "DB Bench Press", use "DB Bench Press".
- NEVER match just because two names share a family or keyword. Split Squat, Bulgarian Split Squat, Lunge, Step-Up, Front Squat, Back Squat, Goblet Squat, and Overhead Squat are all DIFFERENT exercises even though "squat" appears in several. The same applies to every other family: Deadlift variants (RDL, Sumo, Deficit, Single-Leg), Press variants (Bench, Incline, Overhead, Push Press), Row variants, Curl variants, etc. A dumbbell and a barbell version are different exercises too. Hip Thrust, Glute Bridge, Hamstring Bridge and Hip Extension are four different exercises. A single-leg/single-arm version only matches a library entry that is ALSO single-leg/single-arm of the SAME movement ("SL hip thrust" with no single-leg hip thrust in the library = unmatched "Single Leg Hip Thrust", never "Single Leg Glute Bridge" or "Single Leg Hamstring Bridge"). Test: the library name must name the same movement (thrust vs bridge vs curl vs raise) as the coach's words, not just a similar muscle or position.
- If genuinely uncertain whether two names are the same exercise, do NOT match (matched=false) — the coach can create it as a new library entry in one tap. A wrong match silently attaches logged data to the wrong exercise's history and PBs, which is much worse than an unmatched exercise.
- Common abbreviations for identical exercises: BS=Back Squat, RDL=Romanian Deadlift, BP=Bench Press, DL=Deadlift, OHP=Overhead Press, BSS=Bulgarian Split Squat, RFESS=Rear Foot Elevated Split Squat
- If matched: use the EXACT library name, set matched=true
- If no confident match: use the coach's own wording, properly capitalised, set matched=false`;
}

export const ORDER_RULES = `Exercise ordering rules:
- order: string label for the exercise position. A session is a sequence of numbered "blocks" (1, 2, 3…); a block that groups multiple exercises together (superset/tri-set/giant-set/circuit) letters them A, B, C… within that block. A standalone exercise keeps a plain number ("1", "2", "3") - do NOT letter-suffix it.
- When the coach states the label themselves, ALWAYS put it in "order" (never in notes or the name), normalised to number-then-capital-letter: "1A", "1a", "1 a", "A1", "1A)", "1A." and spoken forms like "one A", "one a", "1 A", "won A", "A one" all mean order "1A"; "two B" = "2B"; "three" / "exercise 3" / "number three" on its own = "3". Strip the label out of the exercise name (e.g. "one A back squat" -> order "1A", name "Back Squat").
- Grouping trigger words - all of these mean "group these exercises into one lettered block": "superset"/"super set"/"super", "tri set"/"triset", "giant set", "circuit", "paired with", "with". Also treat "trust" as "tri set" - a common voice-transcription mishearing.
- If the coach names the exercises for a group (e.g. "superset back squat and bench press"), group exactly those, in the order given - "1A"/"1B"; the next group becomes "2A"/"2B"/... 
- If a trigger word has no explicit list, apply it to the next exercises in order: 2 for a superset, 3 for a tri set, or however many the phrasing implies ("giant set of 4" = 4).
- The block NUMBER increments by one for every block (grouped or standalone) down the session - it never resets or skips. E.g. a tri-set, then a superset, then one standalone exercise = 1A, 1B, 1C, 2A, 2B, 3.
- If the coach gives no labels and no grouping at all, number the exercises 1, 2, 3… in the order given.
- Return exercises in order (1A before 1B, 2A before 2B…).`;

export const DOSE_RULES = `Sets, reps and time:
- sets: integer when the coach states it ("3 sets", "3 by 8", "3x8", "three of eight"). If the coach does NOT state a set count, use null - never 0, never guess. The app fills in the exercise's library default, or 3.
- reps: string - "8", "8-12", "AMRAP", "Max", "5 each side" -> "5" with each_side true. If not stated, use "" (the app fills in the library default or 8-12). "3 by 8 to 12" = sets 3, reps "8-12".
- time: for timed work, e.g. "30s", "45s", "1min" ("3 by 30 seconds" = sets 3, time "30s", reps ""). Only one of reps/time is filled for an exercise.
- Never output 0 sets or "0" reps.
- pause: a pause/hold inside each rep, in seconds as a number string - "5s pause", "5 second pause", "pause 3s at the bottom", "paused squat 2 seconds", "with a 3 count pause", "2s hold at the top", "3s iso at the bottom", "p3" -> "5" / "3" / "2" / "3" / "2" / "3" / "3". If a pause is asked for with no length ("paused bench", "with pauses", "pause reps", "paused reps", "w/ pause", "pause squats"), use "yes". "" when no pause is mentioned. Put it ONLY here - not in notes, tempo or the name (keep "Paused" in the name only if the coach's library name has it).`;

export const SHORTHAND_RULES = `Coach shorthand - coaches write and speak in heavy shorthand. Read it the way an experienced S&C coach would, and put each piece in its proper field (never leave shorthand sitting in notes when a field exists for it):
- Sets x reps: "3x8", "3 x 8", "3×8", "3 by 8", "3 sets of 8", "3/8", "8x3" written after a load ("100kg 3x5") all mean sets x reps. "4x6-8" = sets 4, reps "6-8". "5,5,3,3,1" or "5/5/3/3/1" or "5-5-3-3-1" (more numbers than a range) = a set per number: sets 5, reps "5/5/3/3/1". "1RM", "3RM", "5RM" build-up = sets as stated, reps "1"/"3"/"5", notes "Work up to a heavy single" etc.
- Each side (each_side true, reps are PER SIDE): "each side", "per side", "each leg", "per leg", "each arm", "per arm", "each way", "each direction", "e/s", "ES", "E/S", "EL", "E/L", "EA", "E/A", "ea", "ea side", "each", "/side", "/leg", "/arm", "a side", "L+R", "L/R", "R+L", "5+5", "5/5" (same number twice joined by + or / after a unilateral move), "5 each". "3x8 EL" = sets 3, reps "8", each_side true.
- Unilateral exercises (single-leg/single-arm work: SL/SA anything, split squats, Bulgarian/RFESS, lunges, step-ups, Copenhagen, side plank, suitcase carry, single-leg RDL, pistol, cossack, 1-arm row, offset/unilateral press) - set each_side true whenever reps or time are given, unless the coach clearly gives a TOTAL ("10 total", "alternating 10 total", "5 each = 10" still means each_side true with reps "5"). Alternating moves ("alt DB curl", "alternating lunges") with no "each"/"total" wording: each_side true.
- Load: "@80", "@ 80", "@80kg", "80kg", "80k", "80 kilos" -> target_load "80kg"; "+10" / "+10kg" on a bodyweight move (weighted pull-up/dip) -> target_load "+10kg"; "@RPE8", "@8 RPE", "RPE 7-8" -> target_load "RPE 8" / "RPE 7-8"; "lbs"/"pounds" keep the unit ("135lb"). "@ 75%", "75%", "at 75 percent", "@70/75/80%", "70-75-80%" -> %1RM fields (see Prescription settings), not target_load. "BW", "B/W", "bodyweight", "bodyweight only" -> is_bodyweight true, target_load "".
- RIR: "2 RIR", "RIR 2", "@2RIR", "2 in reserve", "2 reps in reserve", "2 in the tank", "leave 2" -> target RIR fields (see Prescription settings). "RIR 3,2,1" -> one per set.
- Rest: "r90", "R90", "rest 90", "90s rest", "90\"", "1:30", "2'", "2 min", "2mins", "rest 2-3 min" -> "90s", "90s", "90s", "90s", "90s", "90s", "2min", "2min", "2min", "2-3min". "no rest" / "straight into" between grouped exercises is a superset cue, not a rest value.
- Tempo: "3-1-1", "3.1.1", "31X1", "3-1-X-1", "3010" -> keep the digits/X as hyphen-separated "3-1-X-1" / "3-0-1-0". "3s eccentric", "3 second lower", "slow negatives 3s", "3 count down" -> tempo "3-0-1". "explosive up"/"fast concentric" alone -> notes, not tempo.
- Time: "30s", "30 sec", "30\"", ":30", "0:30", "1'", "1 min", "60s hold" -> time "30s"/"30s"/"30s"/"30s"/"30s"/"1min"/"1min"/"60s" with reps "". "3x30s EL" = sets 3, time "30s", each_side true.
- Grouping: "SS", "S/S", "superset", "super set", "pair with", "paired with", "+", "&", "into", "then straight into", "back to back", "b2b" between exercises = one superset block; "TS", "tri-set", "triset", "trust" = tri-set; "GS", "giant set" = giant set; "circuit" = one block of all listed. A1/A2, 1a/1b, a)/b) = order labels. "EMOM", "E2MOM", "every 2 min", "AMRAP 10", "for time", "RFT" -> keep in notes (and order as one block if several exercises).
- Exercise abbreviations (for names and library matching): BS/BSq = Back Squat, FS/FSq = Front Squat, OHS = Overhead Squat, BSS/RFESS/RFE SS = Bulgarian/Rear Foot Elevated Split Squat, FFE = Front Foot Elevated, SS also = Split Squat when it's an exercise name rather than a grouping cue, RDL = Romanian Deadlift, SLDL/SL RDL = Single Leg RDL, SLDL may also be Stiff Leg Deadlift - pick the library one, DL = Deadlift, TBDL/TB DL/Hex = Trap Bar Deadlift, SDL = Sumo Deadlift, HT/BBHT = Hip Thrust/Barbell Hip Thrust, GB = Glute Bridge, NC/NHC/Nordic = Nordic Hamstring Curl, GHR/GHD = Glute Ham Raise, BP = Bench Press, CGBP = Close Grip Bench Press, IBP/Inc = Incline Bench Press, OHP/MP = Overhead/Military Press, PP = Push Press, SPP = Split Push Press, LM = Landmine, BOR = Bent Over Row, PU = Pull-Up (or Push-Up from context), CU/Chin = Chin-Up, Lat PD/LPD = Lat Pulldown, FP = Face Pull, TBar = T-Bar Row, ISO = Isometric, Pallof, SB = Swiss/Stability Ball, MB = Medicine Ball or Mini Band (see library rules), SM = Smith Machine, SSB = Safety Squat Bar, EZ = EZ Bar, Cable, KB/DB/BB as usual, Cop/Copenhagen, CMJ = Countermovement Jump, SJ = Squat Jump, DJ = Drop Jump, BJ = Broad Jump, Ecc = Eccentric, Iso = Isometric hold.
- Voice transcription mishearings to fix silently: "hip trust" = Hip Thrust, "dead lift"/"dead lifts" = Deadlift, "are D L"/"RD Ls"/"our deal" = RDL, "kettle bell" = Kettlebell, "dumb bell" = Dumbbell, "pull a parts"/"pullaparts" = Pull-Aparts, "nordics"/"Nordic's" = Nordic Hamstring Curl, "Bulgarians" = Bulgarian Split Squat, "chin ups"/"chinups" = Chin-Up, "face pole" = Face Pull, "Pallof"/"pal off"/"paloff" = Pallof Press, "copen hagen" = Copenhagen, "land mine" = Landmine, "for sets of"/"four sets of" = 4 sets, "to sets"/"too sets" = 2 sets, "tree sets" = 3 sets, "times" between two numbers = x ("3 times 8" = 3x8).`;

export const BAND_RULES = `Bands - work out which of three things the coach means:
1) Band ASSISTED (the band helps: assisted pull-ups/chin-ups/dips, "pull-ups with a band", "band assisted", "using the red band for help"): name it "Band Assisted <Exercise>" (or the library's assisted name), and if a colour is given put "<Colour> band" in target_load (e.g. "Red band", "Green band") - that's how the app knows to log it by band. No colour -> target_load "".
2) Band IS the resistance (band pull-aparts, banded face pulls, band rows, band presses, Pallof with a band): keep "Band" in the name (e.g. "Band Pull-Apart"), colour -> target_load "<Colour> band"; a strength word with no colour ("light band", "heavy band", "medium band") -> target_load "Light band"/"Heavy band"/"Medium band".
   EXCEPT mini / loop bands (lateral walks, monster walks, crab walks, clamshells, fire hydrants, glute bridges or squats with a mini band, "glute band"): the band isn't tracked - name it e.g. "Mini Band Lateral Walk", target_load "" (never a band), and put any colour the coach gave in notes only (e.g. "Red mini band").
3) Bands ADDED to a barbell/machine lift for accommodating resistance ("banded squats", "squat with bands", "bench + bands", "deadlift against bands", "reverse band bench"): this is still a kg lift - keep the kg load in target_load, do NOT put "Band"/"Banded" in the name (unless the library name has it), and put the band detail in notes, e.g. "With bands (accommodating resistance) - red bands" or "Reverse band".
Colour words: use the coach's colour, Title Case (yellow, red, black, purple, green, blue, orange, grey, pink, light, medium, heavy...). Chains work like 3) - "+ chains" -> notes "With chains".`;

export const PRESCRIPTION_RULES = `Prescription settings - set these whenever the coach's words imply them (they tick the matching boxes on the exercise so the athlete's app works it out for them):
- use_percent_1rm + set_percents: when the load is a percentage of 1RM ("@75%", "75% 1RM", "70/75/80%", "work at 80 percent", "%1RM"). set_percents is one number per set as strings, e.g. 3 sets "@75%" -> ["75","75","75"]; "5x5 @ 70, 72.5, 75, 77.5, 80%" -> ["70","72.5","75","77.5","80"]; a range "70-75%" for 3 sets -> ["70","72.5","75"] (spread evenly, lightest first); a single number with no set count -> just ["75"]. Leave target_load "" when using percentages. Otherwise use_percent_1rm false, set_percents [].
- use_rir + set_rir: when the coach prescribes reps in reserve ("2 RIR", "leave 2 in the tank", "RIR 3,2,1"). One value per set as strings: "3x8 @ 2 RIR" -> ["2","2","2"]; "RIR 3,2,1" -> ["3","2","1"]. Leave target_load "". Never set both %1RM and RIR - if both are given, use %1RM and put the RIR in notes. Otherwise use_rir false, set_rir [].
- is_bodyweight: true for bodyweight-only work ("BW", "bodyweight", push-ups, pull-ups, chin-ups, dips, Nordics, planks, bodyweight lunges, jumps) unless a load is given ("weighted pull-ups +10kg" -> false). If true, use_percent_1rm/use_rir false and target_load "" (or "+10kg"-style only when weighted).
- track_velocity + target_velocity: "VBT", "bar speed", "velocity", "track speed", "at 0.8 m/s", "keep above 0.7" -> track_velocity true, target_velocity "0.8" / "0.7" (m/s, number only) or "" when no number. Otherwise false / "".
- is_primer: true when the coach calls the exercise a primer/activation/potentiation effort for the session ("primer", "activation", "prime the CNS", "potentiation", "wake-up set") - a deliberately light piece that shouldn't count in reports. Otherwise false.
- completion_only: true when the exercise just needs ticking off rather than logging numbers ("tick when done", "completion", "just complete it", "for completion", mobility/flow pieces with no sets/reps/load) - then reps/time can stay as written. Otherwise false.
- Leave out any of these nine settings that are off (false, "" or []) - they default to off - so the reply stays short.`;

/** Power/Speed exercises inside a Strength session (contrast / complex training, 0157). */
export const MIXED_PS_RULES = `Jumps, sprints, sleds and throws inside a lifting session:
- When a session is mainly lifting but has jumps, sprints, sled pushes / pulls / sprints, med ball throws or other plyometrics paired with or between the lifts (contrast or complex training, "squat then box jumps", a superset or quad set mixing them), the session type stays "strength". On each of those jump / sprint / sled / throw exercises set "ps": true and fill "ps_quality" and "ps_tracked_metrics" (and "ps_distance" for a sprint or sled distance) so the athlete logs box height, time, distance etc. instead of kg x reps. Every lift keeps "ps": false (leave ps out).
- Typical metrics: box jump / depth jump / drop jump ["reps","box_height"] (a stated box height like "60cm box" goes in notes, not target_load); CMJ / squat jump / vertical jump ["height"]; broad jump ["distance_cm"]; sprint ["time"]; sled push / pull / sprint ["load","time"]; med ball throw / slam ["distance"] for a throw for distance, otherwise []. Qualities as for Power/Speed: sprints "acceleration" (short) or "max_velocity", sleds "acceleration", CMJ / broad jump / throws "power", reactive hops / depth jumps / pogos "plyometric".
- Keep their reps as the prescribed reps per set (e.g. "3x3 box jumps" -> sets 3, reps "3"), never a load in target_load.
- Only a session that is all speed / jump / plyo work with no main lifts is "power_speed" (then leave "ps" out - every exercise in it is Power/Speed already).`;

/** Extra exercise fields as they appear in a reply's JSON example. */
export const EXTRA_FIELDS_EXAMPLE = `"use_percent_1rm": false,
      "set_percents": [],
      "use_rir": false,
      "set_rir": [],
      "is_bodyweight": false,
      "track_velocity": false,
      "target_velocity": "",
      "is_primer": false,
      "completion_only": false`;

export interface ParsedPrescription {
  use_percent_1rm: boolean;
  set_percents: string[];
  use_rir: boolean;
  set_rir: string[];
  is_bodyweight: boolean;
  track_velocity: boolean;
  target_velocity: string;
  is_primer: boolean;
  completion_only: boolean;
}

const numList = (v: unknown, max: number): string[] =>
  (Array.isArray(v) ? v : [])
    .map((x) => String(x ?? "").replace(/[%\s]|rir|1rm/gi, ""))
    .filter((x) => x !== "" && !isNaN(Number(x)) && Number(x) >= 0 && Number(x) <= max)
    .slice(0, 20);

/** One value per set: a single value repeats across the sets; extra values are kept as given. */
function perSet(list: string[], sets: number | null): string[] {
  if (list.length === 1 && sets && sets > 1) return Array.from({ length: sets }, () => list[0]);
  return list;
}

/** The prescription switches from a parse reply, made consistent (only one of %1RM / RIR / bodyweight / completion). */
export function normalisePrescription(e: Record<string, unknown>, sets: number | null): ParsedPrescription {
  const completion_only = e.completion_only === true;
  const is_bodyweight = !completion_only && e.is_bodyweight === true;
  const percents = perSet(numList(e.set_percents, 150), sets);
  const rirs = perSet(numList(e.set_rir, 10), sets);
  const use_percent_1rm = !completion_only && !is_bodyweight && (e.use_percent_1rm === true || percents.length > 0) && percents.length > 0;
  const use_rir = !completion_only && !is_bodyweight && !use_percent_1rm && (e.use_rir === true || rirs.length > 0) && rirs.length > 0;
  const velocity = String(e.target_velocity ?? "").replace(/[^\d.]/g, "");
  const track_velocity = !completion_only && (e.track_velocity === true || velocity !== "");
  return {
    use_percent_1rm,
    set_percents: use_percent_1rm ? percents : [],
    use_rir,
    set_rir: use_rir ? rirs : [],
    is_bodyweight,
    track_velocity,
    target_velocity: track_velocity && velocity && Number(velocity) > 0 && Number(velocity) < 5 ? velocity : "",
    is_primer: e.is_primer === true,
    completion_only,
  };
}

/** A set count the coach actually gave, or null (not stated / 0 / junk). */
export function positiveInt(v: unknown): number | null {
  const n = typeof v === "number" ? v : parseInt(String(v ?? ""), 10);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : null;
}

/** "1a", "1 A", "A1", "1A)" -> "1A"; "3" stays "3"; anything else as given. */
export function normaliseOrder(v: unknown): string {
  const s = String(v ?? "").trim().toUpperCase().replace(/[).:]/g, "").trim();
  let m = s.match(/^(\d+)\s*([A-Z])?$/);
  if (m) return `${m[1]}${m[2] ?? ""}`;
  m = s.match(/^([A-Z])\s*(\d+)$/);
  if (m) return `${m[2]}${m[1]}`;
  return s;
}

/** "5", "5s", "5 sec" -> "5"; "yes"/true -> "yes" (pause, no length); else "". */
export function normalisePause(v: unknown): string {
  if (v === true) return "yes";
  const s = String(v ?? "").trim().toLowerCase();
  if (!s || s === "0" || s === "no" || s === "false") return "";
  const m = s.match(/(\d+(?:\.\d+)?)/);
  if (m && parseFloat(m[1]) > 0) return m[1];
  return /yes|true|pause/.test(s) ? "yes" : "";
}
