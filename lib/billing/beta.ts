// The free beta's end (pricing PDF / Terms, Dec 2026). Pure, so the proxy,
// client components and API routes can all use it.
//
// NEXT_PUBLIC_BETA_END_DATE = the last day of the beta (YYYY-MM-DD, UK).
// Unset = no end date announced yet: nothing below ever triggers.
//
//   up to the end date      free, everything unlocked
//   + BETA_GRACE_DAYS       still free - the window to choose a plan
//                           (and to take up the Founding 20 offer)
//   after that              a beta account with no plan goes read-only
//                           (lib/billing/access.ts) - nothing is deleted,
//                           and choosing a plan unlocks it again

export const BETA_GRACE_DAYS = 14;
const DAY_MS = 24 * 60 * 60 * 1000;

export function betaEndDate(): Date | null {
  const raw = process.env.NEXT_PUBLIC_BETA_END_DATE;
  if (!raw || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) return null;
  // End of that day, UK time (close enough: 23:59 UTC).
  return new Date(`${raw}T23:59:59Z`);
}

/** When a beta account with no plan becomes read-only. */
export function betaLockDate(): Date | null {
  const end = betaEndDate();
  return end ? new Date(end.getTime() + BETA_GRACE_DAYS * DAY_MS) : null;
}

export function betaHasEnded(now = Date.now()): boolean {
  const end = betaEndDate();
  return !!end && now > end.getTime();
}

/** True once the choose-a-plan window after the beta has closed. */
export function betaLocked(now = Date.now()): boolean {
  const lock = betaLockDate();
  return !!lock && now > lock.getTime();
}

/** Whole days until a date (rounded up), never negative. */
export function daysUntil(d: Date, now = Date.now()): number {
  return Math.max(0, Math.ceil((d.getTime() - now) / DAY_MS));
}

export function formatBetaDate(d: Date): string {
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "Europe/London" });
}
