import { createClient } from "@/lib/supabase-server";
import { createServiceRoleClient } from "@/lib/supabase-service";
import { redirect } from "next/navigation";
import CoachShell from "@/components/CoachShell";
import { resolveBranding, DEFAULT_BRANDING } from "@/types/branding";
import { graceDaysRemaining, freeAccessEnds, isReadOnlyRestricted } from "@/lib/billing/access";
import { daysUntil, formatBetaDate } from "@/lib/billing/beta";
import { coachPermissions } from "@/lib/coach-permissions";

export default async function CoachLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const supabase = await createClient();
  const { data: { user }, error: userError } = await supabase.auth.getUser();

  // Only a session the auth server rejects gets here (no session at all is
  // sent to /login by proxy.ts first). It must carry an ?error=, or the
  // proxy - which still sees the old cookie - bounces /login back to the
  // app and the browser loops. Banned = a closed account (0138).
  if (!user) {
    redirect(userError && /banned/i.test(userError.message) ? "/login?error=closed" : "/login?error=signed_out");
  }

  const { data: coach, error: coachError } = await supabase
    .from("coaches")
    .select("*, organisations(id, name, tier, branding, plan, settings, subscription_status, past_due_since)")
    .eq("id", user.id)
    .single();

  if (coachError) {
    console.error("Coach lookup failed:", coachError);
  }

  if (!coach) {
    // The RLS-scoped query above can return no row for two different
    // reasons that need different messaging: genuinely no coach
    // profile, or an archived coach (my_organisation_id() returns
    // NULL for them — see 0051_coach_archive.sql — which makes even
    // their OWN coaches row RLS-invisible, not just other org data).
    // This is the one legitimate service-role exception to
    // distinguish the two, mirroring the pattern already used in
    // lib/auth/ensure-coach-provisioned.ts.
    const service = createServiceRoleClient();
    const { data: archivedCheck } = await service
      .from("coaches")
      .select("archived")
      .eq("id", user.id)
      .maybeSingle();
    redirect(archivedCheck?.archived ? "/login?error=archived" : "/login?error=no_coach_profile");
  }

  const org = coach.organisations;

  // Queried on its own (select *) so a column a migration hasn't added yet
  // can never break the main lookup above and lock everyone out.
  // - closed account (0138, lib/account-closure.ts): log-ins are banned, but
  //   a still-valid session would otherwise carry on until it expires.
  // - free beta ending / ended for an account with no plan (0139).
  let betaBanner: { type: "beta_ending"; daysLeft: number; date: string } | { type: "beta_locked" } | null = null;
  if (org?.id) {
    const { data: full } = await supabase.from("organisations").select("*").eq("id", org.id).maybeSingle();
    if (full?.closed_at) {
      await supabase.auth.signOut();
      redirect("/login?error=closed");
    }
    if (full && !full.subscription_status) {
      const ends = freeAccessEnds(full);
      if (ends && isReadOnlyRestricted(full)) betaBanner = { type: "beta_locked" };
      else if (ends && daysUntil(ends) <= 44) betaBanner = { type: "beta_ending", daysLeft: daysUntil(ends), date: formatBetaDate(ends) };
    }
  }
  const branding = org
    ? resolveBranding({ name: org.name, tier: org.tier ?? "standard", branding: org.branding ?? {}, plan: org.plan })
    : DEFAULT_BRANDING;

  const billingBanner =
    org?.subscription_status === "canceled"
      ? ({ type: "canceled" } as const)
      : org?.subscription_status === "past_due"
      ? ({ type: "past_due", daysLeft: graceDaysRemaining(org) } as const)
      : betaBanner;

  return (
    <CoachShell
      coachName={coach.name}
      coachAvatarUrl={coach.avatar_url}
      orgName={org?.name ?? ""}
      branding={branding}
      billingBanner={billingBanner}
      canManageStore={coach.role === "owner" || coach.can_manage_store === true}
      permissions={coachPermissions(coach, org?.settings ?? null)}
    >
      {children}
    </CoachShell>
  );
}
