"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { reviewChanges, type ReviewKind, type ReviewState } from "@/lib/review";
import { getReviewContext, getReviewState, getReviewContent, decideReview, markReviewSeen, type ReviewContext } from "@/lib/data/review";

// Coach review (0153): the status strip at the top of a session, programme
// or template that's in review. Reviewers confirm or send it back here;
// the author sees the outcome, the reviewer's note and what was changed.
// Renders nothing for work that isn't in review.

const WORD: Record<ReviewKind, string> = { sessions: "session", programmes: "programme", templates: "template" };
const when = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "";

export default function ReviewBanner({ kind, id, onDecided }: { kind: ReviewKind; id: string; onDecided?: () => void }) {
  const [ctx, setCtx] = useState<ReviewContext | null>(null);
  const [state, setState] = useState<ReviewState | null>(null);
  const [changes, setChanges] = useState<string[]>([]);
  const [noteOpen, setNoteOpen] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    const [c, st] = await Promise.all([getReviewContext(), getReviewState(kind, id)]);
    setCtx(c);
    setState(st);
    if (st?.review_snapshot) {
      const now = await getReviewContent(kind, id);
      setChanges(reviewChanges(kind, st.review_snapshot, now));
    } else setChanges([]);
  }, [kind, id]);

  useEffect(() => {
    load().catch(() => {});
    // Picks up a reviewer's (or the author's) edits made in this editor.
    const t = setInterval(() => { if (document.visibilityState === "visible") load().catch(() => {}); }, 20000);
    return () => clearInterval(t);
  }, [load]);

  if (!ctx || !state?.review_status) return null;
  const isAuthor = state.review_author === ctx.meId;
  const canDecide = ctx.isReviewer && !isAuthor && state.review_status === "pending";
  const name = (cid: string | null | undefined) => (cid ? ctx.coachNames.get(cid) ?? "a coach" : "a coach");
  if (state.review_status === "approved" && (!isAuthor || state.review_seen)) return null;

  const decide = async (decision: "approve" | "changes") => {
    if (decision === "changes" && !note.trim()) { setError("Add a note saying what needs changing."); return; }
    setBusy(true);
    setError("");
    try {
      await decideReview(kind, id, decision, note);
      setNoteOpen(false);
      setNote("");
      await load();
      onDecided?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save");
    } finally {
      setBusy(false);
    }
  };

  const tone = state.review_status === "changes" ? s.back : state.review_status === "approved" ? s.ok : s.wait;
  return (
    <div style={{ ...s.box, ...tone }}>
      <div style={s.head}>
        <b>
          {state.review_status === "pending" && (state.review_hold ? "Waiting for review - hidden from the athlete until approved" : "In review - the athlete can already see it")}
          {state.review_status === "changes" && `Sent back by ${name(state.reviewed_by)}`}
          {state.review_status === "approved" && `Approved by ${name(state.reviewed_by)}${changes.length ? " with changes" : ""}`}
        </b>
        <span style={s.meta}>
          {state.review_status === "pending"
            ? `${isAuthor ? "You" : name(state.review_author)} · ${when(state.review_submitted_at)}`
            : when(state.reviewed_at)}
        </span>
      </div>

      {state.review_note && state.review_status !== "pending" && <div style={s.note}>&ldquo;{state.review_note}&rdquo;</div>}
      {state.review_status === "changes" && isAuthor && (
        <div style={s.text}>Make the changes and save - it goes back for review automatically{state.review_hold ? " (still hidden until approved)" : ""}.</div>
      )}
      {state.review_status === "pending" && canDecide && (
        <div style={s.text}>Edit anything you like - the {WORD[kind]} stays in review, and {name(state.review_author)} will see what you changed.</div>
      )}

      {changes.length > 0 && (
        <div style={s.changes}>
          <div style={s.changesHead}>{state.review_status === "pending" ? `Changed by ${name(state.review_edited_by)}` : "What was changed"}</div>
          <ul style={s.list}>{changes.map((c, i) => <li key={i}>{c}</li>)}</ul>
        </div>
      )}

      {canDecide && (
        <div style={s.row}>
          {noteOpen ? (
            <>
              <textarea style={s.input} rows={2} placeholder="Note for the coach (needed to send back, optional to confirm)" value={note} onChange={(e) => setNote(e.target.value)} />
              <div style={s.row}>
                <button style={s.okBtn} disabled={busy} onClick={() => decide("approve")}>✓ Confirm{note.trim() ? " with note" : ""}</button>
                <button style={s.backBtn} disabled={busy} onClick={() => decide("changes")}>Send back</button>
                <button style={s.linkBtn} onClick={() => { setNoteOpen(false); setError(""); }}>Cancel</button>
              </div>
            </>
          ) : (
            <>
              <button style={s.okBtn} disabled={busy} onClick={() => decide("approve")}>✓ Confirm</button>
              <button style={s.backBtn} disabled={busy} onClick={() => setNoteOpen(true)}>Add a note / send back</button>
              <Link href="/review" style={s.link}>Review queue →</Link>
            </>
          )}
        </div>
      )}
      {state.review_status === "approved" && isAuthor && (
        <div style={s.row}>
          <button style={s.okBtn} onClick={async () => { await markReviewSeen(kind, id).catch(() => {}); await load(); }}>Got it</button>
        </div>
      )}
      {error && <div style={s.error}>{error}</div>}
    </div>
  );
}

const s: Record<string, React.CSSProperties> = {
  box: { border: "1px solid", borderRadius: 10, padding: "10px 12px", display: "flex", flexDirection: "column", gap: 8, fontSize: 13, marginBottom: 12 },
  wait: { background: "#F59E0B10", borderColor: "#F59E0B66" },
  back: { background: "#EF444412", borderColor: "#EF444466" },
  ok: { background: "#22C55E12", borderColor: "#22C55E66" },
  head: { display: "flex", justifyContent: "space-between", gap: 10, flexWrap: "wrap", alignItems: "baseline" },
  meta: { fontSize: 12, color: "var(--mute)" },
  note: { fontStyle: "italic", color: "var(--text)" },
  text: { color: "var(--mute)", lineHeight: 1.45 },
  changes: { background: "var(--ink)", border: "1px solid var(--line)", borderRadius: 8, padding: "8px 10px" },
  changesHead: { fontSize: 11, fontWeight: 700, color: "var(--mute)", textTransform: "uppercase", letterSpacing: "0.05em", marginBottom: 4 },
  list: { margin: 0, paddingLeft: 18, display: "flex", flexDirection: "column", gap: 2, lineHeight: 1.45 },
  row: { display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", width: "100%" },
  input: { width: "100%", background: "var(--ink)", border: "1px solid var(--line)", color: "var(--text)", borderRadius: 8, padding: "8px 10px", fontSize: 13, fontFamily: "inherit", resize: "vertical" },
  okBtn: { background: "#22C55E22", color: "#22C55E", border: "1px solid #22C55E66", borderRadius: 8, padding: "8px 12px", fontSize: 13, fontWeight: 700, cursor: "pointer" },
  backBtn: { background: "#F59E0B14", color: "#F59E0B", border: "1px solid #F59E0B55", borderRadius: 8, padding: "8px 12px", fontSize: 13, fontWeight: 700, cursor: "pointer" },
  linkBtn: { background: "none", border: "none", color: "var(--mute)", fontSize: 13, cursor: "pointer" },
  link: { color: "var(--accent)", fontSize: 13, fontWeight: 600, textDecoration: "none" },
  error: { color: "#FF6B6B", fontSize: 12 },
};
