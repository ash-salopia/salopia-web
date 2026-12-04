"use client";

import { useEffect, useMemo, useState } from "react";
import VideoModal from "@/components/VideoModal";
import { addCatalogueToLibrary, catalogueRef, listCatalogue, type CatalogueExercise } from "@/lib/data/exercise-catalogue";
import { exerciseMatchesQuery } from "@/lib/exercise-name-match";
import { PROVIDER_LABEL } from "@/lib/exercise-video/refs";
import type { LibraryEntry } from "@/types";

const PAGE = 60;

function title(s: string): string {
  return s.replace(/\b\w/g, (c) => c.toUpperCase());
}

// The shared exercise library (0146): browse/search ~2,000 exercises
// (from our own copy - no API calls) and add them to the coach's own
// library with the demo video linked. Previewing a video is the only
// thing here that uses the monthly allowance.
export default function ExerciseCatalogueBrowser({
  library,
  onClose,
  onAdded,
}: {
  library: LibraryEntry[];
  onClose: () => void;
  onAdded: (result: { added: LibraryEntry[]; linked: LibraryEntry[]; skipped: number }) => void;
}) {
  const [all, setAll] = useState<CatalogueExercise[] | null>(null);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("");
  const [muscle, setMuscle] = useState("");
  const [shown, setShown] = useState(PAGE);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [saving, setSaving] = useState(false);
  const [preview, setPreview] = useState<CatalogueExercise | null>(null);

  useEffect(() => {
    listCatalogue().then(setAll).catch((e) => setError(e instanceof Error ? e.message : "Could not load the exercise library"));
  }, []);

  const inLibrary = useMemo(() => {
    const names = new Set(library.map((l) => l.name.trim().toLowerCase()));
    const refs = new Set(library.flatMap((l) => [l.video_url, l.catalogue_ref ?? ""]).filter(Boolean));
    return (ex: CatalogueExercise) => refs.has(catalogueRef(ex)) || names.has(ex.name.trim().toLowerCase());
  }, [library]);

  const categories = useMemo(() => [...new Set((all ?? []).map((e) => e.category).filter(Boolean) as string[])].sort(), [all]);
  const muscles = useMemo(() => [...new Set((all ?? []).flatMap((e) => e.primary_muscles ?? []))].sort(), [all]);

  const filtered = useMemo(
    () =>
      (all ?? []).filter(
        (e) =>
          (!category || e.category === category) &&
          (!muscle || (e.primary_muscles ?? []).includes(muscle)) &&
          exerciseMatchesQuery(e.name, query)
      ),
    [all, category, muscle, query]
  );

  useEffect(() => setShown(PAGE), [query, category, muscle]);

  const togglePick = (ex: CatalogueExercise) =>
    setPicked((prev) => {
      const next = new Set(prev);
      const key = catalogueRef(ex);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  const add = async (exercises: CatalogueExercise[]) => {
    const fresh = exercises.filter((e) => !inLibrary(e));
    if (!fresh.length) return;
    if (fresh.length > 50 && !confirm(`Add ${fresh.length} exercises to your library?`)) return;
    setSaving(true);
    setError("");
    try {
      const result = await addCatalogueToLibrary(fresh, library);
      setPicked(new Set());
      onAdded(result);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not add to your library");
    } finally {
      setSaving(false);
    }
  };

  const pickedList = (all ?? []).filter((e) => picked.has(catalogueRef(e)));
  const addableShown = filtered.filter((e) => !inLibrary(e));
  const provider = all?.[0]?.provider ?? "musclewiki";

  return (
    <div style={s.overlay} onClick={saving ? undefined : onClose}>
      <div style={s.modal} onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Exercise library">
        <div style={s.header}>
          <div>
            <div style={s.title}>Exercise library</div>
            <div style={s.sub}>
              {all ? `${all.length.toLocaleString("en-GB")} exercises with demo videos from ${PROVIDER_LABEL[provider]}.` : "Loading…"} Add the ones you use to your
              library - you can swap in your own video for any of them.
            </div>
          </div>
          <button style={s.close} onClick={onClose} aria-label="Close" disabled={saving}>×</button>
        </div>

        <div style={s.filters}>
          <input autoFocus placeholder="Search e.g. split squat, db press…" value={query} onChange={(e) => setQuery(e.target.value)} style={{ ...s.input, flex: 2 }} />
          <select value={category} onChange={(e) => setCategory(e.target.value)} style={s.input} aria-label="Equipment">
            <option value="">All equipment</option>
            {categories.map((c) => <option key={c} value={c}>{title(c)}</option>)}
          </select>
          <select value={muscle} onChange={(e) => setMuscle(e.target.value)} style={s.input} aria-label="Muscle">
            <option value="">All muscles</option>
            {muscles.map((m) => <option key={m} value={m}>{m}</option>)}
          </select>
        </div>

        {error && <div style={s.error}>{error}</div>}

        <div style={s.list}>
          {all && !all.length && (
            <div style={s.empty}>The exercise library is still being set up. Check back soon.</div>
          )}
          {all && all.length > 0 && !filtered.length && <div style={s.empty}>No exercises match.</div>}
          {filtered.slice(0, shown).map((ex) => {
            const have = inLibrary(ex);
            const key = catalogueRef(ex);
            return (
              <div key={key} style={s.row}>
                <input
                  type="checkbox"
                  checked={have || picked.has(key)}
                  disabled={have || saving}
                  onChange={() => togglePick(ex)}
                  aria-label={`Select ${ex.name}`}
                />
                <button style={s.play} onClick={() => setPreview(ex)} title="Watch demo" aria-label={`Watch ${ex.name} demo`}>▶</button>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={s.name}>{ex.name}</div>
                  <div style={s.meta}>
                    {[ex.category && title(ex.category), (ex.primary_muscles ?? []).join(", "), ex.difficulty && title(ex.difficulty)].filter(Boolean).join(" · ")}
                  </div>
                </div>
                {have ? (
                  <span style={s.have}>✓ In library</span>
                ) : (
                  <button style={s.addBtn} disabled={saving} onClick={() => add([ex])}>+ Add</button>
                )}
              </div>
            );
          })}
          {filtered.length > shown && (
            <button style={s.more} onClick={() => setShown((n) => n + PAGE)}>
              Show more ({(filtered.length - shown).toLocaleString("en-GB")} left)
            </button>
          )}
        </div>

        <div style={s.footer}>
          <span style={s.sub}>{filtered.length.toLocaleString("en-GB")} shown</span>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            {(query || category || muscle) && addableShown.length > 0 && (
              <button style={s.ghost} disabled={saving} onClick={() => add(addableShown)}>
                Add all {addableShown.length} shown
              </button>
            )}
            <button style={s.primary} disabled={saving || !pickedList.length} onClick={() => add(pickedList)}>
              {saving ? "Adding…" : `Add selected (${pickedList.length})`}
            </button>
          </div>
        </div>
      </div>

      {preview && (
        <div onClick={(e) => e.stopPropagation()}>
          <VideoModal videoUrl={catalogueRef(preview)} title={preview.name} onClose={() => setPreview(null)} />
        </div>
      )}
    </div>
  );
}

const s: Record<string, React.CSSProperties> = {
  overlay: { position: "fixed", inset: 0, background: "rgba(6,9,12,.8)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 60, padding: 16 },
  modal: { background: "var(--panel)", border: "1px solid var(--line)", borderRadius: 16, padding: 16, width: "100%", maxWidth: 760, maxHeight: "90vh", display: "flex", flexDirection: "column", gap: 10 },
  header: { display: "flex", justifyContent: "space-between", gap: 12, alignItems: "flex-start" },
  title: { fontFamily: "'Barlow Condensed', sans-serif", fontSize: 22, fontWeight: 700, color: "var(--text)" },
  sub: { fontSize: 12, color: "var(--mute)", marginTop: 2 },
  close: { background: "transparent", border: "none", color: "var(--mute)", fontSize: 22, cursor: "pointer" },
  filters: { display: "flex", gap: 8, flexWrap: "wrap" },
  input: { flex: 1, minWidth: 140, background: "var(--ink)", border: "1px solid var(--line)", color: "var(--text)", borderRadius: 8, padding: "8px 10px", fontSize: 14 },
  error: { background: "#2a0c0c", border: "1px solid #FF6B6B44", color: "#FF6B6B", borderRadius: 8, padding: "8px 10px", fontSize: 13 },
  list: { flex: 1, overflowY: "auto", display: "flex", flexDirection: "column", gap: 4, minHeight: 200 },
  row: { display: "flex", alignItems: "center", gap: 10, padding: "8px 6px", borderBottom: "1px solid var(--line)" },
  play: { width: 30, height: 30, borderRadius: 8, border: "none", background: "var(--accent-dim)", color: "var(--accent)", cursor: "pointer", flexShrink: 0 },
  name: { fontSize: 14, fontWeight: 700, color: "var(--text)" },
  meta: { fontSize: 11, color: "var(--mute)", marginTop: 2 },
  have: { fontSize: 12, color: "var(--good)", fontWeight: 700, whiteSpace: "nowrap" },
  addBtn: { background: "transparent", border: "1px solid var(--accent)", color: "var(--accent)", borderRadius: 8, padding: "5px 10px", fontSize: 12, fontWeight: 700, cursor: "pointer", whiteSpace: "nowrap" },
  more: { background: "transparent", border: "1px dashed var(--line)", color: "var(--mute)", borderRadius: 8, padding: 10, fontSize: 13, cursor: "pointer", marginTop: 6 },
  empty: { color: "var(--mute)", fontSize: 14, padding: "40px 0", textAlign: "center" },
  footer: { display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap", borderTop: "1px solid var(--line)", paddingTop: 10 },
  ghost: { background: "transparent", border: "1px solid var(--line)", color: "var(--mute)", borderRadius: 10, padding: "8px 12px", fontSize: 13, fontWeight: 600, cursor: "pointer" },
  primary: { background: "var(--accent)", color: "#0a1420", border: "none", borderRadius: 10, padding: "8px 14px", fontSize: 13, fontWeight: 700, cursor: "pointer" },
};
