"use client";

// ============================================================
// BillingSettings
// Embedded in the Settings page, org-level like TeamSettings /
// BrandingSettings.
//
// Free beta + the six launch plans (lib/billing/plans.ts). The plan grid
// comes from /api/billing/plans; a plan whose Stripe Price isn't set yet
// shows "Available soon" instead of a Choose button. Owners
// subscribe through /api/billing/checkout; an existing subscription is
// changed in Stripe's portal (Manage billing).
// ============================================================

import { useState, useEffect } from "react";
import { getOrganisationBilling, type OrganisationBilling } from "@/lib/data/billing";
import { graceDaysRemaining } from "@/lib/billing/access";
import { betaEndDate, betaLockDate, formatBetaDate } from "@/lib/billing/beta";
import { formatGBP, type BillingInterval } from "@/lib/billing/plans";
import CollapsibleSection from "@/components/CollapsibleSection";

interface PlanOption {
  id: string;
  name: string;
  seatLimit: number | null;
  coachLimit: number | null;
  priceGBP: Record<BillingInterval, number>;
  bestFor: string;
  highlights: string[];
  foundingEligible: boolean;
  needsVerification: boolean;
  available: Record<BillingInterval, boolean>;
}
interface PlansResponse {
  plans: PlanOption[];
  currentPlan: string | null;
  studentVerified: boolean;
  founding: {
    configured: boolean;
    placesLeft: number | null;
    eligible: boolean;
    granted: boolean;
    reason?: string;
    usage?: { sessions: number; activeWeeks: number; accountDays: number };
    rules: { minSessions: number; minWeeks: number; usageWeeks: number; minAccountDays: number };
  };
  billingExempt: boolean;
}

interface Props {
  orgId: string;
  role: "owner" | "coach";
}

export default function BillingSettings({ orgId, role }: Props) {
  const [billing, setBilling] = useState<OrganisationBilling | null>(null);
  const [loading, setLoading] = useState(true);
  const [openingPortal, setOpeningPortal] = useState(false);
  const [error, setError] = useState("");
  const [plans, setPlans] = useState<PlansResponse | null>(null);
  const [interval, setBillingInterval] = useState<BillingInterval>("year");
  const [useFounding, setUseFounding] = useState(true);
  const [choosing, setChoosing] = useState<string | null>(null);

  const isOwner = role === "owner";

  useEffect(() => {
    if (!orgId) return;
    getOrganisationBilling()
      .then(setBilling)
      .catch(() => setError("Could not load billing details"))
      .finally(() => setLoading(false));
    fetch("/api/billing/plans", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => d && setPlans(d))
      .catch(() => {});
  }, [orgId]);

  async function choosePlan(plan: PlanOption) {
    setError("");
    setChoosing(plan.id);
    try {
      const founding = useFounding && interval === "year" && plan.foundingEligible && !!plans?.founding.eligible;
      const res = await fetch("/api/billing/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tier: plan.id, interval, founding }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not start checkout");
      window.location.href = data.url;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not start checkout");
      setChoosing(null);
    }
  }

  async function handleManageBilling() {
    setError("");
    setOpeningPortal(true);
    try {
      const res = await fetch("/api/billing/portal", { method: "POST" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not open billing portal");
      window.location.href = data.url;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not open billing portal");
      setOpeningPortal(false);
    }
  }

  if (loading || !billing) return null;

  const hasSubscription = billing.subscription_status != null;
  const daysLeft = graceDaysRemaining(billing);
  const activeSub = hasSubscription && billing.subscription_status !== "canceled";
  const betaEnd = betaEndDate();
  const betaLock = betaLockDate();
  const foundingOn = !!plans?.founding.eligible;

  return (
    <CollapsibleSection
      title="💳 Billing"
      subtitle="Free during the VIS BUILD beta"
      headerRight={<span style={{ ...s.badge, ...s.badgeTrial }}>Beta</span>}
    >
      {error && <div style={s.error}>{error}</div>}

      {billing.subscription_status === "past_due" && (
        <div style={s.pastDueBanner}>
          Your last payment failed. {daysLeft != null && daysLeft > 0
            ? `You have ${daysLeft} day${daysLeft === 1 ? "" : "s"} to update your card before the account becomes read-only.`
            : "Your account is now read-only until payment is resolved."}
          {isOwner && (
            <button style={s.linkBtn} onClick={handleManageBilling} disabled={openingPortal}>
              Update payment details →
            </button>
          )}
        </div>
      )}

      {billing.subscription_status === "canceled" && (
        <div style={s.pastDueBanner}>
          Your subscription is cancelled and the account is read-only. Contact support to restore full access.
        </div>
      )}

      {activeSub ? (
        <>
          <p style={s.previewText}>
            You&rsquo;re on the <strong>{plans?.plans.find((p) => p.id === billing.plan)?.name ?? billing.plan}</strong> plan
            {billing.billing_interval ? ` (${billing.billing_interval === "year" ? "annual" : "monthly"})` : ""}. Change plan,
            card or cancel in Manage billing.
          </p>
          {isOwner && (
            <button style={s.manageBtn} onClick={handleManageBilling} disabled={openingPortal}>
              {openingPortal ? "Opening…" : "Manage billing"}
            </button>
          )}
        </>
      ) : (
        <>
          <div style={s.previewBox}>
            <p style={s.previewText}>
              <strong>VIS BUILD is free during the beta.</strong> Every feature is unlocked and no card is needed.
              {betaEnd && betaLock
                ? ` The beta ends on ${formatBetaDate(betaEnd)}. Choose a plan by ${formatBetaDate(betaLock)} to keep making changes - your data stays either way.`
                : " There's no automatic charge when it ends - you only pay if you choose a plan."}
            </p>
            {plans?.billingExempt && <p style={s.previewText}>This account doesn&rsquo;t need a plan.</p>}
          </div>

          {plans && !plans.billingExempt && (
            <>
              <div style={s.intervalRow}>
                {(["month", "year"] as BillingInterval[]).map((iv) => (
                  <button key={iv} style={{ ...s.intervalBtn, ...(interval === iv ? s.intervalBtnOn : {}) }} onClick={() => setBillingInterval(iv)}>
                    {iv === "month" ? "Monthly" : "Annual - 2 months free"}
                  </button>
                ))}
              </div>

              {!foundingOn && plans.founding.configured && plans.founding.usage && (plans.founding.placesLeft ?? 1) > 0 && (
                <div style={{ ...s.previewBox, marginBottom: 10 }}>
                  <p style={s.previewText}>
                    <strong>Founding 20</strong> - half price for your first year, for beta accounts actively using VIS BUILD
                    {plans.founding.placesLeft != null ? ` (${plans.founding.placesLeft} place${plans.founding.placesLeft === 1 ? "" : "s"} left)` : ""}.
                  </p>
                  <p style={{ ...s.previewText, margin: 0 }}>
                    Your athletes have logged {Math.min(plans.founding.usage.sessions, plans.founding.rules.minSessions)} of {plans.founding.rules.minSessions} sessions,
                    in {Math.min(plans.founding.usage.activeWeeks, plans.founding.rules.minWeeks)} of {plans.founding.rules.minWeeks} different weeks
                    (last {plans.founding.rules.usageWeeks} weeks)
                    {plans.founding.usage.accountDays < plans.founding.rules.minAccountDays ? `, and the account needs to be ${plans.founding.rules.minAccountDays} days old` : ""}.
                  </p>
                </div>
              )}

              {foundingOn && (
                <div style={s.foundingBox}>
                  <strong>Founding 20{plans.founding.placesLeft != null ? ` - ${plans.founding.placesLeft} place${plans.founding.placesLeft === 1 ? "" : "s"} left` : ""}.</strong>{" "}
                  Half price for your first year on an annual Student, Coach or Squad plan - lock it in now, before the places go. Your 12 months start the day you subscribe, then it renews at the standard annual price unless you cancel.
                  {interval === "year" ? (
                    <label style={s.foundingTick}>
                      <input type="checkbox" checked={useFounding} onChange={(e) => setUseFounding(e.target.checked)} />
                      Use my Founding 20 place
                    </label>
                  ) : (
                    <div style={{ marginTop: 6 }}>Switch to Annual to use it.</div>
                  )}
                </div>
              )}

              <div style={s.planGrid}>
                {plans.plans.map((p) => {
                  const price = p.priceGBP[interval];
                  const founding = foundingOn && useFounding && interval === "year" && p.foundingEligible;
                  const needsCheck = p.needsVerification && !plans.studentVerified;
                  return (
                    <div key={p.id} style={s.planCard}>
                      <div style={s.planName}>{p.name}</div>
                      <div style={s.planPrice}>
                        {founding ? (
                          <><span style={s.strike}>{formatGBP(price)}</span> {formatGBP(price / 2)}<span style={s.per}> first year</span></>
                        ) : (
                          <>{formatGBP(price)}<span style={s.per}>/{interval === "month" ? "month" : "year"}</span></>
                        )}
                      </div>
                      <div style={s.planLimits}>
                        {p.seatLimit?.toLocaleString("en-GB") ?? "Unlimited"} athletes · {p.coachLimit ?? "Unlimited"} coach{p.coachLimit === 1 ? "" : "es"}
                      </div>
                      <div style={s.planBestFor}>{p.bestFor}</div>
                      <ul style={s.planList}>{p.highlights.map((h) => <li key={h}>{h}</li>)}</ul>
                      {!isOwner ? null : !p.available[interval] ? (
                        <div style={s.planSoon}>Available soon</div>
                      ) : needsCheck ? (
                        <a style={s.planSoon} href="mailto:support@visbuild.co.uk?subject=Student%20plan%20verification">Email proof of study to unlock</a>
                      ) : (
                        <button style={s.chooseBtn} onClick={() => choosePlan(p)} disabled={!!choosing}>
                          {choosing === p.id ? "Opening…" : `Choose ${p.name}`}
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
              <p style={s.smallPrint}>
                Prices in GBP. Only active athletes use a seat; archived athletes don&rsquo;t. Reach a limit and you move up a
                plan - there are no per-athlete charges. Running a larger programme? We have up to 5 beta partnerships on
                Performance, Organisation and Network - email support@visbuild.co.uk. Full details: Help &rarr; Pricing &amp; the beta.
              </p>
            </>
          )}
        </>
      )}

      {!isOwner && (
        <div style={s.readOnlyNote}>Only the organisation owner manages billing.</div>
      )}
    </CollapsibleSection>
  );
}

const s: Record<string, React.CSSProperties> = {
  badge: { borderRadius: 8, padding: "4px 10px", fontSize: 11, fontWeight: 700, flexShrink: 0 },
  badgeTrial: { background: "var(--ink)", color: "var(--mute)", border: "1px solid var(--line)" },
  error: { background: "#2a0c0c", color: "#FF6B6B", borderRadius: 8, padding: "10px 12px", fontSize: 13, marginBottom: 12 },
  pastDueBanner: { background: "#2a1e00", border: "1px solid #F59E0B44", color: "#F59E0B", borderRadius: 8, padding: "10px 12px", fontSize: 13, lineHeight: 1.5, marginBottom: 16, display: "flex", flexDirection: "column" as const, alignItems: "flex-start", gap: 6 },
  previewBox: { background: "var(--panel)", border: "1px solid var(--line)", borderRadius: 10, padding: "12px 14px" },
  previewText: { fontSize: 13, color: "var(--mute)", lineHeight: 1.6, margin: "0 0 8px" },
  readOnlyNote: { fontSize: 12, color: "var(--mute)", marginTop: 8 },
  linkBtn: { background: "transparent", border: "none", color: "#F59E0B", fontSize: 13, fontWeight: 700, cursor: "pointer", padding: 0, textDecoration: "underline" },
  intervalRow: { display: "flex", gap: 6, margin: "14px 0 10px", flexWrap: "wrap" as const },
  intervalBtn: { background: "var(--ink)", border: "1px solid var(--line)", color: "var(--mute)", borderRadius: 8, padding: "7px 12px", fontSize: 13, fontWeight: 600, cursor: "pointer" },
  intervalBtnOn: { background: "var(--accent-dim)", borderColor: "var(--accent)", color: "var(--accent)" },
  foundingBox: { background: "#0f2a1c", border: "1px solid #22c55e55", color: "#bbf7d0", borderRadius: 10, padding: "10px 12px", fontSize: 13, lineHeight: 1.5, marginBottom: 10 },
  foundingTick: { display: "flex", alignItems: "center", gap: 8, marginTop: 8, fontWeight: 600, cursor: "pointer" },
  planGrid: { display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(190px, 1fr))", gap: 10 },
  planCard: { background: "var(--panel)", border: "1px solid var(--line)", borderRadius: 12, padding: 14, display: "flex", flexDirection: "column" as const, gap: 6 },
  planName: { fontSize: 15, fontWeight: 700, color: "var(--text)" },
  planPrice: { fontSize: 20, fontWeight: 800, color: "var(--text)" },
  strike: { textDecoration: "line-through", color: "var(--mute)", fontSize: 14, fontWeight: 600 },
  per: { fontSize: 12, fontWeight: 600, color: "var(--mute)" },
  planLimits: { fontSize: 12, fontWeight: 600, color: "var(--accent)" },
  planBestFor: { fontSize: 12, color: "var(--mute)", lineHeight: 1.4 },
  planList: { margin: "2px 0 6px", paddingLeft: 16, fontSize: 12, color: "var(--mute)", lineHeight: 1.5, flex: 1 },
  planSoon: { fontSize: 12, color: "var(--mute)", fontStyle: "italic" },
  chooseBtn: { background: "var(--accent)", color: "#0a1420", border: "none", borderRadius: 8, padding: "8px 12px", fontSize: 13, fontWeight: 700, cursor: "pointer" },
  smallPrint: { fontSize: 12, color: "var(--mute)", lineHeight: 1.5, marginTop: 10 },
  manageBtn: { background: "transparent", border: "1px solid var(--line)", color: "var(--text)", borderRadius: 8, padding: "9px 16px", fontSize: 13, fontWeight: 600, cursor: "pointer" },
};
