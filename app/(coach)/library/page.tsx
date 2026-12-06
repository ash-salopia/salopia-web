"use client";

import { Fragment, useEffect, useState, useRef } from "react";
import { listLibrary, saveLibraryEntry, deleteLibraryEntry } from "@/lib/data/library";
import { importLibraryCsv } from "@/lib/library-csv-import";
import YouTubeImportDialog from "@/components/YouTubeImportDialog";
import VideoModal from "@/components/VideoModal";
import LibraryEntryForm from "@/components/LibraryEntryForm";
import type { LibraryEntry } from "@/types";
import { exerciseMatchesQuery } from "@/lib/exercise-name-match";
import ExerciseCatalogueBrowser from "@/components/ExerciseCatalogueBrowser";
import OwnVideosDialog from "@/components/OwnVideosDialog";
import { getMyVideoProvider, standardLibraryMissingCount, addStandardLibraryToMine } from "@/lib/data/exercise-catalogue";
import type { VideoProvider } from "@/lib/exercise-video/refs";
import { useIsMobile } from "@/lib/use-is-mobile";
import Icon from "@/components/ui/Icon";

// entry.types stores "Hyrox" (see LibraryEntryForm's SESSION_TYPES) so
// every existing library entry's data keeps matching - this only
// relabels it for display, same as the rest of the Hyrox->Hybrid rename.
const TYPE_DISPLAY_LABEL: Record<string, string> = { Hyrox: "Hybrid" };

export default function LibraryPage() {
  const [library, setLibrary] = useState<LibraryEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [flash, setFlash] = useState("");
  const [query, setQuery] = useState("");
  const [adding, setAdding] = useState(false);
  // Phones have no room for the side panel - the form opens in the list,
  // under the exercise you tapped (or above the list for + New).
  const isMobile = useIsMobile();
  const [selected, setSelected] = useState<LibraryEntry | null>(null);
  const [importing, setImporting] = useState(false);
  const [youtubeDialogOpen, setYoutubeDialogOpen] = useState(false);
  const [videoModal, setVideoModal] = useState<LibraryEntry | null>(null);
  const [provider, setProvider] = useState<VideoProvider | null>(null);
  const [catalogueOpen, setCatalogueOpen] = useState(false);
  const [ownVideosOpen, setOwnVideosOpen] = useState(false);
  const [starterMissing, setStarterMissing] = useState(0);
  const [addingStarter, setAddingStarter] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const load = async () => {
    setLoading(true);
    setError("");
    try {
      const data = await listLibrary();
      setLibrary(data);
      standardLibraryMissingCount().then(setStarterMissing).catch(() => setStarterMissing(0));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load library");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
    // Shared exercise library (0146) - new organisations only.
    getMyVideoProvider().then(setProvider);
  }, []);

  // VIS BUILD Standard Library - adds only the exercises this library
  // doesn't already have; nothing existing is changed.
  const handleAddStarter = async () => {
    if (!confirm(`Add ${starterMissing} exercises from the VIS BUILD starter library?\n\nExercises you already have (by name) are left exactly as they are.`)) return;
    setAddingStarter(true);
    setError("");
    try {
      const { added } = await addStandardLibraryToMine();
      await load();
      showFlash(`${added} starter exercises added`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not add the starter library");
    } finally {
      setAddingStarter(false);
    }
  };

  const showFlash = (text: string) => {
    setFlash(text);
    setTimeout(() => setFlash(""), 5000);
  };

  const handleDelete = async (entry: LibraryEntry) => {
    if (!confirm(`Delete "${entry.name}" from the library?`)) return;
    try {
      await deleteLibraryEntry(entry.id);
      setLibrary((prev) => prev.filter((e) => e.id !== entry.id));
      if (selected?.id === entry.id) setSelected(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not delete entry");
    }
  };

  const handleSave = async (entry: Partial<LibraryEntry> & { name: string }) => {
    try {
      const wasNew = !entry.id;
      const saved = await saveLibraryEntry(entry);
      setLibrary((prev) => {
        const exists = prev.some((e) => e.id === saved.id);
        const next = exists ? prev.map((e) => (e.id === saved.id ? saved : e)) : [...prev, saved];
        return next.sort((a, b) => a.name.localeCompare(b.name));
      });
      setSelected(saved);
      setAdding(false);
      setFlash(`"${saved.name}" ${wasNew ? "added to" : "updated in"} your library`);
      setTimeout(() => setFlash(""), 4000);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save entry");
    }
  };

  const handleCsvImport = async (file: File) => {
    setImporting(true);
    setError("");
    try {
      const result = await importLibraryCsv(file);
      // Re-fetch rather than try to merge results in manually — a
      // bulk import can touch many rows at once (new + updated mixed
      // together), and a clean reload is simpler and less error-prone
      // than reconciling that locally.
      await load();
      const parts: string[] = [];
      if (result.created > 0) parts.push(`${result.created} added`);
      if (result.updated > 0) parts.push(`${result.updated} updated`);
      if (result.skipped > 0) parts.push(`${result.skipped} skipped (no name)`);
      setFlash(parts.length ? parts.join(", ") : "Nothing to import");
      setTimeout(() => setFlash(""), 4000);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not import CSV");
    } finally {
      setImporting(false);
    }
  };

  // Matches by exercise name OR by session type - "cardio"/"hybrid"/
  // "strength"/"power" filters down to exercises tagged with that type
  // (checked against the same display label used to render the type
  // tags below, so "hybrid" matches entries stored as "Hyrox"), rather
  // than only ever matching against the exercise's own name.
  const filtered = query.trim()
    ? library.filter((e) => {
        const q = query.trim().toLowerCase();
        if (exerciseMatchesQuery(e.name, q)) return true;
        return (e.types ?? []).some((t) => (TYPE_DISPLAY_LABEL[t] ?? t).toLowerCase().includes(q));
      })
    : library;

  const editorForm = (inline: boolean) => (
    <LibraryEntryForm
      key={selected?.id ?? "new"}
      entry={selected}
      inline={inline}
      onSave={handleSave}
      onClose={() => {
        setSelected(null);
        setAdding(false);
      }}
    />
  );

  return (
    <div style={styles.page}>
      <div style={styles.layout}>
        <div style={styles.listPane}>
          <div style={styles.headerRow}>
            <h1 style={styles.title}>Exercise Library</h1>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", justifyContent: "flex-end" }}>
              {provider && (
                <button style={styles.ghostBtn} onClick={() => setCatalogueOpen(true)}>
                  <Icon name="search" size={14} style={{ marginRight: 6 }} />Browse exercise library
                </button>
              )}
              {starterMissing > 0 && (
                <button style={styles.ghostBtn} disabled={addingStarter} onClick={handleAddStarter} title="Add the VIS BUILD starter exercises you don't have yet - existing exercises aren't changed">
                  {addingStarter ? "Adding…" : <><Icon name="dumbbell" size={14} style={{ marginRight: 6 }} />{`Add starter library (${starterMissing})`}</>}
                </button>
              )}
              <button style={styles.ghostBtn} onClick={() => setOwnVideosOpen(true)} title="Replace demo videos on matching exercises with your own (YouTube playlist or uploads)">
                <Icon name="video" size={14} style={{ marginRight: 6 }} />Use my own videos
              </button>
              <input
                ref={fileRef}
                type="file"
                accept=".csv,text/csv,text/comma-separated-values,application/csv,application/vnd.ms-excel"
                style={{ display: "none" }}
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) handleCsvImport(f);
                  e.target.value = "";
                }}
              />
              <button
                style={styles.ghostBtn}
                disabled={importing}
                onClick={() => fileRef.current?.click()}
              >
                {importing ? "Importing…" : "Import CSV"}
              </button>
              <button style={styles.ghostBtn} onClick={() => setYoutubeDialogOpen(true)}>
                Import from YouTube
              </button>
              <button
                style={styles.primaryBtn}
                onClick={() => {
                  setSelected(null);
                  setAdding(true);
                }}
              >
                + New
              </button>
            </div>
          </div>

          {flash && <div style={styles.flashBox}>{flash}</div>}
          {error && <div style={styles.errorBox}>{error}</div>}

          {library.length > 0 && (
            <input
              placeholder="Search exercises or type (e.g. Cardio, Hybrid)…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              style={{ ...styles.input, marginBottom: 14 }}
            />
          )}

          {isMobile && adding && editorForm(true)}

          {loading ? (
            <div style={styles.empty}>Loading…</div>
          ) : !library.length ? (
            <div style={styles.empty}>
              No exercises yet. Save one with the video link and presets you want to reuse.
              {provider && (
                <div style={{ marginTop: 14 }}>
                  <button style={styles.primaryBtn} onClick={() => setCatalogueOpen(true)}>
                    <Icon name="search" size={14} style={{ marginRight: 6 }} />Start from the exercise library
                  </button>
                </div>
              )}
            </div>
          ) : !filtered.length ? (
            <div style={styles.empty}>No exercises match &quot;{query}&quot;.</div>
          ) : (
            <div style={styles.list}>
              {filtered.map((entry) => (
                <Fragment key={entry.id}>
                <div
                  style={{
                    ...styles.row,
                    ...(selected?.id === entry.id ? styles.rowActive : {}),
                  }}
                  onClick={() => {
                    setSelected(entry);
                    setAdding(false);
                  }}
                >
                  <div
                    style={{ ...styles.rowAvatar, ...(entry.video_url ? styles.rowAvatarPlayable : {}) }}
                    onClick={(e) => {
                      if (!entry.video_url) return;
                      e.stopPropagation();
                      setVideoModal(entry);
                    }}
                  >
                    {entry.video_url ? "▶" : entry.name.slice(0, 1).toUpperCase() || "?"}
                  </div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={styles.rowName}>{entry.name || "Untitled"}</div>
                    {entry.types && entry.types.length > 0 && (
                      <div style={styles.rowTypes}>{entry.types.map((t) => TYPE_DISPLAY_LABEL[t] ?? t).join(", ")}</div>
                    )}
                  </div>
                  <button
                    style={styles.deleteBtn}
                    onClick={(e) => {
                      e.stopPropagation();
                      handleDelete(entry);
                    }}
                  >
                    ×
                  </button>
                </div>
                {isMobile && selected?.id === entry.id && editorForm(true)}
                </Fragment>
              ))}
            </div>
          )}
        </div>

        {!isMobile && (selected || adding) && editorForm(false)}
      </div>

      {youtubeDialogOpen && (
        <YouTubeImportDialog
          onClose={() => setYoutubeDialogOpen(false)}
          onImported={async (count) => {
            setYoutubeDialogOpen(false);
            await load();
            setFlash(`${count} exercise${count !== 1 ? "s" : ""} imported from YouTube`);
            setTimeout(() => setFlash(""), 4000);
          }}
        />
      )}

      {catalogueOpen && (
        <ExerciseCatalogueBrowser
          library={library}
          onClose={() => setCatalogueOpen(false)}
          onAdded={(r) => {
            setLibrary((prev) => {
              const linked = new Map(r.linked.map((e) => [e.id, e]));
              return [...prev.map((e) => linked.get(e.id) ?? e), ...r.added].sort((a, b) => a.name.localeCompare(b.name));
            });
            const n = r.added.length + r.linked.length;
            showFlash(`${n} exercise${n === 1 ? "" : "s"} added to your library${r.skipped ? ` (${r.skipped} already had your own video)` : ""}`);
          }}
        />
      )}

      {ownVideosOpen && (
        <OwnVideosDialog
          library={library}
          onClose={() => setOwnVideosOpen(false)}
          onDone={async (summary) => {
            await load();
            showFlash(summary);
          }}
        />
      )}

      {videoModal && (
        <VideoModal
          videoUrl={videoModal.video_url}
          title={videoModal.name}
          onClose={() => setVideoModal(null)}
        />
      )}
    </div>
  );
}

const styles: Record<string, React.CSSProperties> = {
  page: { maxWidth: 1000 },
  layout: { display: "flex", gap: 20 },
  listPane: { flex: 1, minWidth: 0 },
  headerRow: { display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 },
  title: { fontFamily: "'Barlow Condensed', sans-serif", fontSize: 24, fontWeight: 700, margin: 0 },
  primaryBtn: {
    background: "var(--accent)",
    color: "#0a1420",
    border: "none",
    borderRadius: 10,
    padding: "9px 14px",
    fontSize: 13,
    fontWeight: 700,
    cursor: "pointer",
  },
  ghostBtn: {
    background: "transparent",
    border: "1px solid var(--line)",
    color: "var(--mute)",
    borderRadius: 10,
    padding: "9px 14px",
    fontSize: 13,
    fontWeight: 600,
    cursor: "pointer",
  },
  closeBtn: { background: "transparent", border: "none", color: "var(--mute)", fontSize: 18, cursor: "pointer" },
  flashBox: {
    background: "var(--good-dim)",
    border: "1px solid var(--good)",
    color: "var(--good)",
    borderRadius: 8,
    padding: "10px 12px",
    fontSize: 13,
    marginBottom: 16,
  },
  errorBox: {
    background: "#2a0c0c",
    border: "1px solid #FF6B6B44",
    color: "#FF6B6B",
    borderRadius: 8,
    padding: "10px 12px",
    fontSize: 13,
    marginBottom: 16,
  },
  empty: { color: "var(--mute)", fontSize: 14, padding: "40px 0", textAlign: "center" },
  input: {
    width: "100%",
    background: "var(--ink)",
    border: "1px solid var(--line)",
    color: "var(--text)",
    borderRadius: 8,
    padding: "9px 12px",
    fontSize: 14,
  },
  list: { display: "flex", flexDirection: "column", gap: 6 },
  row: {
    display: "flex",
    alignItems: "center",
    gap: 10,
    background: "var(--panel)",
    border: "1px solid var(--line)",
    borderRadius: 10,
    padding: 10,
    cursor: "pointer",
  },
  rowActive: { boxShadow: "inset 0 0 0 1px var(--accent)" },
  rowAvatar: {
    width: 32,
    height: 32,
    borderRadius: 8,
    background: "var(--panel2)",
    color: "var(--mute)",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    fontWeight: 700,
    fontSize: 13,
    flexShrink: 0,
  },
  rowAvatarPlayable: {
    background: "var(--accent-dim)",
    color: "var(--accent)",
    cursor: "pointer",
  },
  rowName: { fontWeight: 700, fontSize: 14, color: "var(--text)" },
  rowTypes: { fontSize: 11, color: "var(--mute)", marginTop: 2 },
  deleteBtn: { background: "transparent", border: "none", color: "var(--mute)", fontSize: 16, cursor: "pointer" },
};
