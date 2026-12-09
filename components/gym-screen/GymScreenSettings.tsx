"use client";

// Community → Gym Screen (0149 / 0152): the gym's TVs - each with its own
// private link, a mode and its own slides (including leaderboards per
// squad) - the Live Group view controls, settings shared by every TV, and
// the coach's own notices and countdowns. Squad and up.

import { useEffect, useRef, useState } from "react";
import { createClient } from "@/lib/supabase-browser";
import Icon, { type IconName } from "@/components/ui/Icon";
import PlanLock from "@/components/PlanLock";
import { usePlanAllows } from "@/lib/billing/use-plan";
import {
  ALL_SECTIONS, SECTION_LABEL, NOTICE_ICONS, NOTICE_TEMPLATES, DISPLAY_MODE_LABEL, DISPLAY_MODE_HINT,
  strengthBoardId, boardsForPick, tvBoardMetricAllowed,
  type GymScreenSettings as Settings, type ScreenNotice, type ScreenSection, type ScreenDisplay,
  type DisplayMode, type DisplayConfig, type LeaderboardPick,
} from "@/lib/gym-screen";
import {
  getOrCreateGymScreen, saveGymScreenSettings,
  listGymScreenSlides, createGymScreenSlide, updateGymScreenSlide, deleteGymScreenSlide,
  listDisplays, createDisplay, updateDisplay, deleteDisplay, resetDisplayLink,
  getScreenSessionStatus, setScreenSession, type ScreenSessionStatus,
} from "@/lib/data/gym-screen";

const SECTION_HINT: Record<ScreenSection, string> = {
  leaderboards: "Estimated 1RM lifts and testing results, for the squads and boards you tick below.",
  pbs: "PBs from the last few days. Athletes who hide their PBs never appear.",
  challenge: "Standings for the challenge with the most recent results.",
  competitions: "Athletes' competitions in the next 60 days.",
  countdowns: "Your countdowns below - a big live timer to the event.",
  notices: "Your notices below - fuelling reminders, workshops and so on.",
  announcements: "Pinned Community announcements.",
};

const MODES: DisplayMode[] = ["auto", "slides", "coach"];

function toLocalInput(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function errText(e: unknown, fallback: string): string {
  const msg = e instanceof Error ? e.message : String((e as { message?: string })?.message ?? e ?? "");
  return msg || fallback;
}

function minutesAgo(iso: string): string {
  const m = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000));
  return m === 0 ? "just now" : m === 1 ? "1 min ago" : `${m} mins ago`;
}

export default function GymScreenSettings() {
  const planAllows = usePlanAllows();
  const [settings, setSettings] = useState<Settings | null>(null);
  const [displays, setDisplays] = useState<ScreenDisplay[]>([]);
  const [needsMigration, setNeedsMigration] = useState(false);
  const [legacyToken, setLegacyToken] = useState("");
  const [slides, setSlides] = useState<ScreenNotice[]>([]);
  const [groups, setGroups] = useState<{ id: string; name: string }[]>([]);
  const [squads, setSquads] = useState<string[]>([]);
  const [lifts, setLifts] = useState<string[]>([]);
  const [metrics, setMetrics] = useState<{ id: string; name: string }[]>([]);
  const [session, setSession] = useState<ScreenSessionStatus | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [flash, setFlash] = useState("");
  const [previewKey, setPreviewKey] = useState(0);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const displayTimers = useRef<Record<string, ReturnType<typeof setTimeout>>>({});

  useEffect(() => {
    (async () => {
      try {
        const sb = createClient();
        const [screen, list, { data: g }, { data: ag }, { data: m }] = await Promise.all([
          getOrCreateGymScreen(),
          listGymScreenSlides(),
          sb.from("groups").select("id, name").order("name"),
          sb.from("athletes").select("group").eq("archived", false),
          sb.from("test_metrics").select("id, name, is_bilateral, screening_only").order("name"),
        ]);
        setSettings(screen.settings);
        setLegacyToken(screen.token);
        setSlides(list);
        setGroups((g ?? []) as { id: string; name: string }[]);
        // Squads = athlete groups, as Live Group's Group mode lists them.
        const named = new Map<string, string>();
        for (const a of (ag ?? []) as { group: string | null }[]) {
          const n = (a.group ?? "").trim();
          if (n && !named.has(n.toLowerCase())) named.set(n.toLowerCase(), n);
        }
        setSquads([...named.values()].sort());
        setMetrics(((m ?? []) as { id: string; name: string; is_bilateral: boolean; screening_only: boolean }[]).filter(tvBoardMetricAllowed).map(({ id, name }) => ({ id, name })));

        try {
          let tvs = await listDisplays();
          if (!tvs.length) {
            tvs = [await createDisplay({ name: "Gym TV", mode: "auto", config: { sections: screen.settings.sections, groupId: screen.settings.groupId, hideMinors: true } })];
          }
          setDisplays(tvs);
          setOpen(tvs[0]?.id ?? null);
        } catch (e) {
          if (/gym_screen_displays/.test(errText(e, ""))) setNeedsMigration(true);
          else throw e;
        }
        getScreenSessionStatus().then(setSession, () => {});

        // Lifts with a PB - each gets an estimated 1RM (paged - a squad has thousands).
        const names = new Map<string, string>();
        for (let p = 0; p < 20; p++) {
          const { data, error: liftErr } = await sb
            .from("personal_bests").select("exercise_name").in("pb_type", ["e1rm", "weight"]).not("weight_kg", "is", null)
            .order("id").range(p * 1000, p * 1000 + 999);
          if (liftErr || !data) break;
          for (const r of data as { exercise_name: string | null }[]) {
            const n = (r.exercise_name ?? "").trim();
            if (n && !names.has(n.toLowerCase())) names.set(n.toLowerCase(), n);
          }
          if (data.length < 1000) break;
        }
        setLifts([...names.values()].sort());
      } catch (e) {
        const msg = errText(e, "Could not load the Gym Screen");
        setError(/gym_screen/.test(msg) ? "Run migration 0149 (Gym Screen) in Supabase to switch this on." : msg);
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
      catch (e) { setError(errText(e, "Could not save")); }
    }, 500);
  };

  const patchDisplay = (id: string, patch: Partial<Pick<ScreenDisplay, "name" | "mode">> & { config?: DisplayConfig }) => {
    setDisplays((cur) => cur.map((d) => (d.id === id ? { ...d, ...patch } : d)));
    clearTimeout(displayTimers.current[id]);
    displayTimers.current[id] = setTimeout(async () => {
      try { await updateDisplay(id, patch); showFlash("Saved"); setPreviewKey((k) => k + 1); }
      catch (e) { setError(errText(e, "Could not save")); }
    }, 500);
  };

  const addDisplay = async () => {
    try {
      const d = await createDisplay({
        name: `TV ${displays.length + 1}`,
        mode: "slides",
        config: { sections: ["leaderboards", "countdowns", "notices"], groupId: null, leaderboards: [{ squad: null, boards: null }], hideMinors: true },
        sort_order: displays.length,
      });
      setDisplays((cur) => [...cur, d]);
      setOpen(d.id);
    } catch (e) { setError(errText(e, "Could not add a TV")); }
  };

  const removeDisplay = async (id: string) => {
    setDisplays((cur) => cur.filter((d) => d.id !== id));
    try { await deleteDisplay(id); } catch (e) { setError(errText(e, "Could not delete")); }
  };

  const resetLink = async (id: string) => {
    try {
      const token = await resetDisplayLink(id);
      setDisplays((cur) => cur.map((d) => (d.id === id ? { ...d, token } : d)));
      setPreviewKey((k) => k + 1);
      showFlash("New link made - update it on that TV");
    } catch (e) { setError(errText(e, "Could not reset")); }
  };

  const sessionAction = async (action: "show" | "hide" | "auto") => {
    try { setSession(await setScreenSession(action)); setPreviewKey((k) => k + 1); }
    catch (e) { setError(errText(e, "Could not update")); }
  };

  const patchSlide = async (id: string, patch: Partial<ScreenNotice>, refresh = true) => {
    setSlides((cur) => cur.map((x) => (x.id === id ? { ...x, ...patch } : x)));
    try { await updateGymScreenSlide(id, patch); if (refresh) setPreviewKey((k) => k + 1); }
    catch (e) { setError(errText(e, "Could not save")); }
  };

  const addSlide = async (slide: Partial<ScreenNotice> & { kind: ScreenNotice["kind"] }) => {
    try {
      const created = await createGymScreenSlide({ sort_order: slides.length, ...slide });
      setSlides((cur) => [...cur, created]);
      setPreviewKey((k) => k + 1);
    } catch (e) { setError(errText(e, "Could not add")); }
  };

  const removeSlide = async (id: string) => {
    setSlides((cur) => cur.filter((x) => x.id !== id));
    try { await deleteGymScreenSlide(id); setPreviewKey((k) => k + 1); }
    catch (e) { setError(errText(e, "Could not delete")); }
  };

  if (!planAllows("gym_screen")) {
    return <PlanLock feature="gym_screen" what="The Gym Screen" />;
  }
  if (error && !settings) return <div style={s.errorBox}>{error}</div>;
  if (!settings) return <div style={s.muted}>Loading…</div>;

  const origin = typeof window !== "undefined" ? window.location.origin : "";
  const notices = slides.filter((x) => x.kind === "notice");
  const countdowns = slides.filter((x) => x.kind === "countdown");
  const scopeValue = session?.who === "screen" ? "screen" : session?.group ? `group:${session.group}` : "live";

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
      {error && <div style={s.errorBox}>{error}</div>}

      {/* TVs */}
      <div style={s.card}>
        <div style={s.cardTitle}><Icon name="tv" size={16} style={{ marginRight: 8, color: "var(--mute)" }} />Your TVs</div>
        <div style={s.muted}>
          Each TV has its own private link. Open it in the TV&apos;s browser (a Fire Stick, mini PC or laptop plugged into the screen) and click once
          for full screen - no login needed. Choose what each TV shows with its <b>mode</b>. One TV? Leave it on <b>Automatic</b>.
        </div>
        {needsMigration ? (
          <div style={s.errorBox}>
            Run migration <b>0152</b> (Gym Screen TVs) in Supabase to add more TVs, choose modes and pick leaderboards per squad. Until then your
            current link keeps working as one Automatic TV: <code>{origin}/screen/{legacyToken}</code>
          </div>
        ) : (
          <>
            {displays.map((d) => (
              <DisplayCard
                key={d.id}
                d={d}
                origin={origin}
                open={open === d.id}
                onToggle={() => setOpen(open === d.id ? null : d.id)}
                canDelete={displays.length > 1}
                groups={groups}
                squads={squads}
                lifts={lifts}
                metrics={metrics}
                previewKey={previewKey}
                onPatch={(patch) => patchDisplay(d.id, patch)}
                onReset={() => resetLink(d.id)}
                onDelete={() => removeDisplay(d.id)}
                onCopied={() => showFlash("Link copied")}
              />
            ))}
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <button style={s.ghostBtn} onClick={addDisplay}>+ Add a TV</button>
              {flash && <span style={s.flash}>{flash}</span>}
            </div>
          </>
        )}
      </div>

      {/* Live Group view */}
      <div style={s.card}>
        <div style={s.cardTitle}><Icon name="live" size={16} style={{ marginRight: 8, color: "var(--mute)" }} />Live Group on the TVs</div>
        <div style={s.muted}>
          When someone in the Live Group logs a set, <b>Automatic</b> TVs switch to the Live Group view: everyone&apos;s progress (% of sets done,
          the exercise they&apos;re on, who hasn&apos;t started) with today&apos;s PBs and your notices in between. <b>Coach boards</b> show the progress
          only. It goes back to the slides {session?.idleMinutes ?? 15} minutes after the last set is logged. Only progress is shown - no weights or notes.
        </div>
        {session && (
          <div style={s.statusRow}>
            <span style={{ ...s.statusDot, background: session.status === "running" || session.status === "shown" ? "var(--good)" : session.status === "hidden" ? "#F59E0B" : "var(--line)" }} />
            <span style={{ fontSize: 13, color: "var(--text)", fontWeight: 600 }}>
              {session.status === "running"
                ? `Running: ${session.sessionsLogging} ${session.sessionsLogging === 1 ? "session" : "sessions"} logging${session.lastLoggedAt ? `, last set ${minutesAgo(session.lastLoggedAt)}` : ""}`
                : session.status === "shown" ? "Showing now (no sets logged yet)"
                : session.status === "hidden" ? "This session is hidden from Automatic TVs"
                : "No session running"}
            </span>
          </div>
        )}
        <div style={s.linkRow}>
          {session?.status === "running" || session?.status === "shown" ? (
            <button style={s.ghostBtn} onClick={() => sessionAction("hide")}>Hide this session</button>
          ) : (
            <button style={s.primaryBtn} onClick={() => sessionAction("show")}><Icon name="live" size={14} style={{ marginRight: 6 }} />{session?.status === "hidden" ? "Show again" : "Show now"}</button>
          )}
          <label style={{ ...s.optLabel, flexDirection: "row", alignItems: "center", gap: 8 }}>Athletes
            <select
              style={s.select}
              value={scopeValue}
              onChange={async (e) => {
                const v = e.target.value;
                const scope = v === "screen" ? { who: "screen" as const, liveGroup: null } : { who: "live" as const, liveGroup: v.startsWith("group:") ? v.slice(6) : null };
                try { setSession(await setScreenSession("scope", scope)); } catch (err) { setError(errText(err, "Could not save")); }
              }}
            >
              <option value="live">Live Group: starred athletes</option>
              {squads.map((g) => <option key={g} value={`group:${g}`}>Live Group: {g}</option>)}
              <option value="screen">Everyone training today</option>
            </select>
          </label>
        </div>
        <div style={s.rowHint}>Live Group&apos;s Starred / Group choice updates this automatically. &ldquo;Hide this session&rdquo; keeps it off until it finishes - a later session today still shows.</div>
      </div>

      {/* Shared */}
      <div style={s.card}>
        <div style={s.cardTitle}>Every TV</div>
        <div style={s.optionsRow}>
          <label style={s.optLabel}>Seconds per slide
            <select style={s.select} value={settings.secondsPerSlide} onChange={(e) => updateSettings({ secondsPerSlide: parseInt(e.target.value, 10) })}>
              {[8, 10, 12, 15, 20, 30].map((n) => <option key={n} value={n}>{n}s</option>)}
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
        <div style={s.muted}>Your own slides - fuelling and recovery reminders, a workshop or webinar coming up. Set dates to show one only for a while. They also show between the progress board during a Live Group session.</div>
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

// ── One TV ─────────────────────────────────────────────────────────────────────

function DisplayCard({ d, origin, open, onToggle, canDelete, groups, squads, lifts, metrics, previewKey, onPatch, onReset, onDelete, onCopied }: {
  d: ScreenDisplay;
  origin: string;
  open: boolean;
  onToggle: () => void;
  canDelete: boolean;
  groups: { id: string; name: string }[];
  squads: string[];
  lifts: string[];
  metrics: { id: string; name: string }[];
  previewKey: number;
  onPatch: (patch: Partial<Pick<ScreenDisplay, "name" | "mode">> & { config?: DisplayConfig }) => void;
  onReset: () => void;
  onDelete: () => void;
  onCopied: () => void;
}) {
  const [confirm, setConfirm] = useState<"reset" | "delete" | null>(null);
  const url = `${origin}/screen/${d.token}`;
  const cfg = d.config;
  const setCfg = (patch: Partial<DisplayConfig>) => onPatch({ config: { ...cfg, ...patch } });
  const offSections = ALL_SECTIONS.filter((x) => !cfg.sections.includes(x));

  const moveSection = (sec: ScreenSection, dir: -1 | 1) => {
    const order = [...cfg.sections];
    const i = order.indexOf(sec);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= order.length) return;
    [order[i], order[j]] = [order[j], order[i]];
    setCfg({ sections: order });
  };
  const toggleSection = (sec: ScreenSection, on: boolean) =>
    setCfg({ sections: on ? [...cfg.sections, sec] : cfg.sections.filter((x) => x !== sec) });

  const setPick = (i: number, pick: LeaderboardPick) => setCfg({ leaderboards: cfg.leaderboards.map((p, k) => (k === i ? pick : p)) });

  return (
    <div style={s.tvCard}>
      <div style={s.itemRow}>
        <input style={{ ...s.input, flex: "1 1 160px", width: "auto", fontWeight: 700 }} defaultValue={d.name} onBlur={(e) => e.target.value.trim() && e.target.value !== d.name && onPatch({ name: e.target.value.trim() })} aria-label="TV name" />
        <select style={{ ...s.select, flex: "1 1 200px" }} value={d.mode} onChange={(e) => onPatch({ mode: e.target.value as DisplayMode })} aria-label="Mode">
          {MODES.map((m) => <option key={m} value={m}>{DISPLAY_MODE_LABEL[m]}</option>)}
        </select>
        <button style={s.ghostBtn} onClick={onToggle}>{open ? "Close" : d.mode === "coach" ? "Preview" : "Slides"}</button>
      </div>
      <div style={s.rowHint}>{DISPLAY_MODE_HINT[d.mode]}</div>
      <label style={{ ...s.optLabel, flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" }}>Under-18s on this TV
        <select style={s.select} value={cfg.hideMinors ? "hide" : "show"} onChange={(e) => setCfg({ hideMinors: e.target.value === "hide" })} aria-label="Under-18s on this TV">
          <option value="hide">Hide all under-18s</option>
          <option value="show">Show (each athlete&apos;s own setting)</option>
        </select>
      </label>
      <div style={s.rowHint}>
        {cfg.hideMinors
          ? "No one under 18 appears anywhere on this TV - leaderboards, PBs, competitions or the Live Group progress board - whatever their own settings. Athletes with no date of birth are hidden too. Use this for a public or mixed gym."
          : "Under-18s show on the Live Group progress board. Their PBs and leaderboard places show only if their PBs aren't hidden - under-18s' PBs are hidden by default. Use this for a club or academy gym."}
      </div>
      <div style={s.linkRow}>
        <code style={s.link}>{url}</code>
        <button style={s.primaryBtn} onClick={() => navigator.clipboard.writeText(url).then(onCopied, () => {})}>
          <Icon name="copy" size={14} style={{ marginRight: 6 }} />Copy link
        </button>
        <a style={s.ghostBtn} href={url} target="_blank" rel="noreferrer">Open ↗</a>
        {confirm === "reset" ? (
          <>
            <button style={s.dangerBtn} onClick={() => { onReset(); setConfirm(null); }}>Yes, new link</button>
            <button style={s.ghostBtn} onClick={() => setConfirm(null)}>Cancel</button>
          </>
        ) : confirm === "delete" ? (
          <>
            <button style={s.dangerBtn} onClick={() => { onDelete(); setConfirm(null); }}>Yes, remove this TV</button>
            <button style={s.ghostBtn} onClick={() => setConfirm(null)}>Cancel</button>
          </>
        ) : (
          <>
            <button style={s.ghostBtn} onClick={() => setConfirm("reset")} title="Stops this TV's current link working straight away">Reset link</button>
            {canDelete && <button style={s.iconBtn} onClick={() => setConfirm("delete")} aria-label="Remove this TV" title="Remove this TV"><Icon name="trash" size={14} /></button>}
          </>
        )}
      </div>

      {open && (
        <div style={{ display: "flex", flexDirection: "column", gap: 12, marginTop: 6 }}>
          <div style={s.previewWrap}>
            <iframe key={`${d.token}:${previewKey}`} src={`/screen/${d.token}?preview=1`} title={`${d.name} preview`} style={s.preview} />
          </div>
          {d.mode !== "coach" && (
            <>
              <div style={s.subTitle}>Slides on this TV</div>
              <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                {cfg.sections.map((sec, i) => (
                  <div key={sec} style={s.sectionRow}>
                    <input type="checkbox" checked onChange={() => toggleSection(sec, false)} style={{ accentColor: "var(--accent)" }} />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={s.rowTitle}>{SECTION_LABEL[sec]}</div>
                      <div style={s.rowHint}>{SECTION_HINT[sec]}</div>
                    </div>
                    <button style={s.iconBtn} disabled={i === 0} onClick={() => moveSection(sec, -1)} aria-label="Move up">▲</button>
                    <button style={s.iconBtn} disabled={i === cfg.sections.length - 1} onClick={() => moveSection(sec, 1)} aria-label="Move down">▼</button>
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
              <label style={s.optLabel}>PBs, challenge, competitions and announcements from
                <select style={{ ...s.select, maxWidth: 320 }} value={cfg.groupId ?? ""} onChange={(e) => setCfg({ groupId: e.target.value || null })}>
                  <option value="">Everyone</option>
                  {groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
                </select>
              </label>

              {cfg.sections.includes("leaderboards") && (
                <>
                  <div style={s.subTitle}>Leaderboards on this TV</div>
                  <div style={s.rowHint}>
                    Lifts rank each athlete&apos;s best <b>estimated 1RM</b> (from their logged sets), in kg or relative to bodyweight. Tests rank the best
                    result. Each board is split by age group and Boys / Girls (Men / Women), top 5 each.
                  </div>
                  {cfg.leaderboards.map((pick, i) => (
                    <SquadBoards
                      key={i}
                      pick={pick}
                      squads={squads}
                      lifts={lifts}
                      metrics={metrics}
                      canRemove={cfg.leaderboards.length > 1}
                      onChange={(p) => setPick(i, p)}
                      onRemove={() => setCfg({ leaderboards: cfg.leaderboards.filter((_, k) => k !== i) })}
                    />
                  ))}
                  <div>
                    <button style={s.ghostBtn} onClick={() => setCfg({ leaderboards: [...cfg.leaderboards, { squad: squads.find((q) => !cfg.leaderboards.some((p) => p.squad === q)) ?? null, boards: null }] })}>
                      + Add a squad
                    </button>
                  </div>
                </>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}

function SquadBoards({ pick, squads, lifts, metrics, canRemove, onChange, onRemove }: {
  pick: LeaderboardPick;
  squads: string[];
  lifts: string[];
  metrics: { id: string; name: string }[];
  canRemove: boolean;
  onChange: (p: LeaderboardPick) => void;
  onRemove: () => void;
}) {
  // What's ticked now - the defaults until the coach changes something.
  const shown = boardsForPick(pick, lifts, metrics.map((m) => m.id));
  const ticked = new Set<string>([
    ...shown.lifts.flatMap((l) => [l.absolute ? strengthBoardId(l.name, "absolute") : "", l.relative ? strengthBoardId(l.name, "relative") : ""]).filter(Boolean),
    ...shown.metricIds.map((id) => `testing:${id}`),
  ]);
  const toggle = (id: string, on: boolean) => {
    const next = new Set(ticked);
    if (on) next.add(id); else next.delete(id);
    onChange({ ...pick, boards: [...next] });
  };
  const allIds = [
    ...lifts.flatMap((l) => [strengthBoardId(l, "absolute"), strengthBoardId(l, "relative")]),
    ...metrics.map((m) => `testing:${m.id}`),
  ];

  return (
    <div style={s.itemCard}>
      <div style={s.itemRow}>
        <select style={{ ...s.select, flex: "1 1 180px" }} value={pick.squad ?? ""} onChange={(e) => onChange({ ...pick, squad: e.target.value || null })} aria-label="Squad">
          <option value="">Whole club</option>
          {squads.map((q) => <option key={q} value={q}>{q}</option>)}
        </select>
        <button style={s.linkBtn} onClick={() => onChange({ ...pick, boards: allIds })}>Tick all</button>
        <button style={s.linkBtn} onClick={() => onChange({ ...pick, boards: [] })}>Untick all</button>
        <button style={s.linkBtn} onClick={() => onChange({ ...pick, boards: null })}>Defaults</button>
        {canRemove && <button style={s.iconBtn} onClick={onRemove} aria-label="Remove squad" title="Remove squad"><Icon name="trash" size={14} /></button>}
      </div>
      <div style={s.rowHint}><b>Lifts (estimated 1RM)</b>{lifts.length ? " - kg / relative to bodyweight" : " - none yet: boards appear once athletes log sets on a lift."}</div>
      {lifts.length > 0 && (
        <div style={s.boardGrid}>
          {lifts.map((l) => (
            <div key={l} style={s.boardRow}>
              <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={l}>{l}</span>
              <label style={s.small}><input type="checkbox" checked={ticked.has(strengthBoardId(l, "absolute"))} onChange={(e) => toggle(strengthBoardId(l, "absolute"), e.target.checked)} style={{ accentColor: "var(--accent)" }} />kg</label>
              <label style={s.small}><input type="checkbox" checked={ticked.has(strengthBoardId(l, "relative"))} onChange={(e) => toggle(strengthBoardId(l, "relative"), e.target.checked)} style={{ accentColor: "var(--accent)" }} />×BW</label>
            </div>
          ))}
        </div>
      )}
      <div style={s.rowHint}><b>Tests</b></div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
        {metrics.map((m) => {
          const id = `testing:${m.id}`;
          const on = ticked.has(id);
          return (
            <button key={m.id} style={{ ...s.chip, ...(on ? s.chipOn : {}) }} onClick={() => toggle(id, !on)} aria-pressed={on}>
              {on && <Icon name="check-circle" size={12} style={{ marginRight: 5 }} />}{m.name}
            </button>
          );
        })}
      </div>
    </div>
  );
}

const s: Record<string, React.CSSProperties> = {
  card: { background: "var(--panel)", border: "1px solid var(--line)", borderRadius: 12, padding: 16, display: "flex", flexDirection: "column", gap: 12 },
  cardTitle: { fontSize: 15, fontWeight: 700, color: "var(--text)", display: "flex", alignItems: "center" },
  subTitle: { fontSize: 13, fontWeight: 800, color: "var(--text)", marginTop: 4 },
  muted: { fontSize: 13, color: "var(--mute)", lineHeight: 1.5 },
  tvCard: { background: "var(--ink)", border: "1px solid var(--line)", borderRadius: 10, padding: 12, display: "flex", flexDirection: "column", gap: 8 },
  linkRow: { display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" },
  link: { flex: "1 1 260px", minWidth: 0, fontSize: 12, background: "var(--panel)", border: "1px solid var(--line)", borderRadius: 8, padding: "9px 10px", color: "var(--text)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
  previewWrap: { position: "relative", width: "100%", maxWidth: 640, aspectRatio: "16 / 9", borderRadius: 10, overflow: "hidden", border: "1px solid var(--line)", background: "#070C10" },
  preview: { position: "absolute", inset: 0, width: "100%", height: "100%", border: "none" },
  primaryBtn: { background: "var(--accent)", color: "#0a1420", border: "none", borderRadius: 8, padding: "8px 12px", fontSize: 13, fontWeight: 700, cursor: "pointer", display: "inline-flex", alignItems: "center" },
  ghostBtn: { background: "transparent", border: "1px solid var(--line)", color: "var(--text)", borderRadius: 8, padding: "8px 12px", fontSize: 13, fontWeight: 600, cursor: "pointer", textDecoration: "none", display: "inline-flex", alignItems: "center" },
  linkBtn: { background: "transparent", border: "none", color: "var(--accent)", fontSize: 12, fontWeight: 700, cursor: "pointer", padding: "4px 2px" },
  dangerBtn: { background: "transparent", border: "1px solid #FF6B6B66", color: "#FF6B6B", borderRadius: 8, padding: "8px 12px", fontSize: 13, fontWeight: 700, cursor: "pointer" },
  flash: { fontSize: 12, color: "var(--good)", fontWeight: 700 },
  errorBox: { background: "#2a0c0c", border: "1px solid #FF6B6B44", color: "#FF6B6B", borderRadius: 8, padding: "10px 12px", fontSize: 13, lineHeight: 1.5, overflowWrap: "anywhere" },
  statusRow: { display: "flex", alignItems: "center", gap: 8 },
  statusDot: { width: 10, height: 10, borderRadius: 999, flexShrink: 0 },
  sectionRow: { display: "flex", alignItems: "center", gap: 10, padding: "8px 10px", background: "var(--panel)", border: "1px solid var(--line)", borderRadius: 8 },
  rowTitle: { fontSize: 13, fontWeight: 700, color: "var(--text)" },
  rowHint: { fontSize: 11.5, color: "var(--mute)", marginTop: 1, lineHeight: 1.5 },
  iconBtn: { background: "transparent", border: "1px solid var(--line)", color: "var(--mute)", borderRadius: 6, width: 30, height: 28, cursor: "pointer", display: "inline-flex", alignItems: "center", justifyContent: "center", fontSize: 10, flexShrink: 0 },
  optionsRow: { display: "flex", flexWrap: "wrap", gap: 14, alignItems: "flex-end" },
  optLabel: { display: "flex", flexDirection: "column", gap: 4, fontSize: 12, fontWeight: 700, color: "var(--mute)" },
  select: { background: "var(--ink)", border: "1px solid var(--line)", color: "var(--text)", borderRadius: 8, padding: "7px 10px", fontSize: 13 },
  input: { background: "var(--ink)", border: "1px solid var(--line)", color: "var(--text)", borderRadius: 8, padding: "8px 10px", fontSize: 13, width: "100%", boxSizing: "border-box" as const },
  itemCard: { background: "var(--panel)", border: "1px solid var(--line)", borderRadius: 10, padding: 10, display: "flex", flexDirection: "column", gap: 8 },
  itemRow: { display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" },
  small: { display: "flex", alignItems: "center", gap: 6, fontSize: 12, color: "var(--mute)", fontWeight: 600 },
  boardGrid: { display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(240px, 1fr))", gap: 6 },
  boardRow: { display: "flex", alignItems: "center", gap: 10, fontSize: 12.5, color: "var(--text)", background: "var(--ink)", border: "1px solid var(--line)", borderRadius: 8, padding: "6px 10px" },
  iconPick: { display: "flex", flexWrap: "wrap", gap: 4 },
  iconChoice: { width: 32, height: 32, borderRadius: 8, border: "1px solid var(--line)", background: "transparent", color: "var(--mute)", cursor: "pointer", display: "inline-flex", alignItems: "center", justifyContent: "center" },
  iconChoiceOn: { borderColor: "var(--accent)", color: "var(--accent)", background: "var(--accent-dim)" },
  chip: { background: "transparent", border: "1px solid var(--line)", color: "var(--text)", borderRadius: 999, padding: "6px 12px", fontSize: 12, fontWeight: 600, cursor: "pointer", display: "inline-flex", alignItems: "center" },
  chipOn: { borderColor: "var(--accent)", color: "var(--accent)", background: "var(--accent-dim)" },
};
