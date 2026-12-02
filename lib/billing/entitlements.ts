// Which report capabilities a subscription plan unlocks - a thin view over
// lib/billing/features.ts (the one place plans and features are mapped).
// The beta ("trial") and any unknown plan get full access.
//
// NOTE: enforcement is UI-only. Every report in this app is generated
// client-side (HTML window.print() or @react-pdf/renderer in the
// browser), and the underlying test_results are already RLS-readable by
// the coach — there's no server render path to gate.

import { planAllows, featurePlanName } from "@/lib/billing/features";

export type ReportCapability = "athlete_reports" | "squad_summary" | "batch_reports";

export function planReportCapabilities(plan?: string | null): Set<ReportCapability> {
  const caps: ReportCapability[] = ["athlete_reports"];
  if (planAllows(plan, "squad_reports")) caps.push("squad_summary");
  if (planAllows(plan, "batch_reports")) caps.push("batch_reports");
  return new Set(caps);
}

// Shown next to a locked menu item ("🔒 Squad").
export const CAPABILITY_MIN_PLAN: Record<ReportCapability, string> = {
  athlete_reports: "Student",
  squad_summary: featurePlanName("squad_reports"),
  batch_reports: featurePlanName("batch_reports"),
};
