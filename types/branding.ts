// ============================================================
// Branding types
// ============================================================

import { planIncludes } from "@/lib/billing/features";

export type OrgTier = 'standard' | 'premium';
// See lib/logo-tone.ts - keeps a white/dark logo visible on reports.
export type LogoTone = 'light' | 'dark' | 'opaque';
export type LogoBackdrop = 'auto' | 'dark' | 'white' | 'none';

export interface OrgBranding {
  brand_name?: string;       // premium: replaces "VIS BUILD"
  logo_url?: string;         // both: logo image URL
  primary_color?: string;    // both: hex accent colour
  primary_color_dim?: string;// both: dim version for backgrounds
  show_powered_by?: boolean; // premium: show "Powered by VISBUILD.CO.UK" footer
  logo_tone?: LogoTone;      // detected from the logo's pixels on upload
  logo_backdrop?: LogoBackdrop; // owner's override for the backing behind the logo
}

export interface OrgWithBranding {
  id: string;
  name: string;
  tier: OrgTier;
  branding: OrgBranding;
}

// Resolved branding — what the UI actually uses
export interface ResolvedBranding {
  // Display name in header
  displayName: string;         // premium: brand_name; standard: "VIS BUILD"
  showOrgName: boolean;        // standard: true (shows "VIS BUILD · OrgName"); premium: false
  logoUrl: string | null;      // both tiers
  primaryColor: string;        // hex
  primaryColorDim: string;     // hex — for button backgrounds etc.
  isPremium: boolean;          // full white-label: tier 'premium' or an Organisation+ plan
  showPoweredBy: boolean;      // premium: optional footer credit
  // "Produced using visbuild.co.uk" at the foot of reports - always, except
  // full white-label without the powered-by option (pricing PDF, Dec 2026).
  showReportCredit: boolean;
  logoTone: LogoTone | null;
  logoBackdrop: LogoBackdrop;
}

export const DEFAULT_BRANDING: ResolvedBranding = {
  displayName: "VIS BUILD",
  showOrgName: true,
  logoUrl: null,
  primaryColor: "#00d4ff",
  primaryColorDim: "#002233",
  isPremium: false,
  showPoweredBy: false,
  showReportCredit: true,
  logoTone: null,
  logoBackdrop: "auto",
};

export function resolveBranding(
  org: { name: string; tier: OrgTier; branding: OrgBranding; plan?: string | null }
): ResolvedBranding {
  const isPremium = org.tier === 'premium' || planIncludes(org.plan, "white_label");
  const b = org.branding ?? {};

  return {
    displayName: isPremium && b.brand_name ? b.brand_name : "VIS BUILD",
    showOrgName: !isPremium,
    // Logo on every plan (pricing PDF, Dec 2026); brand name / no VIS BUILD
    // wordmark stays premium (full white-label, Organisation plan).
    logoUrl: b.logo_url ?? null,
    primaryColor: b.primary_color ?? DEFAULT_BRANDING.primaryColor,
    primaryColorDim: b.primary_color_dim ?? DEFAULT_BRANDING.primaryColorDim,
    isPremium,
    showPoweredBy: isPremium ? (b.show_powered_by ?? false) : false,
    showReportCredit: !isPremium || (b.show_powered_by ?? false),
    logoTone: b.logo_tone ?? null,
    logoBackdrop: b.logo_backdrop ?? "auto",
  };
}
