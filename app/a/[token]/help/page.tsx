"use client";

import { useEffect, useMemo, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import AthletePageHeading from "@/components/AthletePageHeading";
import { searchAthleteHelp } from "@/lib/athlete-help";

// Athlete app -> Menu -> Help. Short "how to" answers with a search box
// (lib/athlete-help.ts, no AI), then "Message my coach" for anything else -
// it lands in their coach messages and emails the coach
// (/api/athlete-link/help-request). Questions go to the coach, never to
// VIS BUILD support.

export default function AthleteHelpPage() {
  const params = useParams();
  const router = useRouter();
  const token = params?.token as string;

  const [query, setQuery] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const [canMessage, setCanMessage] = useState<boolean | null>(null);
  const [message, setMessage] = useState("");
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState("");

  const results = useMemo(() => searchAthleteHelp(query), [query]);
  const openTopic = results.find((r) => r.id === openId)?.q ?? "";

  useEffect(() => {
    if (!token) return;
    fetch(`/api/athlete-link/help-request?token=${token}`, { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => setCanMessage(!!d.canMessage))
      .catch(() => setCanMessage(false));
  }, [token]);

  const send = async () => {
    if (!message.trim() || sending) return;
    setSending(true);
    setError("");
    try {
      const res = await fetch("/api/athlete-link/help-request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({ token, message, topic: openTopic }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Couldn't send that - try again");
      setSent(true);
      setMessage("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't send that - try again");
    } finally {
      setSending(false);
    }
  };

  return (
    <div style={s.page}>
      <div style={s.header}>
        <button style={s.backBtn} onClick={() => router.push(`/a/${token}`)}>← Back</button>
        <div style={s.brand}>VIS BUILD</div>
        <div style={{ width: 60 }} />
      </div>
      <AthletePageHeading title="Help" />

      <div style={s.content}>
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search, e.g. log sets, notifications"
          style={s.search}
          type="search"
        />

        <div style={s.list}>
          {results.map((h) => {
            const open = openId === h.id || (query.trim() !== "" && results.length === 1);
            return (
              <div key={h.id} style={s.item}>
                <button style={s.q} onClick={() => setOpenId(open ? null : h.id)} aria-expanded={open}>
                  <span>{h.q}</span>
                  <span style={s.chev}>{open ? "−" : "+"}</span>
                </button>
                {open && (
                  <div style={s.a}>
                    {h.a.map((p, i) => (
                      <p key={i} style={s.p}>{p}</p>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
          {!results.length && <div style={s.empty}>Nothing matches that - try other words, or ask your coach below.</div>}
        </div>

        <div style={s.card}>
          <div style={s.cardTitle}>Still stuck?</div>
          {canMessage === null ? null : !canMessage ? (
            <div style={s.note}>Ask your coach next time you see them.</div>
          ) : sent ? (
            <>
              <div style={s.note}>Sent to your coach. Their reply will be in Menu → Community → Coach.</div>
              <button style={s.linkBtn} onClick={() => setSent(false)}>Ask something else</button>
            </>
          ) : (
            <>
              <div style={s.note}>Message your coach - they&apos;ll reply in your app.</div>
              <textarea
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                placeholder="What do you need help with?"
                rows={4}
                maxLength={1000}
                style={s.textarea}
              />
              {error && <div style={s.error}>{error}</div>}
              <button style={{ ...s.sendBtn, opacity: message.trim() && !sending ? 1 : 0.5 }} disabled={!message.trim() || sending} onClick={send}>
                {sending ? "Sending…" : "Message my coach"}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

const s: Record<string, React.CSSProperties> = {
  page: { minHeight: "100vh", background: "var(--bg)", display: "flex", flexDirection: "column" },
  header: { height: 56, background: "var(--ink)", borderBottom: "1px solid var(--line)", display: "flex", alignItems: "center", justifyContent: "space-between", padding: "0 16px", flexShrink: 0 },
  brand: { fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 18, color: "var(--accent)" },
  backBtn: { background: "transparent", border: "1px solid var(--line)", color: "var(--mute)", borderRadius: 8, padding: "6px 12px", fontSize: 13, cursor: "pointer" },
  content: { padding: 16, display: "flex", flexDirection: "column", gap: 14, maxWidth: 560, width: "100%", boxSizing: "border-box" },
  search: { width: "100%", boxSizing: "border-box", background: "var(--panel)", border: "1px solid var(--line)", borderRadius: 10, padding: "11px 12px", fontSize: 16, color: "var(--text)" },
  list: { display: "flex", flexDirection: "column", gap: 8 },
  item: { background: "var(--panel)", border: "1px solid var(--line)", borderRadius: 10, overflow: "hidden" },
  q: { width: "100%", display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, background: "transparent", border: "none", padding: "12px 14px", fontSize: 15, fontWeight: 600, color: "var(--text)", textAlign: "left", cursor: "pointer" },
  chev: { color: "var(--mute)", fontSize: 18, flexShrink: 0 },
  a: { padding: "0 14px 12px" },
  p: { margin: "0 0 8px", fontSize: 14, color: "var(--mute)", lineHeight: 1.5 },
  empty: { fontSize: 14, color: "var(--mute)", padding: "8px 2px" },
  card: { background: "var(--panel)", border: "1px solid var(--line)", borderRadius: 12, padding: 14, display: "flex", flexDirection: "column", gap: 10 },
  cardTitle: { fontSize: 15, fontWeight: 700, color: "var(--text)" },
  note: { fontSize: 14, color: "var(--mute)", lineHeight: 1.5 },
  textarea: { width: "100%", boxSizing: "border-box", background: "var(--ink)", border: "1px solid var(--line)", borderRadius: 10, padding: 10, fontSize: 16, color: "var(--text)", resize: "vertical", fontFamily: "inherit" },
  error: { fontSize: 13, color: "#FF6B6B" },
  sendBtn: { background: "var(--accent)", color: "#fff", border: "none", borderRadius: 10, padding: "12px 14px", fontSize: 15, fontWeight: 700, cursor: "pointer" },
  linkBtn: { alignSelf: "flex-start", background: "transparent", border: "none", color: "var(--accent)", padding: 0, fontSize: 14, cursor: "pointer" },
};
