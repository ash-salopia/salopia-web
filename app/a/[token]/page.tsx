import { notFound } from "next/navigation";
import { mergeOrgSettings, selectOrgSettingsRow } from "@/lib/data/settings";
import { getAthleteByShareToken, getAthleteSessions } from "@/lib/data/athlete-share-link";
import AthleteLinkShell from "@/components/AthleteLinkShell";
import { createClient } from "@/lib/supabase-server";
import { resolveBranding, DEFAULT_BRANDING } from "@/types/branding";

// Force this route to re-render on every request — never serve a cached
// version. Without this, Next.js 14's Data Cache can hold stale Supabase
// fetch results so coach-side session edits don't show on athlete refresh.
export const dynamic = "force-dynamic";

export default async function AthleteLinkPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  const athlete = await getAthleteByShareToken(token);
  // Deliberately the same 404 page whether the token is malformed,
  // expired (regenerated), or never existed — never reveal which,
  // since that distinction could help someone probe for valid tokens.
  if (!athlete) notFound();

  const sessions = await getAthleteSessions(athlete.id);

  // Fetch org branding
  const supabase = await createClient();
  const { data: org } = await supabase
    .from("organisations")
    .select("name, tier, branding, plan")
    .eq("id", athlete.organisation_id)
    .single();

  const branding = org
    ? resolveBranding({ name: org.name, tier: org.tier ?? "standard", branding: org.branding ?? {}, plan: org.plan })
    : DEFAULT_BRANDING;

  // Fetch org settings
  const { data: orgSettings } = await supabase
    .from("organisations")
    .select("settings")
    .eq("id", athlete.organisation_id)
    .single();
  const s = orgSettings?.settings as any ?? {};
  const orgHyroxEnabled = s.hyrox_enabled !== false;
  const hyroxEnabled = orgHyroxEnabled && (athlete as any).hyrox_enabled !== false;
  const reflectionEnabled = s.reflection_enabled !== false;
  const challengesEnabled = s.challenges_enabled !== false && (athlete as any).challenges_enabled !== false;
  // Through mergeOrgSettings, like every other reader: load monitoring is
  // forced off in the beta (feature previews, 0148, are coach-side only).
  const settingsRow = await selectOrgSettingsRow(supabase, athlete.organisation_id);
  const loadMonitoringEnabled = mergeOrgSettings(settingsRow?.settings, settingsRow?.plan ?? null).load_monitoring_enabled;

  return <AthleteLinkShell athlete={athlete} sessions={sessions} token={token} branding={branding} hyroxEnabled={hyroxEnabled} reflectionEnabled={reflectionEnabled} challengesEnabled={challengesEnabled} loadMonitoringEnabled={loadMonitoringEnabled} />;
}
