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
  | "norms"              // elite + general-population norm ratings on test reports (Ash, 5 Dec 2026: Squad and up).
                         // Every plan keeps test-vs-test progress, "what it measures / why it matters", DSI and asymmetry.
  | "vbt"                // VBT load-velocity profiles
  | "batch_reports"      // batch report downloads
  | "coach_permissions"  // per-coach roles / permissions
  | "white_label"        // no "Produced using visbuild.co.uk" credit
  | "force_plate_import" // importing test results from force plates / CSV / PDF (Ash, 6 Dec 2026: Performance and up)
  | "sprint_lv_profile"  // resisted-sprint load-velocity graph + sled-mass estimate (Squad and up). Sled logging, testing and zones stay on every plan.
  | "scheduled_reports"  // repeating report reminders per athlete (Performance and up)
  | "gym_screen";        // Gym Screen TV display (0149; Ash 6 Dec 2026: Squad and up)

export const FEATURE_MIN_PLAN: Record<Feature, PlanId> = {
  squad_reports: "squad",
  custom_batteries: "squad",
  bulk_testing: "squad",
  leaderboards: "squad",
  norms: "squad",
  vbt: "performance",
  batch_reports: "performance",
  coach_permissions: "organisation",
  white_label: "organisation",
  force_plate_import: "performance",
  sprint_lv_profile: "squad",
  scheduled_reports: "performance",
  gym_screen: "squad",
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
