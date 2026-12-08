import { NextRequest, NextResponse } from "next/server";
import { createServiceRoleClient } from "@/lib/supabase-service";
import { requirePlatformAdmin } from "@/lib/admin/guard";
import { PLAN_TIERS, aiMonthlyAllowance, type PlanId } from "@/lib/billing/plans";
import { monthStartUtc } from "@/lib/ai/allowance";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// VIS BUILD admin → Accounts (0151). Every organisation with its plan,
// limits, usage and admin note; set plan, athlete / coach limits, free
// (billing_exempt), a label / note and an AI allowance override by hand.
// Service role throughout - the billing columns are locked to coaches.

const BETA_PLANS = ["trial", "founder"];

export async function GET() {
  const g = await requirePlatformAdmin();
  if ("error" in g) return g.error;
  const sb = createServiceRoleClient();

  const [{ data: orgs }, { data: coaches }, { data: athletes }, { data: admin }, { data: usage }] = await Promise.all([
    sb.from("organisations").select("id, name, plan, seat_limit, coach_seat_limit, billing_exempt, subscription_status, stripe_subscription_id, created_at").order("created_at", { ascending: false }),
    sb.from("coaches").select("organisation_id, email, role, archived"),
    sb.from("athletes").select("organisation_id").eq("archived", false),
    sb.from("org_admin").select("organisation_id, label, note, ai_monthly_limit, updated_at, updated_by"),
    sb.from("ai_usage").select("organisation_id").gte("created_at", monthStartUtc().toISOString()).limit(100000),
  ]);

  const count = <T extends { organisation_id: string }>(rows: T[] | null, keep: (r: T) => boolean = () => true) => {
    const m = new Map<string, number>();
    for (const r of rows ?? []) if (keep(r)) m.set(r.organisation_id, (m.get(r.organisation_id) ?? 0) + 1);
    return m;
  };
  const athleteCount = count(athletes);
  const coachCount = count(coaches, (c) => !c.archived);
  const aiUsed = count(usage as { organisation_id: string }[] | null);
  const adminBy = new Map((admin ?? []).map((a) => [a.organisation_id, a]));

  return NextResponse.json({
    plans: PLAN_TIERS.map((t) => ({ id: t.id, name: t.name, seatLimit: t.seatLimit, coachLimit: t.coachLimit, aiMonthlyAllowance: t.aiMonthlyAllowance, monthly: t.priceGBP.month })),
    accounts: (orgs ?? []).map((o) => {
      const a = adminBy.get(o.id);
      const team = (coaches ?? []).filter((c) => c.organisation_id === o.id && !c.archived);
      return {
        id: o.id,
        name: o.name,
        owner: team.find((c) => c.role === "owner")?.email ?? team[0]?.email ?? null,
        coachEmails: team.map((c) => c.email).filter(Boolean),
        plan: o.plan,
        seatLimit: o.seat_limit,
        coachSeatLimit: o.coach_seat_limit,
        billingExempt: !!o.billing_exempt,
        stripeActive: !!o.stripe_subscription_id && ["active", "trialing", "past_due"].includes(o.subscription_status ?? ""),
        athletes: athleteCount.get(o.id) ?? 0,
        coaches: coachCount.get(o.id) ?? 0,
        aiUsed: aiUsed.get(o.id) ?? 0,
        aiAllowance: aiMonthlyAllowance(o.plan, a?.ai_monthly_limit ?? null),
        aiOverride: a?.ai_monthly_limit ?? null,
        label: a?.label ?? null,
        note: a?.note ?? null,
        adminUpdated: a ? { at: a.updated_at, by: a.updated_by } : null,
        createdAt: o.created_at,
      };
    }),
  });
}

const posInt = (v: unknown): number | null | undefined => {
  if (v === null || v === "") return null;
  if (v === undefined) return undefined;
  const n = Number(v);
  return Number.isInteger(n) && n >= 0 && n <= 1_000_000 ? n : undefined;
};

export async function PATCH(req: NextRequest) {
  const g = await requirePlatformAdmin();
  if ("error" in g) return g.error;
  const body = await req.json().catch(() => null);
  if (!body?.orgId || typeof body.orgId !== "string") return NextResponse.json({ error: "Missing account" }, { status: 400 });

  const plan = String(body.plan ?? "");
  if (!BETA_PLANS.includes(plan) && !PLAN_TIERS.some((t) => t.id === (plan as PlanId))) {
    return NextResponse.json({ error: "Unknown plan" }, { status: 400 });
  }
  const seatLimit = posInt(body.seatLimit);
  const coachSeatLimit = posInt(body.coachSeatLimit);
  const aiLimit = posInt(body.aiMonthlyLimit);
  if (seatLimit === undefined || coachSeatLimit === undefined || aiLimit === undefined) {
    return NextResponse.json({ error: "Limits must be whole numbers (or blank for no limit / plan default)" }, { status: 400 });
  }

  const sb = createServiceRoleClient();
  const { error } = await sb.from("organisations").update({
    plan,
    seat_limit: seatLimit,
    coach_seat_limit: coachSeatLimit,
    billing_exempt: !!body.billingExempt,
  }).eq("id", body.orgId);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const { error: adminErr } = await sb.from("org_admin").upsert({
    organisation_id: body.orgId,
    label: (String(body.label ?? "").trim() || null),
    note: (String(body.note ?? "").trim() || null),
    ai_monthly_limit: aiLimit,
    updated_at: new Date().toISOString(),
    updated_by: g.email,
  });
  if (adminErr) {
    const hint = /org_admin/.test(adminErr.message) ? " Run migration 0151 to save labels, notes and AI allowances." : "";
    return NextResponse.json({ error: `Plan and limits saved, but not the note/AI allowance: ${adminErr.message}.${hint}` }, { status: 500 });
  }
  return NextResponse.json({ ok: true });
}
