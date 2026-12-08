"use client";

// VIS BUILD admin → Accounts (0151). Set any organisation's plan, athlete
// and coach limits, free (never billed), a label / note, and its monthly
// AI allowance - e.g. a university lecturer on a free Performance plan
// capped at 20 athletes. VIS BUILD admins only (PLATFORM_ADMIN_EMAILS).

import { Fragment, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import Icon from "@/components/ui/Icon";

interface Plan { id: string; name: string; seatLimit: number | null; coachLimit: number | null; aiMonthlyAllowance: number; monthly: number }
interface Account {
  id: string; name: string; owner: string | null; coachEmails: string[];
  plan: string; seatLimit: number | null; coachSeatLimit: number | null; billingExempt: boolean; stripeActive: boolean;
  athletes: number; coaches: number; aiUsed: number; aiAllowance: number; aiOverride: number | null;
  label: string | null; note: string | null; adminUpdated: { at: string; by: string } | null; createdAt: string;
}
interface Draft {
  plan: string; seatLimit: string; coachSeatLimit: string; billingExempt: boolean;
  label: string; note: string; aiMonthlyLimit: string;
}

const BETA = "trial";
const LABELS = ["Education", "Partner", "Founding", "Internal"];
const num = (v: number | null) => (v == null ? "" : String(v));

export default function AdminAccountsPage() {
  const [plans, setPlans] = useState<Plan[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);
  const [flash, setFlash] = useState("");

  const load = async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/admin/accounts", { cache: "no-store" });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? "Could not load accounts");
      setPlans(json.plans);
      setAccounts(json.accounts);
      setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load accounts");
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => { load(); }, []);

  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    if (!s) return accounts;
    return accounts.filter((a) =>
      a.name.toLowerCase().includes(s) || (a.label ?? "").toLowerCase().includes(s) || a.coachEmails.some((e) => e?.toLowerCase().includes(s)));
  }, [accounts, q]);

  const planOf = (id: string) => plans.find((p) => p.id === id);
  const planName = (id: string) => planOf(id)?.name ?? (id === "founder" ? "Beta (founder)" : "Beta");

  const open = (a: Account) => {
    if (openId === a.id) { setOpenId(null); return; }
    setOpenId(a.id);
    setFlash("");
    setDraft({
      plan: planOf(a.plan) ? a.plan : a.plan || BETA,
      seatLimit: num(a.seatLimit), coachSeatLimit: num(a.coachSeatLimit), billingExempt: a.billingExempt,
      label: a.label ?? "", note: a.note ?? "", aiMonthlyLimit: num(a.aiOverride),
    });
  };

  const set = (patch: Partial<Draft>) => setDraft((d) => (d ? { ...d, ...patch } : d));

  const applyPlanLimits = (planId: string) => {
    const p = planOf(planId);
    set({ plan: planId, seatLimit: num(p?.seatLimit ?? null), coachSeatLimit: num(p?.coachLimit ?? null) });
  };

  const education = () => set({
    plan: "performance", seatLimit: "20", coachSeatLimit: "2", billingExempt: true, label: "Education",
  });

  const save = async (a: Account) => {
    if (!draft) return;
    setSaving(true);
    setFlash("");
    try {
      const res = await fetch("/api/admin/accounts", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orgId: a.id, ...draft }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error ?? "Could not save");
      setFlash("Saved");
    } catch (e) {
      setFlash(e instanceof Error ? e.message : "Could not save");
    } finally {
      setSaving(false);
      await load(); // a partial save still changes the plan / limits
    }
  };

  return (
    <div style={s.page}>
      <div style={s.head}>
        <div>
          <h1 style={s.title}>Accounts</h1>
          <div style={s.muted}>VIS BUILD admin · set plans, limits and free accounts by hand</div>
        </div>
        <Link href="/admin/exercise-videos" style={s.ghostBtn}><Icon name="video" size={14} style={{ marginRight: 6 }} />Exercise videos admin</Link>
      </div>

      {error && <div style={s.errorBox}>{error}</div>}

      <input style={s.search} placeholder="Search by organisation, coach email or label…" value={q} onChange={(e) => setQ(e.target.value)} />

      {loading && !accounts.length ? <div style={s.muted}>Loading…</div> : (
        <div style={s.tableWrap}>
          <table style={s.table}>
            <thead>
              <tr>
                {["Organisation", "Plan", "Athletes", "Coaches", "AI this month", ""].map((h) => <th key={h} style={s.th}>{h}</th>)}
              </tr>
            </thead>
            <tbody>
              {shown.map((a) => {
                const aiPct = a.aiAllowance ? a.aiUsed / a.aiAllowance : 0;
                const over = (limit: number | null, n: number) => limit != null && n > limit;
                return (
                  <Fragment key={a.id}>
                    <tr style={{ ...s.tr, ...(openId === a.id ? s.trOpen : {}) }} onClick={() => open(a)}>
                      <td style={s.td}>
                        <div style={s.orgName}>
                          {a.name}
                          {a.label && <span style={s.labelChip}>{a.label}</span>}
                        </div>
                        <div style={s.small}>{a.owner ?? "no coach"}</div>
                      </td>
                      <td style={s.td}>
                        <div style={{ fontWeight: 700 }}>{planName(a.plan)}</div>
                        <div style={{ display: "flex", gap: 4, marginTop: 3, flexWrap: "wrap" }}>
                          {a.billingExempt && <span style={{ ...s.badge, ...s.badgeFree }}>Free</span>}
                          {a.stripeActive && <span style={{ ...s.badge, ...s.badgeStripe }}>Stripe</span>}
                        </div>
                      </td>
                      <td style={{ ...s.td, color: over(a.seatLimit, a.athletes) ? "#FF6B6B" : undefined }}>{a.athletes} / {a.seatLimit ?? "∞"}</td>
                      <td style={{ ...s.td, color: over(a.coachSeatLimit, a.coaches) ? "#FF6B6B" : undefined }}>{a.coaches} / {a.coachSeatLimit ?? "∞"}</td>
                      <td style={s.td}>
                        <div style={{ fontVariantNumeric: "tabular-nums" }}>{a.aiUsed.toLocaleString("en-GB")} / {a.aiAllowance.toLocaleString("en-GB")}</div>
                        <div style={s.meter}><div style={{ ...s.meterFill, width: `${Math.min(100, aiPct * 100)}%`, background: aiPct >= 0.9 ? "#FF6B6B" : aiPct >= 0.7 ? "var(--warn)" : "var(--accent)" }} /></div>
                      </td>
                      <td style={{ ...s.td, color: "var(--mute)", textAlign: "right" }}>{openId === a.id ? "▲" : "Edit ▾"}</td>
                    </tr>
                    {openId === a.id && draft && (
                      <tr>
                        <td colSpan={6} style={s.editorCell}>
                          <Editor
                            account={a} draft={draft} plans={plans} set={set} applyPlanLimits={applyPlanLimits}
                            education={education} save={() => save(a)} saving={saving} flash={flash}
                          />
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
              {!shown.length && <tr><td colSpan={6} style={{ ...s.td, color: "var(--mute)" }}>No accounts match.</td></tr>}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function Editor({ account, draft, plans, set, applyPlanLimits, education, save, saving, flash }: {
  account: Account; draft: Draft; plans: Plan[];
  set: (p: Partial<Draft>) => void; applyPlanLimits: (id: string) => void; education: () => void;
  save: () => void; saving: boolean; flash: string;
}) {
  const plan = plans.find((p) => p.id === draft.plan);
  const planAllowance = plan?.aiMonthlyAllowance ?? 1500;
  const seat = draft.seatLimit === "" ? null : Number(draft.seatLimit);
  const coachSeat = draft.coachSeatLimit === "" ? null : Number(draft.coachSeatLimit);

  return (
    <div style={s.editor}>
      <div style={s.presetRow}>
        <span style={s.small}>Quick set:</span>
        <button style={s.chip} onClick={education}>Education - free Performance, 20 athletes, 2 coaches</button>
        {plan && <button style={s.chip} onClick={() => applyPlanLimits(draft.plan)}>Use {plan.name} limits</button>}
      </div>

      <div style={s.grid}>
        <label style={s.field}>Plan
          <select style={s.input} value={draft.plan} onChange={(e) => set({ plan: e.target.value })}>
            <option value="trial">Beta - everything unlocked</option>
            {account.plan === "founder" && <option value="founder">Beta (founder) - everything unlocked</option>}
            {plans.map((p) => <option key={p.id} value={p.id}>{p.name} - £{p.monthly}/month</option>)}
          </select>
        </label>
        <label style={s.field}>Athlete limit
          <input style={s.input} inputMode="numeric" placeholder="No limit" value={draft.seatLimit} onChange={(e) => set({ seatLimit: e.target.value.replace(/\D/g, "") })} />
        </label>
        <label style={s.field}>Coach limit
          <input style={s.input} inputMode="numeric" placeholder="No limit" value={draft.coachSeatLimit} onChange={(e) => set({ coachSeatLimit: e.target.value.replace(/\D/g, "") })} />
        </label>
        <label style={s.field}>AI actions / month
          <input style={s.input} inputMode="numeric" placeholder={`Plan default (${planAllowance.toLocaleString("en-GB")})`} value={draft.aiMonthlyLimit} onChange={(e) => set({ aiMonthlyLimit: e.target.value.replace(/\D/g, "") })} />
        </label>
      </div>

      <label style={s.checkRow}>
        <input type="checkbox" checked={draft.billingExempt} onChange={(e) => set({ billingExempt: e.target.checked })} style={{ accentColor: "var(--accent)" }} />
        <span><b>Free</b> - never asked to pay, never goes read-only when the beta ends</span>
      </label>

      <div style={s.grid}>
        <label style={s.field}>Label
          <input style={s.input} placeholder="e.g. Education" value={draft.label} onChange={(e) => set({ label: e.target.value })} />
          <span style={{ display: "flex", gap: 4, flexWrap: "wrap", marginTop: 4 }}>
            {LABELS.map((l) => <button key={l} type="button" style={s.miniChip} onClick={() => set({ label: l })}>{l}</button>)}
          </span>
        </label>
        <label style={{ ...s.field, gridColumn: "span 3" }}>Note (only VIS BUILD admins see this)
          <textarea style={{ ...s.input, minHeight: 62, resize: "vertical" }} placeholder="Why this account is set up this way, who agreed it, when to review" value={draft.note} onChange={(e) => set({ note: e.target.value })} />
        </label>
      </div>

      {account.stripeActive && (
        <div style={s.warn}><Icon name="alert" size={14} style={{ marginRight: 6 }} />This account pays through Stripe. Stripe resets the plan and limits the next time the subscription changes or renews - cancel or change it in Stripe as well.</div>
      )}
      {seat != null && account.athletes > seat && (
        <div style={s.warn}><Icon name="alert" size={14} style={{ marginRight: 6 }} />They have {account.athletes} active athletes - over the new limit of {seat}. Nobody is removed, but they can't add more until they archive some.</div>
      )}
      {coachSeat != null && account.coaches > coachSeat && (
        <div style={s.warn}><Icon name="alert" size={14} style={{ marginRight: 6 }} />They have {account.coaches} coaches - over the new limit of {coachSeat}. Nobody is removed, but they can't invite more.</div>
      )}

      <div style={s.saveRow}>
        {account.adminUpdated && <span style={s.small}>Last changed by {account.adminUpdated.by} on {new Date(account.adminUpdated.at).toLocaleDateString("en-GB")}</span>}
        <span style={{ flex: 1 }} />
        {flash && <span style={{ ...s.small, color: flash === "Saved" ? "var(--good)" : "#FF6B6B", fontWeight: 700 }}>{flash}</span>}
        <button style={s.primaryBtn} disabled={saving} onClick={save}>{saving ? "Saving…" : "Save account"}</button>
      </div>
    </div>
  );
}

const s: Record<string, React.CSSProperties> = {
  page: { maxWidth: 1100 },
  head: { display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12, flexWrap: "wrap", marginBottom: 16 },
  title: { fontFamily: "'Barlow Condensed', sans-serif", fontSize: 28, fontWeight: 700, margin: 0 },
  muted: { fontSize: 13, color: "var(--mute)" },
  small: { fontSize: 12, color: "var(--mute)" },
  errorBox: { background: "#2a0c0c", border: "1px solid #FF6B6B44", color: "#FF6B6B", borderRadius: 8, padding: "10px 12px", fontSize: 13, marginBottom: 12 },
  search: { width: "100%", background: "var(--ink)", border: "1px solid var(--line)", color: "var(--text)", borderRadius: 8, padding: "9px 12px", fontSize: 14, marginBottom: 12, boxSizing: "border-box" },
  tableWrap: { overflowX: "auto", border: "1px solid var(--line)", borderRadius: 12 },
  table: { width: "100%", borderCollapse: "collapse", fontSize: 13, minWidth: 720 },
  th: { textAlign: "left", fontSize: 11, fontWeight: 700, letterSpacing: "0.06em", textTransform: "uppercase", color: "var(--mute)", padding: "10px 12px", background: "var(--panel)", borderBottom: "1px solid var(--line)" },
  tr: { cursor: "pointer", borderTop: "1px solid var(--line)" },
  trOpen: { background: "var(--panel)" },
  td: { padding: "10px 12px", verticalAlign: "top" },
  orgName: { fontWeight: 700, color: "var(--text)", display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" },
  labelChip: { fontSize: 10, fontWeight: 800, letterSpacing: "0.05em", textTransform: "uppercase", color: "var(--accent)", background: "var(--accent-dim)", borderRadius: 4, padding: "2px 6px" },
  badge: { fontSize: 10, fontWeight: 800, borderRadius: 4, padding: "1px 6px" },
  badgeFree: { color: "var(--good)", background: "var(--good-dim)" },
  badgeStripe: { color: "#B388FF", background: "#B388FF22" },
  meter: { height: 4, background: "var(--panel2)", borderRadius: 999, marginTop: 5, overflow: "hidden", width: 110 },
  meterFill: { height: "100%" },
  editorCell: { padding: 0, background: "var(--panel)", borderTop: "1px solid var(--line)" },
  editor: { padding: 16, display: "flex", flexDirection: "column", gap: 12 },
  presetRow: { display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" },
  chip: { background: "var(--accent-dim)", border: "1px solid var(--accent)", color: "var(--accent)", borderRadius: 999, padding: "5px 12px", fontSize: 12, fontWeight: 700, cursor: "pointer" },
  miniChip: { background: "transparent", border: "1px solid var(--line)", color: "var(--mute)", borderRadius: 999, padding: "2px 8px", fontSize: 11, cursor: "pointer" },
  grid: { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 12 },
  field: { display: "flex", flexDirection: "column", gap: 4, fontSize: 12, fontWeight: 700, color: "var(--mute)" },
  input: { background: "var(--ink)", border: "1px solid var(--line)", color: "var(--text)", borderRadius: 8, padding: "8px 10px", fontSize: 13, fontWeight: 400, width: "100%", boxSizing: "border-box" },
  checkRow: { display: "flex", alignItems: "center", gap: 8, fontSize: 13, color: "var(--text)" },
  warn: { display: "flex", alignItems: "flex-start", fontSize: 12.5, color: "var(--warn)", background: "#3a2f1455", border: "1px solid #ffc94d44", borderRadius: 8, padding: "8px 10px" },
  saveRow: { display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" },
  primaryBtn: { background: "var(--accent)", color: "#0a1420", border: "none", borderRadius: 8, padding: "9px 16px", fontSize: 13, fontWeight: 700, cursor: "pointer" },
  ghostBtn: { background: "transparent", border: "1px solid var(--line)", color: "var(--text)", borderRadius: 8, padding: "8px 12px", fontSize: 13, fontWeight: 600, textDecoration: "none", display: "inline-flex", alignItems: "center" },
};
