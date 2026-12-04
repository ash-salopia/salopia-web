// Order of sessions on the same day (0145). sort_order is the position
// (set when a session is added, or by the coach dragging / using the
// arrows); anything still tied falls back to AM, unlabelled, PM, then the
// oldest first - so two sessions never swap places between screens.
// Pure, so the coach calendar and the athlete app share one rule.

const timeRank = (t: unknown) => (t === "am" ? 0 : t === "pm" ? 2 : 1);

export function compareSameDay(
  a: { sort_order?: number | null; time_of_day?: string | null; created_at?: string | null; id?: string },
  b: { sort_order?: number | null; time_of_day?: string | null; created_at?: string | null; id?: string }
): number {
  return (
    (a.sort_order ?? 0) - (b.sort_order ?? 0) ||
    timeRank(a.time_of_day) - timeRank(b.time_of_day) ||
    String(a.created_at ?? "").localeCompare(String(b.created_at ?? "")) ||
    String(a.id ?? "").localeCompare(String(b.id ?? ""))
  );
}

// Full order for a list of sessions: date, then the same-day rule.
export function compareSessions(
  a: { date: string; sort_order?: number | null; time_of_day?: string | null; created_at?: string | null; id?: string },
  b: { date: string; sort_order?: number | null; time_of_day?: string | null; created_at?: string | null; id?: string }
): number {
  return a.date.localeCompare(b.date) || compareSameDay(a, b);
}
