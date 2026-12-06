"use client";

import { useRef, useState } from "react";
import VideoModal from "@/components/VideoModal";
import { uploadExerciseVideo } from "@/lib/data/exercise-catalogue";
import { describeVideo, isDirectVideoFile, parseVideoRef } from "@/lib/exercise-video/refs";
import Icon from "@/components/ui/Icon";

// The library form's video field (0146). A link is typed as before; a
// shared-library demo shows as a label rather than its "musclewiki:123"
// id; a coach can upload their own file instead of either, and switch
// back to the shared demo later (catalogueRef).
export default function LibraryVideoField({
  value,
  onChange,
  catalogueRef,
  title,
  inputStyle,
}: {
  value: string;
  onChange: (next: string) => void;
  catalogueRef?: string | null;
  title: string;
  inputStyle: React.CSSProperties;
}) {
  const [uploading, setUploading] = useState("");
  const [error, setError] = useState("");
  const [preview, setPreview] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const ref = parseVideoRef(value);
  const uploaded = isDirectVideoFile(value) && value.includes("/exercise-videos/");
  const labelled = ref || uploaded;

  const upload = async (file: File | undefined) => {
    if (!file) return;
    setError("");
    try {
      const url = await uploadExerciseVideo(file, setUploading);
      onChange(url);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Upload failed");
    } finally {
      setUploading("");
    }
  };

  return (
    <div>
      {labelled ? (
        <div style={s.chipRow}>
          <button type="button" style={s.chip} onClick={() => setPreview(true)} title="Watch">
            ▶ {describeVideo(value)}
          </button>
          <button type="button" style={s.link} onClick={() => onChange("")}>Use a link instead</button>
        </div>
      ) : (
        <input value={value} onChange={(e) => onChange(e.target.value)} placeholder="https://..." style={inputStyle} />
      )}
      <div style={s.actions}>
        <input
          ref={fileRef}
          type="file"
          accept="video/mp4,video/quicktime,video/webm,video/x-m4v,.mp4,.mov,.webm,.m4v"
          style={{ display: "none" }}
          onChange={(e) => { upload(e.target.files?.[0]); e.target.value = ""; }}
        />
        <button type="button" style={s.link} disabled={!!uploading} onClick={() => fileRef.current?.click()}>
          {uploading ? uploading : <><Icon name="upload" size={13} style={{ marginRight: 5 }} />Upload my own video</>}
        </button>
        {catalogueRef && catalogueRef !== value && (
          <button type="button" style={s.link} onClick={() => onChange(catalogueRef)}>↩ Use the library demo video</button>
        )}
        {!labelled && value.trim() && (
          <button type="button" style={s.link} onClick={() => setPreview(true)}>▶ Watch</button>
        )}
      </div>
      {error && <div style={s.error}>{error}</div>}
      {preview && value && <VideoModal videoUrl={value} title={title} onClose={() => setPreview(false)} />}
    </div>
  );
}

const s: Record<string, React.CSSProperties> = {
  chipRow: { display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" },
  chip: { background: "var(--accent-dim)", color: "var(--accent)", border: "1px solid var(--accent)", borderRadius: 8, padding: "7px 12px", fontSize: 13, fontWeight: 700, cursor: "pointer" },
  actions: { display: "flex", gap: 12, flexWrap: "wrap", marginTop: 6 },
  link: { background: "transparent", border: "none", padding: 0, color: "var(--accent)", fontSize: 12, fontWeight: 600, cursor: "pointer" },
  error: { color: "#FF6B6B", fontSize: 12, marginTop: 4 },
};
