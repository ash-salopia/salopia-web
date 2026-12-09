"use client";

// The Gym Screen TV display (0149). A 1920x1080 stage scaled to fit any
// screen, looping the slides from lib/gym-screen.ts. Built for a TV left
// running all day: refreshes its data every few minutes, keeps showing the
// last data if the Wi-Fi drops, keeps the screen awake, hides the cursor
// and reloads itself every few hours to pick up app updates.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Icon, { type IconName } from "@/components/ui/Icon";
import PBBadge from "@/components/ui/PBBadge";
import {
  buildScreenSlides, countdownParts, noticesShowing, NOTICE_ICONS, SESSION_PER_PAGE, PBS_PER_SLIDE, sessionGrid,
  type ScreenData, type ScreenSlide, type ScreenNotice, type ScreenSessionData, type ScreenSessionAthlete, type ScreenPB,
} from "@/lib/gym-screen";

const W = 1920;
const H = 1080;
const REFRESH_MS = 3 * 60 * 1000;
const RELOAD_MS = 6 * 60 * 60 * 1000;
// Session view (today's training progress) is checked far more often, so a
// coach switching it on sees the TV change within seconds.
const SESSION_MS = 15 * 1000;

export default function GymScreenDisplay({ token, preview = false }: { token: string; preview?: boolean }) {
  const [data, setData] = useState<ScreenData | null>(null);
  const [error, setError] = useState("");
  const [index, setIndex] = useState(0);
  const [loop, setLoop] = useState(0);
  const [now, setNow] = useState(() => new Date());
  const [scale, setScale] = useState(0.5);
  const [cursorHidden, setCursorHidden] = useState(false);
  const [showHint, setShowHint] = useState(!preview);
  const [session, setSession] = useState<ScreenSessionData | null>(null);
  const [liveIdx, setLiveIdx] = useState(0);
  const cacheKey = `vb:screen:${token}`;

  // ── Data: fetch, refresh, offline fallback ────────────────────────────────
  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/screen/${token}`, { cache: "no-store" });
      const json = await res.json();
      if (!res.ok) { setError(json.error ?? "Screen not found"); return; }
      setData(json);
      setError("");
      try { localStorage.setItem(cacheKey, JSON.stringify(json)); } catch { /* storage off - fine */ }
    } catch {
      // Offline: keep whatever is showing; on a cold start use the cache.
      setData((cur) => {
        if (cur) return cur;
        try { const c = localStorage.getItem(cacheKey); return c ? (JSON.parse(c) as ScreenData) : null; } catch { return null; }
      });
    }
  }, [token, cacheKey]);

  useEffect(() => {
    load();
    const t = setInterval(load, REFRESH_MS);
    const r = preview ? null : setTimeout(() => location.reload(), RELOAD_MS);
    return () => { clearInterval(t); if (r) clearTimeout(r); };
  }, [load, preview]);

  // ── Live Group view (0152) ────────────────────────────────────────────────
  // Automatic TVs and coach boards ask every 15s whether a session is
  // running; slides-only TVs never switch.
  const mode = data?.mode ?? "auto";
  useEffect(() => {
    if (mode === "slides") { setSession(null); return; }
    let stop = false;
    const poll = async () => {
      try {
        const res = await fetch(`/api/screen/${token}/session`, { cache: "no-store" });
        if (res.ok && !stop) setSession(await res.json());
      } catch { /* offline - keep what's showing */ }
    };
    poll();
    const t = setInterval(poll, SESSION_MS);
    return () => { stop = true; clearInterval(t); };
  }, [token, mode]);
  const sessionOn = mode !== "slides" && !!session?.on && !session.locked && !!data && !data.locked;
  const coachIdle = mode === "coach" && !!data && !data.locked && !sessionOn;

  // Progress pages, with (on Automatic TVs) today's PBs and notices between.
  const liveSlides = useMemo<LiveSlide[]>(() => {
    if (!session) return [];
    const pages = Math.max(1, Math.ceil(session.athletes.length / SESSION_PER_PAGE));
    const progress: LiveSlide[] = Array.from({ length: pages }, (_, p) => ({ kind: "progress", page: p, pages }));
    if (mode === "coach") return progress;
    const extras: LiveSlide[] = [];
    const pbPages = Math.min(2, Math.ceil(session.pbsToday.length / PBS_PER_SLIDE));
    for (let p = 0; p < pbPages; p++) extras.push({ kind: "pbsToday", pbs: session.pbsToday.slice(p * PBS_PER_SLIDE, (p + 1) * PBS_PER_SLIDE), page: p + 1, pages: pbPages });
    for (const n of noticesShowing(data?.notices ?? [], new Date().toISOString().slice(0, 10))) extras.push({ kind: "notice", notice: n });
    if (!extras.length) return progress;
    return extras.flatMap((e) => [...progress, e]);
  }, [session, mode, data?.notices]);
  const liveSlide = liveSlides.length ? liveSlides[liveIdx % liveSlides.length] : null;
  useEffect(() => {
    if (!sessionOn || liveSlides.length <= 1) { setLiveIdx(0); return; }
    const secs = data?.settings.secondsPerSlide ?? 12;
    // The progress board stays up twice as long as the other slides.
    const t = setTimeout(() => setLiveIdx((i) => (i + 1) % liveSlides.length), (liveSlide?.kind === "progress" ? 2 : 1) * secs * 1000);
    return () => clearTimeout(t);
  }, [sessionOn, liveIdx, liveSlides.length, liveSlide?.kind, data?.settings.secondsPerSlide]);

  // ── Clock (also drives the countdowns) ────────────────────────────────────
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(t);
  }, []);

  // ── Fit the stage to the window ───────────────────────────────────────────
  useEffect(() => {
    const fit = () => setScale(Math.min(window.innerWidth / W, window.innerHeight / H));
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, []);

  // ── Keep the screen awake ─────────────────────────────────────────────────
  useEffect(() => {
    if (preview) return;
    let lock: { release: () => Promise<void> } | null = null;
    const ask = async () => {
      try {
        const wl = (navigator as unknown as { wakeLock?: { request: (t: "screen") => Promise<{ release: () => Promise<void> }> } }).wakeLock;
        if (wl && document.visibilityState === "visible") lock = await wl.request("screen");
      } catch { /* not supported / refused - the TV's own settings decide */ }
    };
    ask();
    document.addEventListener("visibilitychange", ask);
    return () => { document.removeEventListener("visibilitychange", ask); lock?.release().catch(() => {}); };
  }, [preview]);

  // ── Hide the cursor when idle ─────────────────────────────────────────────
  useEffect(() => {
    if (preview) return;
    let t: ReturnType<typeof setTimeout>;
    const move = () => { setCursorHidden(false); clearTimeout(t); t = setTimeout(() => setCursorHidden(true), 3000); };
    move();
    window.addEventListener("mousemove", move);
    return () => { window.removeEventListener("mousemove", move); clearTimeout(t); };
  }, [preview]);

  useEffect(() => {
    if (!showHint) return;
    const t = setTimeout(() => setShowHint(false), 10000);
    return () => clearTimeout(t);
  }, [showHint]);

  // ── The loop ──────────────────────────────────────────────────────────────
  const slides = useMemo<ScreenSlide[]>(
    () => (data && !data.locked ? buildScreenSlides(data, new Date(), loop) : []),
    // Rebuild when the data or loop changes, not every clock tick.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [data, loop],
  );
  const seconds = data?.settings.secondsPerSlide ?? 12;
  const slide = slides.length ? slides[Math.min(index, slides.length - 1)] : null;

  const advance = useCallback((dir = 1) => {
    setIndex((i) => {
      const next = i + dir;
      if (next >= slides.length) { setLoop((l) => l + 1); return 0; }
      if (next < 0) return Math.max(0, slides.length - 1);
      return next;
    });
  }, [slides.length]);

  useEffect(() => {
    if (slides.length <= 1 || sessionOn || mode === "coach") return;
    const t = setTimeout(() => advance(1), seconds * 1000);
    return () => clearTimeout(t);
  }, [index, loop, slides.length, seconds, advance, sessionOn, mode]);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "ArrowRight" || e.key === " " || e.key === "PageDown") advance(1);
      if (e.key === "ArrowLeft" || e.key === "PageUp") advance(-1);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [advance]);

  const goFullScreen = () => {
    setShowHint(false);
    if (!preview && !document.fullscreenElement) document.documentElement.requestFullscreen?.().catch(() => {});
  };

  const accent = data?.branding.primaryColor || "#1CCFF2";

  return (
    <div
      onClick={goFullScreen}
      style={{ position: "fixed", inset: 0, background: "#070C10", overflow: "hidden", cursor: cursorHidden ? "none" : "default" }}
    >
      <div
        style={{
          position: "absolute", left: "50%", top: "50%", width: W, height: H,
          transform: `translate(-50%, -50%) scale(${scale})`, transformOrigin: "center",
          background: `radial-gradient(1200px 700px at 85% -10%, ${accent}22, transparent 60%), linear-gradient(160deg, #0E161C, #0A1015)`,
          color: "#EEF3F6", fontFamily: "Inter, -apple-system, sans-serif", display: "flex", flexDirection: "column",
        }}
      >
        {/* Header */}
        <div style={st.header}>
          <div style={{ display: "flex", alignItems: "center", gap: 22, minWidth: 0 }}>
            {data?.branding.logoUrl
              ? <img src={data.branding.logoUrl} alt="" style={{ height: 64, maxWidth: 360, objectFit: "contain" }} />
              : null}
            <div style={{ ...st.clubName, color: data?.branding.logoUrl ? "#EEF3F6" : accent }}>{data?.branding.displayName ?? ""}</div>
          </div>
          <div style={{ textAlign: "right" }}>
            <div style={st.clock}>{now.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}</div>
            <div style={st.date}>{now.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" })}</div>
          </div>
        </div>

        {/* Slide */}
        <div style={{ flex: 1, position: "relative", padding: "0 90px" }}>
          {error ? (
            <Centered title="Screen not found" body="This screen link isn't valid any more. Open Community → Gym Screen in VIS BUILD to get the current link." />
          ) : !data ? (
            <Centered title="Loading…" body="" />
          ) : data.locked ? (
            <Centered title="Gym Screen is on the Squad plan" body="Upgrade in Settings → Billing to switch this screen back on." />
          ) : sessionOn && session && liveSlide ? (
            <div key={`live:${liveSlide.kind}:${liveIdx}`} className="vb-screen-fade" style={{ position: "absolute", inset: "0 90px", display: "flex", flexDirection: "column" }}>
              {liveSlide.kind === "progress" ? (
                <SessionBoard
                  athletes={session.athletes.slice(liveSlide.page * SESSION_PER_PAGE, (liveSlide.page + 1) * SESSION_PER_PAGE)}
                  all={session.athletes}
                  who={session.who}
                  group={session.group}
                  page={liveSlide.page + 1}
                  pages={liveSlide.pages}
                  accent={accent}
                />
              ) : liveSlide.kind === "pbsToday" ? (
                <SlideView slide={{ kind: "pbs", key: "pbs-today", pbs: liveSlide.pbs, page: liveSlide.page, pages: liveSlide.pages }} now={now} accent={accent} pbDays={0} />
              ) : (
                <SlideView slide={{ kind: "notice", key: "notice", notice: liveSlide.notice }} now={now} accent={accent} pbDays={0} />
              )}
            </div>
          ) : coachIdle ? (
            <Centered title="No session running" body="Everyone's progress shows here as soon as someone in the Live Group logs a set." />
          ) : slide ? (
            <div key={`${slide.key}:${loop}`} className="vb-screen-fade" style={{ position: "absolute", inset: "0 90px", display: "flex", flexDirection: "column" }}>
              <SlideView slide={slide} now={now} accent={accent} pbDays={data.settings.pbDays} />
            </div>
          ) : null}
        </div>

        {/* Footer: progress + credit */}
        <div style={st.footer}>
          <div style={st.dots}>
            {!sessionOn && !coachIdle && slides.length > 1 && slides.length <= 24 && slides.map((s, i) => (
              <span key={s.key} style={{ ...st.dot, background: i === index ? accent : "#2A3640" }} />
            ))}
          </div>
          {data?.branding.showCredit && <div style={st.credit}>Powered by VIS BUILD</div>}
        </div>
        {!sessionOn && !coachIdle && slides.length > 1 && (
          <div style={st.progressTrack}>
            <div key={`${index}:${loop}`} className="vb-screen-progress" style={{ ...st.progressBar, background: accent, animationDuration: `${seconds}s` }} />
          </div>
        )}

        {showHint && (
          <div style={st.hint}>Click anywhere for full screen · ← → to move between slides</div>
        )}
      </div>
      <style>{`
        @keyframes vbScreenFade { from { opacity: 0; transform: translateY(14px); } to { opacity: 1; transform: none; } }
        .vb-screen-fade { animation: vbScreenFade 0.7s ease-out both; }
        @keyframes vbScreenProgress { from { width: 0; } to { width: 100%; } }
        .vb-screen-progress { animation-name: vbScreenProgress; animation-timing-function: linear; animation-fill-mode: both; }
        @media (prefers-reduced-motion: reduce) { .vb-screen-fade { animation: none; } }
      `}</style>
    </div>
  );
}

// ── Slides ─────────────────────────────────────────────────────────────────────

function SlideView({ slide, now, accent, pbDays }: { slide: ScreenSlide; now: Date; accent: string; pbDays: number }) {
  switch (slide.kind) {
    case "board": {
      const b = slide.board;
      return (
        <>
          <Eyebrow accent={accent} icon="medal">Leaderboard{b.squad ? ` · ${b.squad}` : ""}</Eyebrow>
          <div style={st.title}>{b.title}</div>
          <div style={st.subtitle}>{b.subtitle}</div>
          <div style={{ display: "grid", gridTemplateColumns: `repeat(${b.columns.length}, 1fr)`, gap: 48, marginTop: 36 }}>
            {b.columns.map((c) => (
              <div key={c.label} style={st.panel}>
                <div style={st.panelLabel}>{c.label}</div>
                {c.rows.map((r) => (
                  <div key={`${r.rank}-${r.name}`} style={st.rankRow}>
                    <Medal rank={r.rank} />
                    <span style={st.rankName}>{r.name}</span>
                    <span style={{ ...st.rankValue, color: r.rank === 1 ? "#F2B84B" : "#EEF3F6" }}>{r.value}</span>
                  </div>
                ))}
              </div>
            ))}
          </div>
        </>
      );
    }
    case "pbs":
      return (
        <>
          <Eyebrow accent={accent} badge>Personal bests · {pbDays === 0 ? "today" : `last ${pbDays} days`}{slide.pages > 1 ? ` · ${slide.page}/${slide.pages}` : ""}</Eyebrow>
          <div style={st.title}>{pbDays === 0 ? "Today's PBs" : "New PBs"}</div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 28, marginTop: 40 }}>
            {slide.pbs.map((p, i) => (
              <div key={i} style={st.pbCard}>
                <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
                  <PBBadge size="lg" style={{ fontSize: 20, padding: "6px 10px 5px" }} />
                  <span style={st.pbName}>{p.name}</span>
                  <span style={st.pbWhen}>{daysAgo(p.date, now)}</span>
                </div>
                <div style={st.pbExercise}>{p.exercise}</div>
                <div style={st.pbValue}>{p.value}</div>
              </div>
            ))}
          </div>
        </>
      );
    case "challenge": {
      const rows = slide.challenge.rows;
      const half = Math.ceil(rows.length / 2);
      return (
        <>
          <Eyebrow accent={accent} icon="flag">Current challenge</Eyebrow>
          <div style={st.title}>{slide.challenge.name}</div>
          <div style={{ display: "grid", gridTemplateColumns: rows.length > 4 ? "1fr 1fr" : "1fr", gap: 48, marginTop: 40, maxWidth: rows.length > 4 ? "none" : 900 }}>
            {[rows.slice(0, half), rows.slice(half)].filter((c) => c.length).map((col, ci) => (
              <div key={ci} style={st.panel}>
                {col.map((r) => (
                  <div key={r.rank} style={st.rankRow}>
                    <Medal rank={r.rank} />
                    <span style={st.rankName}>{r.name}</span>
                    <span style={{ ...st.rankValue, color: r.rank === 1 ? "#F2B84B" : "#EEF3F6" }}>{r.value}</span>
                  </div>
                ))}
              </div>
            ))}
          </div>
        </>
      );
    }
    case "competitions":
      return (
        <>
          <Eyebrow accent={accent} icon="calendar">Good luck</Eyebrow>
          <div style={st.title}>Upcoming competitions</div>
          <div style={{ display: "flex", flexDirection: "column", gap: 18, marginTop: 36 }}>
            {slide.competitions.map((c, i) => {
              const d = new Date(c.date + "T12:00:00Z");
              return (
                <div key={i} style={st.compRow}>
                  <div style={{ ...st.dateTile, borderColor: accent }}>
                    <div style={st.dateDay}>{d.getUTCDate()}</div>
                    <div style={st.dateMon}>{d.toLocaleDateString("en-GB", { month: "short", timeZone: "UTC" })}</div>
                  </div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={st.compTitle}><b>{c.name}</b> · {c.title}</div>
                    {c.location && <div style={st.compMeta}><Icon name="map-pin" size={24} style={{ marginRight: 8 }} />{c.location}</div>}
                  </div>
                  <div style={{ ...st.compWhen, color: accent }}>{inDays(c.date, now)}</div>
                </div>
              );
            })}
          </div>
        </>
      );
    case "countdown":
      return <CountdownSlide notice={slide.notice} now={now} accent={accent} />;
    case "notice":
      return <NoticeSlide notice={slide.notice} accent={accent} />;
    case "announcement":
      return (
        <>
          <Eyebrow accent={accent} icon="megaphone">Announcement</Eyebrow>
          <div style={{ ...st.title, fontSize: 104 }}>{slide.announcement.title}</div>
          {slide.announcement.body && <div style={st.body}>{slide.announcement.body}</div>}
        </>
      );
    case "empty":
      return <Centered title="Nothing to show yet" body="Turn on some slides or add a notice in Community → Gym Screen." />;
  }
}

// ── Live Group view ────────────────────────────────────────────────────────────

type LiveSlide =
  | { kind: "progress"; page: number; pages: number }
  | { kind: "pbsToday"; pbs: ScreenPB[]; page: number; pages: number }
  | { kind: "notice"; notice: ScreenNotice };

const DONE_GREEN = "#2E9E5B";

function SessionBoard({ athletes, all, who, group, page, pages, accent }: {
  athletes: ScreenSessionAthlete[]; all: ScreenSessionAthlete[]; who: "live" | "screen"; group: string | null; page: number; pages: number; accent: string;
}) {
  const started = all.filter((a) => a.status !== "not_started").length;
  const finished = all.filter((a) => a.status === "done").length;
  const avg = all.length ? Math.round(all.reduce((n, a) => n + a.pct, 0) / all.length) : 0;
  const { cols, size } = sessionGrid(athletes.length);
  return (
    <>
      <div style={{ display: "flex", alignItems: "flex-end", justifyContent: "space-between", gap: 40 }}>
        <div>
          <Eyebrow accent={accent} icon="live">{group ?? (who === "live" ? "Live Group" : "Training today")}{pages > 1 ? ` · ${page}/${pages}` : ""}</Eyebrow>
          <div style={{ ...st.title, fontSize: 72 }}>This session</div>
        </div>
        {all.length > 0 && (
          <div style={{ display: "flex", gap: 22, paddingBottom: 8 }}>
            <SessionStat label="Started" value={`${started}/${all.length}`} />
            <SessionStat label="Finished" value={`${finished}`} colour={finished ? DONE_GREEN : undefined} />
            <SessionStat label="Squad average" value={`${avg}%`} colour={accent} />
          </div>
        )}
      </div>
      {all.length === 0 ? (
        <Centered
          title="No sessions today yet"
          body={who === "live" ? "Athletes in the Live Group with a session today will show here." : "Athletes with a session today will show here."}
        />
      ) : (
        <div style={{ display: "grid", gridTemplateColumns: `repeat(${cols}, 1fr)`, gap: size === "sm" ? 12 : 20, marginTop: 20, alignContent: "start" }}>
          {athletes.map((a, i) => <SessionCard key={`${a.name}-${i}`} a={a} size={size} accent={accent} />)}
        </div>
      )}
    </>
  );
}

function SessionStat({ label, value, colour }: { label: string; value: string; colour?: string }) {
  return (
    <div style={{ ...st.panel, padding: "14px 26px", gap: 0, alignItems: "flex-end" }}>
      <div style={{ fontFamily: DISPLAY, fontSize: 56, fontWeight: 700, lineHeight: 1, color: colour ?? "#EEF3F6", fontVariantNumeric: "tabular-nums" }}>{value}</div>
      <div style={{ fontSize: 18, fontWeight: 800, letterSpacing: "0.12em", textTransform: "uppercase", color: "#8796A3", marginTop: 6 }}>{label}</div>
    </div>
  );
}

function SessionCard({ a, size, accent }: { a: ScreenSessionAthlete; size: "lg" | "md" | "sm"; accent: string }) {
  const f = size === "lg" ? 1.35 : size === "md" ? 1.1 : 0.85;
  const colour = a.status === "done" ? DONE_GREEN : a.status === "in_progress" ? accent : "#5D6B76";
  const line = a.status === "done"
    ? (a.rpe != null ? `Finished · RPE ${a.rpe}` : "Finished")
    : a.status === "not_started" ? "Not started" : a.current ?? "In progress";
  return (
    <div style={{ background: "#121B22", border: "1px solid #22303A", borderLeft: `6px solid ${colour}`, borderRadius: 18, padding: `${14 * f}px ${20 * f}px`, minWidth: 0 }}>
      <div style={{ display: "flex", alignItems: "baseline", gap: 14 }}>
        <span style={{ flex: 1, minWidth: 0, fontSize: 32 * f, fontWeight: 800, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{a.name}</span>
        <span style={{ fontFamily: DISPLAY, fontSize: 48 * f, fontWeight: 700, lineHeight: 1, color: colour, fontVariantNumeric: "tabular-nums" }}>{a.pct}%</span>
      </div>
      <div style={{ height: 10 * f, background: "#1D2830", borderRadius: 999, marginTop: 10 * f, overflow: "hidden" }}>
        <div style={{ width: `${a.pct}%`, height: "100%", background: colour, borderRadius: 999, transition: "width 0.8s ease" }} />
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 10, marginTop: 10 * f, fontSize: 22 * f, color: a.status === "not_started" ? "#8796A3" : "#C9D3DA" }}>
        {a.status === "done" && <Icon name="check-circle" size={24 * f} style={{ color: DONE_GREEN, flexShrink: 0 }} />}
        <span style={{ flex: 1, minWidth: 0, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{line}</span>
        {a.totalSets > 0 && <span style={{ color: "#8796A3", whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums" }}>{a.doneSets}/{a.totalSets} sets</span>}
      </div>
      {a.exercises.length > 0 && (
        <div style={{ display: "flex", gap: 5, marginTop: 10 * f }}>
          {a.exercises.map((e, i) => (
            <div key={i} title={e.label} style={{ flex: e.total, height: 8 * f, borderRadius: 3, background: "#1D2830", overflow: "hidden" }}>
              <div style={{ width: `${(e.done / e.total) * 100}%`, height: "100%", background: e.done >= e.total ? DONE_GREEN : colour }} />
            </div>
          ))}
        </div>
      )}
      {size !== "sm" && a.sessionName && (
        <div style={{ fontSize: 18 * f, color: "#5D6B76", marginTop: 8 * f, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{a.sessionName}</div>
      )}
    </div>
  );
}

function CountdownSlide({ notice, now, accent }: { notice: ScreenNotice; now: Date; accent: string }) {
  const c = countdownParts(notice.event_at!, now);
  const when = new Date(notice.event_at!);
  return (
    <div style={{ flex: 1, display: "flex", flexDirection: "column", justifyContent: "center", alignItems: "center", textAlign: "center", paddingBottom: 40 }}>
      <Eyebrow accent={accent} icon="clock" center>Countdown</Eyebrow>
      <div style={{ ...st.title, fontSize: 120, textAlign: "center" }}>{notice.title}</div>
      {c.done ? (
        <div style={{ ...st.title, color: accent, fontSize: 150, marginTop: 30 }}>It&apos;s here - good luck!</div>
      ) : (
        <div style={{ display: "flex", gap: 34, marginTop: 44 }}>
          {([["days", c.days], ["hours", c.hours], ["mins", c.minutes], ["secs", c.seconds]] as const).map(([label, v]) => (
            <div key={label} style={{ ...st.countTile, borderColor: label === "days" ? accent : "#2A3640" }}>
              <div style={{ ...st.countNum, color: label === "days" ? accent : "#EEF3F6" }}>{String(v).padStart(label === "days" ? 1 : 2, "0")}</div>
              <div style={st.countLabel}>{label}</div>
            </div>
          ))}
        </div>
      )}
      <div style={{ ...st.subtitle, marginTop: 34 }}>
        {when.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric" })}
        {notice.body ? ` · ${notice.body}` : ""}
      </div>
    </div>
  );
}

function NoticeSlide({ notice, accent }: { notice: ScreenNotice; accent: string }) {
  const icon = (NOTICE_ICONS as string[]).includes(notice.icon ?? "") ? (notice.icon as IconName) : "megaphone";
  return (
    <div style={{ flex: 1, display: "flex", alignItems: "center", gap: 80, paddingBottom: 40 }}>
      <div style={{ ...st.noticeIcon, background: `${accent}1F`, color: accent }}>
        <Icon name={icon} size={190} strokeWidth={1.4} />
      </div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ ...st.title, fontSize: 116 }}>{notice.title}</div>
        {notice.body && <div style={st.body}>{notice.body}</div>}
      </div>
    </div>
  );
}

function Eyebrow({ children, accent, icon, badge, center }: { children: React.ReactNode; accent: string; icon?: IconName; badge?: boolean; center?: boolean }) {
  return (
    <div style={{ ...st.eyebrow, color: accent, justifyContent: center ? "center" : "flex-start" }}>
      {badge ? <PBBadge size="lg" style={{ fontSize: 18, padding: "5px 9px 4px" }} /> : icon ? <Icon name={icon} size={34} strokeWidth={2} /> : null}
      <span>{children}</span>
    </div>
  );
}

function Medal({ rank }: { rank: number }) {
  const bg = rank === 1 ? "#F2B84B" : rank === 2 ? "#C3CBD3" : rank === 3 ? "#CD8B54" : "transparent";
  return (
    <span style={{ ...st.medal, background: bg, color: rank <= 3 ? "#16100A" : "#8796A3", border: rank <= 3 ? "none" : "2px solid #2A3640" }}>{rank}</span>
  );
}

function Centered({ title, body }: { title: string; body: string }) {
  return (
    <div style={{ position: "absolute", inset: 0, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", textAlign: "center", gap: 20, padding: "0 140px" }}>
      <div style={{ ...st.title, fontSize: 84 }}>{title}</div>
      {body && <div style={{ ...st.subtitle, maxWidth: 1200 }}>{body}</div>}
    </div>
  );
}

function daysAgo(date: string, now: Date): string {
  const d = Math.round((Date.parse(now.toISOString().slice(0, 10)) - Date.parse(date)) / 864e5);
  return d <= 0 ? "Today" : d === 1 ? "Yesterday" : `${d} days ago`;
}

function inDays(date: string, now: Date): string {
  const d = Math.round((Date.parse(date) - Date.parse(now.toISOString().slice(0, 10))) / 864e5);
  return d <= 0 ? "Today" : d === 1 ? "Tomorrow" : `in ${d} days`;
}

const DISPLAY = "'Barlow Condensed', 'Arial Narrow', sans-serif";

const st: Record<string, React.CSSProperties> = {
  header: { height: 150, padding: "0 90px", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 40 },
  clubName: { fontFamily: DISPLAY, fontSize: 48, fontWeight: 700, letterSpacing: "0.04em", textTransform: "uppercase", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" },
  clock: { fontFamily: DISPLAY, fontSize: 72, fontWeight: 700, lineHeight: 1, fontVariantNumeric: "tabular-nums" },
  date: { fontSize: 24, color: "#8796A3", marginTop: 6 },
  eyebrow: { display: "flex", alignItems: "center", gap: 14, fontSize: 28, fontWeight: 800, letterSpacing: "0.16em", textTransform: "uppercase" },
  title: { fontFamily: DISPLAY, fontSize: 96, fontWeight: 700, lineHeight: 1.02, marginTop: 14, textWrap: "balance" } as React.CSSProperties,
  subtitle: { fontSize: 32, color: "#8796A3", marginTop: 10 },
  body: { fontSize: 44, lineHeight: 1.4, color: "#C9D3DA", marginTop: 30, maxWidth: 1300 },
  panel: { background: "#121B22", border: "1px solid #22303A", borderRadius: 24, padding: "26px 34px", display: "flex", flexDirection: "column", gap: 6 },
  panelLabel: { fontSize: 24, fontWeight: 800, letterSpacing: "0.12em", textTransform: "uppercase", color: "#8796A3", marginBottom: 8 },
  rankRow: { display: "flex", alignItems: "center", gap: 24, padding: "14px 0", borderTop: "1px solid #1D2830" },
  medal: { width: 56, height: 56, borderRadius: 999, display: "inline-flex", alignItems: "center", justifyContent: "center", fontWeight: 800, fontSize: 26, flexShrink: 0 },
  rankName: { flex: 1, fontSize: 42, fontWeight: 700, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" },
  rankValue: { fontFamily: DISPLAY, fontSize: 52, fontWeight: 700, fontVariantNumeric: "tabular-nums" },
  pbCard: { background: "#121B22", border: "1px solid #22303A", borderTop: "4px solid #F2B84B", borderRadius: 22, padding: "24px 28px" },
  pbName: { fontSize: 34, fontWeight: 800, flex: 1, minWidth: 0, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" },
  pbWhen: { fontSize: 22, color: "#8796A3", whiteSpace: "nowrap" },
  pbExercise: { fontSize: 28, color: "#C9D3DA", marginTop: 14, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" },
  pbValue: { fontFamily: DISPLAY, fontSize: 56, fontWeight: 700, marginTop: 4, fontVariantNumeric: "tabular-nums" },
  compRow: { display: "flex", alignItems: "center", gap: 34, background: "#121B22", border: "1px solid #22303A", borderRadius: 22, padding: "18px 30px" },
  dateTile: { width: 110, borderRadius: 16, border: "3px solid", textAlign: "center", padding: "8px 0", flexShrink: 0 },
  dateDay: { fontFamily: DISPLAY, fontSize: 52, fontWeight: 700, lineHeight: 1 },
  dateMon: { fontSize: 22, fontWeight: 800, textTransform: "uppercase", letterSpacing: "0.1em", color: "#8796A3" },
  compTitle: { fontSize: 38, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" },
  compMeta: { fontSize: 26, color: "#8796A3", marginTop: 6, display: "flex", alignItems: "center" },
  compWhen: { fontFamily: DISPLAY, fontSize: 44, fontWeight: 700, whiteSpace: "nowrap" },
  countTile: { width: 250, borderRadius: 28, border: "3px solid", background: "#121B22", padding: "26px 0 20px" },
  countNum: { fontFamily: DISPLAY, fontSize: 150, fontWeight: 700, lineHeight: 1, fontVariantNumeric: "tabular-nums" },
  countLabel: { fontSize: 26, fontWeight: 800, letterSpacing: "0.16em", textTransform: "uppercase", color: "#8796A3", marginTop: 6 },
  noticeIcon: { width: 380, height: 380, borderRadius: 999, display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 },
  footer: { height: 80, padding: "0 90px", display: "flex", alignItems: "center", justifyContent: "space-between" },
  dots: { display: "flex", gap: 10, alignItems: "center" },
  dot: { width: 14, height: 14, borderRadius: 999 },
  credit: { fontSize: 20, color: "#5D6B76", letterSpacing: "0.08em" },
  progressTrack: { position: "absolute", left: 0, right: 0, bottom: 0, height: 6, background: "#141E25" },
  progressBar: { height: "100%" },
  hint: { position: "absolute", left: "50%", bottom: 110, transform: "translateX(-50%)", background: "#000000B3", color: "#EEF3F6", fontSize: 26, padding: "14px 28px", borderRadius: 999, pointerEvents: "none" },
};
