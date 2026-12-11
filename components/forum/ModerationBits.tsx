"use client";

import { useState } from "react";
import Link from "next/link";
import { reportPost } from "@/lib/data/forum-moderation";
import type { ModFields, ModKind } from "@/lib/forum-moderation";

// Coach Forum moderation (0154), the bits shown on a post:
//  - the author of a hidden post sees "Waiting for a moderator";
//  - admins see why a post was flagged or hidden, with a link to the queue;
//  - everyone else gets a quiet "Report" link.

export function ModNotice({ post, mine, isAdmin }: { post: ModFields; mine: boolean; isAdmin: boolean }) {
  const state = post.mod_state;
  if (isAdmin && (state === "flagged" || state === "hidden")) {
    return (
      <div style={{ ...s.notice, ...(state === "hidden" ? s.hidden : s.flagged) }}>
        <b>{state === "hidden" ? "Hidden" : "Flagged"}</b>
        {post.mod_reasons?.length ? ` - ${post.mod_reasons.join(" · ")}` : ""}
        <Link href="/forum/moderation" style={s.link}>Moderate →</Link>
      </div>
    );
  }
  if (mine && state === "hidden") {
    return (
      <div style={{ ...s.notice, ...s.hidden }}>
        Waiting for a moderator - only you can see this for now.
      </div>
    );
  }
  return null;
}

export function ReportButton({ kind, id, style }: { kind: ModKind; id: string; style?: React.CSSProperties }) {
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  if (done) return <span style={{ ...s.reported, ...style }}>Reported - thanks</span>;
  const report = async () => {
    const reason = window.prompt("Report this to the VIS BUILD team?\n\nWhy? (optional)", "");
    if (reason === null) return;
    setBusy(true);
    try {
      await reportPost(kind, id, reason);
      setDone(true);
    } catch (e) {
      alert(e instanceof Error ? e.message : "Couldn't send the report");
    } finally {
      setBusy(false);
    }
  };
  return (
    <button style={{ ...s.report, ...style }} disabled={busy} onClick={report} title="Report to the VIS BUILD team">
      Report
    </button>
  );
}

const s: Record<string, React.CSSProperties> = {
  notice: { display: "flex", flexWrap: "wrap", alignItems: "baseline", gap: 6, fontSize: 12, borderRadius: 8, padding: "6px 10px", marginTop: 8, border: "1px solid", lineHeight: 1.45 },
  flagged: { background: "#F59E0B10", borderColor: "#F59E0B55", color: "#F59E0B" },
  hidden: { background: "#EF444412", borderColor: "#EF444466", color: "#FF6B6B" },
  link: { marginLeft: "auto", color: "var(--accent)", fontWeight: 700, textDecoration: "none" },
  report: { background: "transparent", border: "none", color: "var(--mute)", fontSize: 11, fontWeight: 600, cursor: "pointer", padding: 0, opacity: 0.8 },
  reported: { fontSize: 11, color: "var(--mute)" },
};
