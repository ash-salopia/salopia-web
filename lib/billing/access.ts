// Pure (only imports lib/billing/beta.ts, also pure) so it can be imported
// from the proxy and normal client/server code without dragging in the
// Supabase client itself.

import { betaEndDate, betaLockDate } from "@/lib/billing/beta";

export const GRACE_PERIOD_DAYS = 7;
// An organisation created after the beta ends gets this long, free, to
// choose a plan.
export const NEW_ORG_TRIAL_DAYS = 14;

export interface OrganisationBillingState {
  subscription_status: string | null;
  past_due_since: string | null;
  // 0139 - optional so callers that haven't selected them (or a database
  // without the column yet) simply never trigger the no-plan lock.
  created_at?: string | null;
  billing_exempt?: boolean | null;
}

// When an organisation that has never subscribed stops being free: the end
// of the post-beta window for beta accounts, or NEW_ORG_TRIAL_DAYS after
// sign-up for accounts created after the beta. null = never (no beta end
// date set yet, exempt, or created_at unknown).
export function freeAccessEnds(org: OrganisationBillingState): Date | null {
  if (org.billing_exempt || !org.created_at) return null;
  const end = betaEndDate();
  if (!end) return null;
  const created = new Date(org.created_at).getTime();
  if (created <= end.getTime()) return betaLockDate();
  return new Date(created + NEW_ORG_TRIAL_DAYS * 24 * 60 * 60 * 1000);
}

// Read-only kicks in once a payment has been failing for longer than
// the grace period, or the subscription has been outright canceled.
// An organisation that has never subscribed (subscription_status null) is
// free until freeAccessEnds() - the beta, then a short window to choose a
// plan - and read-only after that until it subscribes.
export function isReadOnlyRestricted(org: OrganisationBillingState): boolean {
  if (org.billing_exempt) return false;
  if (org.subscription_status === "canceled") return true;
  if (!org.subscription_status) {
    const ends = freeAccessEnds(org);
    return !!ends && Date.now() > ends.getTime();
  }
  if (org.subscription_status === "past_due" && org.past_due_since) {
    const pastDueSince = new Date(org.past_due_since).getTime();
    const graceMs = GRACE_PERIOD_DAYS * 24 * 60 * 60 * 1000;
    return Date.now() - pastDueSince >= graceMs;
  }
  return false;
}

// For the settings-page banner: how many days remain in the grace
// period, or null if not applicable (not past_due, or already expired).
export function graceDaysRemaining(
  org: OrganisationBillingState
): number | null {
  if (org.subscription_status !== "past_due" || !org.past_due_since) return null;
  const pastDueSince = new Date(org.past_due_since).getTime();
  const graceMs = GRACE_PERIOD_DAYS * 24 * 60 * 60 * 1000;
  const remainingMs = pastDueSince + graceMs - Date.now();
  if (remainingMs <= 0) return 0;
  return Math.ceil(remainingMs / (24 * 60 * 60 * 1000));
}
