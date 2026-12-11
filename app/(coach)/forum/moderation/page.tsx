"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  isForumAdmin, listModQueue, moderatePost, muteCoach, unmuteCoach, listMutes,
  listRules, addRule, setRuleAction, removeRule, previewScreen,
  getModSettings, saveModSettings, listModLog,
  type ModItem, type ForumMute, type ModRule, type ModSettings, type ModLogEntry,
} from "@/lib/data/forum-moderation";
import { MOD_KIND_LABEL, RULE_CATEGORIES, type ModAction, type RuleCategory } from "@/lib/forum-moderation";

// Coach Forum moderation (0154) - VIS BUILD admins only (coaches.is_app_admin;
// RLS refuses everyone else). Posts are checked against the word list as
// they're saved; this is where flagged / hidden / reported posts wait.

type Tab = "queue" | "words" | "muted" | "history" | "settings";
const TABS: { key: Tab; label: string }[] = [
  { key: "queue", label: "To check" },
  { key: "words", label: "Word list" },
  { key: "muted", label: "Muted coaches" },
  { key: "history", label: "History" },
  { key: "settings", label: "Settings" },
];

const when = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "";
const day = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });

const ACTION_WORD: Record<ModAction, string> = { keep: "Kept", hide: "Hidden", edit: "Edited", delete: "Deleted" };

export default function ForumModerationPage() {
  const [admin, setAdmin] = useState<boolean | null>(null);
  const [tab, setTab] = useState<Tab>("queue");
  const [queue, setQueue] = useState<ModItem[] | null>(null);
  const [error, setError] = useState("");

  const loadQueue = useCallback(async () => {
    try { setQueue(await listModQueue()); }
    catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setError(/mod_state|does not exist|schema cache/i.test(msg) ? "Run migration 0154 in Supabase first." : msg);
      setQueue([]);
    }
  }, []);

  useEffect(() => {
    isForumAdmin().then((a) => { setAdmin(a); if (a) loadQueue(); }).catch(() => setAdmin(false));
  }, [loadQueue]);

  if (admin === null) return <div style={s.page}><div style={s.muted}>Loading…</div></div>;
  if (!admin) {
    return (
      <div style={s.page}>
        <h1 style={s.title}>Forum moderation</h1>
        <p style={s.muted}>Only the VIS BUILD team can moderate the Coach Forum. <Link href="/forum" style={s.link}>Back to the forum</Link></p>
      </div>
    );
  }

  return (
    <div style={s.page}>
      <Link href="/forum" style={s.back}>← Coach Forum</Link>
      <h1 style={s.title}>Forum moderation</h1>
      <p style={s.sub}>
        New and edited posts are checked against the word list as they&apos;re saved. Flagged posts stay visible; hidden ones are only seen
        by the author and you until you decide. You get a push when something is hidden, and one a day if anything is waiting.
      </p>
      {error && <div style={s.error}>{error}</div>}

      <div style={s.tabs}>
        {TABS.map((t) => (
          <button key={t.key} style={{ ...s.tab, ...(tab === t.key ? s.tabOn : {}) }} onClick={() => setTab(t.key)}>
            {t.label}{t.key === "queue" && queue?.length ? <span style={s.badge}>{queue.length}</span> : null}
          </button>
        ))}
      </div>

      {tab === "queue" && <Queue items={queue} reload={loadQueue} />}
      {tab === "words" && <Words />}
      {tab === "muted" && <Muted />}
      {tab === "history" && <History />}
      {tab === "settings" && <Settings />}
    </div>
  );
}

// ── Queue ────────────────────────────────────────────────────────────

function Queue({ items, reload }: { items: ModItem[] | null; reload: () => Promise<void> }) {
  if (!items) return <div style={s.muted}>Loading…</div>;
  if (!items.length) return <div style={s.empty}>Nothing to check - all clear.</div>;
  return (
    <div style={s.list}>
      {items.map((it) => <QueueCard key={`${it.kind}:${it.id}`} item={it} reload={reload} />)}
    </div>
  );
}

function QueueCard({ item, reload }: { item: ModItem; reload: () => Promise<void> }) {
  const [note, setNote] = useState("");
  const [noteOpen, setNoteOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(item.text);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState<string | null>(null);

  const act = async (action: ModAction) => {
    if (action === "delete" && !confirm(item.kind === "thread" ? "Delete this thread and all its replies? This can't be undone." : "Delete this post? This can't be undone.")) return;
    setBusy(true);
    setError("");
    try {
      await moderatePost(item.kind, item.id, action, { note, text: action === "edit" ? text : undefined });
      setDone(ACTION_WORD[action]);
      setTimeout(() => { reload(); }, 900);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save");
    } finally {
      setBusy(false);
    }
  };

  const mute = async (v: string) => {
    if (!v) return;
    const days = v === "forever" ? null : Number(v);
    const label = days == null ? "until you lift it" : `for ${days} days`;
    if (!confirm(`Stop ${item.authorName} posting in the forum ${label}? They can still read it.`)) return;
    setBusy(true);
    try {
      await muteCoach(item.authorId, days, note);
      await reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't mute");
    } finally {
      setBusy(false);
    }
  };

  const hidden = item.state === "hidden";
  return (
    <div style={{ ...s.card, ...(done ? { opacity: 0.5 } : {}) }}>
      <div style={s.cardHead}>
        <span style={{ ...s.pill, ...(hidden ? s.pillHidden : s.pillFlag) }}>{hidden ? "Hidden" : "Flagged"}</span>
        <span style={s.context}>{item.context}</span>
        <span style={s.meta}>
          {item.authorName}
          {item.authorMutedUntil !== undefined && <span style={s.muteTag}>muted{item.authorMutedUntil ? ` to ${day(item.authorMutedUntil)}` : ""}</span>}
          {" · "}{when(item.createdAt)}
        </span>
      </div>

      {editing ? (
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          {item.title && <div style={s.postTitle}>{item.title}</div>}
          <textarea style={s.textarea} rows={5} value={text} onChange={(e) => setText(e.target.value)} />
          {item.title && <div style={s.hint}>Only the body can be edited here - open it in the forum to change the title.</div>}
        </div>
      ) : (
        <>
          {item.title && <div style={s.postTitle}>{item.title}</div>}
          {item.text && <div style={s.postBody}>{item.text}</div>}
        </>
      )}

      <div style={s.reasons}>
        {item.reasons.map((r) => <span key={r} style={s.reason}>{r}</span>)}
      </div>
      {item.reports.length > 0 && (
        <ul style={s.reports}>
          {item.reports.map((r, i) => (
            <li key={i}><b>{r.coachName}</b> reported it {when(r.created_at)}{r.reason ? ` - "${r.reason}"` : ""}</li>
          ))}
        </ul>
      )}

      {noteOpen && (
        <textarea style={s.textarea} rows={2} value={note} onChange={(e) => setNote(e.target.value)}
          placeholder={`Note to ${item.authorName} (optional) - sent as a push with whatever you do next`} />
      )}

      {done ? (
        <div style={s.done}>{done}</div>
      ) : (
        <div style={s.actions}>
          {editing ? (
            <>
              <button style={s.okBtn} disabled={busy || !text.trim()} onClick={() => act("edit")}>Save edit &amp; keep</button>
              <button style={s.ghostBtn} onClick={() => { setEditing(false); setText(item.text); }}>Cancel</button>
            </>
          ) : (
            <>
              <button style={s.okBtn} disabled={busy} onClick={() => act("keep")}>✓ {hidden ? "Show it" : "Keep"}</button>
              {!hidden && <button style={s.warnBtn} disabled={busy} onClick={() => act("hide")}>Hide</button>}
              <button style={s.ghostBtn} disabled={busy} onClick={() => setEditing(true)}>Edit</button>
              <button style={s.delBtn} disabled={busy} onClick={() => act("delete")}>Delete</button>
              <select style={s.select} value="" disabled={busy} onChange={(e) => mute(e.target.value)}>
                <option value="">Mute {item.authorName}…</option>
                <option value="7">For 7 days</option>
                <option value="30">For 30 days</option>
                <option value="forever">Until I lift it</option>
              </select>
              {!noteOpen && <button style={s.linkBtn} onClick={() => setNoteOpen(true)}>Add a note</button>}
              <Link href={item.href} style={{ ...s.link, marginLeft: "auto" }}>Open in forum →</Link>
            </>
          )}
        </div>
      )}
      {error && <div style={s.error}>{error}</div>}
    </div>
  );
}

// ── Word list ────────────────────────────────────────────────────────

function Words() {
  const [rules, setRules] = useState<ModRule[] | null>(null);
  const [drafts, setDrafts] = useState<Partial<Record<RuleCategory, string>>>({});
  const [error, setError] = useState("");
  const [test, setTest] = useState("");
  const [result, setResult] = useState<{ reasons: string[]; hide: boolean } | null>(null);

  useEffect(() => { listRules().then(setRules).catch((e) => setError(e.message)); }, []);

  const add = async (cat: RuleCategory) => {
    const term = (drafts[cat] ?? "").trim();
    if (term.length < 2) return;
    setError("");
    try {
      const r = await addRule(cat, term, cat === "severe" ? "hide" : "flag");
      setRules((p) => [...(p ?? []), r].sort((a, b) => a.term.localeCompare(b.term)));
      setDrafts((d) => ({ ...d, [cat]: "" }));
    } catch (e) { setError(e instanceof Error ? e.message : "Couldn't add"); }
  };
  const toggle = async (r: ModRule) => {
    const action = r.action === "hide" ? "flag" : "hide";
    setRules((p) => (p ?? []).map((x) => (x.id === r.id ? { ...x, action } : x)));
    try { await setRuleAction(r.id, action); } catch (e) { setError(e instanceof Error ? e.message : "Couldn't save"); }
  };
  const remove = async (r: ModRule) => {
    setRules((p) => (p ?? []).filter((x) => x.id !== r.id));
    try { await removeRule(r.id); } catch (e) { setError(e instanceof Error ? e.message : "Couldn't remove"); }
  };
  const runTest = async () => {
    if (!test.trim()) return;
    try { setResult(await previewScreen(test)); } catch (e) { setError(e instanceof Error ? e.message : "Couldn't check"); }
  };

  if (!rules) return <div style={s.muted}>Loading…</div>;
  return (
    <div style={s.list}>
      {error && <div style={s.error}>{error}</div>}
      <div style={s.card}>
        <div style={s.sectionHead}>Test a post</div>
        <textarea style={s.textarea} rows={3} value={test} onChange={(e) => { setTest(e.target.value); setResult(null); }} placeholder="Paste or type a post to see what would happen" />
        <div style={s.actions}>
          <button style={s.ghostBtn} onClick={runTest}>Check</button>
          {result && (
            result.reasons.length === 0
              ? <span style={{ color: "var(--good)", fontSize: 13, fontWeight: 600 }}>Nothing flagged</span>
              : <span style={{ fontSize: 13, color: result.hide ? "#FF6B6B" : "#F59E0B", fontWeight: 600 }}>
                  {result.hide ? "Would be hidden" : "Would be flagged"}: {result.reasons.join(" · ")}
                </span>
          )}
        </div>
        <div style={s.hint}>Links, email addresses and phone numbers are always flagged; 3 or more links hide the post. Links to research sites (doi.org, PubMed, journals) are fine.</div>
      </div>

      {RULE_CATEGORIES.map((c) => {
        const list = rules.filter((r) => r.category === c.key);
        return (
          <div key={c.key} style={s.card}>
            <div style={s.sectionHead}>{c.label} <span style={s.count}>{list.length}</span></div>
            <div style={s.hint}>{c.help}{c.key !== "health" ? " Tap a word to switch it between Flag and Hide." : ""}</div>
            <div style={s.chips}>
              {list.map((r) => (
                <span key={r.id} style={{ ...s.chip, ...(r.action === "hide" && c.key !== "health" ? s.chipHide : {}) }}>
                  {c.key === "health"
                    ? <span>{r.term}</span>
                    : <button style={s.chipBtn} onClick={() => toggle(r)} title={r.action === "hide" ? "Hides the post - tap to just flag" : "Flags the post - tap to hide instead"}>
                        {r.term}{r.action === "hide" ? " · hide" : ""}
                      </button>}
                  <button style={s.chipX} onClick={() => remove(r)} title="Remove">×</button>
                </span>
              ))}
            </div>
            <div style={s.addRow}>
              <input style={{ ...s.input, flex: 1 }} value={drafts[c.key] ?? ""} placeholder="Add a word or phrase"
                onChange={(e) => setDrafts((d) => ({ ...d, [c.key]: e.target.value }))}
                onKeyDown={(e) => { if (e.key === "Enter") add(c.key); }} />
              <button style={s.ghostBtn} onClick={() => add(c.key)}>Add</button>
            </div>
          </div>
        );
      })}
    </div>
  );
}

// ── Muted ────────────────────────────────────────────────────────────

function Muted() {
  const [rows, setRows] = useState<ForumMute[] | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(() => listMutes().then(setRows).catch((e) => setError(e.message)), []);
  useEffect(() => { load(); }, [load]);
  if (!rows) return <div style={s.muted}>Loading…</div>;
  const active = rows.filter((r) => !r.until || new Date(r.until) > new Date());
  return (
    <div style={s.list}>
      {error && <div style={s.error}>{error}</div>}
      {!active.length && <div style={s.empty}>No one is muted. Mute a coach from a post in the To check tab.</div>}
      {active.map((r) => (
        <div key={r.coach_id} style={{ ...s.card, flexDirection: "row", alignItems: "center", flexWrap: "wrap" }}>
          <div style={{ flex: 1, minWidth: 200 }}>
            <b>{r.coachName}</b>
            <div style={s.meta}>{r.until ? `Until ${day(r.until)}` : "Until you lift it"} · since {day(r.created_at)}{r.note ? ` · "${r.note}"` : ""}</div>
          </div>
          <button style={s.ghostBtn} onClick={async () => { await unmuteCoach(r.coach_id).catch((e) => setError(e.message)); load(); }}>Lift</button>
        </div>
      ))}
    </div>
  );
}

// ── History ──────────────────────────────────────────────────────────

function History() {
  const [rows, setRows] = useState<ModLogEntry[] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => { listModLog().then(setRows).catch((e) => setError(e.message)); }, []);
  if (!rows) return <div style={s.muted}>{error || "Loading…"}</div>;
  if (!rows.length) return <div style={s.empty}>Nothing moderated yet.</div>;
  return (
    <div style={s.list}>
      {rows.map((r) => (
        <div key={r.id} style={s.card}>
          <div style={s.cardHead}>
            <span style={{ ...s.pill, ...(r.action === "delete" || r.action === "hide" ? s.pillHidden : s.pillOk) }}>{ACTION_WORD[r.action]}</span>
            <span style={s.context}>{MOD_KIND_LABEL[r.kind]} by {r.authorName}</span>
            <span style={s.meta}>{r.byName} · {when(r.created_at)}</span>
          </div>
          {r.excerpt && <div style={{ ...s.postBody, maxHeight: 80 }}>{r.excerpt}</div>}
          {(r.reasons.length > 0 || r.note) && (
            <div style={s.meta}>{r.reasons.join(" · ")}{r.note ? `${r.reasons.length ? " · " : ""}Note: "${r.note}"` : ""}</div>
          )}
        </div>
      ))}
    </div>
  );
}

// ── Settings ─────────────────────────────────────────────────────────

function Settings() {
  const [v, setV] = useState<ModSettings | null>(null);
  const [saved, setSaved] = useState("");
  const [error, setError] = useState("");
  useEffect(() => { getModSettings().then(setV); }, []);
  if (!v) return <div style={s.muted}>Loading…</div>;

  const save = async (patch: Partial<ModSettings>) => {
    const next = { ...v, ...patch };
    setV(next);
    setError("");
    try { await saveModSettings(patch); setSaved("Saved"); setTimeout(() => setSaved(""), 1500); }
    catch (e) { setError(e instanceof Error ? e.message : "Couldn't save"); }
  };
  const num = (key: keyof ModSettings, min: number, max: number) => (
    <input type="number" min={min} max={max} style={{ ...s.input, width: 70 }} value={v[key] as number}
      onChange={(e) => setV({ ...v, [key]: Number(e.target.value) })}
      onBlur={(e) => { const n = Math.min(max, Math.max(min, Math.round(Number(e.target.value) || min))); save({ [key]: n } as Partial<ModSettings>); }} />
  );

  return (
    <div style={s.list}>
      {error && <div style={s.error}>{error}</div>}
      <div style={s.card}>
        <div style={s.sectionHead}>Reports</div>
        <div style={s.settingRow}>Hide a post once {num("report_hide_count", 1, 20)} coaches have reported it</div>
        <div style={s.hint}>One report flags it for you straight away. Reports made before you kept a post don&apos;t count again.</div>
      </div>
      <div style={s.card}>
        <div style={s.sectionHead}>Posting too fast</div>
        <div style={s.settingRow}>Stop a coach after {num("rate_posts", 2, 100)} posts in {num("rate_minutes", 1, 120)} minutes</div>
        <div style={s.hint}>They&apos;re asked to wait a few minutes. Stops spam bursts; normal posting never gets near it.</div>
      </div>
      <div style={s.card}>
        <div style={s.sectionHead}>AI check</div>
        <label style={s.settingRow}>
          <input type="checkbox" checked={v.ai_enabled} onChange={(e) => save({ ai_enabled: e.target.checked })} />
          Also check new posts with AI
        </label>
        <div style={s.hint}>
          Off by default. When on, each new or edited post is also read by Anthropic&apos;s cheapest model (well under 1p a post) to catch
          what a word list misses - tone, sarcasm, athlete details. Posts are sent to Anthropic, so check your privacy policy covers forum
          posts before switching this on. It only flags or hides - you still decide.
        </div>
      </div>
      {saved && <div style={{ color: "var(--good)", fontSize: 13 }}>{saved}</div>}
    </div>
  );
}

const s: Record<string, React.CSSProperties> = {
  page: { maxWidth: 900 },
  back: { color: "var(--mute)", fontSize: 13, textDecoration: "none" },
  title: { fontFamily: "'Barlow Condensed', sans-serif", fontSize: 28, fontWeight: 700, margin: "6px 0 0" },
  sub: { fontSize: 13, color: "var(--mute)", margin: "4px 0 16px", maxWidth: 640, lineHeight: 1.5 },
  muted: { color: "var(--mute)", fontSize: 13, padding: "16px 0" },
  empty: { color: "var(--mute)", fontSize: 14, padding: "28px 16px", textAlign: "center", border: "1px dashed var(--line)", borderRadius: 12 },
  error: { background: "#2a0c0c", border: "1px solid #FF6B6B44", color: "#FF6B6B", borderRadius: 8, padding: "8px 12px", fontSize: 13 },
  tabs: { display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 14 },
  tab: { background: "var(--panel)", border: "1px solid var(--line)", color: "var(--mute)", borderRadius: 8, padding: "7px 12px", fontSize: 13, fontWeight: 600, cursor: "pointer", display: "inline-flex", alignItems: "center", gap: 6 },
  tabOn: { color: "var(--accent)", borderColor: "var(--accent)", background: "var(--accent-dim)" },
  badge: { background: "#EF4444", color: "#fff", borderRadius: 999, padding: "0 7px", fontSize: 11, fontWeight: 800 },
  list: { display: "flex", flexDirection: "column", gap: 10 },
  card: { background: "var(--panel)", border: "1px solid var(--line)", borderRadius: 12, padding: 14, display: "flex", flexDirection: "column", gap: 8 },
  cardHead: { display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" },
  pill: { fontSize: 10, fontWeight: 800, borderRadius: 5, padding: "2px 7px", textTransform: "uppercase", letterSpacing: "0.04em" },
  pillHidden: { color: "#FF6B6B", background: "#EF444420" },
  pillFlag: { color: "#F59E0B", background: "#F59E0B20" },
  pillOk: { color: "var(--good)", background: "var(--good-dim)" },
  context: { fontSize: 13, fontWeight: 600, color: "var(--text)" },
  meta: { fontSize: 12, color: "var(--mute)" },
  muteTag: { marginLeft: 6, fontSize: 10, fontWeight: 700, color: "#FF6B6B", textTransform: "uppercase" },
  postTitle: { fontSize: 15, fontWeight: 700, color: "var(--text)" },
  postBody: { fontSize: 14, color: "var(--text)", lineHeight: 1.5, whiteSpace: "pre-wrap", wordBreak: "break-word", maxHeight: 260, overflowY: "auto" },
  reasons: { display: "flex", gap: 6, flexWrap: "wrap" },
  reason: { fontSize: 12, background: "var(--ink)", border: "1px solid var(--line)", borderRadius: 6, padding: "2px 8px", color: "var(--text)" },
  reports: { margin: 0, paddingLeft: 18, fontSize: 12, color: "var(--mute)", lineHeight: 1.5 },
  actions: { display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" },
  done: { fontSize: 13, fontWeight: 700, color: "var(--good)" },
  okBtn: { background: "#22C55E22", color: "#22C55E", border: "1px solid #22C55E66", borderRadius: 8, padding: "7px 12px", fontSize: 13, fontWeight: 700, cursor: "pointer" },
  warnBtn: { background: "#F59E0B14", color: "#F59E0B", border: "1px solid #F59E0B55", borderRadius: 8, padding: "7px 12px", fontSize: 13, fontWeight: 700, cursor: "pointer" },
  delBtn: { background: "#EF444414", color: "#FF6B6B", border: "1px solid #EF444455", borderRadius: 8, padding: "7px 12px", fontSize: 13, fontWeight: 700, cursor: "pointer" },
  ghostBtn: { background: "transparent", border: "1px solid var(--line)", color: "var(--text)", borderRadius: 8, padding: "7px 12px", fontSize: 13, fontWeight: 600, cursor: "pointer" },
  linkBtn: { background: "none", border: "none", color: "var(--mute)", fontSize: 13, cursor: "pointer", textDecoration: "underline" },
  link: { color: "var(--accent)", fontSize: 13, fontWeight: 600, textDecoration: "none" },
  select: { background: "var(--ink)", border: "1px solid var(--line)", color: "var(--text)", borderRadius: 8, padding: "7px 8px", fontSize: 13, maxWidth: "100%" },
  input: { background: "var(--ink)", border: "1px solid var(--line)", color: "var(--text)", borderRadius: 8, padding: "7px 10px", fontSize: 13, minWidth: 0 },
  textarea: { width: "100%", boxSizing: "border-box", background: "var(--ink)", border: "1px solid var(--line)", color: "var(--text)", borderRadius: 8, padding: "8px 10px", fontSize: 13, fontFamily: "inherit", lineHeight: 1.5, resize: "vertical" },
  hint: { fontSize: 12, color: "var(--mute)", lineHeight: 1.5 },
  sectionHead: { fontSize: 14, fontWeight: 700, color: "var(--text)", display: "flex", alignItems: "center", gap: 6 },
  count: { fontSize: 11, color: "var(--mute)", fontWeight: 600 },
  chips: { display: "flex", flexWrap: "wrap", gap: 6 },
  chip: { display: "inline-flex", alignItems: "center", gap: 2, background: "var(--ink)", border: "1px solid var(--line)", borderRadius: 999, padding: "2px 4px 2px 10px", fontSize: 12, color: "var(--text)" },
  chipHide: { borderColor: "#EF444466", color: "#FF6B6B" },
  chipBtn: { background: "none", border: "none", color: "inherit", fontSize: 12, cursor: "pointer", padding: 0 },
  chipX: { background: "none", border: "none", color: "var(--mute)", fontSize: 14, cursor: "pointer", padding: "0 4px", lineHeight: 1 },
  addRow: { display: "flex", gap: 6, maxWidth: 420 },
  settingRow: { display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", fontSize: 13, color: "var(--text)" },
};
