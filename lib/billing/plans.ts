// The six launch plans (pricing PDF agreed 2 Dec 2026). THIS IS THE ONE
// PLACE to change a plan's limits, display price or Stripe Price env var.
// The amount actually charged lives in Stripe (Product/Price objects);
// the £ figures here are only for display and must match Stripe.
//
// Pure and dependency-free (no Supabase, no server-only imports) so it can
// be used from client components, API routes and the proxy alike. The
// Stripe Price ids are read from server-only env vars, so they're
// undefined in the browser - use /api/billing/plans for "can this be
// bought yet?".
//
// seatLimit -> organisations.seat_limit (active athletes, enforced by
// check_seat_limit(), 0030). coachLimit -> organisations.coach_seat_limit
// (active coaches, 0050). null = unlimited.

export type BillingInterval = "month" | "year";

export type PlanId = "student" | "coach" | "squad" | "performance" | "organisation" | "network";

export interface PlanTier {
  id: PlanId;
  name: string;
  seatLimit: number | null;
  coachLimit: number | null;
  priceGBP: Record<BillingInterval, number>;
  bestFor: string;
  highlights: string[];
  priceIds: Record<BillingInterval, string | undefined>;
  // Founding 20: 50% off the first annual payment (lib/billing/founding.ts).
  foundingEligible: boolean;
  // Student: only buyable once VIS BUILD has verified the coach is a student
  // (organisations.student_verified_until, checked yearly).
  needsVerification?: boolean;
  // AI actions per calendar month for the whole organisation (0151). A
  // ceiling against runaway use - unlimited coaches otherwise means no
  // organisation-wide limit. ~2p an action, so Performance is ~£60 worst
  // case against £129. Admin → Accounts can override per organisation.
  aiMonthlyAllowance: number;
}

export const PLAN_TIERS: PlanTier[] = [
  {
    id: "student",
    name: "Student",
    seatLimit: 5,
    coachLimit: 1,
    priceGBP: { month: 8, year: 80 },
    bestFor: "Verified students starting out",
    highlights: ["Everything in the core product", "Live Group for up to 6 athletes", "Verified once a year"],
    priceIds: { month: process.env.STRIPE_PRICE_STUDENT_MONTHLY, year: process.env.STRIPE_PRICE_STUDENT_YEARLY },
    foundingEligible: true,
    aiMonthlyAllowance: 300,
    needsVerification: true,
  },
  {
    id: "coach",
    name: "Coach",
    seatLimit: 20,
    coachLimit: 2,
    priceGBP: { month: 24, year: 240 },
    bestFor: "Independent coaches and small client groups",
    highlights: ["Full programming, delivery, testing and individual reporting", "Live Group for up to 6 athletes", "Athlete review presentations", "Your logo and colours, community tools"],
    priceIds: { month: process.env.STRIPE_PRICE_COACH_MONTHLY, year: process.env.STRIPE_PRICE_COACH_YEARLY },
    foundingEligible: true,
    aiMonthlyAllowance: 600,
  },
  {
    id: "squad",
    name: "Squad",
    seatLimit: 75,
    coachLimit: 5,
    priceGBP: { month: 66, year: 660 },
    bestFor: "Single squads and growing coaching teams",
    highlights: ["Live Group with no athlete limit", "Elite and population norm ratings on test reports", "Custom test batteries and bulk testing", "Squad Report, squad presentations, leaderboards and AI highlights", "Gym Screen TV display", "Resisted-sprint load-velocity profiles"],
    priceIds: { month: process.env.STRIPE_PRICE_SQUAD_MONTHLY, year: process.env.STRIPE_PRICE_SQUAD_YEARLY },
    foundingEligible: true,
    aiMonthlyAllowance: 1500,
  },
  {
    id: "performance",
    name: "Performance",
    seatLimit: 250,
    coachLimit: null,
    priceGBP: { month: 129, year: 1290 },
    bestFor: "Performance programmes needing advanced intelligence",
    highlights: ["Force plate and CSV/PDF test import", "VBT load-velocity profiles", "Batch and scheduled reports", "Enhanced branded reports (coming soon)", "Percentiles and change scores (coming soon)"],
    priceIds: { month: process.env.STRIPE_PRICE_PERFORMANCE_MONTHLY, year: process.env.STRIPE_PRICE_PERFORMANCE_YEARLY },
    foundingEligible: false,
    aiMonthlyAllowance: 3000,
  },
  {
    id: "organisation",
    name: "Organisation",
    seatLimit: 500,
    coachLimit: null,
    priceGBP: { month: 179, year: 1790 },
    bestFor: "Multi-squad departments and academies",
    highlights: ["Full white-label", "Priority support", "Cross-squad analytics (coming soon)", "Departments (coming soon)"],
    priceIds: { month: process.env.STRIPE_PRICE_ORGANISATION_MONTHLY, year: process.env.STRIPE_PRICE_ORGANISATION_YEARLY },
    foundingEligible: false,
    aiMonthlyAllowance: 6000,
  },
  {
    id: "network",
    name: "Network",
    seatLimit: 1000,
    coachLimit: null,
    priceGBP: { month: 219, year: 2190 },
    bestFor: "Multi-site and centrally governed programmes",
    highlights: ["Everything in Organisation", "Named support contact", "Network-wide benchmarks and reporting (coming soon)"],
    priceIds: { month: process.env.STRIPE_PRICE_NETWORK_MONTHLY, year: process.env.STRIPE_PRICE_NETWORK_YEARLY },
    foundingEligible: false,
    aiMonthlyAllowance: 12000,
  },
];

// Old Stripe plan ids (before Dec 2026) -> nearest new plan, so an org that
// somehow still carries one keeps sensible access.
const LEGACY: Record<string, PlanId> = { starter: "coach", pro: "squad", unlimited: "performance" };

export function getPlanTier(tierId: string): PlanTier | undefined {
  return PLAN_TIERS.find((t) => t.id === tierId);
}

/** The plan an organisations.plan value means, or null for the beta/trial (full access). */
export function resolvePlan(plan?: string | null): PlanTier | null {
  const key = (plan ?? "trial").trim().toLowerCase();
  return getPlanTier(LEGACY[key] ?? key) ?? null;
}

/** The free beta / trial (no plan yet) - generous, but still a ceiling. */
export const TRIAL_AI_MONTHLY_ALLOWANCE = 1500;

/** Monthly AI actions for an organisation: the admin override, else its plan's. */
export function aiMonthlyAllowance(plan: string | null | undefined, override?: number | null): number {
  if (override != null && override >= 0) return override;
  return resolvePlan(plan)?.aiMonthlyAllowance ?? TRIAL_AI_MONTHLY_ALLOWANCE;
}

export function planRank(id: PlanId): number {
  return PLAN_TIERS.findIndex((t) => t.id === id);
}

export function getTierByPriceId(priceId: string): PlanTier | undefined {
  return PLAN_TIERS.find((t) => t.priceIds.month === priceId || t.priceIds.year === priceId);
}

export function getIntervalByPriceId(priceId: string): BillingInterval | undefined {
  const tier = getTierByPriceId(priceId);
  if (!tier) return undefined;
  if (tier.priceIds.month === priceId) return "month";
  if (tier.priceIds.year === priceId) return "year";
  return undefined;
}

export function formatGBP(n: number): string {
  return `£${n.toLocaleString("en-GB")}`;
}
