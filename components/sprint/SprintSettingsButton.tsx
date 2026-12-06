"use client";

import { useEffect, useState } from "react";
import SprintSettingsCard from "@/components/sprint/SprintSettingsCard";
import { canEditSprintSettings, getSprintSettings, saveSprintSettings } from "@/lib/data/sprints";
import type { SprintSettings } from "@/lib/sprint";
import Icon from "@/components/ui/Icon";

// ⚙ on the Sprint Station and sprint profiles: the same settings as
// Settings -> Resisted Sprints (distances and units, sled, zones, youth
// guidelines), saved on their own so a coach doesn't have to leave the page.

export default function SprintSettingsButton({ onSaved }: { onSaved: (s: SprintSettings) => void }) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<SprintSettings | null>(null);
  const [canEdit, setCanEdit] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) return;
    setError("");
    Promise.all([getSprintSettings(), canEditSprintSettings()])
      .then(([st, ok]) => { setDraft(st); setCanEdit(ok); })
      .catch((e) => setError(e instanceof Error ? e.message : "Couldn't load settings"));
  }, [open]);

  const save = async () => {
    if (!draft) return;
    setBusy(true);
    setError("");
    try {
      await saveSprintSettings(draft);
      onSaved(draft);
      setOpen(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save");
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <button style={s.gear} onClick={() => setOpen(true)} title="Sprint settings - distances, units, sled, zones"><Icon name="sliders" size={14} style={{ marginRight: 6 }} />Sprint settings</button>
      {open && (
        <div style={s.backdrop} onClick={() => setOpen(false)}>
          <div style={s.modal} onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Sprint settings">
            <div style={s.head}>
              <div style={s.title}>Sprint settings</div>
              <button style={s.close} onClick={() => setOpen(false)} aria-label="Close">✕</button>
            </div>
            {error && <div style={s.error}>{error}</div>}
            {draft ? <SprintSettingsCard value={draft} onChange={setDraft} canEdit={canEdit} hideSaveNote /> : !error && <div style={s.muted}>Loading…</div>}
            <div style={s.foot}>
              {canEdit && <button style={{ ...s.primary, opacity: busy ? 0.6 : 1 }} disabled={busy || !draft} onClick={save}>{busy ? "Saving…" : "Save sprint settings"}</button>}
              <button style={s.secondary} onClick={() => setOpen(false)}>{canEdit ? "Cancel" : "Close"}</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

const s: Record<string, React.CSSProperties> = {
  gear: { background: "var(--ink)", border: "1px solid var(--line)", color: "var(--text)", borderRadius: 10, padding: "9px 12px", fontSize: 13, fontWeight: 700, cursor: "pointer" },
  backdrop: { position: "fixed", inset: 0, background: "rgba(0,0,0,0.6)", zIndex: 1000, display: "flex", alignItems: "flex-start", justifyContent: "center", padding: "40px 16px", overflowY: "auto" },
  modal: { background: "var(--panel)", border: "1px solid var(--line)", borderRadius: 14, padding: 18, width: "100%", maxWidth: 720, display: "flex", flexDirection: "column", gap: 12 },
  head: { display: "flex", justifyContent: "space-between", alignItems: "center" },
  title: { fontSize: 18, fontWeight: 800 },
  close: { background: "none", border: "none", color: "var(--mute)", fontSize: 18, cursor: "pointer" },
  foot: { display: "flex", gap: 8, justifyContent: "flex-end", flexWrap: "wrap" },
  primary: { background: "var(--accent)", color: "#0a1420", border: "none", borderRadius: 8, padding: "10px 16px", fontSize: 13, fontWeight: 700, cursor: "pointer" },
  secondary: { background: "var(--ink)", color: "var(--text)", border: "1px solid var(--line)", borderRadius: 8, padding: "10px 14px", fontSize: 13, fontWeight: 600, cursor: "pointer" },
  error: { color: "#FF6B6B", fontSize: 13 },
  muted: { fontSize: 13, color: "var(--mute)" },
};
