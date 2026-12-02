import "server-only";
import { getStripe } from "@/lib/stripe";
import { betaEndDate, betaLockDate } from "@/lib/billing/beta";

// Founding 20 (pricing PDF / Terms): the first 20 beta accounts to take an
// annual Student, Coach or Squad plan pay half for the first year.
//
// The cap is enforced by Stripe itself: STRIPE_COUPON_FOUNDING20 is a 50%,
// duration "once" coupon with max_redemptions 20, so the 21st checkout is
// refused by Stripe even if two people race for the last place. This file
// only decides who is offered it and how many places are left.
//
// Who: an organisation created before the beta ended that has never
// subscribed, until the end of the post-beta window (beta end + 14 days).
// No stacking: a checkout carries at most one discount.

export interface FoundingStatus {
  configured: boolean;
  placesLeft: number | null;
  eligible: boolean;
  reason?: string;
}

export async function getFoundingStatus(org: {
  created_at: string;
  stripe_subscription_id: string | null;
  billing_exempt?: boolean | null;
}): Promise<FoundingStatus> {
  const couponId = process.env.STRIPE_COUPON_FOUNDING20;
  if (!couponId || !process.env.STRIPE_SECRET_KEY) return { configured: false, placesLeft: null, eligible: false };

  let placesLeft: number | null = null;
  try {
    const coupon = await getStripe().coupons.retrieve(couponId);
    if (!coupon.valid) return { configured: true, placesLeft: 0, eligible: false, reason: "All 20 places have gone." };
    placesLeft = coupon.max_redemptions != null ? Math.max(0, coupon.max_redemptions - coupon.times_redeemed) : null;
  } catch (e) {
    console.error("[founding] coupon lookup failed:", e);
    return { configured: false, placesLeft: null, eligible: false };
  }
  if (placesLeft === 0) return { configured: true, placesLeft, eligible: false, reason: "All 20 places have gone." };

  const end = betaEndDate();
  const lock = betaLockDate();
  if (org.stripe_subscription_id) return { configured: true, placesLeft, eligible: false, reason: "It's for a first subscription only." };
  if (end && new Date(org.created_at).getTime() > end.getTime()) {
    return { configured: true, placesLeft, eligible: false, reason: "It's for accounts that joined during the beta." };
  }
  if (lock && Date.now() > lock.getTime()) {
    return { configured: true, placesLeft, eligible: false, reason: "The offer closed 14 days after the beta ended." };
  }
  return { configured: true, placesLeft, eligible: true };
}
