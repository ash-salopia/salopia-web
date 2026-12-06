"use client";

import { useEffect, useState } from "react";
import { REQUEST_PERIODS, type RequestPeriod } from "@/lib/report-requests";
import Icon from "@/components/ui/Icon";

// Athlete app, Reports tab: "Request a report" (0135). Hidden unless the
// coach has turned report requests on (Settings -> Reports).

interface OpenRequest {
  id: string;
  range_label: string;
  note: string;
  status: string;
  created_at: string;
}

export default function ReportRequestCard({ token }: { token: string }) {
  const [enabled, setEnabled] = useState(false);
  const [open, setOpen] = useState<OpenRequest | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [period, setPeriod] = useState<RequestPeriod>("4");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    fetch(`/api/athlete-link/report-request?token=${token}`, { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => {
        setEnabled(!!d.enabled);
        setOpen(d.open ?? null);
      })
      .catch(() => {});
  }, [token]);

  if (!enabled) return null;

  const send = async () => {
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/athlete-link/report-request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({ token, period, note }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || "Couldn't send your request");
      setOpen(d.open);
      setFormOpen(false);
      setNote("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't send your request");
    } finally {
      setBusy(false);
    }
  };

  const cancel = async () => {
    if (!open || !confirm("Cancel your report request?")) return;
    setBusy(true);
    try {
      const res = await fetch("/api/athlete-link/report-request", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({ token, id: open.id }),
      });
      const d = await res.json();
      setOpen(d.open ?? null);
    } finally {
      setBusy(false);
    }
  };

  if (open) {
    return (
      <div style={c.card}>
        <div style={c.title}>✓ Report requested</div>
        <div style={c.meta}>
          {open.range_label} · asked {new Date(open.created_at).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}
        </div>
        <div style={c.meta}>
          {open.status === "processing" ? "Your report is being put together now." : "Your coach will send it soon - it'll appear below."}
        </div>
        {open.status === "open" && (
          <button style={c.ghostBtn} onClick={cancel} disabled={busy}>
            Cancel request
          </button>
        )}
      </div>
    );
  }

  if (!formOpen) {
    return (
      <button style={c.requestBtn} onClick={() => setFormOpen(true)}>
        <Icon name="bar-chart" size={14} style={{ marginRight: 6 }} />Request a report
      </button>
    );
  }

  return (
    <div style={c.card}>
      <div style={c.title}>Request a report</div>
      <div style={c.meta}>Which period should it cover?</div>
      <div style={c.chips}>
        {REQUEST_PERIODS.map((p) => (
          <button key={p.value} style={{ ...c.chip, ...(period === p.value ? c.chipOn : {}) }} onClick={() => setPeriod(p.value)}>
            {p.label}
          </button>
        ))}
      </div>
      <textarea
        value={note}
        onChange={(e) => setNote(e.target.value)}
        maxLength={500}
        rows={2}
        placeholder="Anything you'd like it to look at? (optional)"
        style={c.note}
      />
      {error && <div style={c.error}>{error}</div>}
      <div style={c.row}>
        <button style={c.ghostBtn} onClick={() => setFormOpen(false)} disabled={busy}>
          Back
        </button>
        <button style={c.sendBtn} onClick={send} disabled={busy}>
          {busy ? "Sending…" : "Send request"}
        </button>
      </div>
    </div>
  );
}

const c: Record<string, React.CSSProperties> = {
  card: { background: "var(--panel)", border: "1px solid var(--accent)", borderRadius: 12, padding: 14, display: "flex", flexDirection: "column", gap: 8 },
  title: { fontSize: 15, fontWeight: 700, color: "var(--text)" },
  meta: { fontSize: 12, color: "var(--mute)", lineHeight: 1.5 },
  requestBtn: { background: "var(--accent-dim)", border: "1px solid var(--accent)", color: "var(--text)", borderRadius: 12, padding: "13px 14px", fontSize: 15, fontWeight: 700, cursor: "pointer", textAlign: "left" },
  chips: { display: "flex", flexWrap: "wrap", gap: 6 },
  chip: { background: "var(--ink)", border: "1px solid var(--line)", color: "var(--text)", borderRadius: 999, padding: "8px 12px", fontSize: 13, cursor: "pointer" },
  chipOn: { borderColor: "var(--accent)", background: "var(--accent-dim)", fontWeight: 700 },
  note: { background: "var(--ink)", border: "1px solid var(--line)", color: "var(--text)", borderRadius: 8, padding: 10, fontSize: 16, fontFamily: "inherit", resize: "vertical" },
  error: { color: "#FF6B6B", fontSize: 13 },
  row: { display: "flex", gap: 8, justifyContent: "flex-end" },
  ghostBtn: { background: "transparent", border: "1px solid var(--line)", color: "var(--mute)", borderRadius: 8, padding: "9px 14px", fontSize: 13, cursor: "pointer", alignSelf: "flex-start" },
  sendBtn: { background: "var(--accent)", border: "none", color: "#0a1420", borderRadius: 8, padding: "9px 16px", fontSize: 14, fontWeight: 700, cursor: "pointer" },
};
