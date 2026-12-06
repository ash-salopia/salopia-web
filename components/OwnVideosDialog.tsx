"use client";

import { useMemo, useRef, useState } from "react";
import { saveLibraryEntry } from "@/lib/data/library";
import { replaceLibraryVideo, uploadExerciseVideo } from "@/lib/data/exercise-catalogue";
import { cleanVideoTitle, suggestMatches, SURE_MATCH } from "@/lib/exercise-video/match";
import { describeVideo } from "@/lib/exercise-video/refs";
import type { LibraryEntry } from "@/types";
import Icon from "@/components/ui/Icon";

interface Item {
  key: string;
  title: string;        // as it came in (playlist title / file name)
  name: string;         // cleaned, used for a new exercise
  url?: string;         // YouTube link
  file?: File;          // upload
  target: string;       // library entry id, "new" or "skip"
  apply: boolean;
  suggestions: { id: string; name: string; score: number }[];
  status?: "done" | "failed";
  message?: string;
}

const MAX_MB = 100;

// "Use my own videos" (0146): bring in a YouTube playlist or upload video
// files, and the app suggests which library exercises each one should
// replace - e.g. swap every Olympic lift's demo for the coach's own.
// Only same-name matches are ticked; close matches are suggested but
// left for the coach to tick. Exercises not covered keep their current
// video (e.g. the shared library's demo).
export default function OwnVideosDialog({
  library,
  onClose,
  onDone,
}: {
  library: LibraryEntry[];
  onClose: () => void;
  onDone: (summary: string) => void;
}) {
  const [step, setStep] = useState<"source" | "review" | "applying" | "finished">("source");
  const [mode, setMode] = useState<"youtube" | "upload">("youtube");
  const [playlistUrl, setPlaylistUrl] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [items, setItems] = useState<Item[]>([]);
  const [alsoProgrammed, setAlsoProgrammed] = useState(true);
  const [progress, setProgress] = useState("");
  const [summary, setSummary] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);

  const sorted = useMemo(() => [...library].sort((a, b) => a.name.localeCompare(b.name)), [library]);
  const byId = useMemo(() => new Map(library.map((l) => [l.id, l])), [library]);

  const buildItems = (incoming: { title: string; url?: string; file?: File }[]) => {
    const used = new Set<string>();
    const next = incoming.map((v, i): Item => {
      const suggestions = suggestMatches(v.title, library).map((m) => ({ id: m.entry.id, name: m.entry.name, score: m.score }));
      const best = suggestions[0];
      const sure = best && best.score >= SURE_MATCH && !used.has(best.id);
      if (sure) used.add(best.id);
      return {
        key: `${i}-${v.title}`,
        title: v.title,
        name: cleanVideoTitle(v.title) || v.title,
        url: v.url,
        file: v.file,
        target: best ? best.id : "new",
        apply: !!sure,
        suggestions,
      };
    });
    setItems(next);
    setStep("review");
  };

  const fetchPlaylist = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!playlistUrl.trim()) return;
    setLoading(true);
    setError("");
    try {
      const res = await fetch("/api/youtube-playlist", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ playlistUrl: playlistUrl.trim() }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || "Could not fetch that playlist");
      buildItems((body.videos as { title: string; videoUrl: string }[]).map((v) => ({ title: v.title, url: v.videoUrl })));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not fetch that playlist");
    } finally {
      setLoading(false);
    }
  };

  const pickFiles = (files: FileList | null) => {
    if (!files?.length) return;
    const list = [...files];
    const tooBig = list.filter((f) => f.size > MAX_MB * 1024 * 1024);
    setError(tooBig.length ? `${tooBig.map((f) => f.name).join(", ")} ${tooBig.length === 1 ? "is" : "are"} over ${MAX_MB} MB and won't be uploaded.` : "");
    buildItems(list.filter((f) => f.size <= MAX_MB * 1024 * 1024).map((f) => ({ title: f.name, file: f })));
  };

  const update = (key: string, patch: Partial<Item>) => setItems((prev) => prev.map((it) => (it.key === key ? { ...it, ...patch } : it)));

  const chosen = items.filter((it) => it.apply && it.target !== "skip");
  const duplicateTargets = (() => {
    const seen = new Map<string, number>();
    chosen.forEach((it) => it.target !== "new" && seen.set(it.target, (seen.get(it.target) ?? 0) + 1));
    return new Set([...seen].filter(([, n]) => n > 1).map(([id]) => id));
  })();

  const apply = async () => {
    if (!chosen.length || duplicateTargets.size) return;
    setStep("applying");
    let replaced = 0, created = 0, failed = 0, sessions = 0;
    for (const it of chosen) {
      try {
        let url = it.url ?? "";
        if (it.file) url = await uploadExerciseVideo(it.file, setProgress);
        setProgress(`Saving ${it.name}…`);
        if (it.target === "new") {
          await saveLibraryEntry({ name: it.name, video_url: url, types: [], tempo: "2-0-2" });
          created++;
        } else {
          const entry = byId.get(it.target);
          if (!entry) throw new Error("Exercise not found");
          const r = await replaceLibraryVideo(entry, url, alsoProgrammed);
          sessions += r.sessionsUpdated;
          replaced++;
        }
        update(it.key, { status: "done" });
      } catch (err) {
        failed++;
        update(it.key, { status: "failed", message: err instanceof Error ? err.message : "Failed" });
      }
    }
    const parts = [
      replaced && `${replaced} video${replaced === 1 ? "" : "s"} replaced`,
      created && `${created} new exercise${created === 1 ? "" : "s"} added`,
      sessions && `${sessions} programmed exercise${sessions === 1 ? "" : "s"} updated`,
      failed && `${failed} failed`,
    ].filter(Boolean);
    const text = parts.join(", ") || "Nothing changed";
    setSummary(text);
    setProgress("");
    setStep("finished");
    if (!failed) onDone(text);
  };

  const busy = step === "applying" || loading;

  return (
    <div style={s.overlay} onClick={busy ? undefined : onClose}>
      <div style={s.modal} onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Use my own videos">
        <div style={s.header}>
          <div>
            <div style={s.title}>Use my own videos</div>
            <div style={s.sub}>Replace the demo video on matching exercises with yours. Everything else keeps its current video.</div>
          </div>
          {!busy && <button style={s.close} onClick={onClose} aria-label="Close">×</button>}
        </div>

        {step === "source" && (
          <>
            <div style={s.tabs}>
              <button style={{ ...s.tab, ...(mode === "youtube" ? s.tabOn : {}) }} onClick={() => setMode("youtube")}>YouTube playlist</button>
              <button style={{ ...s.tab, ...(mode === "upload" ? s.tabOn : {}) }} onClick={() => setMode("upload")}>Upload videos</button>
            </div>
            {mode === "youtube" ? (
              <form onSubmit={fetchPlaylist} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                <p style={s.help}>Paste a public or unlisted playlist. Name each video after its exercise (e.g. &quot;Power Clean&quot;) and the matches will be found for you.</p>
                <input autoFocus value={playlistUrl} onChange={(e) => setPlaylistUrl(e.target.value)} placeholder="https://www.youtube.com/playlist?list=..." style={s.input} />
                <button type="submit" style={s.primary} disabled={loading || !playlistUrl.trim()}>{loading ? "Fetching…" : "Find matches"}</button>
              </form>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                <p style={s.help}>Pick one or more video files (MP4, MOV or WEBM, up to {MAX_MB} MB each). Name each file after its exercise, e.g. &quot;Power Clean.mp4&quot;. Nothing uploads until you confirm the matches.</p>
                <input ref={fileRef} type="file" multiple accept="video/mp4,video/quicktime,video/webm,video/x-m4v,.mp4,.mov,.webm,.m4v" style={{ display: "none" }} onChange={(e) => { pickFiles(e.target.files); e.target.value = ""; }} />
                <button style={s.primary} onClick={() => fileRef.current?.click()}>Choose videos</button>
              </div>
            )}
            {error && <div style={s.error}>{error}</div>}
          </>
        )}

        {(step === "review" || step === "applying" || step === "finished") && (
          <>
            {error && <div style={s.error}>{error}</div>}
            <div style={s.sub}>
              {items.filter((i) => i.apply).length} of {items.length} ticked. Same-name matches are ticked for you; check the close matches before ticking them.
            </div>
            <div style={s.list}>
              {items.map((it) => {
                const target = byId.get(it.target);
                const best = it.suggestions[0];
                return (
                  <div key={it.key} style={{ ...s.row, ...(duplicateTargets.has(it.target) && it.apply ? s.rowWarn : {}) }}>
                    <input
                      type="checkbox"
                      checked={it.apply}
                      disabled={step !== "review" || it.target === "skip"}
                      onChange={(e) => update(it.key, { apply: e.target.checked })}
                      aria-label={`Use ${it.title}`}
                    />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={s.name} title={it.title}>{it.file ? <Icon name="folder" size={12} style={{ marginRight: 4 }} /> : "▶ "}{it.title}</div>
                      <div style={s.arrowRow}>
                        <span style={s.meta}>→</span>
                        <select
                          value={it.target}
                          disabled={step !== "review"}
                          onChange={(e) => update(it.key, { target: e.target.value, apply: e.target.value !== "skip" })}
                          style={s.select}
                          aria-label={`Exercise for ${it.title}`}
                        >
                          {it.suggestions.length > 0 && (
                            <optgroup label="Suggested">
                              {it.suggestions.map((m) => (
                                <option key={m.id} value={m.id}>{m.name}{m.score >= SURE_MATCH ? " (same name)" : " (close match)"}</option>
                              ))}
                            </optgroup>
                          )}
                          <optgroup label="Other">
                            <option value="new">Add as a new exercise: {it.name}</option>
                            <option value="skip">Skip this video</option>
                          </optgroup>
                          <optgroup label="All exercises">
                            {sorted.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
                          </optgroup>
                        </select>
                      </div>
                      <div style={s.meta}>
                        {it.status === "done" ? <span style={{ color: "var(--good)" }}>✓ Done</span>
                          : it.status === "failed" ? <span style={{ color: "#FF6B6B" }}>✗ {it.message}</span>
                          : target ? `Currently: ${target.video_url ? describeVideo(target.video_url) : "no video"}`
                          : it.target === "new" ? (best ? `Close match: ${best.name}` : "No match in your library") : ""}
                        {duplicateTargets.has(it.target) && it.apply && " - two videos are set to replace this exercise"}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
            <label style={s.check}>
              <input type="checkbox" checked={alsoProgrammed} disabled={step !== "review"} onChange={(e) => setAlsoProgrammed(e.target.checked)} />
              Also update sessions already programmed from today (only where they still show the old video)
            </label>
            {progress && <div style={s.sub}>{progress}</div>}
            {step === "finished" && <div style={s.ok}>{summary}</div>}
            <div style={s.footer}>
              {step === "review" && <button style={s.ghost} onClick={() => { setStep("source"); setItems([]); }}>Back</button>}
              {step === "finished" ? (
                <button style={s.primary} onClick={onClose}>Close</button>
              ) : (
                <button style={s.primary} disabled={step !== "review" || !chosen.length || duplicateTargets.size > 0} onClick={apply}>
                  {step === "applying" ? "Working…" : `Apply ${chosen.length} video${chosen.length === 1 ? "" : "s"}`}
                </button>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

const s: Record<string, React.CSSProperties> = {
  overlay: { position: "fixed", inset: 0, background: "rgba(6,9,12,.8)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 60, padding: 16 },
  modal: { background: "var(--panel)", border: "1px solid var(--line)", borderRadius: 16, padding: 16, width: "100%", maxWidth: 720, maxHeight: "90vh", display: "flex", flexDirection: "column", gap: 10 },
  header: { display: "flex", justifyContent: "space-between", gap: 12, alignItems: "flex-start" },
  title: { fontFamily: "'Barlow Condensed', sans-serif", fontSize: 22, fontWeight: 700, color: "var(--text)" },
  sub: { fontSize: 12, color: "var(--mute)" },
  help: { fontSize: 13, color: "var(--mute)", margin: 0, lineHeight: 1.5 },
  close: { background: "transparent", border: "none", color: "var(--mute)", fontSize: 22, cursor: "pointer" },
  tabs: { display: "flex", gap: 6 },
  tab: { background: "transparent", border: "1px solid var(--line)", color: "var(--mute)", borderRadius: 999, padding: "6px 14px", fontSize: 13, cursor: "pointer" },
  tabOn: { borderColor: "var(--accent)", color: "var(--accent)", fontWeight: 700 },
  input: { width: "100%", background: "var(--ink)", border: "1px solid var(--line)", color: "var(--text)", borderRadius: 8, padding: "9px 12px", fontSize: 14 },
  select: { flex: 1, minWidth: 0, background: "var(--ink)", border: "1px solid var(--line)", color: "var(--text)", borderRadius: 8, padding: "6px 8px", fontSize: 13 },
  error: { background: "#2a0c0c", border: "1px solid #FF6B6B44", color: "#FF6B6B", borderRadius: 8, padding: "8px 10px", fontSize: 13 },
  ok: { background: "var(--good-dim)", border: "1px solid var(--good)", color: "var(--good)", borderRadius: 8, padding: "8px 10px", fontSize: 13 },
  list: { flex: 1, overflowY: "auto", display: "flex", flexDirection: "column", gap: 4, minHeight: 120 },
  row: { display: "flex", alignItems: "flex-start", gap: 10, padding: "8px 6px", borderBottom: "1px solid var(--line)" },
  rowWarn: { background: "rgba(255,180,0,.08)" },
  name: { fontSize: 13, fontWeight: 700, color: "var(--text)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
  arrowRow: { display: "flex", alignItems: "center", gap: 6, marginTop: 4 },
  meta: { fontSize: 11, color: "var(--mute)", marginTop: 3 },
  check: { display: "flex", gap: 8, alignItems: "flex-start", fontSize: 13, color: "var(--text)" },
  footer: { display: "flex", justifyContent: "flex-end", gap: 8, borderTop: "1px solid var(--line)", paddingTop: 10 },
  ghost: { background: "transparent", border: "1px solid var(--line)", color: "var(--mute)", borderRadius: 10, padding: "8px 12px", fontSize: 13, fontWeight: 600, cursor: "pointer" },
  primary: { background: "var(--accent)", color: "#0a1420", border: "none", borderRadius: 10, padding: "9px 14px", fontSize: 13, fontWeight: 700, cursor: "pointer" },
};
