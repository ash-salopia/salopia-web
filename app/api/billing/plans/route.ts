import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase-server";
import { PLAN_TIERS } from "@/lib/billing/plans";
import { getFoundingStatus } from "@/lib/billing/founding";

export const dynamic = "force-dynamic";

// GET - the plan picker in Settings -> Billing: every plan, whether it can
// be bought yet (its Stripe Price ids are set), Student verification and the
// Founding 20 offer for this organisation.
export async function GET() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { data: coach } = await supabase.from("coaches").select("organisation_id").eq("id", user.id).single();
  if (!coach) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const { data: org } = await supabase.from("organisations").select("*").eq("id", coach.organisation_id).single();
  if (!org) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const today = new Date().toISOString().slice(0, 10);
  const founding = await getFoundingStatus(org);

  return NextResponse.json({
    plans: PLAN_TIERS.map((t) => ({
      id: t.id,
      name: t.name,
      seatLimit: t.seatLimit,
      coachLimit: t.coachLimit,
      priceGBP: t.priceGBP,
      bestFor: t.bestFor,
      highlights: t.highlights,
      foundingEligible: t.foundingEligible,
      needsVerification: !!t.needsVerification,
      available: { month: !!t.priceIds.month, year: !!t.priceIds.year },
    })),
    currentPlan: org.subscription_status && org.subscription_status !== "canceled" ? org.plan : null,
    studentVerified: !!org.student_verified_until && org.student_verified_until >= today,
    founding,
    billingExempt: !!org.billing_exempt,
  });
}
