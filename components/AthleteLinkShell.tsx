"use client";

import { useState, useMemo, useEffect, useCallback, useRef } from "react";
import type { ResolvedBranding } from "@/types/branding";
import { DEFAULT_BRANDING } from "@/types/branding";
import { useRouter } from "next/navigation";
import type { Athlete, Session, SessionType } from "@/types";
import WeeklyReflectionModal, { currentWeekStart, weekStartLabel } from "@/components/WeeklyReflectionModal";
import LogSportModal from "@/components/sport/LogSportModal";
import Avatar from "@/components/Avatar";
import Icon from "@/components/ui/Icon";
import WorkoutPreview from "@/components/WorkoutPreview";
import { reflectionWindow, opensLabel } from "@/lib/reflection-window";
import { recoverySessionCardLine } from "@/lib/recovery-constants";
import { rtpMeta } from "@/lib/rtp";
import { isPushSupported, currentPushSubscription, subscribeToPush } from "@/lib/push/subscribe-client";

const TYPE_META: Record<SessionType, { label: string; color: string; short: string }> = {
  strength: { label: "Strength", color: "#3B8BEB", short: "Str" },
  hyrox:    { label: "Hybrid",   color: "#B388FF", short: "Hyb" },
  cardio:   { label: "Cardio",   color: "#4DC3FF", short: "Car" },
  power_speed: { label: "Power/Speed", color: "#A855F7", short: "P/S" },
  recovery: { label: "Recovery", color: "#2DD4BF", short: "Rec" },
  sport: { label: "Sport / Other", color: "#F59E0B", short: "Sport" },
};

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

function dateToISO(d: Date): string {
  return d.getFullYear() + "-" +
    String(d.getMonth() + 1).padStart(2, "0") + "-" +
    String(d.getDate()).padStart(2, "0");
}

function getMonthWeeks(year: number, month: number): Date[][] {
  const firstOfMonth = new Date(year, month, 1);
  const dow = firstOfMonth.getDay(); // 0=Sun
  const monday = new Date(firstOfMonth);
  monday.setDate(1 - (dow === 0 ? 6 : dow - 1));
  const lastOfMonth = new Date(year, month + 1, 0);
  const weeks: Date[][] = [];
  const cur = new Date(monday);
  while (cur <= lastOfMonth) {
    const week: Date[] = [];
    for (let i = 0; i < 7; i++) {
      week.push(new Date(cur));
      cur.setDate(cur.getDate() + 1);
    }
    weeks.push(week);
  }
  return weeks;
}

export default function AthleteLinkShell({
  athlete, sessions: initialSessions, token, branding = DEFAULT_BRANDING, hyroxEnabled = true, reflectionEnabled = true, challengesEnabled = true, loadMonitoringEnabled = false,
}: {
  athlete: Athlete;
  sessions: Session[];
  token: string;
  branding?: ResolvedBranding;
  hyroxEnabled?: boolean;
  reflectionEnabled?: boolean;
  challengesEnabled?: boolean;
  loadMonitoringEnabled?: boolean;
}) {
  const router = useRouter();

  // Sessions start from the server-rendered prop (fast initial render) but
  // are immediately owned in state so client-side refetches can update them.
  const [sessions, setSessions] = useState<Session[]>(initialSessions);

  const [avatarUrl, setAvatarUrl] = useState<string | null>(athlete.avatar_url ?? null);
  const [avatarUploading, setAvatarUploading] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const avatarFileRef = useRef<HTMLInputElement>(null);

  const handleAvatarUpload = async (file: File) => {
    setAvatarUploading(true);
    try {
      const formData = new FormData();
      formData.append("token", token);
      formData.append("file", file);
      const res = await fetch("/api/athlete-link/avatar", { method: "POST", body: formData });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Upload failed");
      setAvatarUrl(data.avatar_url);
    } catch (e) {
      alert(e instanceof Error ? e.message : "Could not upload photo");
    } finally {
      setAvatarUploading(false);
    }
  };

  const fetchSessions = useCallback(async () => {
    try {
      const res = await fetch(`/api/athlete-link/sessions?token=${token}`, { cache: "no-store" });
      if (!res.ok) return;
      const data = await res.json();
      if (data.sessions) setSessions(data.sessions);
    } catch { /* silent - stale data is better than a crash */ }
  }, [token]);

  // Refresh on mount (catches changes made while the app was closed/backgrounded)
  // and whenever the tab becomes visible again.
  useEffect(() => {
    fetchSessions();
    const handleVisibility = () => {
      if (document.visibilityState === "visible") fetchSessions();
    };
    document.addEventListener("visibilitychange", handleVisibility);
    return () => document.removeEventListener("visibilitychange", handleVisibility);
  }, [fetchSessions]);

  // Goal milestones (🎯) shown on the calendar — target dates of goals a
  // coach or the athlete flagged with "show on calendar".
  const [milestones, setMilestones] = useState<{ id: string; label: string; goal_type: string; date: string }[]>([]);
  useEffect(() => {
    fetch(`/api/athlete-link/goal-milestones?token=${token}`, { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => { if (Array.isArray(d?.milestones)) setMilestones(d.milestones); })
      .catch(() => {});
  }, [token]);
  const milestonesByDate = useMemo(() => {
    const m = new Map<string, { id: string; label: string }[]>();
    for (const ms of milestones) {
      const list = m.get(ms.date) ?? [];
      list.push({ id: ms.id, label: ms.label });
      m.set(ms.date, list);
    }
    return m;
  }, [milestones]);

  // Push can't be turned on "by default" - the browser always requires
  // an explicit tap on its own permission prompt, and silently calling
  // requestPermission() on page load (no click) risks some browsers'
  // spam-prevention heuristics auto-denying it before the athlete even
  // sees it. This is the closest safe equivalent: a prominent one-time
  // banner on first visit rather than requiring them to find the
  // toggle buried in Settings. Dismissing (or enabling) marks it seen
  // per-athlete so it never nags again.
  const [showPushPrompt, setShowPushPrompt] = useState(false);
  const [pushPromptBusy, setPushPromptBusy] = useState(false);
  const pushPromptKey = `athletiq_push_prompted_${athlete.id}`;

  useEffect(() => {
    if (!isPushSupported() || typeof Notification === "undefined") return;
    if (localStorage.getItem(pushPromptKey)) return;
    if (Notification.permission === "denied") {
      localStorage.setItem(pushPromptKey, "1"); // already declined at browser level - don't nag
      return;
    }
    currentPushSubscription().then((sub) => {
      if (sub) {
        localStorage.setItem(pushPromptKey, "1");
        return;
      }
      setShowPushPrompt(true);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const dismissPushPrompt = () => {
    localStorage.setItem(pushPromptKey, "1");
    setShowPushPrompt(false);
  };

  const handleEnablePush = async () => {
    setPushPromptBusy(true);
    await subscribeToPush(async (sub) => {
      const res = await fetch("/api/athlete-link/push-subscribe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...sub, token }),
      });
      if (!res.ok) throw new Error("Could not save subscription");
    });
    localStorage.setItem(pushPromptKey, "1");
    setShowPushPrompt(false);
    setPushPromptBusy(false);
  };

  const todayStr = new Date().toISOString().slice(0, 10);

  const [calView, setCalView] = useState<"month" | "week">("week");
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [reflectionOpen, setReflectionOpen] = useState(false);
  const [logSportOpen, setLogSportOpen] = useState(false);
  const [weekStart, setWeekStart] = useState<string>(() => {
    const d = new Date();
    const dow = d.getDay();
    const mon = new Date(d);
    mon.setDate(d.getDate() - (dow === 0 ? 6 : dow - 1));
    return mon.toISOString().slice(0, 10);
  });

  // ?week=YYYY-MM-DD opens the week containing that date (e.g. "View
  // calendar" after starting a programme). Read after mount, not in the
  // initial state, so the server and browser render the same first.
  useEffect(() => {
    const w = new URLSearchParams(window.location.search).get("week");
    if (!w || !/^\d{4}-\d{2}-\d{2}$/.test(w)) return;
    const d = new Date(w + "T12:00:00Z");
    const dow = d.getUTCDay();
    d.setUTCDate(d.getUTCDate() - (dow === 0 ? 6 : dow - 1));
    setWeekStart(d.toISOString().slice(0, 10));
    setCalView("week");
  }, []);

  const [calendarMonth, setCalendarMonth] = useState<{ year: number; month: number }>(() => {
    // Start on the month with the next upcoming session, or current month
    const upcoming = sessions.filter((s) => s.date >= todayStr).sort((a, b) => a.date < b.date ? -1 : 1);
    const anchor = upcoming[0]?.date ?? todayStr;
    const d = new Date(anchor + "T12:00:00Z");
    return { year: d.getFullYear(), month: d.getMonth() };
  });

  // Library sessions (started informally from the Session Library tab)
  // are excluded from the calendar so they don't read as an extra,
  // unscheduled session on whatever day the athlete happened to log
  // one - they're browsable via their own tab instead.
  const scheduledSessions = useMemo(
    () => sessions.filter((s) => s.session_source !== "library"),
    [sessions]
  );

  const sessionsByDate = useMemo(() => {
    const map = new Map<string, Session[]>();
    for (const s of scheduledSessions) {
      const list = map.get(s.date) ?? [];
      map.set(s.date, [...list, s]);
    }
    // Match the coach app's ordering for multiple sessions on the same
    // day (set by the coach dragging to reorder) - previously this
    // fell back to whatever order the DB happened to return.
    for (const [date, list] of map) {
      map.set(date, [...list].sort((a, b) => a.sort_order - b.sort_order));
    }
    return map;
  }, [scheduledSessions]);

  const calendarWeeks = useMemo(() =>
    getMonthWeeks(calendarMonth.year, calendarMonth.month),
    [calendarMonth]
  );

  const calendarTitle = new Date(calendarMonth.year, calendarMonth.month, 1)
    .toLocaleDateString("en-GB", { month: "long", year: "numeric" });

  const weekDates: string[] = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(weekStart + "T12:00:00Z");
    d.setDate(d.getDate() + i);
    return d.toISOString().slice(0, 10);
  });

  const weekTitle = ((): string => {
    const s = new Date(weekStart + "T12:00:00Z");
    const e = new Date(weekStart + "T12:00:00Z");
    e.setDate(e.getDate() + 6);
    const fmt = (d: Date) => d.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
    return fmt(s) + " – " + fmt(e);
  })();

  const prevWeek = () => {
    const d = new Date(weekStart + "T12:00:00Z");
    d.setDate(d.getDate() - 7);
    setWeekStart(d.toISOString().slice(0, 10));
  };
  const nextWeek = () => {
    const d = new Date(weekStart + "T12:00:00Z");
    d.setDate(d.getDate() + 7);
    setWeekStart(d.toISOString().slice(0, 10));
  };

  // Weekly reflection - anchored to the week being viewed (week view) or
  // the current week (month view). Shown for the current week and any past
  // week, hidden for future weeks. The in-progress week opens on the day of
  // its last programmed session (lib/reflection-window.ts - same rule the
  // API enforces); once a week is over it can always be back-filled.
  const thisWeekMonday = currentWeekStart();
  const reflectionWeek = calView === "week" ? weekStart : thisWeekMonday;
  const reflectionIsFuture = reflectionWeek > thisWeekMonday;
  const reflectionIsCurrent = reflectionWeek === thisWeekMonday;
  const todayLocal = (() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  })();
  const reflectionWin = reflectionWindow(sessions, thisWeekMonday, todayLocal);
  const reflectionReadOnly = reflectionIsCurrent && !reflectionWin.open;
  const reflectionOpensDay = opensLabel(reflectionWin.opensOn);
  const showReflection = reflectionEnabled && !reflectionIsFuture;

  const prevMonth = () => setCalendarMonth(({ year, month }) =>
    month === 0 ? { year: year - 1, month: 11 } : { year, month: month - 1 }
  );
  const nextMonth = () => setCalendarMonth(({ year, month }) =>
    month === 11 ? { year: year + 1, month: 0 } : { year, month: month + 1 }
  );

  // Count sessions in current month for the header
  const monthStr = `${calendarMonth.year}-${String(calendarMonth.month + 1).padStart(2, "0")}`;
  const monthSessionCount = scheduledSessions.filter((s) => s.date.startsWith(monthStr)).length;

  return (
    <div style={st.page}>
      {showPushPrompt && (
        <div style={st.pushBanner}>
          <div>
            <div style={st.pushBannerTitle}>Turn on notifications?</div>
            <div style={st.pushBannerDesc}>Get reminded when you have a session, or if you forget to log one.</div>
          </div>
          <div style={{ display: "flex", gap: 8, flexShrink: 0 }}>
            <button style={st.pushBannerDismiss} onClick={dismissPushPrompt}>Not now</button>
            <button style={st.pushBannerEnable} onClick={handleEnablePush} disabled={pushPromptBusy}>
              {pushPromptBusy ? "…" : "Enable"}
            </button>
          </div>
        </div>
      )}
      {/* Header */}
      <div style={st.header}>
        <div style={st.headerRow}>
          <div style={{ position: "relative" }}>
            <Avatar name={athlete.name} avatarUrl={avatarUrl} size={48} />
            <input
              ref={avatarFileRef}
              type="file"
              accept="image/*"
              style={{ display: "none" }}
              onChange={(e) => { const f = e.target.files?.[0]; if (f) handleAvatarUpload(f); e.target.value = ""; }}
            />
            <button
              style={st.avatarEditBtn}
              onClick={() => avatarFileRef.current?.click()}
              disabled={avatarUploading}
              title={avatarUrl ? "Change photo" : "Upload photo"}
            >
              {avatarUploading ? "…" : "✎"}
            </button>
          </div>
          <div style={{ flex: 1 }}>
            {/* Organisations with custom branding show their logo (same as the coach app); others the name. */}
            {branding?.logoUrl ? (
              <img src={branding.logoUrl} alt={branding.displayName} style={st.brandLogo} />
            ) : (
              <div style={st.brand}>{branding?.displayName ?? "VIS BUILD"}</div>
            )}
            <div style={st.athleteName}>{athlete.name}</div>
          </div>
          <div style={{ position: "relative" }}>
            <button style={st.menuBtn} onClick={() => setMenuOpen((o) => !o)} aria-haspopup="menu" aria-expanded={menuOpen}>
              <Icon name="menu" size={18} />
              <span>Menu</span>
            </button>
            {menuOpen && (
              <>
                <div style={st.menuBackdrop} onClick={() => setMenuOpen(false)} />
                <nav style={st.menuPanel} role="menu">
                  {[
                    { href: "programmes", label: "My Programmes" },
                    { href: "reports", label: "Reports" },
                    { href: "goals", label: "Goals" },
                    { href: "community", label: "Community" },
                    ...(challengesEnabled ? [{ href: "challenges", label: "Challenges" }] : []),
                    { href: "documents", label: "Documents" },
                    { href: "library", label: "Session Library" },
                    { href: "help", label: "Help" },
                  ].map((item) => (
                    <button key={item.href} role="menuitem" style={st.menuItem} onClick={() => { setMenuOpen(false); router.push(`/a/${token}/${item.href}`); }}>
                      {item.label}
                    </button>
                  ))}
                  <div style={st.menuDivider} />
                  <button role="menuitem" style={st.menuItem} onClick={() => { setMenuOpen(false); router.push(`/a/${token}/settings`); }}>
                    <Icon name="settings" size={15} style={{ marginRight: 8, color: "var(--mute)" }} />
                    Settings
                  </button>
                </nav>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Availability / return-to-play banner (0091) */}
      {loadMonitoringEnabled && athlete.rtp_status && athlete.rtp_status !== "available" && (() => {
        const m = rtpMeta(athlete.rtp_status);
        return (
          <div style={{ ...st.rtpBanner, borderColor: `${m.color}66`, background: `${m.color}14` }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" as const }}>
              <span style={{ ...st.rtpBadge, background: m.color }}>{m.label}</span>
              {athlete.rtp_since && <span style={st.rtpSince}>since {athlete.rtp_since}</span>}
            </div>
            {athlete.rtp_athlete_note && <div style={st.rtpNote}>{athlete.rtp_athlete_note}</div>}
          </div>
        );
      })()}

      {/* Calendar */}
      <div style={st.calWrap}>
        <div style={st.calHeader}>
          <button style={st.navBtn} onClick={calView === "month" ? prevMonth : prevWeek}>‹</button>
          <div style={st.calTitleGroup}>
            <span style={st.calTitle}>{calView === "month" ? calendarTitle : weekTitle}</span>
            {calView === "month" && monthSessionCount > 0 && (
              <span style={st.calCount}>{monthSessionCount} session{monthSessionCount !== 1 ? "s" : ""}</span>
            )}
          </div>
          <button style={st.navBtn} onClick={calView === "month" ? nextMonth : nextWeek}>›</button>
        </div>
        <div style={{ display: "flex", gap: 6, padding: "4px 0 8px" }}>
          {(["week", "month"] as const).map(v => (
            <button key={v} onClick={() => setCalView(v)}
              style={{ flex: 1, background: calView === v ? "var(--accent-dim)" : "var(--ink)", border: calView === v ? "1px solid var(--accent)" : "1px solid var(--line)", color: calView === v ? "var(--accent)" : "var(--mute)", borderRadius: 8, padding: "7px 0", fontSize: 12, fontWeight: 700, cursor: "pointer" }}>
              {v === "month" ? "Month" : "Week"}
            </button>
          ))}
        </div>

        {calView === "week" ? (
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {weekDates.map((iso, di) => {
              const daySess = (sessionsByDate.get(iso) ?? []);
              const dayDate = new Date(iso + "T12:00:00Z");
              const isToday = iso === todayStr;
              const dayLabel = ["Mon","Tue","Wed","Thu","Fri","Sat","Sun"][di];
              return (
                <div key={iso} style={{ background: "var(--panel)", border: isToday ? "1px solid var(--accent)44" : "1px solid var(--line)", borderRadius: 10, overflow: "hidden" }}>
                  <div style={{ padding: "8px 12px", background: "var(--ink)", display: "flex", alignItems: "center", gap: 8, borderBottom: "1px solid var(--line)" }}>
                    <span style={{ fontSize: 11, fontWeight: 700, color: isToday ? "var(--accent)" : "var(--mute)", textTransform: "uppercase" as const }}>{dayLabel}</span>
                    <span style={{ fontSize: 13, color: isToday ? "var(--accent)" : "var(--mute)", fontWeight: isToday ? 700 : 400 }}>
                      {dayDate.getDate()} {dayDate.toLocaleDateString("en-GB", { month: "short" })}
                    </span>
                  </div>
                  <div style={{ padding: 8, display: "flex", flexDirection: "column" as const, gap: 6 }}>
                    {(milestonesByDate.get(iso) ?? []).map((ms) => (
                      <button key={ms.id} style={st.milestoneRow} onClick={() => router.push(`/a/${token}/goals`)}>
                        <Icon name="target" size={14} style={{ color: "var(--accent)" }} />
                        <span style={{ flex: 1, textAlign: "left" as const, fontSize: 12, fontWeight: 700, color: "var(--accent)" }}>{ms.label}</span>
                        <span style={{ fontSize: 10, color: "var(--mute)", fontWeight: 700 }}>MILESTONE</span>
                      </button>
                    ))}
                    {daySess.length === 0 && (milestonesByDate.get(iso) ?? []).length === 0 && <div style={{ fontSize: 12, color: "var(--line)", padding: "4px 0" }}>Rest</div>}
                    {daySess.map(session => {
                      const meta = TYPE_META[session.type] ?? TYPE_META.strength;
                      const previewOpen = previewId === session.id;
                      const openSession = () => router.push("/a/" + token + "/sessions/" + session.id);
                      return (
                        <div key={session.id} style={{ background: meta.color + "18", border: "1px solid " + meta.color + "44", borderLeft: "3px solid " + meta.color, borderRadius: 8, overflow: "hidden" }}>
                        <button
                          style={{ background: "transparent", border: "none", padding: "10px 12px", cursor: "pointer", textAlign: "left" as const, width: "100%", display: "flex", alignItems: "flex-start", gap: 8 }}
                          onClick={openSession}>
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <div style={{ fontSize: 10, fontWeight: 700, color: meta.color, textTransform: "uppercase" as const, marginBottom: 2 }}>{meta.label}</div>
                            <div style={{ fontSize: 14, fontWeight: 700, color: "var(--text)" }}>{session.name}</div>
                            {session.type === "recovery" ? (
                              <div style={{ fontSize: 11, color: "var(--mute)", marginTop: 2 }}>{recoverySessionCardLine(session)}</div>
                            ) : session.exercises && session.exercises.length > 0 && (
                              <div style={{ fontSize: 11, color: "var(--mute)", marginTop: 2 }}>{session.exercises.length} exercise{session.exercises.length !== 1 ? "s" : ""}</div>
                            )}
                          </div>
                          {/* Optional two-a-day designation (0108) - only
                              shows when the coach has actually specified
                              one; day-only scheduling (the default) shows
                              nothing here. */}
                          {(session as any).time_of_day && (
                            <span style={{ fontSize: 10, fontWeight: 800, color: meta.color, background: meta.color + "22", border: "1px solid " + meta.color + "55", borderRadius: 6, padding: "2px 6px", flexShrink: 0 }}>
                              {(session as any).time_of_day.toUpperCase()}
                            </span>
                          )}
                        </button>
                        {session.type !== "recovery" && (
                          <button
                            style={{ ...st.previewToggle, color: meta.color }}
                            aria-expanded={previewOpen}
                            onClick={() => setPreviewId(previewOpen ? null : session.id)}
                          >
                            {previewOpen ? "Hide workout" : "View workout"}
                            <Icon name="chevron-down" size={14} style={{ transform: previewOpen ? "rotate(180deg)" : "none", transition: "transform .15s" }} />
                          </button>
                        )}
                        {previewOpen && <WorkoutPreview session={session} color={meta.color} onOpen={openSession} />}
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
        <div style={st.grid}>
          {DAYS.map((d) => (
            <div key={d} style={st.dayHeader}>{d}</div>
          ))}

          {/* Date cells */}
          {calendarWeeks.map((week) =>
            week.map((day) => {
              const iso = dateToISO(day);
              const isCurrentMonth = day.getMonth() === calendarMonth.month;
              const isToday = iso === todayStr;
              const isPast = iso < todayStr;
              const daySessions = sessionsByDate.get(iso) ?? [];

              return (
                <div
                  key={iso}
                  style={{
                    ...st.cell,
                    opacity: isCurrentMonth ? 1 : 0.25,
                    borderColor: isToday ? "var(--accent)" : "var(--line)",
                    background: isToday ? "var(--accent-dim)" : "var(--panel)",
                  }}
                >
                  <div style={{
                    ...st.dayNum,
                    color: isToday ? "var(--accent)" : "var(--mute)",
                    fontWeight: isToday ? 700 : 400,
                  }}>
                    {day.getDate()}
                  </div>

                  {(milestonesByDate.get(iso) ?? []).map((ms) => (
                    <button
                      key={ms.id}
                      title={`Goal: ${ms.label}`}
                      style={{ ...st.chip, background: "var(--accent)28", borderColor: "var(--accent)88", color: "var(--accent)" }}
                      onClick={() => router.push(`/a/${token}/goals`)}
                    >
                      <Icon name="target" size={12} />
                    </button>
                  ))}

                  {daySessions.map((session) => {
                    const meta = TYPE_META[session.type];
                    return (
                      <button
                        key={session.id}
                        style={{
                          ...st.chip,
                          background: meta.color + (isPast ? "18" : "28"),
                          borderColor: meta.color + (isPast ? "44" : "88"),
                          color: meta.color,
                          opacity: isPast ? 0.7 : 1,
                        }}
                        onClick={() => router.push(`/a/${token}/sessions/${session.id}`)}
                      >
                        {meta.short}
                      </button>
                    );
                  })}
                </div>
              );
            })
          )}
        </div>
        )} {/* end week/month */}

        {/* Weekly reflection - for the viewed week. Past weeks stay open to
            back-fill; the in-progress week is read-only until Saturday. */}
        {showReflection && (
          <button style={st.reflectionPrompt} onClick={() => setReflectionOpen(true)}>
            <Icon name="note" size={18} style={{ color: "var(--accent)" }} />
            <div style={{ flex: 1, textAlign: "left" as const }}>
              <div style={{ fontWeight: 700, color: "var(--text)", fontSize: 13 }}>Weekly Reflection</div>
              <div style={{ fontSize: 11, color: "var(--mute)" }}>{weekStartLabel(reflectionWeek)}</div>
            </div>
            <span style={{ color: reflectionReadOnly ? "var(--mute)" : "var(--accent)", fontSize: 12, fontWeight: 700 }}>
              {reflectionReadOnly ? `Opens ${reflectionOpensDay.slice(0, 3)}` : "Complete →"}
            </span>
          </button>
        )}

        {loadMonitoringEnabled && (
          <button style={st.reflectionPrompt} onClick={() => setLogSportOpen(true)}>
            <Icon name="history" size={18} style={{ color: "var(--accent)" }} />
            <div style={{ flex: 1, textAlign: "left" as const }}>
              <div style={{ fontWeight: 700, color: "var(--text)", fontSize: 13 }}>Log a sport / other session</div>
              <div style={{ fontSize: 11, color: "var(--mute)" }}>Club training, a match, a swim, a ride…</div>
            </div>
            <span style={{ color: "var(--accent)", fontSize: 12, fontWeight: 700 }}>Add →</span>
          </button>
        )}

        {/* Legend */}
        <div style={st.legend}>
          {Object.entries(TYPE_META).filter(([type]) => type !== "hyrox" || hyroxEnabled).map(([type, meta]) => (
            <div key={type} style={st.legendItem}>
              <span style={{ ...st.legendDot, background: meta.color }} />
              <span style={st.legendLabel}>{meta.label}</span>
            </div>
          ))}
        </div>
      </div>

      {/* Upcoming sessions list below calendar */}
      <div style={st.upcomingSection}>
        <div style={st.upcomingTitle}>Upcoming sessions</div>
        {scheduledSessions
          .filter((s) => s.date >= todayStr)
          .sort((a, b) => a.date < b.date ? -1 : 1)
          .slice(0, 5)
          .map((session) => {
            const meta = TYPE_META[session.type];
            const total = (session.exercises ?? []).reduce((n, e) => n + (e.log ?? []).length, 0);
            const done = (session.exercises ?? []).reduce(
              (n, e) => n + (e.log ?? []).filter((s) => s.done).length, 0
            );
            return (
              <button
                key={session.id}
                style={st.row}
                onClick={() => router.push(`/a/${token}/sessions/${session.id}`)}
              >
                <span style={{ ...st.typeDot, background: meta.color }} />
                <div style={{ flex: 1, minWidth: 0, textAlign: "left" as const }}>
                  <div style={st.rowName}>{session.name}</div>
                  <div style={st.rowMeta}>
                    {session.date} · {meta.label}
                    {total > 0 ? ` · ${done}/${total} sets` : ""}
                  </div>
                </div>
              </button>
            );
          })}
        {scheduledSessions.filter((s) => s.date >= todayStr).length === 0 && (
          <div style={st.empty}>No upcoming sessions scheduled.</div>
        )}
        {scheduledSessions.filter((s) => s.date >= todayStr).length > 5 && (
          <div style={st.moreNote}>
            +{scheduledSessions.filter((s) => s.date >= todayStr).length - 5} more - navigate the calendar above to see all sessions
          </div>
        )}
      </div>

      {reflectionOpen && showReflection && (
        <WeeklyReflectionModal
          token={token}
          weekStart={reflectionWeek}
          weekLabel={weekStartLabel(reflectionWeek)}
          readOnly={reflectionReadOnly}
          opensDay={reflectionOpensDay}
          onClose={() => setReflectionOpen(false)}
        />
      )}

      {logSportOpen && (
        <LogSportModal
          token={token}
          onClose={() => setLogSportOpen(false)}
          onLogged={fetchSessions}
        />
      )}
    </div>
  );
}

const st: Record<string, React.CSSProperties> = {
  previewToggle: { width: "100%", background: "transparent", border: "none", borderTop: "1px solid var(--line)", padding: "7px 12px", display: "flex", alignItems: "center", justifyContent: "space-between", fontSize: 12, fontWeight: 700, cursor: "pointer" },
  page: { minHeight: "100vh", maxWidth: 480, margin: "0 auto", padding: "0 0 40px" },
  pushBanner: {
    display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12,
    background: "var(--accent-dim)", borderBottom: "1px solid var(--accent)44", padding: "12px 16px",
  },
  pushBannerTitle: { fontSize: 13, fontWeight: 700, color: "var(--text)" },
  pushBannerDesc: { fontSize: 11, color: "var(--mute)", marginTop: 2, maxWidth: 260 },
  pushBannerDismiss: { background: "transparent", border: "none", color: "var(--mute)", fontSize: 12, fontWeight: 600, cursor: "pointer", padding: "8px 6px" },
  pushBannerEnable: { background: "var(--accent)", color: "#0a1420", border: "none", borderRadius: 8, padding: "8px 14px", fontSize: 12, fontWeight: 700, cursor: "pointer" },
  rtpBanner: { margin: "12px 16px 0", border: "1px solid", borderRadius: 10, padding: "10px 12px" },
  rtpBadge: { fontSize: 11, fontWeight: 700, color: "#0a1420", borderRadius: 5, padding: "2px 8px", textTransform: "uppercase" as const, letterSpacing: "0.03em" },
  rtpSince: { fontSize: 11, color: "var(--mute)" },
  rtpNote: { fontSize: 13, color: "var(--text)", lineHeight: 1.5, marginTop: 6, whiteSpace: "pre-wrap" as const },
  header: { padding: "20px 16px 12px", borderBottom: "1px solid var(--line)" },
  headerRow: { display: "flex", alignItems: "center", gap: 12 },
  avatarEditBtn: {
    position: "absolute", bottom: -2, right: -2, width: 20, height: 20, borderRadius: "50%",
    background: "var(--accent)", color: "#0a1420", border: "2px solid var(--panel)",
    fontSize: 10, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", padding: 0,
  },
  brandLogo: { height: 26, width: "auto", maxWidth: 150, objectFit: "contain", display: "block", marginBottom: 2 },
  brand: { fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 18, letterSpacing: 2, color: "var(--accent)" },
  menuBtn: { display: "inline-flex", alignItems: "center", gap: 7, background: "transparent", border: "1px solid var(--line)", color: "var(--text)", borderRadius: 9, padding: "8px 12px", fontSize: 13, fontWeight: 700, cursor: "pointer", flexShrink: 0 },
  menuBackdrop: { position: "fixed", inset: 0, zIndex: 40 },
  menuPanel: { position: "absolute", top: "calc(100% + 8px)", right: 0, zIndex: 41, width: 220, background: "var(--panel)", border: "1px solid var(--line)", borderRadius: 12, padding: 6, boxShadow: "0 14px 36px rgba(0,0,0,.4)", display: "flex", flexDirection: "column" },
  menuItem: { display: "flex", alignItems: "center", width: "100%", background: "transparent", border: "none", color: "var(--text)", fontSize: 14, fontWeight: 600, padding: "11px 12px", borderRadius: 8, cursor: "pointer", textAlign: "left" },
  menuDivider: { height: 1, background: "var(--line)", margin: "4px 6px" },
  settingsBtn: { background: "transparent", border: "1px solid var(--line)", color: "var(--mute)", borderRadius: 8, width: 36, height: 36, fontSize: 16, cursor: "pointer", flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center" },
  athleteName: { fontSize: 22, fontWeight: 700, color: "var(--text)", marginTop: 2 },
  tabs: { display: "flex", gap: 6, padding: "10px 16px", borderBottom: "1px solid var(--line)" },
  tab: { flex: 1, background: "transparent", border: "1px solid var(--line)", color: "var(--mute)", padding: "9px 0", borderRadius: 8, fontSize: 13, fontWeight: 600, cursor: "pointer" },
  // Calendar
  calWrap: { padding: "16px 12px 8px" },
  calHeader: { display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 10 },
  calTitleGroup: { display: "flex", flexDirection: "column" as const, alignItems: "center", gap: 2 },
  calTitle: { fontFamily: "'Barlow Condensed', sans-serif", fontSize: 18, fontWeight: 700, color: "var(--text)" },
  calCount: { fontSize: 11, color: "var(--mute)" },
  navBtn: { background: "transparent", border: "1px solid var(--line)", color: "var(--mute)", borderRadius: 8, width: 34, height: 34, fontSize: 20, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center" },
  grid: { display: "grid", gridTemplateColumns: "repeat(7, 1fr)", gap: 3 },
  dayHeader: { fontSize: 10, fontWeight: 700, color: "var(--mute)", textAlign: "center" as const, padding: "3px 0", textTransform: "uppercase" as const },
  cell: { background: "var(--panel)", border: "1px solid var(--line)", borderRadius: 6, padding: "4px 3px 3px", minHeight: 52, display: "flex", flexDirection: "column" as const, gap: 2 },
  dayNum: { fontSize: 10, color: "var(--mute)", textAlign: "right" as const, paddingRight: 2 },
  chip: { fontSize: 9, fontWeight: 700, borderRadius: 3, padding: "2px 3px", border: "1px solid", lineHeight: 1.4, cursor: "pointer", textAlign: "center" as const, width: "100%" },
  legend: { display: "flex", gap: 12, justifyContent: "center", marginTop: 10 },
  milestoneRow: {
    display: "flex", alignItems: "center", gap: 8, width: "100%",
    background: "var(--accent-dim)", border: "1px dashed var(--accent)66",
    borderRadius: 8, padding: "8px 10px", cursor: "pointer",
  },
  reflectionPrompt: {
    display: "flex", alignItems: "center", gap: 10, width: "100%",
    background: "var(--accent-dim)", border: "1px solid var(--accent)44",
    borderRadius: 10, padding: "10px 14px", cursor: "pointer", marginTop: 10,
  },
  legendItem: { display: "flex", alignItems: "center", gap: 4 },
  legendDot: { width: 8, height: 8, borderRadius: "50%" },
  legendLabel: { fontSize: 11, color: "var(--mute)" },
  // Upcoming list
  upcomingSection: { padding: "0 16px" },
  upcomingTitle: { fontSize: 12, fontWeight: 700, color: "var(--mute)", textTransform: "uppercase" as const, letterSpacing: "0.06em", marginBottom: 10, marginTop: 4 },
  row: { display: "flex", alignItems: "center", gap: 12, background: "var(--panel)", border: "1px solid var(--line)", borderRadius: 12, padding: "14px 16px", cursor: "pointer", width: "100%", marginBottom: 8 },
  typeDot: { width: 8, height: 8, borderRadius: 4, flexShrink: 0 },
  rowName: { fontWeight: 700, fontSize: 15, color: "var(--text)" },
  rowMeta: { fontSize: 12, color: "var(--mute)", marginTop: 2 },
  empty: { color: "var(--mute)", fontSize: 14, padding: "20px 0", textAlign: "center" as const },
  moreNote: { fontSize: 12, color: "var(--mute)", fontStyle: "italic", textAlign: "center" as const, padding: "8px 0" },
};
