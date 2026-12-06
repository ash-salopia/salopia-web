"use client";

// Presentation mode - a full-screen slide deck built from a report, for a
// 1:1 athlete review or a squad meeting, instead of scrolling a PDF.
// The slides themselves come from the caller (AthleteReviewSlides,
// SquadMeetingSlides); this is the shell:
//  - 16:9 stage scaled to fit any screen or TV, club logo + colours
//  - keyboard and presentation clickers (they send PageUp/PageDown),
//    click/tap the right or left of the slide, swipe on a tablet
//  - slide picker: hide or reorder slides (remembered per deck kind)
//  - athlete-facing switch: hides slides marked coach-only (on by default)
//  - dark / light theme (light for projectors)
//  - TV mode: auto-advance on a loop
//  - presenter window: notes, next slide and a timer on a second screen
//  - export: every visible slide as a landscape PDF page (print)

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { ResolvedBranding } from "@/types/branding";

export interface Slide {
  id: string;
  label: string; // shown in the picker, presenter window and footer
  title?: string; // big heading on the slide (defaults to label)
  coachOnly?: boolean; // hidden while "athlete-facing" is on
  notes?: string; // presenter notes (presenter window only)
  render: () => ReactNode;
  bare?: boolean; // the slide draws its own layout (title slides)
  maxZoom?: number; // cap on how far the content is scaled up to fill the slide
}

const STAGE_W = 1280;
const STAGE_H = 720;

const THEMES = {
  dark: {
    "--bg": "#0d1117", "--panel": "#161b22", "--panel2": "#1f2630", "--ink": "#0d1117",
    "--text": "#f0f3f6", "--mute": "#9aa4b2", "--line": "#2b3440",
  },
  light: {
    "--bg": "#ffffff", "--panel": "#f5f7fa", "--panel2": "#eaeef3", "--ink": "#ffffff",
    "--text": "#16202a", "--mute": "#5b6672", "--line": "#d8dde3",
  },
} as const;

type Theme = keyof typeof THEMES;

function readPrefs(kind: string): { order?: string[]; hidden?: string[]; theme?: Theme } {
  try { return JSON.parse(localStorage.getItem(`vb:present:${kind}`) ?? "{}"); } catch { return {}; }
}
function writePrefs(kind: string, prefs: { order: string[]; hidden: string[]; theme: Theme }) {
  try { localStorage.setItem(`vb:present:${kind}`, JSON.stringify(prefs)); } catch { /* private mode - fine */ }
}

export default function PresentDeck({
  kind,
  title,
  subtitle,
  slides,
  branding,
  onClose,
  footerLabel,
}: {
  kind: "athlete" | "squad";
  title: string; // deck name (presenter window, PDF)
  subtitle?: string;
  slides: Slide[];
  branding: ResolvedBranding;
  onClose: () => void;
  footerLabel?: string;
}) {
  const accent = branding.primaryColor || "#00d4ff";
  const [prefs] = useState(() => readPrefs(kind));
  const [order, setOrder] = useState<string[]>(() => {
    const known = new Set(slides.map((s) => s.id));
    const saved = (prefs.order ?? []).filter((id) => known.has(id));
    return [...saved, ...slides.map((s) => s.id).filter((id) => !saved.includes(id))];
  });
  const [hidden, setHidden] = useState<Set<string>>(() => new Set(prefs.hidden ?? []));
  const [theme, setTheme] = useState<Theme>(prefs.theme ?? "dark");
  const [athleteFacing, setAthleteFacing] = useState(true);
  const [index, setIndex] = useState(0);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [autoSecs, setAutoSecs] = useState(0); // 0 = TV mode off
  const [printing, setPrinting] = useState(false);
  const [presenter, setPresenter] = useState<Window | null>(null);
  const [startedAt] = useState(() => Date.now());
  const [now, setNow] = useState(() => Date.now());
  const rootRef = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);

  // New slides (e.g. testing arriving after load) join the order where the
  // deck puts them - after the slide before them - not at the end.
  useEffect(() => {
    setOrder((prev) => {
      const ids = slides.map((s) => s.id);
      if (ids.every((id) => prev.includes(id))) return prev;
      const next = [...prev];
      ids.forEach((id, i) => {
        if (next.includes(id)) return;
        const before = ids.slice(0, i).reverse().find((x) => next.includes(x));
        next.splice(before ? next.indexOf(before) + 1 : 0, 0, id);
      });
      return next;
    });
  }, [slides]);

  useEffect(() => writePrefs(kind, { order, hidden: [...hidden], theme }), [kind, order, hidden, theme]);

  const byId = useMemo(() => new Map(slides.map((s) => [s.id, s])), [slides]);
  const visible = useMemo(
    () => order.map((id) => byId.get(id)).filter((s): s is Slide => !!s && !hidden.has(s.id) && !(athleteFacing && s.coachOnly)),
    [order, byId, hidden, athleteFacing]
  );
  const safeIndex = Math.min(index, Math.max(0, visible.length - 1));
  const current = visible[safeIndex];

  const go = useCallback((delta: number) => setIndex((i) => Math.max(0, Math.min(visible.length - 1, i + delta))), [visible.length]);

  // Fit the 16:9 stage to the window.
  useEffect(() => {
    const fit = () => setScale(Math.min((window.innerWidth - 32) / STAGE_W, (window.innerHeight - 96) / STAGE_H));
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, []);

  // Keyboard + clickers, in this window and the presenter window.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
      if (["ArrowRight", "ArrowDown", "PageDown", " ", "Enter"].includes(e.key)) { e.preventDefault(); go(1); }
      else if (["ArrowLeft", "ArrowUp", "PageUp", "Backspace"].includes(e.key)) { e.preventDefault(); go(-1); }
      else if (e.key === "Home") setIndex(0);
      else if (e.key === "End") setIndex(visible.length - 1);
      else if (e.key === "Escape" && !document.fullscreenElement) onClose();
      else if (/^[1-9]$/.test(e.key)) setIndex(Math.min(visible.length - 1, parseInt(e.key, 10) - 1));
    };
    window.addEventListener("keydown", onKey);
    presenter?.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      presenter?.removeEventListener("keydown", onKey);
    };
  }, [go, visible.length, onClose, presenter]);

  // TV mode: advance on a loop.
  useEffect(() => {
    if (!autoSecs) return;
    const t = setInterval(() => setIndex((i) => (i + 1 >= visible.length ? 0 : i + 1)), autoSecs * 1000);
    return () => clearInterval(t);
  }, [autoSecs, visible.length]);

  // Presenter timer, and noticing the presenter window being closed.
  useEffect(() => {
    if (!presenter) return;
    const t = setInterval(() => {
      setNow(Date.now());
      if (presenter.closed) setPresenter(null);
    }, 1000);
    return () => clearInterval(t);
  }, [presenter]);
  useEffect(() => () => { presenter?.close(); }, [presenter]);

  const openPresenter = () => {
    if (presenter && !presenter.closed) { presenter.focus(); return; }
    const w = window.open("", "vb-presenter", "width=960,height=640");
    if (!w) return;
    w.document.title = `${title} - presenter view`;
    w.document.body.style.margin = "0";
    w.document.body.style.background = "#0d1117";
    w.document.body.style.fontFamily = "-apple-system, BlinkMacSystemFont, Inter, sans-serif";
    setPresenter(w);
  };

  const fullscreen = () => {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    else rootRef.current?.requestFullscreen?.().catch(() => {});
  };

  const exportPdf = () => {
    setPrinting(true);
    const done = () => { setPrinting(false); window.removeEventListener("afterprint", done); };
    window.addEventListener("afterprint", done);
    setTimeout(() => window.print(), 300);
  };

  // Tap/click: right two-thirds = next, left third = back. Ignores controls.
  const onStageClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const t = e.target as HTMLElement;
    if (t.closest("button, a, input, textarea, select, [contenteditable=true]")) return;
    const r = e.currentTarget.getBoundingClientRect();
    go(e.clientX - r.left > r.width / 3 ? 1 : -1);
  };
  const touchX = useRef<number | null>(null);

  const elapsed = Math.floor((now - startedAt) / 1000);
  const themeVars = { ...THEMES[theme], "--accent": accent } as unknown as React.CSSProperties;

  const stage = (slide: Slide, n: number, total: number) => (
    <div style={{ ...st.stage, ...themeVars, background: "var(--bg)", color: "var(--text)" }}>
      {!slide.bare && (
        <div style={st.slideHead}>
          <div style={{ ...st.slideTitle, color: accent }}>{slide.title ?? slide.label}</div>
          {branding.logoUrl
            ? <img src={branding.logoUrl} alt={branding.displayName} style={st.logo} />
            : <div style={{ ...st.brandText, color: accent }}>{branding.displayName}</div>}
        </div>
      )}
      {slide.bare
        ? <div style={st.bareBody}>{slide.render()}</div>
        : <FitBody fitKey={`${slide.id}-${theme}`} maxZoom={slide.maxZoom}>{slide.render()}</FitBody>}
      <div style={st.footer}>
        <span>{footerLabel ?? title}</span>
        <span>{n} / {total}</span>
      </div>
    </div>
  );

  return (
    <div ref={rootRef} style={st.overlay} className="vb-present">
      <style>{`
        .vb-present-print { display: none; }
        @media print {
          @page { size: A4 landscape; margin: 0; }
          body * { visibility: hidden !important; }
          .vb-present-print, .vb-present-print * { visibility: visible !important; }
          .vb-present-print { display: block !important; position: absolute; left: 0; top: 0; }
          .vb-present-print .vb-page { break-after: page; zoom: 0.86; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
        }
      `}</style>

      <div style={st.toolbar}>
        <span style={st.toolTitle}>{title}{subtitle ? <span style={st.toolSub}> · {subtitle}</span> : null}</span>
        <div style={st.toolBtns}>
          <label style={st.toggle} title="Hides coach-only slides (load, availability, skipped sessions) while the athlete is watching">
            <input type="checkbox" checked={athleteFacing} onChange={(e) => setAthleteFacing(e.target.checked)} /> Athlete-facing
          </label>
          <button style={st.btn} onClick={() => setPickerOpen((v) => !v)}>Slides</button>
          <button style={st.btn} onClick={() => setTheme(theme === "dark" ? "light" : "dark")}>{theme === "dark" ? "Light" : "Dark"}</button>
          <select style={st.select} value={autoSecs} onChange={(e) => setAutoSecs(parseInt(e.target.value, 10))} title="TV mode - loop the slides on a gym screen">
            <option value={0}>TV mode off</option>
            <option value={8}>TV: 8s a slide</option>
            <option value={15}>TV: 15s a slide</option>
            <option value={30}>TV: 30s a slide</option>
          </select>
          <button style={st.btn} onClick={openPresenter}>Presenter view</button>
          <button style={st.btn} onClick={exportPdf}>Export PDF</button>
          <button style={st.btn} onClick={fullscreen}>Full screen</button>
          <button style={{ ...st.btn, ...st.closeBtn }} onClick={onClose}>✕</button>
        </div>
      </div>

      {pickerOpen && (
        <div style={st.picker}>
          <div style={st.pickerHead}>Slides - untick to hide, arrows to reorder</div>
          {order.map((id, i) => {
            const sl = byId.get(id);
            if (!sl) return null;
            const dimmed = athleteFacing && sl.coachOnly;
            return (
              <div key={id} style={{ ...st.pickRow, opacity: dimmed ? 0.45 : 1 }}>
                <input type="checkbox" checked={!hidden.has(id)} onChange={(e) => setHidden((prev) => { const n = new Set(prev); if (e.target.checked) n.delete(id); else n.add(id); return n; })} />
                <span style={{ flex: 1 }}>{sl.label}{sl.coachOnly ? <span style={st.coachTag}>coach only</span> : null}</span>
                <button style={st.miniBtn} disabled={i === 0} onClick={() => setOrder((o) => { const n = [...o]; [n[i - 1], n[i]] = [n[i], n[i - 1]]; return n; })}>↑</button>
                <button style={st.miniBtn} disabled={i === order.length - 1} onClick={() => setOrder((o) => { const n = [...o]; [n[i + 1], n[i]] = [n[i], n[i + 1]]; return n; })}>↓</button>
              </div>
            );
          })}
        </div>
      )}

      <div
        style={st.stageWrap}
        onClick={onStageClick}
        onTouchStart={(e) => { touchX.current = e.touches[0].clientX; }}
        onTouchEnd={(e) => {
          if (touchX.current == null) return;
          const dx = e.changedTouches[0].clientX - touchX.current;
          if (Math.abs(dx) > 50) go(dx < 0 ? 1 : -1);
          touchX.current = null;
        }}
      >
        {current ? (
          <div style={{ width: STAGE_W * scale, height: STAGE_H * scale }}>
            <div style={{ transform: `scale(${scale})`, transformOrigin: "top left" }}>
              {stage(current, safeIndex + 1, visible.length)}
            </div>
          </div>
        ) : (
          <div style={{ color: "#9aa4b2" }}>Every slide is hidden - open Slides to show some.</div>
        )}
      </div>

      <div style={st.dots}>
        {visible.map((sl, i) => (
          <button key={sl.id} title={sl.label} onClick={() => setIndex(i)} style={{ ...st.dot, background: i === safeIndex ? accent : "#3a4452" }} />
        ))}
      </div>

      {printing && (
        <div className="vb-present-print">
          {visible.map((sl, i) => (
            <div key={sl.id} className="vb-page">{stage(sl, i + 1, visible.length)}</div>
          ))}
        </div>
      )}

      {presenter && !presenter.closed && createPortal(
        <div style={pv.wrap}>
          <div style={pv.top}>
            <span style={pv.count}>Slide {safeIndex + 1} of {visible.length}</span>
            <span style={pv.timer}>{Math.floor(elapsed / 60)}:{String(elapsed % 60).padStart(2, "0")}</span>
          </div>
          <div style={pv.now}>{current?.label ?? "-"}</div>
          <div style={pv.notesLabel}>Notes</div>
          <div style={pv.notes}>{current?.notes || "No notes for this slide."}</div>
          <div style={pv.next}>Next: {visible[safeIndex + 1]?.label ?? "End of deck"}</div>
          <div style={pv.btns}>
            <button style={pv.btn} onClick={() => go(-1)}>‹ Back</button>
            <button style={{ ...pv.btn, background: accent, color: "#0a1420" }} onClick={() => go(1)}>Next ›</button>
          </div>
          <div style={pv.hint}>Arrow keys and clickers work in either window.</div>
        </div>,
        presenter.document.body
      )}
    </div>
  );
}

const st: Record<string, React.CSSProperties> = {
  overlay: { position: "fixed", inset: 0, zIndex: 3000, background: "#05080c", display: "flex", flexDirection: "column", alignItems: "center" },
  toolbar: { width: "100%", display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, padding: "8px 14px", background: "#0d1117", borderBottom: "1px solid #1f2630", flexWrap: "wrap" },
  toolTitle: { color: "#f0f3f6", fontWeight: 700, fontSize: 14 },
  toolSub: { color: "#9aa4b2", fontWeight: 500 },
  toolBtns: { display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" },
  btn: { background: "#161b22", color: "#d6dde5", border: "1px solid #2b3440", borderRadius: 7, padding: "6px 10px", fontSize: 12, cursor: "pointer" },
  closeBtn: { fontWeight: 700 },
  select: { background: "#161b22", color: "#d6dde5", border: "1px solid #2b3440", borderRadius: 7, padding: "6px 8px", fontSize: 12 },
  toggle: { color: "#d6dde5", fontSize: 12, display: "flex", alignItems: "center", gap: 5, cursor: "pointer" },
  picker: { position: "absolute", top: 52, right: 14, zIndex: 5, width: 320, maxHeight: "70vh", overflowY: "auto", background: "#0d1117", border: "1px solid #2b3440", borderRadius: 10, padding: 10 },
  pickerHead: { color: "#9aa4b2", fontSize: 11, marginBottom: 8 },
  pickRow: { display: "flex", alignItems: "center", gap: 8, color: "#f0f3f6", fontSize: 13, padding: "4px 0" },
  coachTag: { marginLeft: 6, fontSize: 9, fontWeight: 700, color: "#f59e0b", border: "1px solid #f59e0b", borderRadius: 999, padding: "0 5px", textTransform: "uppercase" },
  miniBtn: { background: "#161b22", color: "#d6dde5", border: "1px solid #2b3440", borderRadius: 5, width: 24, height: 22, cursor: "pointer", fontSize: 11 },
  stageWrap: { flex: 1, display: "flex", alignItems: "center", justifyContent: "center", width: "100%", cursor: "pointer", userSelect: "none" },
  stage: { width: STAGE_W, height: STAGE_H, position: "relative", overflow: "hidden", borderRadius: 6, display: "flex", flexDirection: "column", boxSizing: "border-box", padding: "40px 56px 48px", fontFamily: '-apple-system, BlinkMacSystemFont, "Inter", sans-serif' },
  slideHead: { display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 24, marginBottom: 22 },
  slideTitle: { fontFamily: "var(--font-display, inherit)", fontSize: 44, fontWeight: 800, lineHeight: 1.05, letterSpacing: "0.01em", textTransform: "uppercase" },
  logo: { maxHeight: 48, maxWidth: 200, objectFit: "contain" },
  brandText: { fontSize: 18, fontWeight: 800, letterSpacing: "0.08em" },
  bareBody: { flex: 1, minHeight: 0, display: "flex" },
  footer: { position: "absolute", left: 56, right: 56, bottom: 16, display: "flex", justifyContent: "space-between", fontSize: 13, color: "var(--mute)" },
  dots: { display: "flex", gap: 6, padding: "10px 0 14px" },
  dot: { width: 10, height: 10, borderRadius: 999, border: "none", cursor: "pointer", padding: 0 },
};

const pv: Record<string, React.CSSProperties> = {
  wrap: { color: "#f0f3f6", padding: 24, display: "flex", flexDirection: "column", gap: 12, minHeight: "100vh", boxSizing: "border-box" },
  top: { display: "flex", justifyContent: "space-between", color: "#9aa4b2", fontSize: 14 },
  count: {},
  timer: { fontVariantNumeric: "tabular-nums", fontSize: 22, color: "#f0f3f6", fontWeight: 700 },
  now: { fontSize: 30, fontWeight: 800 },
  notesLabel: { fontSize: 11, fontWeight: 700, color: "#9aa4b2", textTransform: "uppercase", letterSpacing: "0.08em" },
  notes: { fontSize: 20, lineHeight: 1.45, background: "#161b22", border: "1px solid #2b3440", borderRadius: 10, padding: 16, whiteSpace: "pre-wrap", flex: 1 },
  next: { fontSize: 16, color: "#9aa4b2" },
  btns: { display: "flex", gap: 10 },
  btn: { flex: 1, background: "#161b22", color: "#f0f3f6", border: "1px solid #2b3440", borderRadius: 10, padding: "14px", fontSize: 16, fontWeight: 700, cursor: "pointer" },
  hint: { fontSize: 12, color: "#6b7684" },
};

// Scales a slide's content up (or down) to fill the slide body: report
// visuals are sized for a page, so on a screen they're zoomed until they
// fill the space, without ever spilling past it.
function FitBody({ children, fitKey, maxZoom = 2.2 }: { children: ReactNode; fitKey: string; maxZoom?: number }) {
  const outer = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(1);
  useLayoutEffect(() => {
    const o = outer.current, el = inner.current;
    if (!o || !el) return;
    const fit = () => {
      const W = o.clientWidth, H = o.clientHeight;
      let z = maxZoom;
      for (; z > 0.6; z -= 0.05) {
        el.style.width = `${W / z}px`;
        el.style.zoom = String(z);
        if (el.scrollHeight * z <= H + 1) break;
      }
      setZoom(z);
    };
    fit();
    const ro = new ResizeObserver(() => fit());
    ro.observe(el);
    return () => ro.disconnect();
  }, [fitKey]);
  return (
    <div ref={outer} style={{ flex: 1, minHeight: 0, overflow: "hidden" }}>
      <div ref={inner} style={{ zoom } as React.CSSProperties}>{children}</div>
    </div>
  );
}
