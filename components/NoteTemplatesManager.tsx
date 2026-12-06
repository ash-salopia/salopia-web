"use client";

// ============================================================
// NoteTemplatesManager
// Embedded in the Templates page. Lets coaches create, edit,
// and delete session note templates (warm-up protocols,
// coaching cue sheets etc.) which appear in SessionNotesBlock.
// ============================================================

import { useState, useEffect } from "react";
import {
  listNoteTemplates, saveNoteTemplate,
  updateNoteTemplate, deleteNoteTemplate,
  propagateNoteTemplateUpdate,
  type NoteTemplate, type NoteCategory, type PropagateResult,
} from "@/lib/data/note-templates";
import CollapsibleSection from "@/components/CollapsibleSection";
import NoteCategoryPicker, { CATEGORIES, CATEGORY_LABELS } from "@/components/NoteCategoryPicker";
import Icon from "@/components/ui/Icon";

export default function NoteTemplatesManager() {
  const [templates, setTemplates] = useState<NoteTemplate[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState({ name: "", content: "", categories: [] as NoteCategory[], video_url: "" });
  const [saving, setSaving] = useState(false);
  // "Update everywhere" prompt (0111) - offered right after saving an
  // edit that actually changed the template's content, since that's
  // the only moment we still have the pre-edit text to diff sessions/
  // templates/programmes against (see propagateNoteTemplateUpdate).
  const [pendingPropagate, setPendingPropagate] = useState<{ id: string; name: string; oldContent: string; newContent: string } | null>(null);
  const [propagating, setPropagating] = useState(false);
  const [propagateResult, setPropagateResult] = useState<PropagateResult | null>(null);

  useEffect(() => { load(); }, []);

  const load = async () => {
    try {
      setTemplates(await listNoteTemplates());
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load templates");
    } finally {
      setLoading(false);
    }
  };

  const handleCreate = async () => {
    if (!form.name.trim()) return;
    setSaving(true);
    try {
      const t = await saveNoteTemplate({ name: form.name.trim(), content: form.content, categories: form.categories, sort_order: templates.length, video_url: form.video_url.trim() });
      setTemplates(prev => [...prev, t]);
      setCreating(false);
      setForm({ name: "", content: "", categories: [], video_url: "" });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save");
    } finally { setSaving(false); }
  };

  const handleUpdate = async (t: NoteTemplate) => {
    const original = templates.find(x => x.id === t.id);
    setSaving(true);
    try {
      await updateNoteTemplate(t.id, { name: t.name, content: t.content, categories: t.categories, video_url: t.video_url });
      setTemplates(prev => prev.map(x => x.id === t.id ? t : x));
      setEditingId(null);
      // Only offer the push if the content itself actually changed —
      // a name/category/video-only edit has nothing for existing
      // sessions/templates/programmes to pick up.
      if (original && original.content !== t.content) {
        setPropagateResult(null);
        setPendingPropagate({ id: t.id, name: t.name, oldContent: original.content, newContent: t.content });
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save");
    } finally { setSaving(false); }
  };

  const handlePropagate = async () => {
    if (!pendingPropagate) return;
    setPropagating(true);
    try {
      const result = await propagateNoteTemplateUpdate(pendingPropagate.id, pendingPropagate.oldContent, pendingPropagate.newContent);
      setPropagateResult(result);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not update existing sessions/templates/programmes");
    } finally {
      setPropagating(false);
    }
  };

  const handleDelete = async (id: string, name: string) => {
    if (!confirm(`Delete "${name}"?`)) return;
    try {
      await deleteNoteTemplate(id);
      setTemplates(prev => prev.filter(t => t.id !== id));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not delete");
    }
  };

  // A template tagged with several categories appears under each of
  // its groups here - same idea as any tag-based filter list.
  const grouped = CATEGORIES.reduce((acc, cat) => {
    acc[cat] = templates.filter(t => (t.categories ?? []).includes(cat));
    return acc;
  }, {} as Record<string, NoteTemplate[]>);

  return (
    <div style={s.wrap}>
      <div style={s.header}>
        <div>
          <div style={{ ...s.title, display: "flex", alignItems: "center", gap: 8 }}><Icon name="clipboard" size={16} style={{ color: "var(--mute)" }} />Session Note Templates</div>
          <div style={s.subtitle}>These appear in the template picker inside Session Notes on any session.</div>
        </div>
        <button style={s.addBtn} onClick={() => { setCreating(true); setEditingId(null); }}>
          + New note template
        </button>
      </div>

      {error && <div style={s.error}>{error}</div>}

      {pendingPropagate && (
        <div style={s.propagateBox}>
          {propagateResult ? (
            <>
              <div style={s.propagateTitle}>✓ Updated &quot;{pendingPropagate.name}&quot; everywhere</div>
              <div style={s.propagateDetail}>
                {propagateResult.sessionsUpdated} upcoming session note{propagateResult.sessionsUpdated === 1 ? "" : "s"}
                {propagateResult.sessionsSkipped > 0 ? ` (${propagateResult.sessionsSkipped} skipped — already edited since)` : ""},{" "}
                {propagateResult.templateDefsUpdated} saved Template{propagateResult.templateDefsUpdated === 1 ? "" : "s"}
                {propagateResult.templateDefsSkipped > 0 ? ` (${propagateResult.templateDefsSkipped} skipped)` : ""},{" "}
                {propagateResult.programmeSessionsUpdated} saved Programme session{propagateResult.programmeSessionsUpdated === 1 ? "" : "s"}
                {propagateResult.programmeSessionsSkipped > 0 ? ` (${propagateResult.programmeSessionsSkipped} skipped)` : ""}.
              </div>
              <button style={s.cancelBtn} onClick={() => setPendingPropagate(null)}>Done</button>
            </>
          ) : (
            <>
              <div style={s.propagateTitle}>You edited &quot;{pendingPropagate.name}&quot;</div>
              <div style={s.propagateDetail}>
                Push this update to every upcoming session, saved Template, and saved Programme that's still using the old text?
                Anything a coach has since customized for a specific athlete/session is left alone.
              </div>
              <div style={{ display: "flex", gap: 8 }}>
                <button style={s.cancelBtn} onClick={() => setPendingPropagate(null)}>Not now</button>
                <button style={{ ...s.saveBtn, flex: "none", padding: "9px 16px", opacity: propagating ? 0.6 : 1 }} disabled={propagating} onClick={handlePropagate}>
                  {propagating ? "Updating…" : "Update everywhere"}
                </button>
              </div>
            </>
          )}
        </div>
      )}

      {/* Create form */}
      {creating && (
        <div style={s.formCard}>
          <div style={s.formTitle}>New note template</div>
          <div style={s.fieldLabel}>Name</div>
          <input value={form.name} onChange={e => setForm(f => ({ ...f, name: e.target.value }))}
            placeholder="e.g. Sprint Warm-Up Protocol" style={s.input} autoFocus />
          <div style={s.fieldLabel}>Categories</div>
          <NoteCategoryPicker selected={form.categories} onChange={categories => setForm(f => ({ ...f, categories }))} />
          <div style={s.fieldLabel}>Content</div>
          <textarea value={form.content} onChange={e => setForm(f => ({ ...f, content: e.target.value }))}
            placeholder="Paste or type your template content here…"
            rows={8} style={s.textarea} />
          <div style={s.fieldLabel}>Video link (optional)</div>
          <input value={form.video_url} onChange={e => setForm(f => ({ ...f, video_url: e.target.value }))}
            placeholder="https://…" style={s.input} />
          <div style={s.formBtns}>
            <button style={s.cancelBtn} onClick={() => setCreating(false)}>Cancel</button>
            <button style={{ ...s.saveBtn, opacity: !form.name.trim() || !form.categories.length || saving ? 0.5 : 1 }}
              disabled={!form.name.trim() || !form.categories.length || saving} onClick={handleCreate}>
              {saving ? "Saving…" : "Save template"}
            </button>
          </div>
        </div>
      )}

      {loading ? (
        <div style={s.empty}>Loading…</div>
      ) : templates.length === 0 && !creating ? (
        <div style={s.empty}>No note templates yet. Create your first one above.</div>
      ) : (
        CATEGORIES.map(cat => {
          const group = grouped[cat];
          if (!group.length) return null;
          return (
            <div key={cat} style={s.group}>
              <div style={s.groupLabel}>{CATEGORY_LABELS[cat]}</div>
              {group.map(t => {
                const isEditing = editingId === t.id;
                return isEditing ? (
                  <div key={t.id} style={s.templateCard}>
                    <EditForm
                      template={t}
                      saving={saving}
                      onSave={handleUpdate}
                      onCancel={() => setEditingId(null)}
                    />
                  </div>
                ) : (
                  <CollapsibleSection
                    key={t.id}
                    title={t.name}
                    headerRight={
                      <div style={{ display: "flex", gap: 6 }}>
                        <button style={s.editBtn} onClick={() => setEditingId(t.id)}>Edit</button>
                        <button style={s.deleteBtn} onClick={() => handleDelete(t.id, t.name)}>Delete</button>
                      </div>
                    }
                  >
                    <pre style={s.preview}>{t.content}</pre>
                    {t.video_url && (
                      <a href={t.video_url} target="_blank" rel="noopener noreferrer" style={s.videoLink}>
                        ▸ Watch video
                      </a>
                    )}
                  </CollapsibleSection>
                );
              })}
            </div>
          );
        })
      )}
    </div>
  );
}

function EditForm({ template, saving, onSave, onCancel }: {
  template: NoteTemplate;
  saving: boolean;
  onSave: (t: NoteTemplate) => void;
  onCancel: () => void;
}) {
  const [t, setT] = useState(template);
  return (
    <div style={{ display: "flex", flexDirection: "column" as const, gap: 8 }}>
      <input value={t.name} onChange={e => setT(x => ({ ...x, name: e.target.value }))}
        style={s.input} />
      <NoteCategoryPicker selected={t.categories ?? []} onChange={categories => setT(x => ({ ...x, categories }))} />
      <textarea value={t.content} onChange={e => setT(x => ({ ...x, content: e.target.value }))}
        rows={8} style={s.textarea} />
      <input value={t.video_url ?? ""} onChange={e => setT(x => ({ ...x, video_url: e.target.value }))}
        placeholder="Video link (optional)" style={s.input} />
      <div style={{ display: "flex", gap: 8 }}>
        <button style={s.cancelBtn} onClick={onCancel}>Cancel</button>
        <button style={{ ...s.saveBtn, opacity: !t.categories?.length || saving ? 0.5 : 1 }} disabled={!t.categories?.length || saving} onClick={() => onSave(t)}>
          {saving ? "Saving…" : "Save"}
        </button>
      </div>
    </div>
  );
}

const s: Record<string, React.CSSProperties> = {
  wrap: { marginTop: 32, borderTop: "1px solid var(--line)", paddingTop: 24 },
  header: { display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 16 },
  title: { fontSize: 16, fontWeight: 700, color: "var(--text)", marginBottom: 4 },
  subtitle: { fontSize: 12, color: "var(--mute)" },
  addBtn: { background: "var(--accent)", color: "#0a1420", border: "none", borderRadius: 8, padding: "8px 14px", fontSize: 13, fontWeight: 700, cursor: "pointer", flexShrink: 0 },
  error: { background: "#2a0c0c", color: "#FF6B6B", borderRadius: 8, padding: "10px 12px", fontSize: 13, marginBottom: 12 },
  propagateBox: { background: "var(--panel)", border: "1px solid var(--accent)44", borderRadius: 10, padding: 14, marginBottom: 16, display: "flex", flexDirection: "column" as const, gap: 8 },
  propagateTitle: { fontSize: 13, fontWeight: 700, color: "var(--text)" },
  propagateDetail: { fontSize: 12, color: "var(--mute)", lineHeight: 1.5 },
  empty: { color: "var(--mute)", fontSize: 13, padding: "16px 0" },
  group: { marginBottom: 20 },
  groupLabel: { fontSize: 11, fontWeight: 700, color: "var(--mute)", textTransform: "uppercase" as const, letterSpacing: "0.06em", marginBottom: 8 },
  templateCard: { background: "var(--panel)", border: "1px solid var(--line)", borderRadius: 10, padding: 14, marginBottom: 8 },
  preview: { fontSize: 12, color: "var(--mute)", fontFamily: "monospace", whiteSpace: "pre-wrap" as const, margin: 0, lineHeight: 1.5 },
  videoLink: { display: "inline-block", marginTop: 8, fontSize: 12, fontWeight: 600, color: "var(--accent)", textDecoration: "none" },
  editBtn: { background: "transparent", border: "1px solid var(--line)", color: "var(--mute)", borderRadius: 6, padding: "4px 10px", fontSize: 12, cursor: "pointer" },
  deleteBtn: { background: "transparent", border: "1px solid #FF6B6B44", color: "#FF6B6B", borderRadius: 6, padding: "4px 10px", fontSize: 12, cursor: "pointer" },
  formCard: { background: "var(--panel)", border: "1px solid var(--accent)44", borderRadius: 12, padding: 16, marginBottom: 16, display: "flex", flexDirection: "column" as const, gap: 10 },
  formTitle: { fontSize: 14, fontWeight: 700, color: "var(--text)" },
  fieldLabel: { fontSize: 11, color: "var(--mute)", fontWeight: 600, textTransform: "uppercase" as const, marginBottom: 4 },
  input: { width: "100%", background: "var(--ink)", border: "1px solid var(--line)", color: "var(--text)", borderRadius: 8, padding: "8px 10px", fontSize: 13 },
  textarea: { width: "100%", background: "var(--ink)", border: "1px solid var(--line)", color: "var(--text)", borderRadius: 8, padding: "10px 12px", fontSize: 12, fontFamily: "monospace", resize: "vertical" as const, minHeight: 160 },
  formBtns: { display: "flex", gap: 8 },
  cancelBtn: { flex: 1, background: "transparent", border: "1px solid var(--line)", color: "var(--mute)", borderRadius: 8, padding: "9px 0", fontSize: 13, cursor: "pointer" },
  saveBtn: { flex: 2, background: "var(--accent)", color: "#0a1420", border: "none", borderRadius: 8, padding: "9px 0", fontSize: 13, fontWeight: 700, cursor: "pointer" },
};
