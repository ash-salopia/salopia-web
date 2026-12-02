"use client";

import { useEffect, useState } from "react";
import CollapsibleSection from "@/components/CollapsibleSection";
import { createClient } from "@/lib/supabase-browser";

// Owner-only: close the organisation account (0138). /api/account/close does
// the work (lib/account-closure.ts); everything is deleted 90 days later.
export default function CloseAccountSettings({ orgId }: { orgId: string }) {
  const [orgName, setOrgName] = useState("");
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState<string | null>(null);

  useEffect(() => {
    createClient().from("organisations").select("name").eq("id", orgId).single()
      .then(({ data }) => setOrgName(data?.name ?? ""));
  }, [orgId]);

  const matches = !!orgName && typed.trim().toLowerCase() === orgName.trim().toLowerCase();

  const close = async () => {
    if (!matches || busy) return;
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/account/close", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirmName: typed }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Couldn't close the account");
      setDone(data.deleteOn);
      await createClient().auth.signOut().catch(() => {});
      setTimeout(() => { window.location.href = "/login?error=closed"; }, 4000);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't close the account");
      setBusy(false);
    }
  };

  return (
    <CollapsibleSection title="Close account" subtitle="Stop using VIS BUILD and delete your organisation's data.">
      <div style={s.card}>
        {done ? (
          <div style={s.desc}>
            Your account is closed. Everything will be permanently deleted on <b>{done}</b>. We&apos;ve emailed you
            a confirmation - reply to it before then if you want it reopened. Signing you out…
          </div>
        ) : (
          <>
            <div style={s.desc}>
              Closing the account stops every coach signing in and every athlete link working, straight away.
              Ninety days later, everything in it (athletes, sessions, testing, messages, files and your
              coaches&apos; log-ins) is permanently deleted.
            </div>
            <ul style={s.list}>
              <li>Export anything you want to keep first: <b>Reporting → Export</b>.</li>
              <li>On a paid plan? Cancel it in <b>Billing</b> above first.</li>
              <li>Changed your mind? Email support@visbuild.co.uk before the deletion date and we&apos;ll reopen it.</li>
            </ul>
            {!open ? (
              <button style={s.outlineBtn} onClick={() => setOpen(true)}>Close account…</button>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                <label style={s.desc}>
                  Type <b>{orgName || "your organisation name"}</b> to confirm
                </label>
                <input value={typed} onChange={(e) => setTyped(e.target.value)} style={s.input} autoComplete="off" />
                {error && <div style={s.error}>{error}</div>}
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  <button style={s.ghostBtn} onClick={() => { setOpen(false); setTyped(""); setError(""); }} disabled={busy}>Cancel</button>
                  <button style={{ ...s.dangerBtn, opacity: matches && !busy ? 1 : 0.5 }} onClick={close} disabled={!matches || busy}>
                    {busy ? "Closing…" : "Close account"}
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </CollapsibleSection>
  );
}

const s: Record<string, React.CSSProperties> = {
  card: { background: "var(--panel)", border: "1px solid var(--line)", borderRadius: 12, padding: 18, display: "flex", flexDirection: "column", gap: 12 },
  desc: { fontSize: 13, color: "var(--mute)", lineHeight: 1.5 },
  list: { margin: 0, paddingLeft: 18, fontSize: 13, color: "var(--mute)", lineHeight: 1.7 },
  input: { background: "var(--ink)", border: "1px solid var(--line)", color: "var(--text)", borderRadius: 8, padding: "9px 11px", fontSize: 14, maxWidth: 360 },
  error: { fontSize: 13, color: "#FF6B6B" },
  outlineBtn: { alignSelf: "flex-start", background: "transparent", border: "1px solid #FF6B6B66", color: "#FF6B6B", borderRadius: 8, padding: "8px 14px", fontSize: 13, fontWeight: 600, cursor: "pointer" },
  ghostBtn: { background: "transparent", border: "1px solid var(--line)", color: "var(--mute)", borderRadius: 8, padding: "8px 14px", fontSize: 13, fontWeight: 600, cursor: "pointer" },
  dangerBtn: { background: "#D64545", border: "none", color: "#fff", borderRadius: 8, padding: "8px 14px", fontSize: 13, fontWeight: 700, cursor: "pointer" },
};
