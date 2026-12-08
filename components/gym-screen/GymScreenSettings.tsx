"use client";

// Community → Gym Screen (0149): the TV link, what loops on it, and the
// coach's own notices and countdowns. Squad and up.

import { useEffect, useRef, useState } from "react";
import { createClient } from "@/lib/supabase-browser";
import Icon, { type IconName } from "@/components/ui/Icon";
import PlanLock from "@/components/PlanLock";
import { usePlanAllows } from "@/lib/billing/use-plan";
import {
  ALL_SECTIONS, SECTION_LABEL, NOTICE_ICONS, NOTICE_TEMPLATES, SESSION_VIEW_HOURS, sessionViewOn,
  type GymScreenSettings as Settings, type ScreenNotice, type ScreenSection,
} from "@/lib/gym-screen";
import {
  getOrCreateGymScreen, saveGymScreenSettings, resetGymScreenLink,
  listGymScreenSlides, createGymScreenSlide, updateGymScreenSlide, deleteGymScreenSlide,
} from "@/lib/data/gym-screen";

const SECTION_HINT: Record<ScreenSection, string> = {
  leaderboards: "Your Community leaderboards, one board and age group at a time (turn leaderboards on in Settings).",
  pbs: "PBs from the last few days. Athletes who hide their PBs never appear.",
  challenge: "Standings for the challenge with the most recent results.",
  competitions: "Athletes' competitions in the next 60 days.",
  countdowns: "Your countdowns below - a big live timer to the event.",
  notices: "Your notices below - fuelling reminders, workshops and so on.",
  announcements: "Pinned Community announcements.",
};

function toLocalInput(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export default function GymScreenSettings() {
  const planAllows = usePlanAllows();
  const [token, setToken] = useState("");
  const [settings, setSettings] = useState<Settings | null>(null);
  const [slides, setSlides] = useState<ScreenNotice[]>([]);
  const [groups, setGroups] = useState<{ id: string; name: string }[]>([]);
  const [athleteGroups, setAthleteGroups] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [flash, setFlash] = useState("");
  const [confirmReset, setConfirmReset] = useState(false);
  const [previewKey, setPreviewKey] = useState(0);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    (async () => {
      try {
        const [screen, list, { data: g }, { data: ag }] = await Promise.all([
          getOrCreateGymScreen(),
          listGymScreenSlides(),
          createClient().from("groups").select("id, name").order("name"),
          createClient().from("athletes").select("group").eq("archived", false),
        ]);
        // Athlete groups, as Live Group's Group mode lists them.
        const named = new Map<string, string>();
        for (const a of (ag ?? []) as { group: string | null }[]) {
          const n = (a.group ?? "").trim();
          if (n && !named.has(n.toLowerCase())) named.set(n.toLowerCase(), n);
        }
        setAthleteGroups([...named.values()].sort());
        setToken(screen.token);
        setSettings(screen.settings);
        setSlides(list);
        setGroups((g ?? []) as { id: string; name: string }[]);
      } catch (e) {
        const msg = e instanceof Error ? e.message : String((e as { message?: string })?.message ?? e);
        setError(/gym_screen/.test(msg) ? "Run migration 0149 (Gym Screen) in Supabase to switch this on." : msg || "Could not load the Gym Screen");
      }
    })();
  }, []);

  const showFlash = (m: string) => { setFlash(m); setTimeout(() => setFlash(""), 2500); };

  const updateSettings = (patch: Partial<Settings>) => {
    if (!settings) return;
    const next = { ...settings, ...patch };
    setSettings(next);
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(async () => {
      try { await saveGymScreenSettings(next); showFlash("Saved"); setPreviewKey((k) => k + 1); }
      catch (e) { setError(e instanceof Error ? e.message : "Could not save"); }
    }, 500);
  };

  const patchSlide = async (id: string, patch: Partial<ScreenNotice>, refresh = true) => {
    setSlides((cur) => cur.map((s) => (s.id === id ? { ...s, ...patch } : s)));
    try { await updateGymScreenSlide(id, patch); if (refresh) setPreviewKey((k) => k + 1); }
    catch (e) { setError(e instanceof Error ? e.message : "Could not save"); }
  };

  const addSlide = async (slide: Partial<ScreenNotice> & { kind: ScreenNotice["kind"] }) => {
    try {
      const created = await createGymScreenSlide({ sort_order: slides.length, ...slide });
      setSlides((cur) => [...cur, created]);
      setPreviewKey((k) => k + 1);
    } catch (e) { setError(e instanceof Error ? e.message : "Could not add"); }
  };

  const removeSlide = async (id: string) => {
    setSlides((cur) => cur.filter((s) => s.id !== id));
    try { await deleteGymScreenSlide(id); setPreviewKey((k) => k + 1); }
    catch (e) { setError(e instanceof Error ? e.message : "Could not delete"); }
  };

  const moveSection = (s: ScreenSection, dir: -1 | 1) => {
    if (!settings) return;
    const order = [...settings.sections];
    const i = order.indexOf(s);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= order.length) return;
    [order[i], order[j]] = [order[j], order[i]];
    updateSettings({ sections: order });
  };

  const toggleSection = (sec: ScreenSection, on: boolean) => {
    if (!settings) return;
    // On: joins the end of the loop. Off: drops out of it.
    updateSettings({ sections: on ? [...settings.sections, sec] : settings.sections.filter((x) => x !== sec) });
  };

  if (!planAllows("gym_screen")) {
    return <PlanLock feature="gym_screen" what="The Gym Screen" />;
  }
  if (error && !settings) return <div style={s.errorBox}>{error}</div>;
  if (!settings) return <div style={s.muted}>Loading…</div>;

  const url = typeof window !== "undefined" ? `${window.location.origin}/screen/${token}` : `/screen/${token}`;
  const notices = slides.filter((x) => x.kind === "notice");
  const countdowns = slides.filter((x) => x.kind === "countdown");
  const offSections = ALL_SECTIONS.filter((x) => !settings.sections.includes(x));

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
      {error && <div style={s.errorBox}>{error}</div>}

      {/* Link + preview */}
      <div style={s.card}>
        <div style={s.cardTitle}><Icon name="tv" size={16} style={{ marginRight: 8, color: "var(--mute)" }} />Your Gym Screen</div>
        <div style={s.muted}>
          Open this private link on the gym TV&apos;s browser (or a Fire Stick, Chromecast or laptop plugged into the screen), then click once for full screen.
          No login is needed on the TV. It shows first names only and never anything an athlete has hidden.
        </div>
        <div style={s.linkRow}>
          <code style={s.link}>{url}</code>
          <button style={s.primaryBtn} onClick={() => navigator.clipboard.writeText(url).then(() => showFlash("Link copied"), () => {})}>
            <Icon name="copy" size={14} style={{ marginRight: 6 }} />Copy link
          </button>
          <a style={s.ghostBtn} href={url} target="_blank" rel="noreferrer">Open screen ↗</a>
          {confirmReset ? (
            <>
              <button style={s.dangerBtn} onClick={async () => { try { setToken(await resetGymScreenLink()); setConfirmReset(false); setPreviewKey((k) => k + 1); showFlash("New link made - update it on the TV"); } catch (e) { setError(e instanceof Error ? e.message : "Could not reset"); } }}>Yes, make a new link</button>
              <button style={s.ghostBtn} onClick={() => setConfirmReset(false)}>Cancel</button>
            </>
          ) : (
            <button style={s.ghostBtn} onClick={() => setConfirmReset(true)} title="Stops the current link working straight away">Reset link</button>
          )}
          {flash && <span style={s.flash}>{flash}</span>}
        </div>
        <div style={s.previewWrap}>
          <iframe key={previewKey} src={`/screen/${token}?preview=1`} title="Gym Screen preview" style={s.preview} />
        </div>
      </div>

      {/* Session view */}
      <div style={s.card}>
        <div style={s.cardTitle}><Icon name="live" size={16} style={{ marginRight: 8, color: "var(--mute)" }} />Session view</div>
        <div style={s.muted}>
          While a session is on, the TV can show everyone&apos;s progress instead of the loop: % of sets done, the exercise they&apos;re on
          and who hasn&apos;t started logging yet. It updates every 15 seconds and goes back to the loop after {SESSION_VIEW_HOURS} hours.
          Only progress is shown - no weights or notes.
        </div>
        <div style={s.linkRow}>
          {sessionViewOn(settings, new Date()) ? (
            <>
              <span style={{ ...s.flash, fontSize: 13 }}>
                On until {new Date(settings.sessionUntil!).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}
              </span>
              <button style={s.ghostBtn} onClick={() => updateSettings({ sessionUntil: null })}>Back to the loop</button>
            </>
          ) : (
            <button style={s.primaryBtn} onClick={() => updateSettings({ sessionUntil: new Date(Date.now() + SESSION_VIEW_HOURS * 3600e3).toISOString() })}>
              <Icon name="live" size={14} style={{ marginRight: 6 }} />Show this session on the TV
            </button>
          )}
          <label style={{ ...s.optLabel, flexDirection: "row", alignItems: "center", gap: 8 }}>Show
            <select
              style={s.select}
              value={settings.sessionWho === "screen" ? "screen" : settings.sessionLiveGroup ? `group:${settings.sessionLiveGroup}` : "live"}
              onChange={(e) => {
                const v = e.target.value;
                if (v === "screen") updateSettings({ sessionWho: "screen", sessionLiveGroup: null });
                else updateSettings({ sessionWho: "live", sessionLiveGroup: v.startsWith("group:") ? v.slice(6) : null });
              }}
            >
              <option value="live">Live Group: starred athletes</option>
              {athleteGroups.map((g) => <option key={g} value={`group:${g}`}>Live Group: {g}</option>)}
              <option value="screen">{settings.groupId ? "This screen's group" : "Everyone"} training today</option>
            </select>
          </label>
        </div>
        <div style={s.rowHint}>You can also switch it on from Live Group.</div>
      </div>

      {/* What's on */}
      <div style={s.card}>
        <div style={s.cardTitle}>What&apos;s on the screen</div>
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          {settings.sections.map((sec, i) => (
            <div key={sec} style={s.sectionRow}>
              <input type="checkbox" checked onChange={() => toggleSection(sec, false)} style={{ accentColor: "var(--accent)" }} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={s.rowTitle}>{SECTION_LABEL[sec]}</div>
                <div style={s.rowHint}>{SECTION_HINT[sec]}</div>
              </div>
              <button style={s.iconBtn} disabled={i === 0} onClick={() => moveSection(sec, -1)} aria-label="Move up">▲</button>
              <button style={s.iconBtn} disabled={i === settings.sections.length - 1} onClick={() => moveSection(sec, 1)} aria-label="Move down">▼</button>
            </div>
          ))}
          {offSections.map((sec) => (
            <div key={sec} style={{ ...s.sectionRow, opacity: 0.55 }}>
              <input type="checkbox" checked={false} onChange={() => toggleSection(sec, true)} style={{ accentColor: "var(--accent)" }} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={s.rowTitle}>{SECTION_LABEL[sec]}</div>
                <div style={s.rowHint}>{SECTION_HINT[sec]}</div>
              </div>
            </div>
          ))}
        </div>
        <div style={s.optionsRow}>
          <label style={s.optLabel}>Seconds per slide
            <select style={s.select} value={settings.secondsPerSlide} onChange={(e) => updateSettings({ secondsPerSlide: parseInt(e.target.value, 10) })}>
              {[8, 10, 12, 15, 20, 30].map((n) => <option key={n} value={n}>{n}s</option>)}
            </select>
          </label>
          <label style={s.optLabel}>Athletes
            <select style={s.select} value={settings.groupId ?? ""} onChange={(e) => updateSettings({ groupId: e.target.value || null })}>
              <option value="">Everyone</option>
              {groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
            </select>
          </label>
          <label style={s.optLabel}>PBs from the last
            <select style={s.select} value={settings.pbDays} onChange={(e) => updateSettings({ pbDays: parseInt(e.target.value, 10) })}>
              {[3, 7, 14, 30].map((n) => <option key={n} value={n}>{n} days</option>)}
            </select>
          </label>
          <label style={{ ...s.optLabel, flexDirection: "row", alignItems: "center", gap: 8 }}>
            <input type="checkbox" checked={settings.firstNamesOnly} onChange={(e) => updateSettings({ firstNamesOnly: e.target.checked })} style={{ accentColor: "var(--accent)" }} />
            First names only
          </label>
        </div>
      </div>

      {/* Countdowns */}
      <div style={s.card}>
        <div style={s.cardTitle}><Icon name="clock" size={16} style={{ marginRight: 8, color: "var(--mute)" }} />Countdowns</div>
        <div style={s.muted}>A big live countdown to an event - a cup final, a competition, the Olympics. Each gets its own slide until the day after.</div>
        {countdowns.map((c) => (
          <div key={c.id} style={s.itemCard}>
            <div style={s.itemRow}>
              <input style={{ ...s.input, flex: 2, minWidth: 180 }} placeholder="e.g. Cup Final" defaultValue={c.title} onBlur={(e) => e.target.value !== c.title && patchSlide(c.id, { title: e.target.value })} />
              <input style={{ ...s.input, flex: 1, minWidth: 190 }} type="datetime-local" defaultValue={toLocalInput(c.event_at)} onBlur={(e) => e.target.value && patchSlide(c.id, { event_at: new Date(e.target.value).toISOString() })} />
            </div>
            <div style={s.itemRow}>
              <input style={{ ...s.input, flex: 1 }} placeholder="Optional line, e.g. Wembley · kick-off 3pm" defaultValue={c.body} onBlur={(e) => e.target.value !== c.body && patchSlide(c.id, { body: e.target.value })} />
              <label style={s.small}><input type="checkbox" checked={c.active} onChange={(e) => patchSlide(c.id, { active: e.target.checked })} style={{ accentColor: "var(--accent)" }} /> Showing</label>
              <button style={s.iconBtn} onClick={() => removeSlide(c.id)} aria-label="Delete countdown" title="Delete"><Icon name="trash" size={14} /></button>
            </div>
          </div>
        ))}
        <div>
          <button style={s.ghostBtn} onClick={() => addSlide({ kind: "countdown", title: "", event_at: new Date(Date.now() + 14 * 864e5).toISOString() })}>+ Add countdown</button>
        </div>
      </div>

      {/* Notices */}
      <div style={s.card}>
        <div style={s.cardTitle}><Icon name="megaphone" size={16} style={{ marginRight: 8, color: "var(--mute)" }} />Notices</div>
        <div style={s.muted}>Your own slides - fuelling and recovery reminders, a workshop or webinar coming up. Set dates to show one only for a while.</div>
        {notices.map((n) => (
          <div key={n.id} style={s.itemCard}>
            <div style={s.itemRow}>
              <div style={s.iconPick}>
                {NOTICE_ICONS.map((ic) => (
                  <button key={ic} style={{ ...s.iconChoice, ...(n.icon === ic ? s.iconChoiceOn : {}) }} onClick={() => patchSlide(n.id, { icon: ic })} aria-label={ic} title={ic}>
                    <Icon name={ic as IconName} size={16} />
                  </button>
                ))}
              </div>
            </div>
            <input style={s.input} placeholder="Title" defaultValue={n.title} onBlur={(e) => e.target.value !== n.title && patchSlide(n.id, { title: e.target.value })} />
            <textarea style={{ ...s.input, minHeight: 60, resize: "vertical" }} placeholder="A sentence or two" defaultValue={n.body} onBlur={(e) => e.target.value !== n.body && patchSlide(n.id, { body: e.target.value })} />
            <div style={s.itemRow}>
              <label style={s.small}>From <input type="date" style={s.input} defaultValue={n.show_from ?? ""} onBlur={(e) => patchSlide(n.id, { show_from: e.target.value || null })} /></label>
              <label style={s.small}>Until <input type="date" style={s.input} defaultValue={n.show_until ?? ""} onBlur={(e) => patchSlide(n.id, { show_until: e.target.value || null })} /></label>
              <label style={s.small}><input type="checkbox" checked={n.active} onChange={(e) => patchSlide(n.id, { active: e.target.checked })} style={{ accentColor: "var(--accent)" }} /> Showing</label>
              <button style={s.iconBtn} onClick={() => removeSlide(n.id)} aria-label="Delete notice" title="Delete"><Icon name="trash" size={14} /></button>
            </div>
          </div>
        ))}
        <div style={s.rowHint}>Start from a template:</div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
          {NOTICE_TEMPLATES.map((t) => (
            <button key={t.title} style={s.chip} onClick={() => addSlide({ kind: "notice", title: t.title, body: t.body, icon: t.icon })}>
              <Icon name={t.icon} size={13} style={{ marginRight: 6 }} />{t.title}
            </button>
          ))}
          <button style={s.chip} onClick={() => addSlide({ kind: "notice", title: "", body: "", icon: "megaphone" })}>+ Blank notice</button>
        </div>
      </div>
    </div>
  );
}

const s: Record<string, React.CSSProperties> = {
  card: { background: "var(--panel)", border: "1px solid var(--line)", borderRadius: 12, padding: 16, display: "flex", flexDirection: "column", gap: 12 },
  cardTitle: { fontSize: 15, fontWeight: 700, color: "var(--text)", display: "flex", alignItems: "center" },
  muted: { fontSize: 13, color: "var(--mute)", lineHeight: 1.5 },
  linkRow: { display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" },
  link: { flex: "1 1 260px", minWidth: 0, fontSize: 12, background: "var(--ink)", border: "1px solid var(--line)", borderRadius: 8, padding: "9px 10px", color: "var(--text)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
  previewWrap: { position: "relative", width: "100%", maxWidth: 640, aspectRatio: "16 / 9", borderRadius: 10, overflow: "hidden", border: "1px solid var(--line)", background: "#070C10" },
  preview: { position: "absolute", inset: 0, width: "100%", height: "100%", border: "none" },
  primaryBtn: { background: "var(--accent)", color: "#0a1420", border: "none", borderRadius: 8, padding: "8px 12px", fontSize: 13, fontWeight: 700, cursor: "pointer", display: "inline-flex", alignItems: "center" },
  ghostBtn: { background: "transparent", border: "1px solid var(--line)", color: "var(--text)", borderRadius: 8, padding: "8px 12px", fontSize: 13, fontWeight: 600, cursor: "pointer", textDecoration: "none", display: "inline-flex", alignItems: "center" },
  dangerBtn: { background: "transparent", border: "1px solid #FF6B6B66", color: "#FF6B6B", borderRadius: 8, padding: "8px 12px", fontSize: 13, fontWeight: 700, cursor: "pointer" },
  flash: { fontSize: 12, color: "var(--good)", fontWeight: 700 },
  errorBox: { background: "#2a0c0c", border: "1px solid #FF6B6B44", color: "#FF6B6B", borderRadius: 8, padding: "10px 12px", fontSize: 13 },
  sectionRow: { display: "flex", alignItems: "center", gap: 10, padding: "8px 10px", background: "var(--ink)", border: "1px solid var(--line)", borderRadius: 8 },
  rowTitle: { fontSize: 13, fontWeight: 700, color: "var(--text)" },
  rowHint: { fontSize: 11.5, color: "var(--mute)", marginTop: 1 },
  iconBtn: { background: "transparent", border: "1px solid var(--line)", color: "var(--mute)", borderRadius: 6, width: 30, height: 28, cursor: "pointer", display: "inline-flex", alignItems: "center", justifyContent: "center", fontSize: 10, flexShrink: 0 },
  optionsRow: { display: "flex", flexWrap: "wrap", gap: 14, alignItems: "flex-end" },
  optLabel: { display: "flex", flexDirection: "column", gap: 4, fontSize: 12, fontWeight: 700, color: "var(--mute)" },
  select: { background: "var(--ink)", border: "1px solid var(--line)", color: "var(--text)", borderRadius: 8, padding: "7px 10px", fontSize: 13 },
  input: { background: "var(--ink)", border: "1px solid var(--line)", color: "var(--text)", borderRadius: 8, padding: "8px 10px", fontSize: 13, width: "100%", boxSizing: "border-box" as const },
  itemCard: { background: "var(--ink)", border: "1px solid var(--line)", borderRadius: 10, padding: 10, display: "flex", flexDirection: "column", gap: 8 },
  itemRow: { display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" },
  small: { display: "flex", alignItems: "center", gap: 6, fontSize: 12, color: "var(--mute)", fontWeight: 600 },
  iconPick: { display: "flex", flexWrap: "wrap", gap: 4 },
  iconChoice: { width: 32, height: 32, borderRadius: 8, border: "1px solid var(--line)", background: "transparent", color: "var(--mute)", cursor: "pointer", display: "inline-flex", alignItems: "center", justifyContent: "center" },
  iconChoiceOn: { borderColor: "var(--accent)", color: "var(--accent)", background: "var(--accent-dim)" },
  chip: { background: "transparent", border: "1px solid var(--line)", color: "var(--text)", borderRadius: 999, padding: "6px 12px", fontSize: 12, fontWeight: 600, cursor: "pointer", display: "inline-flex", alignItems: "center" },
};
