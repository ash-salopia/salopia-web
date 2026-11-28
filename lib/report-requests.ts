// Athlete report requests (0135) - shared bits for the athlete API,
// the athlete Reports tab and the coach side.

export type RequestPeriod = "4" | "8" | "12" | "since_last";

export const REQUEST_PERIODS: { value: RequestPeriod; label: string }[] = [
  { value: "4", label: "Last 4 weeks" },
  { value: "8", label: "Last 8 weeks" },
  { value: "12", label: "Last 12 weeks" },
  { value: "since_last", label: "Since my last report" },
];

export interface ReportRequest {
  id: string;
  athlete_id: string;
  range_start: string;
  range_end: string;
  range_label: string;
  note: string;
  status: "open" | "processing" | "sent" | "cancelled" | "dismissed" | "failed";
  claimed_at: string | null;
  attempts: number;
  created_at: string;
}

const iso = (d: Date) => d.toISOString().slice(0, 10);

function fmt(isoDate: string): string {
  return new Date(isoDate + "T12:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

export function rangeLabelFor(start: string, end: string): string {
  return `${fmt(start)} – ${fmt(end)}`;
}

/**
 * Dates for a requested period, ending today. "since_last" starts the
 * day after the last report was shared (no earlier report = 4 weeks),
 * never more than 26 weeks back.
 */
export function requestRange(period: RequestPeriod, lastReportAt: string | null, today = iso(new Date())): { start: string; end: string } {
  const end = today;
  const back = (days: number) => {
    const d = new Date(end + "T12:00:00Z");
    d.setUTCDate(d.getUTCDate() - days);
    return iso(d);
  };
  const longest = back(26 * 7 - 1);
  let start: string;
  if (period === "since_last") {
    if (lastReportAt) {
      const d = new Date(lastReportAt);
      d.setUTCDate(d.getUTCDate() + 1);
      start = iso(d);
    } else start = back(4 * 7 - 1);
  } else start = back(Number(period) * 7 - 1);
  if (start < longest) start = longest;
  if (start > end) start = back(6); // last report was today - give them the last week
  return { start, end };
}

// A "processing" claim older than this is treated as abandoned (coach
// closed the tab mid-build) and can be picked up again.
export const CLAIM_STALE_MS = 10 * 60 * 1000;
export const MAX_AUTO_ATTEMPTS = 3;
