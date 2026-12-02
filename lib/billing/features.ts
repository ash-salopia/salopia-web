// Which plan each gated feature starts at (pricing PDF, 2 Dec 2026: "How
// the packages progress"). THIS IS THE ONE PLACE to move a feature between
// plans. Everything not listed here is in every plan.
//
// The beta ("trial") and any unknown plan get everything - never lock an
// existing org out of something it could do yesterday.
//
// Live Group's athlete/device caps live in lib/billing/live-group-limits.ts.

import { resolvePlan, planRank, getPlanTier, type PlanId } from "@/lib/billing/plans";

export type Feature =
  | "squad_reports"      // squad summary reports + squad AI highlights
  | "custom_batteries"   // building your own test batteries
  | "bulk_testing"       // group testing sessions
  | "leaderboards"       // community leaderboards
  | "norms"              // RESERVED for Performance extras still to build: percentiles, positional benchmarks,
                         // change scores. Standard norm ratings + change since last time stay on every plan (Ash, 2 Dec 2026).
  | "vbt"                // VBT load-velocity profiles
  | "batch_reports"      // batch report downloads
  | "coach_permissions"  // per-coach roles / permissions
  | "white_label";       // no "Produced using visbuild.co.uk" credit

export const FEATURE_MIN_PLAN: Record<Feature, PlanId> = {
  squad_reports: "squad",
  custom_batteries: "squad",
  bulk_testing: "squad",
  leaderboards: "squad",
  norms: "performance",
  vbt: "performance",
  batch_reports: "performance",
  coach_permissions: "organisation",
  white_label: "organisation",
};

export function planAllows(plan: string | null | undefined, feature: Feature): boolean {
  const tier = resolvePlan(plan);
  if (!tier) return true; // beta / trial
  return planRank(tier.id) >= planRank(FEATURE_MIN_PLAN[feature]);
}

/** "Squad", "Performance"... for "Available on X" labels. */
export function featurePlanName(feature: Feature): string {
  return getPlanTier(FEATURE_MIN_PLAN[feature])?.name ?? "";
}

/** Strict: only a real plan that includes it (the beta doesn't count). For
 *  things the beta mustn't hand out, like full white-label. */
export function planIncludes(plan: string | null | undefined, feature: Feature): boolean {
  const tier = resolvePlan(plan);
  return !!tier && planRank(tier.id) >= planRank(FEATURE_MIN_PLAN[feature]);
}
