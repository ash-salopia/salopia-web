"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { REVIEW_KIND_LABEL, reviewChanges, type ReviewKind } from "@/lib/review";
import {
  getReviewContext, listToReview, listMyReviewWork, decideReview, markReviewSeen, getReviewContent,
  type ReviewContext, type ReviewItem,
} from "@/lib/data/review";

// Coach review (0153). "To review": everyone else's work waiting for a
// reviewer - open it to check or edit, confirm it, or send it back with a
// note. "My work": what this coach has sent for review and what came back.

const KIND_TAG: Record<ReviewKind, string> = { sessions: "Session", programmes: "Programme", templates: "Template" };
const when = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "";
const fmtDate = (d?: string) => (d ? new Date(`${d}T00:00:00`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" }) : "");
const openHref = (it: ReviewItem) =>
  it.kind === "sessions" ? `/athletes/${it.athleteId}/sessions/${it.id}` : it.kind === "programmes" ? `/programmes/${it.id}` : `/templates/${it.id}`;

export default function ReviewPage() {
  const [ctx, setCtx] = useState<ReviewContext | null>(null);
  const [tab, setTab] = useState<"review" | "mine">("review");
  const [toReview, setToReview] = useState<ReviewItem[]>([]);
  const [mine, setMine] = useState<ReviewItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [noteFor, setNoteFor] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [changes, setChanges] = useState<Record<string, string[]>>({});

  const load = useCallback(async () => {
    try {
      const c = await getReviewContext();
      setCtx(c);
      if (!c) return;
      const [r, m] = await Promise.all([c.isReviewer ? listToReview(c.meId) : Promise.resolve([]), listMyReviewWork(c.meId)]);
      setToReview(r);
      setMine(m);
      // What reviewers changed, for anything with a snapshot.
      const withSnap = [...r, ...m].filter((it) => it.review_snapshot);
      const entries = await Promise.all(withSnap.map(async (it) => [`${it.kind}:${it.id}`, reviewChanges(it.kind, it.review_snapshot, await getReviewContent(it.kind, it.id))] as const));
      setChanges(Object.fromEntries(entries));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't load");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const p = new URLSearchParams(window.location.search).get("tab");
    if (p === "mine") setTab("mine");
    load();
  }, [load]);
  useEffect(() => {
    if (ctx && !ctx.isReviewer) setTab("mine");
  }, [ctx]);

  // Sessions grouped by coach and athlete (a programme loaded onto an
  // athlete arrives as many sessions); programmes and templates on their own.
  const groups = useMemo(() => {
    const map = new Map<string, { key: string; title: string; items: ReviewItem[] }>();
    for (const it of toReview) {
      const author = ctx?.coachNames.get(it.review_author ?? "") ?? "Coach";
      const key = it.kind === "sessions" ? `s|${it.review_author}|${it.athleteId}` : `${it.kind}|${it.review_author}`;
      const title = it.kind === "sessions" ? `${it.athleteName ?? "Athlete"} · sessions by ${author}` : `${REVIEW_KIND_LABEL[it.kind]} by ${author}`;
      const g = map.get(key) ?? { key, title, items: [] };
      g.items.push(it);
      map.set(key, g);
    }
    for (const g of map.values()) g.items.sort((a, b) => (a.date ?? "").localeCompare(b.date ?? "") || a.name.localeCompare(b.name));
    return [...map.values()];
  }, [toReview, ctx]);

  const decide = async (it: ReviewItem, decision: "approve" | "changes", text = "") => {
    setBusy(`${it.kind}:${it.id}`);
    setError("");
    try {
      await decideReview(it.kind, it.id, decision, text);
      setToReview((list) => list.filter((x) => !(x.kind === it.kind && x.id === it.id)));
      setNoteFor(null);
      setNote("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save");
    } finally {
      setBusy(null);
    }
  };
  const confirmAll = async (items: ReviewItem[]) => {
    if (!confirm(`Confirm all ${items.length}?`)) return;
    for (const it of items) await decide(it, "approve");
  };

  if (loading) return <div style={s.page}><div style={s.muted}>Loading…</div></div>;
  if (!ctx) return <div style={s.page}><div style={s.muted}>Sign in to see reviews.</div></div>;

  const unseen = mine.filter((m) => m.review_seen === false).length;

  return (
    <div style={s.page}>
      <h1 style={s.title}>Review</h1>
      {ctx.needsMigration && <div style={s.warnBox}>Coach review needs migration 0153 - run it in the Supabase SQL editor.</div>}
      {!ctx.enabled && !ctx.needsMigration && (
        <div style={s.muted}>
          Coach review is off.{ctx.isOwner ? <> Turn it on in <Link href="/settings" style={s.link}>Settings → Coach review</Link>, then choose whose work is reviewed in Team.</> : " The account owner can turn it on in Settings."}
        </div>
      )}
      {error && <div style={s.errorBox}>{error}</div>}

      <div style={s.tabs}>
        {ctx.isReviewer && (
          <button style={{ ...s.tab, ...(tab === "review" ? s.tabOn : {}) }} onClick={() => setTab("review")}>
            To review{toReview.length ? ` (${toReview.length})` : ""}
          </button>
        )}
        <button style={{ ...s.tab, ...(tab === "mine" ? s.tabOn : {}) }} onClick={() => setTab("mine")}>
          My work{unseen ? ` (${unseen} new)` : ""}
        </button>
      </div>

      {tab === "review" && ctx.isReviewer && (
        <>
          {!groups.length && <div style={s.muted}>Nothing waiting for review.</div>}
          {groups.map((g) => (
            <section key={g.key} style={s.card}>
              <div style={s.cardHead}>
                <div style={s.cardTitle}>{g.title}</div>
                {g.items.length > 1 && <button style={s.okBtn} onClick={() => confirmAll(g.items)}>✓ Confirm all {g.items.length}</button>}
              </div>
              {g.items.map((it) => {
                const k = `${it.kind}:${it.id}`;
                const ch = changes[k] ?? [];
                return (
                  <div key={k} style={s.item}>
                    <div style={s.itemMain}>
                      <div style={s.itemName}>
                        <span style={s.kindTag}>{KIND_TAG[it.kind]}</span>
                        {it.name}
                        {it.review_hold && <span style={s.heldTag}>Held</span>}
                      </div>
                      <div style={s.muted}>
                        {it.date ? `${fmtDate(it.date)} · ` : ""}sent {when(it.review_submitted_at)}
                        {it.review_edited_by ? ` · edited by ${ctx.coachNames.get(it.review_edited_by) ?? "a reviewer"}` : ""}
                      </div>
                      {ch.length > 0 && <ul style={s.changeList}>{ch.slice(0, 6).map((c, i) => <li key={i}>{c}</li>)}{ch.length > 6 && <li>…and {ch.length - 6} more</li>}</ul>}
                      {noteFor === k && (
                        <div style={s.noteRow}>
                          <textarea style={s.input} rows={2} autoFocus placeholder="What needs changing?" value={note} onChange={(e) => setNote(e.target.value)} />
                          <div style={s.btnRow}>
                            <button style={s.backBtn} disabled={busy === k || !note.trim()} onClick={() => decide(it, "changes", note)}>Send back</button>
                            <button style={s.okBtn} disabled={busy === k} onClick={() => decide(it, "approve", note)}>✓ Confirm with note</button>
                            <button style={s.linkBtn} onClick={() => { setNoteFor(null); setNote(""); }}>Cancel</button>
                          </div>
                        </div>
                      )}
                    </div>
                    {noteFor !== k && (
                      <div style={s.btnRow}>
                        <Link href={openHref(it)} style={s.openBtn}>Open / edit</Link>
                        <button style={s.okBtn} disabled={busy === k} onClick={() => decide(it, "approve")}>✓ Confirm</button>
                        <button style={s.backBtn} disabled={busy === k} onClick={() => { setNoteFor(k); setNote(""); }}>Send back</button>
                      </div>
                    )}
                  </div>
                );
              })}
            </section>
          ))}
        </>
      )}

      {tab === "mine" && (
        <section style={s.card}>
          {ctx.myMode === "off" && !mine.length && (
            <div style={s.muted}>Your work isn&apos;t set to be reviewed.{ctx.isReviewer ? " Use To review to check other coaches' work." : ""}</div>
          )}
          {ctx.myMode !== "off" && !mine.length && (
            <div style={s.muted}>
              Nothing in review. Your {Object.entries(ctx.settings).filter(([, v]) => v).map(([k]) => REVIEW_KIND_LABEL[k as ReviewKind].toLowerCase()).join(", ")} go to a reviewer
              {ctx.myMode === "before" ? " and are held until approved." : " - athletes see them straight away."}
            </div>
          )}
          {mine
            .slice()
            .sort((a, b) => Number(a.review_seen !== false) - Number(b.review_seen !== false) || (b.reviewed_at ?? b.review_submitted_at ?? "").localeCompare(a.reviewed_at ?? a.review_submitted_at ?? ""))
            .map((it) => {
              const k = `${it.kind}:${it.id}`;
              const ch = changes[k] ?? [];
              const st = it.review_status;
              return (
                <div key={k} style={{ ...s.item, ...(it.review_seen === false ? s.itemNew : {}) }}>
                  <div style={s.itemMain}>
                    <div style={s.itemName}>
                      <span style={s.kindTag}>{KIND_TAG[it.kind]}</span>
                      {it.name}
                      <span style={st === "approved" ? s.okTag : st === "changes" ? s.backTag : s.waitTag}>
                        {st === "approved" ? (ch.length ? "Approved with changes" : "Approved") : st === "changes" ? "Sent back" : it.review_hold ? "Waiting · held" : "Waiting"}
                      </span>
                    </div>
                    <div style={s.muted}>
                      {it.athleteName ? `${it.athleteName} · ` : ""}{it.date ? `${fmtDate(it.date)} · ` : ""}
                      {st === "pending" ? `sent ${when(it.review_submitted_at)}` : `${ctx.coachNames.get(it.reviewed_by ?? "") ?? "Reviewer"} · ${when(it.reviewed_at)}`}
                    </div>
                    {it.review_note && st !== "pending" && <div style={s.note}>&ldquo;{it.review_note}&rdquo;</div>}
                    {ch.length > 0 && <ul style={s.changeList}>{ch.map((c, i) => <li key={i}>{c}</li>)}</ul>}
                  </div>
                  <div style={s.btnRow}>
                    <Link href={openHref(it)} style={s.openBtn}>{st === "changes" ? "Make changes" : "Open"}</Link>
                    {it.review_seen === false && st === "approved" && (
                      <button style={s.okBtn} onClick={async () => { await markReviewSeen(it.kind, it.id).catch(() => {}); setMine((l) => l.map((x) => (x === it ? { ...x, review_seen: true } : x))); }}>Got it</button>
                    )}
                  </div>
                </div>
              );
            })}
        </section>
      )}
    </div>
  );
}

const s: Record<string, React.CSSProperties> = {
  page: { maxWidth: 980, display: "flex", flexDirection: "column", gap: 12 },
  title: { fontFamily: "'Barlow Condensed', sans-serif", fontSize: 28, fontWeight: 700, margin: 0 },
  muted: { fontSize: 13, color: "var(--mute)", lineHeight: 1.45 },
  link: { color: "var(--accent)", fontWeight: 600, textDecoration: "none" },
  warnBox: { background: "#F59E0B14", border: "1px solid #F59E0B55", color: "#F59E0B", borderRadius: 8, padding: "10px 14px", fontSize: 13 },
  errorBox: { background: "#2a0c0c", border: "1px solid #FF6B6B44", color: "#FF6B6B", borderRadius: 8, padding: "10px 14px", fontSize: 13 },
  tabs: { display: "flex", gap: 6, flexWrap: "wrap" },
  tab: { background: "var(--ink)", border: "1px solid var(--line)", color: "var(--mute)", borderRadius: 999, padding: "8px 16px", fontSize: 14, fontWeight: 700, cursor: "pointer" },
  tabOn: { borderColor: "var(--accent)", color: "var(--accent)" },
  card: { background: "var(--panel)", border: "1px solid var(--line)", borderRadius: 12, padding: 14, display: "flex", flexDirection: "column", gap: 8 },
  cardHead: { display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" },
  cardTitle: { fontSize: 15, fontWeight: 800 },
  item: { display: "flex", gap: 10, alignItems: "flex-start", justifyContent: "space-between", flexWrap: "wrap", background: "var(--ink)", border: "1px solid var(--line)", borderRadius: 10, padding: "10px 12px" },
  itemNew: { borderColor: "var(--accent)" },
  itemMain: { flex: "1 1 280px", minWidth: 0, display: "flex", flexDirection: "column", gap: 4 },
  itemName: { fontSize: 14, fontWeight: 700, display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" },
  kindTag: { fontSize: 10, fontWeight: 800, color: "var(--mute)", border: "1px solid var(--line)", borderRadius: 999, padding: "1px 7px", textTransform: "uppercase" },
  heldTag: { fontSize: 10, fontWeight: 800, color: "#F59E0B", border: "1px solid #F59E0B88", borderRadius: 999, padding: "1px 7px" },
  waitTag: { fontSize: 10.5, fontWeight: 800, color: "#F59E0B", border: "1px solid #F59E0B88", borderRadius: 999, padding: "1px 7px" },
  backTag: { fontSize: 10.5, fontWeight: 800, color: "#EF4444", border: "1px solid #EF444488", borderRadius: 999, padding: "1px 7px" },
  okTag: { fontSize: 10.5, fontWeight: 800, color: "#22C55E", border: "1px solid #22C55E88", borderRadius: 999, padding: "1px 7px" },
  note: { fontSize: 13, fontStyle: "italic", color: "var(--text)" },
  changeList: { margin: 0, paddingLeft: 18, fontSize: 12.5, color: "var(--text)", lineHeight: 1.45 },
  noteRow: { display: "flex", flexDirection: "column", gap: 6, marginTop: 4 },
  input: { width: "100%", background: "var(--panel)", border: "1px solid var(--line)", color: "var(--text)", borderRadius: 8, padding: "8px 10px", fontSize: 13, fontFamily: "inherit", resize: "vertical" },
  btnRow: { display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" },
  openBtn: { background: "var(--panel)", color: "var(--text)", border: "1px solid var(--line)", borderRadius: 8, padding: "8px 12px", fontSize: 13, fontWeight: 600, textDecoration: "none" },
  okBtn: { background: "#22C55E22", color: "#22C55E", border: "1px solid #22C55E66", borderRadius: 8, padding: "8px 12px", fontSize: 13, fontWeight: 700, cursor: "pointer" },
  backBtn: { background: "#F59E0B14", color: "#F59E0B", border: "1px solid #F59E0B55", borderRadius: 8, padding: "8px 12px", fontSize: 13, fontWeight: 700, cursor: "pointer" },
  linkBtn: { background: "none", border: "none", color: "var(--mute)", fontSize: 13, cursor: "pointer" },
};
