import { exerciseNameVariants, sameExerciseName } from "@/lib/exercise-name-match";

// Matching a coach's own videos (YouTube playlist titles or uploaded
// file names) to the exercises already in their library, so the
// "Use my own videos" tool can suggest which video to replace. Only a
// same-name match is ticked automatically; a close match ("Hang Power
// Clean" vs "Power Clean") is offered but left for the coach to tick,
// because similar names are often different exercises.

const NOISE = /\b(how to( do)?|tutorial|technique|demo(nstration)?|exercise( video)?|video|form|guide|tips?|coaching|cues?|slow ?mo(tion)?|hd|4k|1080p|720p|shorts?|official)\b/g;

/** "03 - How to: Power Clean (Demo) | Ash Coaching.mp4" -> "Power Clean". */
export function cleanVideoTitle(title: string): string {
  let t = title.trim();
  t = t.replace(/\.(mp4|mov|m4v|webm|avi|mkv)$/i, "");
  t = t.split(/\s[|•–—]\s|\s\/\/\s/)[0];               // drop " | Channel name"
  t = t.replace(/[[(][^\])]*[\])]/g, " ");            // (Demo), [HD]
  t = t.replace(/#\S+/g, " ");                         // hashtags
  t = t.replace(/^\s*(\d{1,3}[.):-]?\s+|[a-z]\d{1,2}[.):-]?\s+)/i, ""); // "03 - ", "1) ", "A1 "
  t = t.replace(/[_]+/g, " ");
  t = t.replace(/^\s*-\s*/, "");
  const lowered = t.toLowerCase().replace(NOISE, " ").replace(/[:]/g, " ");
  const words = lowered.split(/\s+/).filter(Boolean);
  // Keep the coach's own capitalisation for the words that survive.
  const original = t.replace(/[:]/g, " ").split(/\s+/).filter(Boolean);
  const kept = original.filter((w) => words.includes(w.toLowerCase()));
  return (kept.length ? kept.join(" ") : t).replace(/\s+/g, " ").replace(/^[-\s]+|[-\s]+$/g, "").trim();
}

const STOP = new Set(["the", "a", "an", "with", "and", "on", "to", "of", "for", "in", "x"]);

function words(name: string): Set<string>[] {
  return exerciseNameVariants(name).map((v) => new Set(v.split(" ").filter((w) => w && !STOP.has(w))));
}

/** 1 = same exercise name; otherwise word overlap between 0 and <1. */
export function nameScore(a: string, b: string): number {
  if (!a.trim() || !b.trim()) return 0;
  if (sameExerciseName(a, b)) return 1;
  let best = 0;
  for (const wa of words(a)) {
    for (const wb of words(b)) {
      if (!wa.size || !wb.size) continue;
      let shared = 0;
      wa.forEach((w) => wb.has(w) && shared++);
      best = Math.max(best, (2 * shared) / (wa.size + wb.size));
    }
  }
  return Math.min(best, 0.99);
}

export interface MatchSuggestion<T> {
  entry: T;
  score: number;
}

export const SURE_MATCH = 1;
export const POSSIBLE_MATCH = 0.6;

/** The best library matches for one video title, best first (possible matches and up). */
export function suggestMatches<T extends { name: string }>(title: string, library: T[], limit = 3): MatchSuggestion<T>[] {
  const clean = cleanVideoTitle(title);
  return library
    .map((entry) => ({ entry, score: Math.max(nameScore(clean, entry.name), nameScore(title, entry.name)) }))
    .filter((m) => m.score >= POSSIBLE_MATCH)
    .sort((x, y) => y.score - x.score || x.entry.name.localeCompare(y.entry.name))
    .slice(0, limit);
}
