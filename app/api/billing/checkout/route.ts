import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase-server";
import { createServiceRoleClient } from "@/lib/supabase-service";
import { getStripe } from "@/lib/stripe";
import { getPlanTier, type BillingInterval } from "@/lib/billing/plans";
import { getFoundingStatus } from "@/lib/billing/founding";

async function getOwner(supabase: Awaited<ReturnType<typeof createClient>>) {
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;
  const { data: coach } = await supabase
    .from("coaches")
    .select("id, organisation_id, role")
    .eq("id", user.id)
    .single();
  if (!coach || coach.role !== "owner") return null;
  return coach;
}

// Starts (or resumes, if a Stripe customer already exists for this
// organisation) a Checkout Session for the requested tier/interval.
// Only the org owner can change billing -- same gate as invite/archive.
export async function POST(req: NextRequest) {
  const { origin } = new URL(req.url);
  const supabase = await createClient();
  const owner = await getOwner(supabase);
  if (!owner) {
    return NextResponse.json({ error: "Only the organisation owner can manage billing" }, { status: 403 });
  }

  const body = await req.json();
  const tierId = typeof body.tier === "string" ? body.tier : "";
  const interval: BillingInterval = body.interval === "year" ? "year" : "month";
  const wantsFounding = body.founding === true;

  const tier = getPlanTier(tierId);
  if (!tier) {
    return NextResponse.json({ error: "Unknown plan" }, { status: 400 });
  }
  const priceId = tier.priceIds[interval];
  if (!priceId) {
    return NextResponse.json({ error: "This plan isn't available yet -- Stripe pricing hasn't been set up for it" }, { status: 500 });
  }

  const service = createServiceRoleClient();
  const { data: org } = await service
    .from("organisations")
    .select("*")
    .eq("id", owner.organisation_id)
    .single();
  if (!org) return NextResponse.json({ error: "Organisation not found" }, { status: 404 });

  // Already paying: plan changes go through Stripe's billing portal, which
  // swaps the price on the existing subscription instead of starting a
  // second one.
  if (org.subscription_status && org.subscription_status !== "canceled") {
    return NextResponse.json({ error: "You already have a plan - use Manage billing to change it." }, { status: 400 });
  }

  if (tier.needsVerification) {
    const today = new Date().toISOString().slice(0, 10);
    if (!org.student_verified_until || org.student_verified_until < today) {
      return NextResponse.json({ error: "The Student plan needs your student status checking first - email support@visbuild.co.uk with proof of study." }, { status: 400 });
    }
  }

  let discounts: { coupon: string }[] | undefined;
  if (wantsFounding) {
    const founding = await getFoundingStatus(org);
    if (!tier.foundingEligible || interval !== "year") {
      return NextResponse.json({ error: "Founding 20 is for annual Student, Coach or Squad plans." }, { status: 400 });
    }
    if (!founding.eligible) {
      return NextResponse.json({ error: founding.reason ?? "The Founding 20 offer isn't available." }, { status: 400 });
    }
    discounts = [{ coupon: process.env.STRIPE_COUPON_FOUNDING20! }];
  }

  const stripe = getStripe();
  let customerId = org?.stripe_customer_id ?? undefined;
  if (!customerId) {
    const customer = await stripe.customers.create({
      metadata: { organisation_id: owner.organisation_id },
    });
    customerId = customer.id;
    await service
      .from("organisations")
      .update({ stripe_customer_id: customerId })
      .eq("id", owner.organisation_id);
  }

  const session = await stripe.checkout.sessions.create({
    mode: "subscription",
    customer: customerId,
    line_items: [{ price: priceId, quantity: 1 }],
    ...(discounts ? { discounts } : {}),
    metadata: { organisation_id: owner.organisation_id, founding: discounts ? "1" : "0" },
    success_url: `${origin}/settings?billing=success`,
    cancel_url: `${origin}/settings?billing=cancelled`,
    subscription_data: {
      metadata: { organisation_id: owner.organisation_id },
    },
  });

  return NextResponse.json({ url: session.url });
}
