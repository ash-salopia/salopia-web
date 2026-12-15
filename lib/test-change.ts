// Change between two test results (Prev / First / Best vs Now) for the
// testing reports: the raw difference, the % change, and whether it's
// small enough to be normal day-to-day variation rather than a real change.
//
// "Normal variation" is each test's typical test-retest variation (the
// coefficient of variation, %) - roughly what the same athlete would score
// differently on two days with no change in fitness. Approximate values
// from published reliability studies on youth / trained athletes:
// timing-gate sprints ~2%, change of direction ~2.5%, CMJ height ~4%,
// broad jump ~3%, RSI ~7%, force plate peak force / grip ~5%, timed holds
// ~10%. A change smaller than that is shown in grey, not green or red.
// Unknown (custom) tests get a cautious default by unit.

type MetricLike = { name: string; unit: string; better_direction: "higher" | "lower" };

/** Typical day-to-day variation for this test, in %, or null where % change means nothing (FMS scores). */
export function typicalVariationPct(metric: MetricLike): number | null {
  const n = metric.name.toLowerCase();
  if (/\bfms\b|functional movement/.test(n)) return null; // 0-3 scores: a % change is meaningless
  if (/\bdsi\b|dynamic strength index/.test(n)) return 6;
  if (/single.?leg cmj|single.?leg (counter|jump)|\bsl cmj\b/.test(n)) return 6;
  if (/squat jump/.test(n)) return 4.5;
  if (/reactive strength|\brsi\b/.test(n)) return 7;
  if (/peak force|imtp|mid.?thigh/.test(n)) return 5;
  if (/countermovement|\bcmj\b|vertical jump|drop jump/.test(n)) return 4;
  if (/broad jump|long jump|triple hop|hop for distance/.test(n)) return 3;
  if (/505|change of direction|\bcod\b|agility|t.?test|illinois/.test(n)) return 2.5;
  if (/sprint|\b\d+\s?m\b|fly(ing)? ?\d/.test(n) && metric.unit.trim().toLowerCase() === "s") return 2;
  if (/grip/.test(n)) return 5;
  if (/bleep|beep|multi.?stage|yo.?yo|shuttle run|30.?15/.test(n)) return 5;
  if (/hold|plank|hang/.test(n)) return 10;
  if (/press.?up|push.?up|pull.?up|chin.?up|sit.?up|reps/.test(n) || metric.unit.trim().toLowerCase() === "reps") return 8;
  if (metric.unit.trim().toLowerCase() === "s") return metric.better_direction === "lower" ? 3 : 10;
  return 5;
}

export interface TestChange {
  delta: number;
  /** % change from the comparison value (null when it was 0, or for FMS scores). */
  pct: number | null;
  /** Better / worse for this test (lower is better for times). null when unchanged. */
  improved: boolean | null;
  /** Smaller than the test's normal day-to-day variation - shown in grey. */
  withinNoise: boolean;
  noisePct: number | null;
}

export function testChange(metric: MetricLike, latest: number, prev: number | null): TestChange | null {
  if (prev === null || prev === undefined || !Number.isFinite(prev)) return null;
  const delta = Math.round((latest - prev) * 1e6) / 1e6;
  const noisePct = typicalVariationPct(metric);
  const pct = prev !== 0 && noisePct !== null ? ((latest - prev) / Math.abs(prev)) * 100 : null;
  const improved = delta === 0 ? null : metric.better_direction === "lower" ? delta < 0 : delta > 0;
  const withinNoise = delta !== 0 && pct !== null && noisePct !== null && Math.abs(pct) < noisePct;
  return { delta, pct, improved, withinNoise, noisePct };
}

const fmtPct = (p: number) => {
  const a = Math.abs(p);
  return `${a < 10 ? a.toFixed(1) : Math.round(a)}%`;
};

/**
 * "+6.1%" / "-2.8%", or for timed tests where lower is better
 * "2.7% faster" / "2.7% slower" (so a quicker sprint never reads as a minus).
 */
export function pctText(metric: MetricLike, c: TestChange): string {
  if (c.pct === null) return "";
  if (c.delta === 0) return "0%";
  if (metric.better_direction === "lower") {
    const timed = metric.unit.trim().toLowerCase() === "s";
    return `${fmtPct(c.pct)} ${c.improved ? (timed ? "faster" : "better") : timed ? "slower" : "worse"}`;
  }
  return `${c.pct > 0 ? "+" : "-"}${fmtPct(c.pct)}`;
}

/** The raw difference: arrows (▲ better / ▼ worse) on screen; "+"/"-" for the PDF font, which has no arrows. */
export function deltaText(c: TestChange, arrows = true): string {
  if (c.delta === 0) return "0";
  const abs = Math.abs(c.delta).toFixed(2);
  return arrows ? `${c.improved ? "▲" : "▼"}${abs}` : `${c.delta > 0 ? "+" : "-"}${abs}`;
}

export const CHANGE_COLOUR = { better: "#2E9E5B", worse: "#E53935", neutral: "#9aa4b0" };

export function changeColour(c: TestChange | null, palette = CHANGE_COLOUR): string {
  if (!c || c.improved === null || c.withinNoise) return palette.neutral;
  return c.improved ? palette.better : palette.worse;
}

/** Tooltip / note for a grey change. */
export function noiseNote(c: TestChange | null): string {
  return c?.withinNoise && c.noisePct !== null ? `Within normal day-to-day variation for this test (about ±${c.noisePct}%)` : "";
}
