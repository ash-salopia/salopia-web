"use client";

import { useEffect, useState } from "react";

interface Stats {
  configured: boolean;
  usage: { periodStart: string; used: number; quota: number; reserve: number } | null;
  remaining: number | null;
  projected: number | null;
  periodEnd: string | null;
  settings: { monthly_quota: number; reset_day: number; alert_email: string | null; last_list_sync_at: string | null; playback_mode: string; video_reserve: number } | null;
  alertTo: string[];
  catalogue: number;
  withVideos: number;
  enabledOrgs: number;
  byKind: Record<string, number>;
  byOrg: { organisation: string; calls: number; plays: number }[];
  perPlay: { platform: string; mode: string; plays: number; avg: number; max: number }[];
}

const KIND_LABEL: Record<string, string> = {
  video: "Video streaming",
  detail: "Exercise details (first play)",
  catalogue: "Exercise list refresh",
  search: "Search",
  auth: "Media tokens",
  image: "Images",
  other: "Other",
};

const PLATFORM_LABEL: Record<string, string> = {
  ios: "iPhone / iPad",
  android: "Android",
  "chrome-desktop": "Chrome (computer)",
  "safari-desktop": "Safari (Mac)",
  edge: "Edge",
  firefox: "Firefox",
  other: "Other",
};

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
  const [reserve, setReserve] = useState("");
  const [mode, setMode] = useState("stream");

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
    setReserve(String(body.settings?.video_reserve ?? 150));
    setMode(body.settings?.playback_mode ?? "stream");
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
        setNote(`Refreshed: ${r.listed} exercises using ${r.calls} API calls, ${r.removed} removed, ${r.cleared} expired details cleared - ${r.total} in the list.${r.errors?.length ? ` Problems: ${r.errors.join("; ")}` : ""}`);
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
      <div style={{ marginBottom: 12 }}><a href="/admin/accounts" style={{ color: "var(--accent)", fontSize: 13, fontWeight: 700, textDecoration: "none" }}>→ Accounts admin (plans, limits, free accounts)</a></div>
      <p style={s.sub}>VIS BUILD admin only. Coaches never see this page.</p>

      {!stats.configured && (
        <div style={s.warn}>Not connected: add MUSCLEWIKI_API_KEY in Vercel&apos;s environment variables and redeploy. Steps still show from the library copy; videos show as unavailable.</div>
      )}

      <div style={s.card}>
        <div style={s.cardTitle}>This period ({stats.usage?.periodStart ?? "-"} to {stats.periodEnd ?? "-"})</div>
        <div style={s.big}>
          {used.toLocaleString("en-GB")} <span style={s.of}>of {q.toLocaleString("en-GB")} API calls used ({pct.toFixed(1)}%) · {(stats.remaining ?? 0).toLocaleString("en-GB")} left</span>
        </div>
        <div style={s.barWrap} aria-label={`${pct.toFixed(0)}% used`}>
          <div style={{ ...s.bar, width: `${pct}%`, background: colour }} />
          {LEVELS.map((l) => <div key={l} style={{ ...s.tick, left: `${l}%` }} title={`${l}% warning`} />)}
        </div>
        <div style={s.sub}>
          {stats.projected !== null && (
            <>At this rate about <b>{stats.projected.toLocaleString("en-GB")}</b> calls by {stats.periodEnd} ({q ? Math.round((stats.projected / q) * 100) : 0}% of the allowance). </>
          )}
          Videos pause at {Math.max(0, q - (stats.usage?.reserve ?? 0)).toLocaleString("en-GB")} calls, keeping the last {(stats.usage?.reserve ?? 0).toLocaleString("en-GB")} for the exercise list refresh.
          Programmes, sessions and logging never depend on the allowance.
          Warning emails at 70%, 85%, 95% and 100% to: {stats.alertTo.length ? stats.alertTo.join(", ") : "nobody - set an alert email below"}.
        </div>
      </div>

      <div style={s.grid}>
        <div style={s.card}>
          <div style={s.cardTitle}>Calls by type</div>
          {Object.keys(stats.byKind).length === 0 ? <div style={s.sub}>None yet this period.</div> : (
            <table style={s.table}>
              <tbody>
                {Object.entries(stats.byKind).sort((a, b) => b[1] - a[1]).map(([k, n]) => (
                  <tr key={k}><td style={s.td}>{KIND_LABEL[k] ?? k}</td><td style={s.tdR}>{n.toLocaleString("en-GB")}</td></tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
        <div style={s.card}>
          <div style={s.cardTitle}>Calls per play, by device (last 30 days)</div>
          {stats.perPlay.length === 0 ? <div style={s.sub}>No plays yet. Each press of play is measured here.</div> : (
            <table style={s.table}>
              <thead><tr><th style={s.th}>Device</th><th style={s.thR}>Plays</th><th style={s.thR}>Avg</th><th style={s.thR}>Max</th></tr></thead>
              <tbody>
                {stats.perPlay.map((r) => (
                  <tr key={`${r.platform}${r.mode}`}>
                    <td style={s.td}>{PLATFORM_LABEL[r.platform] ?? r.platform}{r.mode === "single_fetch" ? " (single fetch)" : ""}</td>
                    <td style={s.tdR}>{r.plays}</td><td style={s.tdR}>{r.avg.toFixed(1)}</td><td style={s.tdR}>{r.max}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      <div style={s.grid}>
        <div style={s.card}><div style={s.cardTitle}>Organisations with the library</div><div style={s.big}>{stats.enabledOrgs}</div></div>
        <div style={s.card}><div style={s.cardTitle}>Exercises in the list</div><div style={s.big}>{stats.catalogue.toLocaleString("en-GB")}</div><div style={s.sub}>{stats.withVideos.toLocaleString("en-GB")} with video links fetched (shared for 25 days)</div></div>
        <div style={s.card}><div style={s.cardTitle}>List last refreshed</div><div style={s.big}>{stats.settings?.last_list_sync_at ? new Date(stats.settings.last_list_sync_at).toLocaleDateString("en-GB") : "Never"}</div><div style={s.sub}>Every 25 days, about 100 calls</div></div>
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
          <label style={s.label}>Allowance resets on the
            <select value={resetDay} onChange={(e) => setResetDay(e.target.value)} style={s.input} aria-label="Day of the month the allowance resets">
              {Array.from({ length: 28 }, (_, i) => String(i + 1)).map((d) => (
                <option key={d} value={d}>{d}{d === "1" || d === "21" ? "st" : d === "2" || d === "22" ? "nd" : d === "3" || d === "23" ? "rd" : "th"} of each month</option>
              ))}
            </select>
            <span style={{ fontSize: 11 }}>The day your MuscleWiki plan renews (29th-31st: pick the 28th)</span>
          </label>
          <label style={s.label}>Keep back for list refresh
            <input value={reserve} onChange={(e) => setReserve(e.target.value)} inputMode="numeric" style={s.input} />
          </label>
        </div>
        <div style={s.formRow}>
          <label style={{ ...s.label, flex: 2 }}>Alert email
            <input value={alertEmail} onChange={(e) => setAlertEmail(e.target.value)} placeholder="you@example.com" style={s.input} />
          </label>
          <label style={{ ...s.label, flex: 2 }}>Playback
            <select value={mode} onChange={(e) => setMode(e.target.value)} style={s.input}>
              <option value="stream">Normal streaming (default)</option>
              <option value="single_fetch">Single fetch - only once MuscleWiki confirms in writing</option>
            </select>
          </label>
        </div>
        <button style={s.primary} disabled={!!busy} onClick={() => post({ action: "settings", monthly_quota: quota, reset_day: resetDay, video_reserve: reserve, alert_email: alertEmail, playback_mode: mode }, "save")}>
          {busy === "save" ? "Saving…" : "Save settings"}
        </button>
      </div>

      <div style={s.card}>
        <div style={s.cardTitle}>Exercise list</div>
        <div style={s.sub}>
          One shared copy for every organisation: names, equipment and muscles, refreshed automatically every 25 days (MuscleWiki allows 30)
          using about 100 calls. Steps and video links are fetched only when an exercise is first played, then shared for 25 days.
        </div>
        <div style={{ display: "flex", gap: 8, marginTop: 10, flexWrap: "wrap" }}>
          <button style={s.primary} disabled={!!busy || !stats.configured} onClick={() => post({ action: "sync" }, "sync")}>
            {busy === "sync" ? "Refreshing…" : "Refresh list now"}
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
