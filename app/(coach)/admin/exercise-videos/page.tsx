"use client";

import { useEffect, useState } from "react";

interface Stats {
  configured: boolean;
  usage: { periodStart: string; used: number; quota: number } | null;
  settings: { monthly_quota: number; reset_day: number; alert_email: string | null; last_list_sync_at: string | null } | null;
  alertTo: string[];
  catalogue: number;
  withSteps: number;
  enabledOrgs: number;
  byOrg: { organisation: string; calls: number; plays: number }[];
}

const LEVELS = [70, 85, 95];

// VIS BUILD admin page (PLATFORM_ADMIN_EMAILS only - the API refuses
// everyone else): the shared exercise library's MuscleWiki allowance
// this period, which organisations are using it, the allowance/reset
// day/alert email, and a manual catalogue sync.
export default function ExerciseVideoAdminPage() {
  const [stats, setStats] = useState<Stats | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [note, setNote] = useState("");
  const [quota, setQuota] = useState("");
  const [resetDay, setResetDay] = useState("");
  const [alertEmail, setAlertEmail] = useState("");

  const load = async () => {
    const res = await fetch("/api/admin/exercise-videos", { cache: "no-store" });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError(body.error || "Could not load");
      return;
    }
    setStats(body);
    setQuota(String(body.settings?.monthly_quota ?? ""));
    setResetDay(String(body.settings?.reset_day ?? 1));
    setAlertEmail(body.settings?.alert_email ?? "");
  };

  useEffect(() => {
    load();
  }, []);

  const post = async (payload: Record<string, unknown>, label: string) => {
    setBusy(label);
    setNote("");
    setError("");
    try {
      const res = await fetch("/api/admin/exercise-videos", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || "Failed");
      if (body.result) {
        const r = body.result;
        setNote(`Synced: ${r.listed} listed, ${r.refreshed} refreshed, ${r.removed} removed, ${r.cleared} cleared - ${r.total} in the library.${r.errors?.length ? ` Problems: ${r.errors.join("; ")}` : ""}`);
      } else setNote("Saved");
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed");
    } finally {
      setBusy("");
    }
  };

  if (error && !stats) return <div style={s.page}><h1 style={s.h1}>Exercise videos</h1><div style={s.error}>{error}</div></div>;
  if (!stats) return <div style={s.page}>Loading…</div>;

  const used = stats.usage?.used ?? 0;
  const q = stats.usage?.quota ?? 0;
  const pct = q ? Math.min(100, (used / q) * 100) : 0;
  const colour = pct >= 95 ? "#FF6B6B" : pct >= 85 ? "#FF9F43" : pct >= 70 ? "#FECA57" : "var(--good)";

  return (
    <div style={s.page}>
      <h1 style={s.h1}>Exercise videos (MuscleWiki)</h1>
      <p style={s.sub}>VIS BUILD admin only. Coaches never see this page.</p>

      {!stats.configured && (
        <div style={s.warn}>Not connected: add MUSCLEWIKI_API_KEY in Vercel&apos;s environment variables and redeploy. Steps still show from the library copy; videos show as unavailable.</div>
      )}

      <div style={s.card}>
        <div style={s.cardTitle}>This period (since {stats.usage?.periodStart ?? "-"})</div>
        <div style={s.big}>
          {used.toLocaleString("en-GB")} <span style={s.of}>of {q.toLocaleString("en-GB")} API calls ({pct.toFixed(1)}%)</span>
        </div>
        <div style={s.barWrap} aria-label={`${pct.toFixed(0)}% used`}>
          <div style={{ ...s.bar, width: `${pct}%`, background: colour }} />
          {LEVELS.map((l) => <div key={l} style={{ ...s.tick, left: `${l}%` }} title={`${l}% warning`} />)}
        </div>
        <div style={s.sub}>
          Warning emails at 70%, 85% and 95%, and when the limit is reached (videos then show as unavailable until the reset).
          Sent to: {stats.alertTo.length ? stats.alertTo.join(", ") : "nobody - set an alert email below"}.
          Each video play uses a few calls (the browser fetches videos in parts).
        </div>
      </div>

      <div style={s.grid}>
        <div style={s.card}><div style={s.cardTitle}>Organisations with the library</div><div style={s.big}>{stats.enabledOrgs}</div></div>
        <div style={s.card}><div style={s.cardTitle}>Exercises in the library</div><div style={s.big}>{stats.catalogue.toLocaleString("en-GB")}</div><div style={s.sub}>{stats.withSteps.toLocaleString("en-GB")} with steps</div></div>
        <div style={s.card}><div style={s.cardTitle}>Last full list</div><div style={s.big}>{stats.settings?.last_list_sync_at ? new Date(stats.settings.last_list_sync_at).toLocaleDateString("en-GB") : "Never"}</div></div>
      </div>

      <div style={s.card}>
        <div style={s.cardTitle}>Usage by organisation</div>
        {stats.byOrg.length === 0 ? (
          <div style={s.sub}>No usage yet this period.</div>
        ) : (
          <table style={s.table}>
            <thead><tr><th style={s.th}>Organisation</th><th style={s.thR}>Plays</th><th style={s.thR}>API calls</th></tr></thead>
            <tbody>
              {stats.byOrg.map((r) => (
                <tr key={r.organisation}><td style={s.td}>{r.organisation}</td><td style={s.tdR}>{r.plays.toLocaleString("en-GB")}</td><td style={s.tdR}>{r.calls.toLocaleString("en-GB")}</td></tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <div style={s.card}>
        <div style={s.cardTitle}>Settings</div>
        <div style={s.formRow}>
          <label style={s.label}>Monthly allowance (API calls)
            <input value={quota} onChange={(e) => setQuota(e.target.value)} inputMode="numeric" style={s.input} />
          </label>
          <label style={s.label}>Allowance resets on day
            <input value={resetDay} onChange={(e) => setResetDay(e.target.value)} inputMode="numeric" style={s.input} />
          </label>
          <label style={{ ...s.label, flex: 2 }}>Alert email
            <input value={alertEmail} onChange={(e) => setAlertEmail(e.target.value)} placeholder="you@example.com" style={s.input} />
          </label>
        </div>
        <button style={s.primary} disabled={!!busy} onClick={() => post({ action: "settings", monthly_quota: quota, reset_day: resetDay, alert_email: alertEmail }, "save")}>
          {busy === "save" ? "Saving…" : "Save settings"}
        </button>
      </div>

      <div style={s.card}>
        <div style={s.cardTitle}>Exercise library copy</div>
        <div style={s.sub}>
          Refreshed automatically every morning (a slice at a time; each exercise every 25 days, as MuscleWiki allows text to be kept for 30).
          The first full sync takes a few clicks of &quot;Sync now&quot; - each click refreshes up to 400 exercises and uses that many API calls.
        </div>
        <div style={{ display: "flex", gap: 8, marginTop: 10, flexWrap: "wrap" }}>
          <button style={s.primary} disabled={!!busy || !stats.configured} onClick={() => post({ action: "sync" }, "sync")}>
            {busy === "sync" ? "Syncing…" : "Sync now"}
          </button>
          <button style={s.ghost} disabled={!!busy || !stats.configured} onClick={() => post({ action: "sync", forceList: true }, "sync")}>
            Re-read full list
          </button>
        </div>
      </div>

      {note && <div style={s.ok}>{note}</div>}
      {error && <div style={s.error}>{error}</div>}
    </div>
  );
}

const s: Record<string, React.CSSProperties> = {
  page: { maxWidth: 900, display: "flex", flexDirection: "column", gap: 14 },
  h1: { fontFamily: "'Barlow Condensed', sans-serif", fontSize: 26, fontWeight: 700, margin: 0 },
  sub: { fontSize: 12, color: "var(--mute)", lineHeight: 1.5, marginTop: 4 },
  card: { background: "var(--panel)", border: "1px solid var(--line)", borderRadius: 12, padding: 14, flex: 1 },
  cardTitle: { fontSize: 11, fontWeight: 700, letterSpacing: 0.6, textTransform: "uppercase", color: "var(--mute)", marginBottom: 6 },
  big: { fontSize: 24, fontWeight: 800, color: "var(--text)" },
  of: { fontSize: 13, fontWeight: 500, color: "var(--mute)" },
  grid: { display: "flex", gap: 14, flexWrap: "wrap" },
  barWrap: { position: "relative", height: 12, borderRadius: 6, background: "var(--ink)", border: "1px solid var(--line)", margin: "10px 0 6px", overflow: "hidden" },
  bar: { height: "100%" },
  tick: { position: "absolute", top: 0, bottom: 0, width: 2, background: "var(--mute)", opacity: 0.6 },
  table: { width: "100%", borderCollapse: "collapse", fontSize: 13 },
  th: { textAlign: "left", color: "var(--mute)", fontWeight: 600, padding: "6px 4px", borderBottom: "1px solid var(--line)" },
  thR: { textAlign: "right", color: "var(--mute)", fontWeight: 600, padding: "6px 4px", borderBottom: "1px solid var(--line)" },
  td: { padding: "6px 4px", borderBottom: "1px solid var(--line)", color: "var(--text)" },
  tdR: { padding: "6px 4px", borderBottom: "1px solid var(--line)", color: "var(--text)", textAlign: "right" },
  formRow: { display: "flex", gap: 10, flexWrap: "wrap", marginBottom: 10 },
  label: { display: "flex", flexDirection: "column", gap: 4, fontSize: 12, color: "var(--mute)", flex: 1, minWidth: 160 },
  input: { background: "var(--ink)", border: "1px solid var(--line)", color: "var(--text)", borderRadius: 8, padding: "8px 10px", fontSize: 14 },
  primary: { background: "var(--accent)", color: "#0a1420", border: "none", borderRadius: 10, padding: "9px 14px", fontSize: 13, fontWeight: 700, cursor: "pointer" },
  ghost: { background: "transparent", border: "1px solid var(--line)", color: "var(--mute)", borderRadius: 10, padding: "9px 14px", fontSize: 13, fontWeight: 600, cursor: "pointer" },
  warn: { background: "rgba(255,159,67,.1)", border: "1px solid #FF9F43", color: "#FF9F43", borderRadius: 8, padding: "10px 12px", fontSize: 13 },
  ok: { background: "var(--good-dim)", border: "1px solid var(--good)", color: "var(--good)", borderRadius: 8, padding: "10px 12px", fontSize: 13 },
  error: { background: "#2a0c0c", border: "1px solid #FF6B6B44", color: "#FF6B6B", borderRadius: 8, padding: "10px 12px", fontSize: 13 },
};
