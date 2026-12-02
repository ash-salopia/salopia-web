import "server-only";
import { getStripe } from "@/lib/stripe";
import { createServiceRoleClient } from "@/lib/supabase-service";
import { betaEndDate, betaLockDate } from "@/lib/billing/beta";

// Founding 20 (pricing PDF / Terms): the first 20 beta accounts that have
// genuinely used VIS BUILD get their first annual Student, Coach or Squad
// year at half price.
//
// Automatic eligibility - all of:
//   - joined during the beta, at least MIN_ACCOUNT_DAYS before buying
//   - never subscribed before
//   - bought by the end of the post-beta window (beta end + 14 days)
//   - real use: in the USAGE_WEEKS weeks before buying, athletes logged at
//     least MIN_SESSIONS sessions, spread over at least MIN_ACTIVE_WEEKS
//     different weeks (a session counts once any set is ticked done or it
//     has an RPE)
//
// By hand: organisations.founding_override = true (0140) grants it to an
// account whatever the rules above say - for people who ask and deserve it.
// It still needs an annual Student/Coach/Squad first subscription.
//
// The 20-place cap is enforced by Stripe: STRIPE_COUPON_FOUNDING20 is a 50%,
// duration "once" coupon with max_redemptions 20. A granted account uses
// one of those places while any are left, then STRIPE_COUPON_FOUNDING_EXTRA
// (same coupon with no cap) so you can go beyond 20 for people you choose.

export const MIN_ACCOUNT_DAYS = 28;
export const USAGE_WEEKS = 8;
export const MIN_SESSIONS = 10;
export const MIN_ACTIVE_WEEKS = 4;

const DAY_MS = 24 * 60 * 60 * 1000;

export interface FoundingUsage {
  sessions: number;
  activeWeeks: number;
  accountDays: number;
}

export interface FoundingStatus {
  configured: boolean;
  placesLeft: number | null;
  eligible: boolean;
  granted: boolean;
  reason?: string;
  usage?: FoundingUsage;
  rules: { minSessions: number; minWeeks: number; usageWeeks: number; minAccountDays: number };
  // Which Stripe coupon a checkout should use when eligible.
  couponId?: string;
}

const RULES = { minSessions: MIN_SESSIONS, minWeeks: MIN_ACTIVE_WEEKS, usageWeeks: USAGE_WEEKS, minAccountDays: MIN_ACCOUNT_DAYS };

type LogSet = { done?: boolean };

export async function measureUsage(orgId: string, createdAt: string): Promise<FoundingUsage> {
  const service = createServiceRoleClient();
  const accountDays = Math.floor((Date.now() - new Date(createdAt).getTime()) / DAY_MS);
  const { data: athletes } = await service.from("athletes").select("id").eq("organisation_id", orgId);
  const ids = (athletes ?? []).map((a) => a.id as string);
  if (!ids.length) return { sessions: 0, activeWeeks: 0, accountDays };

  const from = new Date(Date.now() - USAGE_WEEKS * 7 * DAY_MS).toISOString().slice(0, 10);
  const today = new Date().toISOString().slice(0, 10);
  let sessions = 0;
  const weeks = new Set<number>();
  for (let i = 0; i < ids.length; i += 100) {
    const { data } = await service
      .from("sessions")
      .select("date, rpe, session_exercises(log)")
      .in("athlete_id", ids.slice(i, i + 100))
      .gte("date", from)
      .lte("date", today);
    for (const s of data ?? []) {
      const logged = s.rpe != null || (s.session_exercises ?? []).some((e: { log: LogSet[] | null }) => (e.log ?? []).some((set) => set?.done));
      if (!logged) continue;
      sessions++;
      weeks.add(Math.floor(new Date(`${s.date}T00:00:00Z`).getTime() / (7 * DAY_MS)));
    }
  }
  return { sessions, activeWeeks: weeks.size, accountDays };
}

export async function getFoundingStatus(org: {
  id: string;
  created_at: string;
  stripe_subscription_id: string | null;
  founding_override?: boolean | null;
}): Promise<FoundingStatus> {
  const base = { rules: RULES, granted: !!org.founding_override };
  const mainCoupon = process.env.STRIPE_COUPON_FOUNDING20;
  const extraCoupon = process.env.STRIPE_COUPON_FOUNDING_EXTRA;
  if (!mainCoupon || !process.env.STRIPE_SECRET_KEY) return { ...base, configured: false, placesLeft: null, eligible: false };

  let placesLeft: number | null = null;
  try {
    const coupon = await getStripe().coupons.retrieve(mainCoupon);
    placesLeft = !coupon.valid ? 0 : coupon.max_redemptions != null ? Math.max(0, coupon.max_redemptions - coupon.times_redeemed) : null;
  } catch (e) {
    console.error("[founding] coupon lookup failed:", e);
    return { ...base, configured: false, placesLeft: null, eligible: false };
  }

  if (org.stripe_subscription_id) {
    return { ...base, configured: true, placesLeft, eligible: false, reason: "It's for a first subscription only." };
  }

  if (org.founding_override) {
    const couponId = placesLeft === 0 ? extraCoupon : mainCoupon;
    if (!couponId) return { ...base, configured: true, placesLeft, eligible: false, reason: "All 20 places have gone." };
    return { ...base, configured: true, placesLeft, eligible: true, couponId };
  }

  if (placesLeft === 0) {
    return { ...base, configured: true, placesLeft, eligible: false, reason: "All 20 places have gone - if you've been using VIS BUILD throughout the beta, email support@visbuild.co.uk." };
  }
  const end = betaEndDate();
  const lock = betaLockDate();
  if (end && new Date(org.created_at).getTime() > end.getTime()) {
    return { ...base, configured: true, placesLeft, eligible: false, reason: "It's for accounts that joined during the beta." };
  }
  if (lock && Date.now() > lock.getTime()) {
    return { ...base, configured: true, placesLeft, eligible: false, reason: "The offer closed 14 days after the beta ended." };
  }

  const usage = await measureUsage(org.id, org.created_at);
  if (usage.accountDays < MIN_ACCOUNT_DAYS || usage.sessions < MIN_SESSIONS || usage.activeWeeks < MIN_ACTIVE_WEEKS) {
    return {
      ...base,
      configured: true,
      placesLeft,
      eligible: false,
      usage,
      reason: `For accounts actively using VIS BUILD: at least ${MIN_SESSIONS} sessions logged by your athletes across ${MIN_ACTIVE_WEEKS} different weeks in the last ${USAGE_WEEKS}, on an account at least ${MIN_ACCOUNT_DAYS} days old.`,
    };
  }
  return { ...base, configured: true, placesLeft, eligible: true, usage, couponId: mainCoupon };
}
