"use client";

import { useEffect, useState, useCallback, useRef, Fragment } from "react";
import { useRouter } from "next/navigation";
import { listLiveGroupAthletes } from "@/lib/data/athletes";
import { listSessionsForAthletes } from "@/lib/data/sessions";
import { createClient } from "@/lib/supabase-browser";
import { getOrgSettings } from "@/lib/data/settings";
import { listLibrary } from "@/lib/data/library";
import CheckInModal from "@/components/CheckInModal";
import LiveChallengePanel from "@/components/LiveChallengePanel";
import HyroxCardioLog from "@/components/HyroxCardioLog";
import { resolveCurrentOneRM } from "@/lib/data/one-rm";
import { calculateSetTargets, parseRepsStr } from "@/lib/one-rm";
import { calculateSetTargetsFromRIR } from "@/lib/rir-load";
import { useIsMobile } from "@/lib/use-is-mobile";
import { sendLiveOp, useLiveQueueStatus, clearLiveFailed, type LiveOp } from "@/lib/live-group/client";
import { useLiveControl, describeDevice } from "@/lib/live-group/use-live-control";
import { liveGroupLimits, athleteCapMessage, UPGRADE_HREF, type LiveGroupLimits } from "@/lib/billing/live-group-limits";
import type { Athlete, Session, SessionType, SetLog, SessionExercise, LibraryEntry } from "@/types";
import { isPSOnlyLibraryEntry, toPSPatch } from "@/lib/ps-convert";
import {
  findPreviousExercise, formatPrevSets, computeBestSetSignal, computeTotalLoadSignal, progressionArrow,
} from "@/lib/session-progress";
import {
  PS_METRIC_META, resolveTrackedMetrics, normalizePSLog, emptyPSSetLog, bestPSValue, isPSRow,
  type PSSetLog, type PSMetricKey,
} from "@/lib/ps-metrics";
import { repsForSet, looksTimed } from "@/lib/exercise-dose";
import { useOrgBands, useOrgIncrements } from "@/lib/use-org-bands";
import { guessLoads } from "@/lib/quick-loads";
import { guessPSValues, isPSPickKey, psSetValues } from "@/lib/quick-ps";
import { resolveIncrements } from "@/lib/load-increments";
import { bandLabel, bandOf, isBandExercise, isMiniBandExercise } from "@/lib/bands";
import { exerciseMatchesQuery } from "@/lib/exercise-name-match";
import Icon from "@/components/ui/Icon";
import { usePlanAllows } from "@/lib/billing/use-plan";
import { getScreenSessionStatus, setScreenSession, type ScreenSessionStatus } from "@/lib/data/gym-screen";

const TYPE_META: Record<SessionType, { label: string; color: string; dim: string }> = {
  strength:    { label: "Strength",    color: "#3B8BEB", dim: "#162743" },
  hyrox:       { label: "Hybrid",      color: "#B388FF", dim: "#2a2240" },
  cardio:      { label: "Cardio",      color: "#4DC3FF", dim: "#1a2c38" },
  power_speed: { label: "Power/Speed", color: "#A855F7", dim: "#2a1a4a" },
  recovery:    { label: "Recovery",    color: "#2DD4BF", dim: "#123832" },
  sport:       { label: "Sport / Other", color: "#F59E0B", dim: "#3a2a0a" },
};

function todayISO(): string {
  return new Date().toLocaleDateString("en-CA", { timeZone: "Europe/London" });
}
function addDays(iso: string, n: number): string {
  const d = new Date(iso + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
function minutesAgo(iso: string): string {
  const m = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000));
  return m === 0 ? "just now" : m === 1 ? "1 min ago" : `${m} mins ago`;
}
// Anything logged in a session: a set ticked done (lifts and Power/Speed
// both carry `done` per set) or a session RPE.
function sessionHasLogged(x: Session): boolean {
  if ((x as any).rpe != null) return true;
  return (x.exercises ?? []).some((e) => Array.isArray(e.log) && (e.log as any[]).some((l) => l?.done));
}

// How many exercises had at least one set done, across a day's sessions
// (skipped exercises don't count toward the total).
function exercisesDone(list: Session[]): { done: number; total: number } {
  const exs = list.flatMap((x) => x.exercises ?? []).filter((e) => !(e as any).opted_out);
  return {
    done: exs.filter((e) => Array.isArray(e.log) && (e.log as any[]).some((l) => l?.done)).length,
    total: exs.length,
  };
}

function fmtDate(iso: string): string {
  const today = todayISO();
  const tomorrow = addDays(today, 1);
  if (iso === today) return "Today";
  if (iso === tomorrow) return "Tomorrow";
  return new Date(iso + "T12:00:00Z").toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
}

// Progression-signal helpers (findPreviousExercise, formatPrevSets,
// computeBestSetSignal, computeTotalLoadSignal, progressionArrow) now
// live in @/lib/session-progress so the AI session summary can reuse
// the exact same numbers shown here.

// A prescribed reps string only counts as an auto-fillable default
// when it's a single clean number ("8") - a range ("8-12") has no one
// value that's obviously "what was done", so it's left for the coach
// to type explicitly.
// Any value entered in a set's boxes (used to protect a logged set from
// the "remove set" undo).
function setHasData(set: SetLog): boolean {
  return [set.weight, set.reps, set.time, set.velocity, set.pause].some((v) => (v ?? "").trim().length > 0);
}

function singleRepValue(prescribedReps?: string): string | null {
  const t = (prescribedReps ?? "").trim();
  return /^\d+$/.test(t) ? t : null;
}

function progressionDirStyle(direction: "up" | "down" | "same"): React.CSSProperties {
  return direction === "up" ? s.exProgressionUp : direction === "down" ? s.exProgressionDown : s.exProgressionSame;
}

function lsGet(k: string): string { try { return localStorage.getItem(k) ?? ""; } catch { return ""; } }
function lsSet(k: string, v: string) { try { localStorage.setItem(k, v); } catch {} }
function lsGetObj(k: string): Record<string, string> { try { return JSON.parse(localStorage.getItem(k) ?? "{}"); } catch { return {}; } }
function lsSetObj(k: string, v: Record<string, string>) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} }

// Case/whitespace-insensitive - group is free text with no central
// management, so exact-match comparisons previously missed athletes
// whose group only differed by casing or a stray space (0110).
function sameGroup(a: string | null | undefined, b: string | null | undefined): boolean {
  return (a ?? "").trim().toLowerCase() === (b ?? "").trim().toLowerCase();
}

const LS_MODE  = "liveGroup_mode";
const LS_GROUP = "liveGroup_group";
const LS_TAB   = "liveGroup_tab";
const LS_SES   = "liveGroup_session";

export default function LiveGroupPage() {
  const router = useRouter();
  const isMobile = useIsMobile();
  const [mode, setMode]           = useState<"starred" | "group">("starred");
  const [allAthletes, setAll]     = useState<Athlete[]>([]);
  const [groups, setGroups]       = useState<string[]>([]);
  const [selGroup, setSelGroup]   = useState("");
  const [sessions, setSessions]   = useState<Session[]>([]);
  const [loading, setLoading]     = useState(true);
  const [error, setError]         = useState("");
  const [activeTab, setActiveTab] = useState("");
  const [sessionMap, setSessionMap] = useState<Record<string, string>>({});
  const [expandedEx, setExpandedEx] = useState<string | null>(null);
  // Calculated %1RM target per set (kg) for whichever exercise is
  // currently expanded - computed lazily (only the exercise actually
  // being viewed) rather than for every athlete's every exercise up
  // front. Purely a preview: typing in the box still auto-completes
  // the set here, same as any other Live Group entry, matching real-
  // time logging alongside the athlete.
  const [oneRmTargets, setOneRmTargets] = useState<Record<string, (number | null)[]>>({});
  const tabBarRef = useRef<HTMLDivElement>(null);
  // Session note = sessions.session_notes (coach-authored, session-
  // wide, athlete-visible). Exercise note = session_exercises.notes
  // (coach-authored coaching cue, same field the full session builder
  // already edits inline) - reused here rather than a new column,
  // just surfaced through a popup so the compact Live Group cards
  // don't need a permanently-visible textarea per exercise.
  const [noteModal, setNoteModal] = useState<
    | { kind: "session"; sessionId: string }
    | { kind: "exercise"; sessionId: string; exerciseId: string; exerciseName: string }
    | null
  >(null);
  const [noteDraft, setNoteDraft] = useState("");
  const [savingNote, setSavingNote] = useState(false);
  const [checkinEnabled, setCheckinEnabled] = useState(true);
  const [checkInOpen, setCheckInOpen] = useState(false);
  const [challengesEnabled, setChallengesEnabled] = useState(true);
  const [challengePanelOpen, setChallengePanelOpen] = useState(false);
  // exercise: null means "creating a new one" rather than editing an
  // existing exercise - openAddExercise below.
  const [editModal, setEditModal] = useState<{ sessionId: string; exercise: SessionExercise | null } | null>(null);
  const [library, setLibrary] = useState<LibraryEntry[]>([]);
  const [editNameDropdownOpen, setEditNameDropdownOpen] = useState(false);
  // psEntry: a Power/Speed-only library exercise picked while adding to a
  // Strength session - it's added as a P/S exercise (0157).
  const [editDraft, setEditDraft] = useState<{ name: string; sets: string; mode: "reps" | "time"; reps: string; time: string; rest: string; target_load: string; psEntry?: LibraryEntry | null }>({
    name: "", sets: "", mode: "reps", reps: "", time: "", rest: "", target_load: "",
  });
  const [savingEdit, setSavingEdit] = useState(false);
  // Plan-based Live Group limits (lib/billing/live-group-limits.ts).
  // Starts as "trial" (no limits) until the org's plan loads.
  const [limits, setLimits] = useState<LiveGroupLimits>(() => liveGroupLimits("trial"));
  const control = useLiveControl();
  const bands = useOrgBands(); // resistance bands, for assisted / banded exercises
  const orgIncrements = useOrgIncrements(); // coach's gym weight steps, for quick-pick loads
  // Which athlete's kg box was tapped last ("exerciseId:set") - its quick-pick
  // buttons stay until a weight is picked or the set is done.
  const [loadFocus, setLoadFocus] = useState<string | null>(null);
  const queue = useLiveQueueStatus();
  const allAthleteIds = useRef<string[]>([]);

  const load = useCallback(async () => {
    setLoading(true); setError("");
    try {
      const supabase = createClient();
      const { data: allData } = await supabase
        .from("athletes").select("*").eq("archived", false).order("name");
      const all: Athlete[] = allData ?? [];
      setAll(all);
      allAthleteIds.current = all.map((a) => a.id);

      // RLS only returns the coach's own organisation.
      const { data: org } = await supabase.from("organisations").select("plan").maybeSingle();
      setLimits(liveGroupLimits(org?.plan));

      // Case/whitespace-collapsed, keeping whichever spelling was seen
      // first - group is free text with no central management, so two
      // athletes meant to be in the same group but typed as "U16 Boys"
      // vs "u16 boys " previously showed as two different groups here,
      // and neither's roster looked complete (reported live as "groups
      // not working in live group") (0110). sameGroup below applies the
      // same normalisation to every other group comparison in this file.
      const uniqueGroups = Array.from(
        all.reduce((m, a) => {
          const g = (a.group || "").trim();
          if (g && !m.has(g.toLowerCase())) m.set(g.toLowerCase(), g);
          return m;
        }, new Map<string, string>()).values()
      ).sort();
      setGroups(uniqueGroups);

      // Yesterday to a week ahead is what Live Group shows; the year before
      // is for "last time" (previous sets) on each exercise.
      const sessionData = await listSessionsForAthletes(all.map((a) => a.id), {
        from: addDays(todayISO(), -365),
        to: addDays(todayISO(), 7),
      });
      setSessions(sessionData);

      listLibrary().then(setLibrary).catch(() => {});

      const savedMode  = (lsGet(LS_MODE) as "starred" | "group") || "starred";
      const savedGroup = lsGet(LS_GROUP) || uniqueGroups[0] || "";
      const savedMap   = lsGetObj(LS_SES);
      const savedTab   = lsGet(LS_TAB);

      setMode(savedMode);
      setSelGroup(savedGroup);
      setSessionMap(savedMap);

      const shown = savedMode === "starred"
        ? all.filter((a) => a.in_live_group)
        : all.filter((a) => sameGroup(a.group, savedGroup));
      setActiveTab(shown.some((a) => a.id === savedTab) ? savedTab : shown[0]?.id ?? "");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load live group");
    } finally { setLoading(false); }
  }, []);

  useEffect(() => { load(); }, [load]);

  // While this device isn't in control (view-only, or another device
  // took over) the data keeps refreshing so the coach can still watch.
  // Only the window Live Group shows (yesterday → +7 days) is re-fetched,
  // merged over what's already loaded, rather than every session ever.
  const refreshQuietly = useCallback(async () => {
    const ids = allAthleteIds.current;
    if (!ids.length) return;
    const from = addDays(todayISO(), -1);
    const to = addDays(todayISO(), 7);
    const { data, error: err } = await createClient()
      .from("sessions").select("*, session_exercises(*)")
      .in("athlete_id", ids).gte("date", from).lte("date", to);
    if (err || !data) return;
    const fresh: Session[] = data.map((x: any) => ({
      ...x,
      exercises: (x.session_exercises ?? []).sort((a: SessionExercise, b: SessionExercise) => a.sort_order - b.sort_order),
    }));
    setSessions((prev) => [
      ...prev.filter((x) => x.date < from || x.date > to),
      ...fresh,
    ].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0)));
  }, []);

  useEffect(() => {
    if (control.state !== "viewOnly" && control.state !== "displaced") return;
    const id = setInterval(() => {
      if (document.visibilityState === "visible") refreshQuietly().catch(() => {});
    }, 10_000);
    return () => clearInterval(id);
  }, [control.state, refreshQuietly]);

  // Losing control mid-edit: close any open note/edit popup (its save
  // would be refused anyway).
  useEffect(() => {
    if (control.readOnly && control.state !== "checking") {
      setNoteModal(null);
      setEditModal(null);
      setChallengePanelOpen(false);
    }
  }, [control.readOnly, control.state]);

  const handleTakeOver = async () => {
    if (await control.takeOver()) refreshQuietly().catch(() => {});
  };

  useEffect(() => {
    getOrgSettings().then((s) => {
      if (!s.checkin_enabled) setCheckinEnabled(false);
      if (s.challenges_enabled === false) setChallengesEnabled(false);
    }).catch(() => {});
  }, []);

  // Gym Screen Live Group view (Squad+, 0152): Automatic TVs switch to
  // these athletes' progress once a set is logged, until 15 minutes after
  // the last. The coach can show it early or hide this session. The TVs
  // follow Live Group's Starred / Group choice.
  const planAllows = usePlanAllows();
  const tvAllowed = planAllows("gym_screen");
  const [tv, setTvStatus] = useState<ScreenSessionStatus | null>(null);
  const [tvBusy, setTvBusy] = useState(false);
  useEffect(() => {
    if (!tvAllowed) return;
    let stop = false;
    const poll = () => getScreenSessionStatus().then((st) => { if (!stop && !st.locked) setTvStatus(st); }, () => {});
    poll();
    const t = setInterval(poll, 30000);
    return () => { stop = true; clearInterval(t); };
  }, [tvAllowed]);
  const tvAction = async (action: "show" | "hide" | "auto") => {
    setTvBusy(true);
    try { setTvStatus(await setScreenSession(action)); }
    catch (e) { setError(e instanceof Error ? e.message : "Could not update the Gym Screen"); }
    finally { setTvBusy(false); }
  };
  // Keep the TVs on the athletes Live Group is showing (unless the coach
  // chose "everyone training today" in Community -> Gym Screen).
  const syncTvScope = (m: "starred" | "group", g: string) => {
    if (!tv || tv.who !== "live") return;
    const liveGroup = m === "group" && g ? g : null;
    if (liveGroup === tv.group) return;
    setScreenSession("scope", { who: "live", liveGroup }).then(setTvStatus, () => {});
  };
  const tvOnScreen = tv?.status === "running" || tv?.status === "shown";
  useEffect(() => {
    if (!loading) syncTvScope(mode, selGroup || groups[0] || "");
    // Once Live Group has loaded and the TV status is known.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, tv?.who]);

  const changeMode = (m: "starred" | "group") => {
    setMode(m); lsSet(LS_MODE, m);
    // Default to first group if none selected
    const g = selGroup || groups[0] || "";
    syncTvScope(m, g);
    if (!selGroup && g) { setSelGroup(g); lsSet(LS_GROUP, g); }
    const shown = m === "starred"
      ? allAthletes.filter((a) => a.in_live_group)
      : allAthletes.filter((a) => sameGroup(a.group, g));
    const first = shown[0]?.id ?? "";
    setActiveTab(first); lsSet(LS_TAB, first);
    setExpandedEx(null);
  };

  const changeGroup = (g: string) => {
    setSelGroup(g); lsSet(LS_GROUP, g);
    syncTvScope("group", g);
    const shown = allAthletes.filter((a) => sameGroup(a.group, g));
    const first = shown[0]?.id ?? "";
    setActiveTab(first); lsSet(LS_TAB, first);
    setExpandedEx(null);
  };

  const changeTab = (athleteId: string) => {
    setActiveTab(athleteId); lsSet(LS_TAB, athleteId);
    setExpandedEx(null);
    setTimeout(() => {
      const el = tabBarRef.current?.querySelector(`[data-id="${athleteId}"]`) as HTMLElement | null;
      el?.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "center" });
    }, 50);
  };

  const eligibleAthletes = mode === "starred"
    ? allAthletes.filter((a) => a.in_live_group)
    : allAthletes.filter((a) => sameGroup(a.group, selGroup || groups[0] || ""));
  // Plan athlete cap applies to both modes (Group mode would otherwise
  // be a way around it): the first N alphabetically, with a note.
  const shownAthletes = limits.maxAthletes != null
    ? eligibleAthletes.slice(0, limits.maxAthletes)
    : eligibleAthletes;
  const hiddenByCap = eligibleAthletes.length - shownAthletes.length;

  // Same-day sessions in the order they were made (AM before PM).
  const byDateThenMade = (a: Session, b: Session) =>
    a.date !== b.date ? (a.date < b.date ? -1 : 1) : String((a as any).created_at ?? "").localeCompare(String((b as any).created_at ?? ""));

  const windowSessions = (athleteId: string): Session[] => {
    const today  = todayISO();
    const cutoff = addDays(today, -1);   // include yesterday's late sessions
    const ahead  = addDays(today, 7);    // only show up to 1 week ahead
    return sessions
      .filter((s) => s.athlete_id === athleteId && s.date >= cutoff && s.date <= ahead)
      .sort(byDateThenMade);
  };

  // The day of the athlete's last workout - the most recent day before
  // today with a set ticked done (or a session RPE) - which may be weeks
  // ago. Offered in the session dropdown so the coach can see what was
  // completed last time before today's session.
  const lastWorkoutDate = (athleteId: string): string | null => {
    const today = todayISO();
    let best: string | null = null;
    for (const x of sessions) {
      if (x.athlete_id !== athleteId || x.date >= today || (best && x.date <= best)) continue;
      if (sessionHasLogged(x)) best = x.date;
    }
    return best;
  };

  // Dropdown choices: the window above, plus the last workout's day when
  // it's older than that.
  const athleteSessions = (athleteId: string): Session[] => {
    const win = windowSessions(athleteId);
    const last = lastWorkoutDate(athleteId);
    if (!last || win.some((x) => x.date === last)) return win;
    return [...sessions.filter((x) => x.athlete_id === athleteId && x.date === last).sort(byDateThenMade), ...win];
  };

  const getActiveSession = (athleteId: string): Session | null => {
    const pinned = sessionMap[athleteId];
    if (pinned) { const f = athleteSessions(athleteId).find((s) => s.id === pinned); if (f) return f; }
    // Never opens on the old last-workout day by itself - only when picked.
    const choices = windowSessions(athleteId);
    if (!choices.length) return null;
    const today = todayISO();
    return choices.find((s) => s.date === today)
      ?? choices.filter((s) => s.date > today)[0]
      ?? choices[choices.length - 1];
  };

  // Every session this athlete has on the active session's day (e.g. AM
  // strength + PM conditioning) - Live Group shows them all stacked so
  // the coach scrolls between them instead of re-picking from the
  // dropdown every time they switch athlete.
  const getDaySessions = (athleteId: string): Session[] => {
    const active = getActiveSession(athleteId);
    if (!active) return [];
    return athleteSessions(athleteId).filter((s) => s.date === active.date);
  };

  const setSessionPin = (athleteId: string, sessionId: string | null) => {
    const next = { ...sessionMap };
    if (sessionId) next[athleteId] = sessionId; else delete next[athleteId];
    setSessionMap(next);
    // A look back at an old workout isn't remembered - next time Live
    // Group opens on today's session as usual.
    const cutoff = addDays(todayISO(), -1);
    const saved = Object.fromEntries(Object.entries(next).filter(([, id]) => {
      const picked = sessions.find((x) => x.id === id);
      return !picked || picked.date >= cutoff;
    }));
    lsSetObj(LS_SES, saved);
    setExpandedEx(null);
  };

  // Every Live Group write goes through /api/live-group/write (via the
  // ordered offline queue in lib/live-group/client.ts), which checks this
  // device is in control. "queued" = no connection, will retry; a refusal
  // because another device took over is handled by useLiveControl
  // (switches to view-only), so it's deliberately not shown as an error.
  const saveOp = async (op: LiveOp): Promise<{ status: "saved"; data: any } | { status: "queued" | "failed" }> => {
    const r = await sendLiveOp(op);
    if (r.ok) return { status: "saved", data: r.data };
    if (r.queued) return { status: "queued" };
    if (!r.notActive) setError(r.error);
    return { status: "failed" };
  };

  // ── Update log (coach-side) ───────────────────────────────────────────────
  const handleLogChange = async (
    sessionId: string,
    exerciseId: string,
    setIndex: number,
    patch: Partial<SetLog>
  ) => {
    setSessions((prev) =>
      prev.map((sess) =>
        sess.id !== sessionId ? sess : {
          ...sess,
          exercises: sess.exercises?.map((ex) =>
            ex.id !== exerciseId ? ex : {
              ...ex,
              log: (ex.log ?? []).map((l, i) => i === setIndex ? { ...l, ...patch } : l),
            }
          ),
        }
      )
    );
    // Find the updated log from state to persist
    const sess = sessions.find((s) => s.id === sessionId);
    const ex = sess?.exercises?.find((e) => e.id === exerciseId);
    if (!ex) return;
    const newLog = (ex.log ?? []).map((l, i) => i === setIndex ? { ...l, ...patch } : l);
    const r = await saveOp({ kind: "patchSet", exerciseId, setIndex, patch });
    if (r.status === "saved") detectCoachPB(sessionId, exerciseId, newLog);
  };

  // Append a blank set to an exercise's log (the coach ran an extra
  // working set). Doesn't touch ex.sets — that's the prescription; the
  // athlete-side "add set" works the same way (see AthleteSessionView).
  const handleAddSet = async (sessionId: string, exerciseId: string) => {
    const sess = sessions.find((s) => s.id === sessionId);
    const ex = sess?.exercises?.find((e) => e.id === exerciseId);
    if (!ex) return;
    const blank: SetLog = { weight: "", reps: "", done: false };
    const newLog: SetLog[] = [...(ex.log ?? []), blank];
    setSessions((prev) => prev.map((s) => s.id !== sessionId ? s : {
      ...s,
      exercises: s.exercises?.map((e) => e.id !== exerciseId ? e : { ...e, log: newLog }),
    }));
    await saveOp({ kind: "appendSet", exerciseId, expectedLength: (ex.log ?? []).length, set: { ...blank } });
  };

  // Undo an add — only ever drops a trailing set that's still empty and
  // not ticked done, so a logged set can never be silently discarded.
  const handleRemoveLastSet = async (sessionId: string, exerciseId: string) => {
    const sess = sessions.find((s) => s.id === sessionId);
    const ex = sess?.exercises?.find((e) => e.id === exerciseId);
    const log = ex?.log ?? [];
    const last = log[log.length - 1];
    if (!ex || log.length <= 1 || !last || last.done || setHasData(last)) return;
    const newLog = log.slice(0, -1);
    setSessions((prev) => prev.map((s) => s.id !== sessionId ? s : {
      ...s,
      exercises: s.exercises?.map((e) => e.id !== exerciseId ? e : { ...e, log: newLog }),
    }));
    await saveOp({ kind: "removeLastSet", exerciseId, expectedLength: log.length });
  };

  // ── Power/Speed logging (multi-metric PSSetLog shape) ────────────────────
  const savePSLog = async (sessionId: string, exerciseId: string, newLog: PSSetLog[]) => {
    setSessions((prev) => prev.map((s) => s.id !== sessionId ? s : {
      ...s,
      exercises: s.exercises?.map((e) => e.id !== exerciseId ? e : { ...e, log: newLog as any }),
    }));
    await saveOp({ kind: "replaceLog", exerciseId, log: newLog });
  };

  const psSetHasData = (set: PSSetLog): boolean =>
    Object.values(set.set_metrics).some((v) => (v ?? "").trim()) ||
    set.rep_metrics.some((r) => Object.values(r).some((v) => (v ?? "").trim()));

  const psAnyLogged = psSetHasData;

  const handlePSAddSet = (sessionId: string, exerciseId: string, curLog: PSSetLog[], reps: number) => {
    savePSLog(sessionId, exerciseId, [...curLog, emptyPSSetLog(reps)]);
  };
  const handlePSRemoveLastSet = (sessionId: string, exerciseId: string, curLog: PSSetLog[]) => {
    const last = curLog[curLog.length - 1];
    if (curLog.length <= 1 || !last || last.done || psSetHasData(last)) return;
    savePSLog(sessionId, exerciseId, curLog.slice(0, -1));
  };

  // Live Group logs sets straight to session_exercises.log — it doesn't go
  // through the athlete-link log route, so PB detection has to be triggered
  // here too (the same /api/athlete-link/detect-pb the session builder uses).
  // Fire-and-forget; a failed PB check must never surface as a failed save.
  const detectCoachPB = (sessionId: string, exerciseId: string, log: SetLog[]) => {
    const sess = sessions.find((s) => s.id === sessionId);
    if (!sess?.athlete_id || (sess.type !== "strength" && sess.type !== "power_speed")) return;
    const anyDone = log.some((l) => l.done && (parseFloat(String(l.weight)) > 0 || (l.reps ?? "").trim()));
    if (!anyDone) return;
    fetch("/api/athlete-link/detect-pb", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ athleteId: sess.athlete_id, exerciseId, sessionId, log }),
    }).catch(() => {});
  };

  const handleToggleDot = async (
    sessionId: string,
    exerciseId: string,
    setIndex: number,
    currentLog: SetLog[],
    target: number | null = null,
    prescribedReps?: string
  ) => {
    const singleRep = singleRepValue(prescribedReps);
    const newLog = currentLog.map((l, i) => {
      if (i !== setIndex) return l;
      const nowDone = !l.done;
      if (!nowDone) return { ...l, done: nowDone };
      // Marking done on a still-empty set captures the calculated %1RM
      // target as the real weight, and the prescribed rep count as the
      // real reps (only when it's one specific number, not a range) -
      // same as completing it live would, without needing to type
      // in numbers that were already showing as the placeholder.
      const patch: Partial<SetLog> = { done: true };
      if (!l.weight.trim() && target != null) patch.weight = String(target);
      if (!l.reps.trim() && singleRep) patch.reps = singleRep;
      return { ...l, ...patch };
    });
    setSessions((prev) =>
      prev.map((s) => s.id !== sessionId ? s : {
        ...s,
        exercises: s.exercises?.map((e) =>
          e.id !== exerciseId ? e : { ...e, log: newLog }
        ),
      })
    );
    const r = await saveOp({ kind: "patchSet", exerciseId, setIndex, patch: { ...newLog[setIndex] } });
    if (r.status === "saved") detectCoachPB(sessionId, exerciseId, newLog);
  };

  // Coach's own thumbs up/down on whether the athlete could progress
  // this exercise next time - no explanation prompt, just a direct
  // tap, writing to the same session_exercises.progress field the
  // athlete app's own progress prompt uses. Tapping the already-set
  // value clears it back to unanswered.
  const handleSetProgress = async (
    sessionId: string,
    exerciseId: string,
    value: "yes" | "no"
  ) => {
    const sess = sessions.find((s) => s.id === sessionId);
    const ex = sess?.exercises?.find((e) => e.id === exerciseId);
    const next: "" | "yes" | "no" = ex?.progress === value ? "" : value;
    setSessions((prev) =>
      prev.map((s) => s.id !== sessionId ? s : {
        ...s,
        exercises: s.exercises?.map((e) =>
          e.id !== exerciseId ? e : { ...e, progress: next }
        ),
      })
    );
    await saveOp({ kind: "exercise", exerciseId, patch: { progress: next } });
  };

  const openSessionNote = (session: Session) => {
    setNoteDraft(session.session_notes ?? "");
    setNoteModal({ kind: "session", sessionId: session.id });
  };

  const openExerciseNote = (sessionId: string, ex: SessionExercise) => {
    setNoteDraft(ex.notes ?? "");
    setNoteModal({ kind: "exercise", sessionId, exerciseId: ex.id, exerciseName: ex.name });
  };

  const closeNoteModal = () => {
    setNoteModal(null);
    setNoteDraft("");
  };

  const saveNote = async () => {
    if (!noteModal) return;
    setSavingNote(true);
    try {
      if (noteModal.kind === "session") {
        const r = await saveOp({ kind: "session", sessionId: noteModal.sessionId, patch: { session_notes: noteDraft } });
        if (r.status === "failed") return;
        setSessions((prev) =>
          prev.map((s) => (s.id === noteModal.sessionId ? { ...s, session_notes: noteDraft } : s))
        );
      } else {
        const r = await saveOp({ kind: "exercise", exerciseId: noteModal.exerciseId, patch: { notes: noteDraft } });
        if (r.status === "failed") return;
        setSessions((prev) =>
          prev.map((s) =>
            s.id !== noteModal.sessionId ? s : {
              ...s,
              exercises: s.exercises?.map((e) =>
                e.id === noteModal.exerciseId ? { ...e, notes: noteDraft } : e
              ),
            }
          )
        );
      }
      closeNoteModal();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save note");
    } finally {
      setSavingNote(false);
    }
  };

  // Quick exercise edit - swap name, change sets/reps, or flip to time
  // mode, without leaving Live Group for the full session editor.
  // Deliberately a small field set (not every ExerciseCard option) so
  // it stays fast for the common mid-session tweak.
  const openEditExercise = (sessionId: string, ex: SessionExercise) => {
    const timeMode = (ex.time ?? "").trim().length > 0;
    setEditDraft({
      name: ex.name,
      sets: String(ex.sets ?? ""),
      mode: timeMode ? "time" : "reps",
      reps: ex.reps ?? "",
      time: ex.time ?? "",
      rest: ex.rest ?? "",
      target_load: ex.target_load ?? "",
    });
    setEditModal({ sessionId, exercise: ex });
    setEditNameDropdownOpen(false);
  };

  // Live Group could only edit an existing exercise, never add one
  // (reported live) - same small quick-edit popup, just seeded blank
  // and saved via addExercisesToSession instead of updateExercise.
  const openAddExercise = (sessionId: string) => {
    setEditDraft({ name: "", sets: "3", mode: "reps", reps: "8-12", time: "", rest: "", target_load: "" });
    setEditModal({ sessionId, exercise: null });
    setEditNameDropdownOpen(false);
  };

  const closeEditExercise = () => { setEditModal(null); setEditNameDropdownOpen(false); };

  // Picking a library match copies its preset fields onto the draft -
  // only fields that are genuinely non-empty on the library entry, so
  // picking a sparse preset never blanks out something the coach
  // already typed. Mirrors ExerciseCard's applyLibraryPreset, scoped
  // to the fields this quick-edit popup actually has.
  const applyEditLibraryPreset = (entry: LibraryEntry) => {
    setEditDraft((d) => {
      // The library's own reps/time, else what the exercise is: a hold or
      // plank -> time, anything else -> reps (never left on a stale mode).
      const timeMode = entry.time ? true : entry.reps ? false : looksTimed(entry.name);
      return {
        psEntry: isPSOnlyLibraryEntry(entry) ? entry : null,
        name: entry.name,
        sets: entry.sets ? entry.sets : d.sets,
        mode: timeMode ? "time" : "reps",
        reps: entry.reps || d.reps,
        time: entry.time || d.time,
        rest: entry.rest || d.rest,
        target_load: entry.target_load || d.target_load,
      };
    });
    setEditNameDropdownOpen(false);
  };

  const saveEditExercise = async () => {
    if (!editModal) return;
    setSavingEdit(true);
    setError("");
    try {
      if (!editModal.exercise) {
        // Create mode - append a new exercise to this session.
        const targetSess = sessions.find((x) => x.id === editModal.sessionId);
        const ps = editDraft.psEntry && editDraft.psEntry.name === editDraft.name.trim() && targetSess?.type === "strength"
          ? editDraft.psEntry : null;
        const r = await saveOp({ kind: "addExercise", sessionId: editModal.sessionId, exercise: {
          name: editDraft.name.trim(),
          sets: parseInt(editDraft.sets, 10) || 3,
          rest: editDraft.rest,
          target_load: editDraft.target_load,
          reps: editDraft.mode === "reps" ? editDraft.reps : "",
          time: editDraft.mode === "time" ? editDraft.time : "",
          ...(ps ? {
            is_power_speed: true,
            reps: (parseInt(editDraft.reps, 10) || 5).toString(),
            time: "",
            target_load: "",
            quality: ps.default_ps_quality ?? undefined,
            tracked_metrics: ((toPSPatch({ sets: 3, reps: editDraft.reps }, ps).ps_tracked_metrics as string[]) ?? []),
            completion_only: !!ps.default_completion_only,
            count_contacts: ps.default_count_contacts !== false,
            sprint_kind: ps.default_sprint_kind ?? null,
          } : {}),
        } });
        if (r.status === "failed") return;
        if (r.status === "saved") {
          const created: SessionExercise[] = r.data.exercises ?? [];
          setSessions((prev) =>
            prev.map((s) =>
              s.id !== editModal.sessionId ? s : { ...s, exercises: [...(s.exercises ?? []), ...created] }
            )
          );
        }
        // queued: no connection — it's added once the save goes through,
        // and shows up on the next refresh.
      } else {
        const patch: Partial<SessionExercise> = {
          name: editDraft.name.trim(),
          sets: parseInt(editDraft.sets, 10) || editModal.exercise.sets,
          rest: editDraft.rest,
          target_load: editDraft.target_load,
          reps: editDraft.mode === "reps" ? editDraft.reps : "",
          time: editDraft.mode === "time" ? editDraft.time : "",
        };
        const exerciseId = editModal.exercise.id;
        const r = await saveOp({ kind: "exercise", exerciseId, patch });
        if (r.status === "failed") return;
        setSessions((prev) =>
          prev.map((s) =>
            s.id !== editModal.sessionId ? s : {
              ...s,
              exercises: s.exercises?.map((e) => e.id === exerciseId ? { ...e, ...patch } : e),
            }
          )
        );
      }
      closeEditExercise();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save changes");
    } finally {
      setSavingEdit(false);
    }
  };

  // Recompute %1RM targets whenever the active session's prescribed
  // percentages actually change - including the very first time real
  // session data replaces the initial empty state, which a signature
  // tied only to activeTab/sessionMap would miss entirely.
  const targetsAthlete = shownAthletes.find((a) => a.id === activeTab) ?? shownAthletes[0];
  const targetsExercises = targetsAthlete ? getDaySessions(targetsAthlete.id).flatMap((x) => x.exercises ?? []) : [];
  const percentSignature = targetsExercises
    .map((e) => `${e.id}:${e.use_percent_1rm ? (e.set_percents ?? []).join(",") : ""}:${e.use_rir ? (e.set_rir ?? []).join(",") : ""}`)
    .join("|");

  useEffect(() => {
    const athlete = shownAthletes.find((a) => a.id === activeTab) ?? shownAthletes[0];
    const dayExercises = athlete ? getDaySessions(athlete.id).flatMap((x) => x.exercises ?? []) : [];
    // Computed for every %1RM/RIR (0112) exercise in the active session
    // (not just whichever one happens to be expanded), so the compact
    // per-set dots can capture a target on tap too, not only the
    // expanded set editor.
    const withPercent = dayExercises.filter(
      (e) => e.use_percent_1rm && (e.set_percents ?? []).some((p) => p)
    );
    const withRIR = dayExercises.filter(
      (e) => e.use_rir && (e.set_rir ?? []).some((r) => r)
    );
    if (!athlete || (!withPercent.length && !withRIR.length)) return;

    let cancelled = false;
    (async () => {
      const settings = await getOrgSettings().catch(() => null);
      const formula = settings?.one_rm_formula ?? "lander";
      const [percentEntries, rirEntries] = await Promise.all([
        Promise.all(
          withPercent.map(async (ex) => {
            const oneRM = await resolveCurrentOneRM(athlete.id, ex.name, formula).catch(() => null);
            return [ex.id, oneRM != null ? calculateSetTargets(oneRM, ex.set_percents ?? []) : null] as const;
          })
        ),
        Promise.all(
          withRIR.map(async (ex) => {
            const oneRM = await resolveCurrentOneRM(athlete.id, ex.name, formula).catch(() => null);
            return [ex.id, oneRM != null ? calculateSetTargetsFromRIR(oneRM, parseRepsStr(ex.reps), ex.set_rir ?? []) : null] as const;
          })
        ),
      ]);
      if (cancelled) return;
      setOneRmTargets((prev) => {
        const next = { ...prev };
        for (const [id, targets] of [...percentEntries, ...rirEntries]) if (targets) next[id] = targets;
        return next;
      });
    })();
    return () => { cancelled = true; };
    // Deliberately keyed off a content signature (not `sessions` or
    // `loading` directly) - this ran once on mount before sessions had
    // actually loaded yet, saw nothing to compute, and with only
    // activeTab/sessionMap as deps it never re-fired once real session
    // data arrived, leaving Live Group's kg boxes permanently empty.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab, sessionMap[activeTab], percentSignature]);

  if (loading) return <div style={s.empty}>Loading…</div>;

  const activeAthlete = shownAthletes.find((a) => a.id === activeTab) ?? shownAthletes[0];
  const activeSess    = activeAthlete ? getActiveSession(activeAthlete.id) : null;
  const sessChoices   = activeAthlete ? athleteSessions(activeAthlete.id) : [];
  const daySessions   = activeAthlete ? getDaySessions(activeAthlete.id) : [];
  const multiDay      = daySessions.length > 1;
  // Dropdown picks a DAY - one option per date, naming every session on it.
  const lastDay       = activeAthlete ? lastWorkoutDate(activeAthlete.id) : null;
  const lookingBack   = !!daySessions[0] && daySessions[0].date < todayISO();
  const dayChoices = sessChoices.reduce<{ date: string; sessions: Session[] }[]>((acc, x) => {
    const last = acc[acc.length - 1];
    if (last && last.date === x.date) last.sessions.push(x); else acc.push({ date: x.date, sessions: [x] });
    return acc;
  }, []);

  // Library search for the quick exercise-edit popup's name field -
  // same substring-match-anywhere convention as ExerciseCard's own
  // autocomplete, so a coach swapping an exercise mid-session can find
  // it by typing instead of only ever typing a fresh free-text name.
  const editNameQuery = editDraft.name.trim().toLowerCase();
  const editNameMatches = editNameQuery
    ? library.filter((l) => exerciseMatchesQuery(l.name, editNameQuery)).slice(0, 8)
    : [];

  // One Power/Speed exercise block - every exercise of a power_speed
  // session, or a P/S exercise inside a Strength session (0157).
  const renderPSExercise = (activeSess: Session, ex: SessionExercise) => {
                    const isExpanded = expandedEx === ex.id;
                    const tracked = resolveTrackedMetrics((ex as any).ps_tracked_metrics, (ex as any).tempo, (ex as any).intensity_label);
                    const reps = parseInt(String(ex.reps ?? "")) || 4;
                    const completionOnly = !!ex.completion_only;
                    const log = normalizePSLog(ex.log, reps, tracked);
                    const setMetrics = tracked.filter((k) => PS_METRIC_META[k].scope === "set");
                    const repMetrics = tracked.filter((k) => PS_METRIC_META[k].scope === "rep");
                    const doneSets = log.filter((l) => l.done).length;

                    // "Last:" — best per tracked metric from the previous P/S
                    // session with this exercise name.
                    const prevEx = findPreviousExercise(sessions, activeAthlete.id, ex.name, activeSess.date);
                    const prevBest = (() => {
                      if (!prevEx || !tracked.length) return null;
                      const pTracked = resolveTrackedMetrics((prevEx as any).ps_tracked_metrics, (prevEx as any).tempo, (prevEx as any).intensity_label);
                      const pLog = normalizePSLog(prevEx.log, parseInt(String(prevEx.reps ?? "")) || 4, pTracked);
                      const bits = tracked.map((key) => {
                        const meta2 = PS_METRIC_META[key];
                        const vals = pLog.filter((st) => st.done).map((st) => bestPSValue(st, key)).filter((v): v is number => v != null);
                        if (!vals.length) return null;
                        const b = meta2.lowerBetter ? Math.min(...vals) : Math.max(...vals);
                        return `${meta2.short} ${b}${meta2.unit}`;
                      }).filter(Boolean);
                      return bits.length ? bits.join(" · ") : null;
                    })();

                    const setPSDone = (si: number, done: boolean) =>
                      savePSLog(activeSess.id, ex.id, log.map((st, i) => (i === si ? { ...st, done } : st)));
                    const setSM = (si: number, key: PSMetricKey, v: string) =>
                      savePSLog(activeSess.id, ex.id, log.map((st, i) => {
                        if (i !== si) return st;
                        const u = { ...st, set_metrics: { ...st.set_metrics, [key]: v } };
                        return { ...u, done: psAnyLogged(u) || st.done };
                      }));
                    const setRM = (si: number, ri: number, key: PSMetricKey, v: string) =>
                      savePSLog(activeSess.id, ex.id, log.map((st, i) => {
                        if (i !== si) return st;
                        const rm = st.rep_metrics.map((r, idx) => (idx === ri ? { ...r, [key]: v } : r));
                        const u = { ...st, rep_metrics: rm };
                        return { ...u, done: psAnyLogged(u) || st.done };
                      }));

                    return (
                      <div key={ex.id} style={{ ...s.exBlock, ...(isExpanded ? s.exBlockActive : {}) }}>
                        <div style={{ ...s.exRow, ...(isMobile ? s.exRowMobile : {}) }} onClick={() => setExpandedEx(isExpanded ? null : ex.id)}>
                          <span style={s.exOrder}>{ex.order || "-"}</span>
                          <div style={s.exMeta}>
                            <span style={{ ...s.exName, ...(isMobile ? s.exNameMobile : {}), ...(isExpanded ? s.exNameActive : {}) }}>{ex.name || "-"}</span>
                            <span style={s.exPrescription}>
                              {ex.sets}×{reps}{(ex as any).distance ? ` · ${(ex as any).distance}` : ""}
                              {!completionOnly && tracked.length ? ` · ${tracked.map((k) => PS_METRIC_META[k].short).join(" / ")}` : ""}
                              {completionOnly ? " · completion" : ""}
                            </span>
                            {prevBest && <span style={s.exPrevLine}>Last: {prevBest}</span>}
                          </div>
                          <div style={{ ...s.exRight, ...(isMobile ? s.exRightMobile : {}) }}>
                            <div style={s.dotsRow}>
                              <div style={s.dots}>
                                {log.map((set, si) => (
                                  <button key={si} title={`Set ${si + 1}`}
                                    onClick={(e) => { e.stopPropagation(); setPSDone(si, !set.done); }}
                                    style={{ ...s.dot, ...(set.done ? s.dotOn : {}) }} />
                                ))}
                              </div>
                              <span style={s.setCount}>{doneSets}/{log.length}</span>
                              {!isMobile && <span style={s.chevron}>{isExpanded ? "▴" : "▾"}</span>}
                            </div>
                            <div style={s.thumbRow} onClick={(e) => e.stopPropagation()}>
                              <button title={ex.notes?.trim() ? "Edit exercise note" : "Add exercise note"}
                                onClick={() => openExerciseNote(activeSess.id, ex)}
                                style={{ ...s.exNoteBtn, ...(ex.notes?.trim() ? s.thumbBtnNoted : {}) }}><Icon name="file-text" size={13} />Note</button>
                              <button title="Athlete could progress this next time"
                                onClick={() => handleSetProgress(activeSess.id, ex.id, "yes")}
                                style={{ ...s.thumbBtn, ...(ex.progress === "yes" ? s.thumbBtnYes : {}) }}>👍</button>
                              <button title="Not ready to progress this yet"
                                onClick={() => handleSetProgress(activeSess.id, ex.id, "no")}
                                style={{ ...s.thumbBtn, ...(ex.progress === "no" ? s.thumbBtnNo : {}) }}>👎</button>
                              {isMobile && <span style={s.chevron}>{isExpanded ? "▴" : "▾"}</span>}
                            </div>
                          </div>
                        </div>

                        {isExpanded && (
                          <div style={s.setEditor}>
                            {log.map((set, si) => (
                              <div key={si} style={s.psSetBlock}>
                                <div style={s.psSetHead}>
                                  <span style={s.setNum}>Set {si + 1}</span>
                                  <button onClick={() => setPSDone(si, !set.done)}
                                    style={{ ...s.psDoneBtn, ...(set.done ? s.doneBtnOn : {}) }}>
                                    {set.done ? "✓" : "○"}
                                  </button>
                                </div>
                                {!completionOnly && setMetrics.length > 0 && (
                                  <div style={s.psBoxRow}>
                                    {setMetrics.map((key) => (
                                      <label key={key} style={s.psBox}>
                                        <span style={s.psBoxLabel}>{PS_METRIC_META[key].label}{PS_METRIC_META[key].unit ? ` (${PS_METRIC_META[key].unit})` : ""}</span>
                                        <input
                                          key={`sm-${ex.id}-${si}-${key}-${set.set_metrics[key] ?? ""}`}
                                          defaultValue={set.set_metrics[key] ?? ""}
                                          inputMode="decimal" placeholder={PS_METRIC_META[key].placeholder}
                                          style={s.setInput}
                                          data-ps-set={`${ex.id}:${si}:${key}`}
                                          onFocus={() => setLoadFocus(`ps:${ex.id}:${si}:${key}`)}
                                          onBlur={(e) => { if (e.target.value !== (set.set_metrics[key] ?? "")) setSM(si, key, e.target.value); }}
                                        />
                                      </label>
                                    ))}
                                  </div>
                                )}
                                {!completionOnly && (() => {
                                  // Quick picks for box height / load / reps (lib/quick-ps.ts) - never for measured results.
                                  const key = setMetrics.find((k) => loadFocus === `ps:${ex.id}:${si}:${k}`);
                                  if (!key || !isPSPickKey(key)) return null;
                                  if (set.done && (set.set_metrics[key] ?? "").trim()) return null;
                                  const picks = guessPSValues(key, ex, log, si, psSetValues(prevEx?.log),
                                    resolveIncrements(activeAthlete.load_increments, orgIncrements));
                                  if (!picks.length) return null;
                                  return (
                                    <div style={s.quickLoads}>
                                      <span style={s.quickLoadLabel}>Quick pick:</span>
                                      {picks.map((v) => (
                                        <button key={v} type="button" style={s.quickLoadBtn}
                                          onMouseDown={(e) => e.preventDefault()}
                                          onClick={() => {
                                            setLoadFocus(null);
                                            setSM(si, key, String(v));
                                            const nextKey = setMetrics.find((k) => k !== key && !(set.set_metrics[k] ?? "").trim());
                                            if (nextKey) setTimeout(() => {
                                              const el = document.querySelector<HTMLInputElement>(`[data-ps-set="${ex.id}:${si}:${nextKey}"]`);
                                              el?.focus();
                                              el?.select();
                                            }, 80);
                                          }}>
                                          {v}{PS_METRIC_META[key].unit}
                                        </button>
                                      ))}
                                    </div>
                                  );
                                })()}
                                {!completionOnly && repMetrics.length > 0 && (
                                  Array.from({ length: Math.max(1, set.rep_metrics.length) }).map((_, ri) => (
                                    <div key={ri} style={s.psRepRow}>
                                      <span style={s.repLabelPS}>R{ri + 1}</span>
                                      {repMetrics.map((key) => (
                                        <label key={key} style={s.psRepBox}>
                                          <input
                                            key={`rm-${ex.id}-${si}-${ri}-${key}-${set.rep_metrics[ri]?.[key] ?? ""}`}
                                            defaultValue={set.rep_metrics[ri]?.[key] ?? ""}
                                            inputMode="decimal" placeholder={PS_METRIC_META[key].placeholder}
                                            style={s.setInput}
                                            onFocus={() => setLoadFocus(null)}
                                            onBlur={(e) => { if (e.target.value !== (set.rep_metrics[ri]?.[key] ?? "")) setRM(si, ri, key, e.target.value); }}
                                          />
                                          <span style={s.psRepUnit}>{PS_METRIC_META[key].short}</span>
                                        </label>
                                      ))}
                                    </div>
                                  ))
                                )}
                              </div>
                            ))}
                            {(() => {
                              const last = log[log.length - 1];
                              const canRemove = log.length > 1 && !!last && !last.done && !psSetHasData(last);
                              return (
                                <div style={s.addRemoveRow}>
                                  <button onClick={() => handlePSAddSet(activeSess.id, ex.id, log, reps)} style={s.addSetBtn} title="Add another set">
                                    <span style={s.addSetPlus}>＋</span> Add set
                                  </button>
                                  {canRemove && (
                                    <button onClick={() => handlePSRemoveLastSet(activeSess.id, ex.id, log)} style={s.removeSetBtn} title="Remove the empty last set">
                                      − Remove
                                    </button>
                                  )}
                                </div>
                              );
                            })()}
                          </div>
                        )}
                      </div>
                    );
  };

  return (
    <div style={s.page}>
      {/* Header */}
      <div style={s.header}>
        <h1 style={s.title}>Live Group</h1>
        <div style={s.headerRight}>
          <div style={s.modeToggle}>
            <button style={{ ...s.modeBtn, ...(mode === "starred" ? s.modeBtnActive : {}) }}
              onClick={() => changeMode("starred")}>★ Starred</button>
            <button style={{ ...s.modeBtn, ...(mode === "group" ? s.modeBtnActive : {}) }}
              onClick={() => changeMode("group")}><Icon name="users" size={14} style={{ marginRight: 5 }} />Group</button>
          </div>
          {mode === "group" && groups.length > 0 && (
            <select style={s.groupSelect} value={selGroup || groups[0]}
              onChange={(e) => changeGroup(e.target.value)}>
              {groups.map((g) => <option key={g} value={g}>{g}</option>)}
            </select>
          )}
          {mode === "group" && groups.length === 0 && (
            <span style={{ fontSize: 12, color: "var(--mute)" }}>No groups set on athletes</span>
          )}
          {mode === "group" && challengesEnabled && (
            <button style={s.refreshBtn} disabled={control.readOnly} onClick={() => setChallengePanelOpen(true)} title="Launch a challenge" aria-label="Launch a challenge"><Icon name="flag" size={16} /></button>
          )}
          {tvAllowed && tv && (
            <button
              style={{ ...s.refreshBtn, display: "inline-flex", alignItems: "center", gap: 6, ...(tvOnScreen ? { borderColor: "var(--accent)", color: "var(--accent)", background: "var(--accent-dim)" } : {}) }}
              disabled={tvBusy}
              onClick={() => tvAction(tvOnScreen ? "hide" : "show")}
              title={tvOnScreen ? "On the Gym Screen - tap to hide this session" : "Show everyone's progress on the Gym Screen now"}
              aria-pressed={tvOnScreen}
            >
              <Icon name="tv" size={16} />{tvOnScreen && <span style={{ fontSize: 12, fontWeight: 700 }}>On TV</span>}
            </button>
          )}
          <button style={s.refreshBtn} onClick={load} title="Refresh">↻</button>
        </div>
      </div>

      {error && <div style={s.errorBox}>{error}</div>}

      {tv && tv.status !== "off" && (
        <div style={s.lockBanner}>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
            <Icon name="tv" size={16} />
            {tv.status === "hidden"
              ? "This session is hidden from the Gym Screen. A later session today will still show."
              : tv.status === "shown"
                ? `On the Gym Screen now. It goes back to the slides if no one logs a set for ${tv.idleMinutes} minutes.`
                : `On the Gym Screen: ${tv.sessionsLogging} ${tv.sessionsLogging === 1 ? "session" : "sessions"} logging${tv.lastLoggedAt ? `, last set ${minutesAgo(tv.lastLoggedAt)}` : ""}. Back to the slides ${tv.idleMinutes} minutes after the last set.`}
          </span>
          <span style={{ display: "inline-flex", gap: 8 }}>
            <a style={{ ...s.refreshBtn, fontSize: 13, textDecoration: "none" }} href="/community?tab=screen">Screens</a>
            {tv.status === "hidden"
              ? <button style={s.lockBtn} disabled={tvBusy} onClick={() => tvAction("show")}>Show again</button>
              : <button style={{ ...s.refreshBtn, fontSize: 13 }} disabled={tvBusy} onClick={() => tvAction("hide")}>Hide this session</button>}
          </span>
        </div>
      )}

      {/* Device control (plan device limit) */}
      {control.state === "handover" && (
        <div style={s.lockBanner}>
          <span>Saving your last changes before Live Group moves to {control.displacedBy ? describeDevice(control.displacedBy) : "another device"}…</span>
        </div>
      )}
      {control.state === "displaced" && (
        <div style={s.lockBanner}>
          <span>
            Live Group continued on {control.displacedBy ? describeDevice(control.displacedBy) : "another device"}. You can still watch here.
            {control.handoverUnsent > 0 && ` ${control.handoverUnsent} change${control.handoverUnsent === 1 ? "" : "s"} from this device ${control.handoverUnsent === 1 ? "is" : "are"} still waiting for a connection and will save automatically.`}
          </span>
          <button style={s.lockBtn} onClick={handleTakeOver}>Take back</button>
        </div>
      )}
      {control.state === "viewOnly" && (
        <div style={s.lockBanner}>
          <span>View only{control.others[0] ? ` — Live Group is running on ${describeDevice(control.others[0])}` : ""}.</span>
          <button style={s.lockBtn} onClick={handleTakeOver}>Take over</button>
        </div>
      )}
      {queue.pending > 0 && (
        <div style={s.queueNote}>
          <Icon name="hourglass" size={14} style={{ marginRight: 5 }} />{queue.pending} change{queue.pending === 1 ? "" : "s"} waiting for a connection — {queue.pending === 1 ? "it'll" : "they'll"} save automatically.
        </div>
      )}
      {queue.failed.length > 0 && (
        <div style={s.errorBox}>
          {queue.failed.length} change{queue.failed.length === 1 ? "" : "s"} from this device couldn&apos;t be saved
          {queue.failed.some((f) => f.notActive)
            ? " because they were made after Live Group moved to another device. Check those sets and re-enter them if needed."
            : ` (${queue.failed[0].error}).`}
          {" "}
          <button style={s.dismissBtn} onClick={clearLiveFailed}>Dismiss</button>
        </div>
      )}
      {hiddenByCap > 0 && (
        <div style={s.capNote}>
          Showing {shownAthletes.length} of {eligibleAthletes.length}. {athleteCapMessage(limits)}{" "}
          <a href={UPGRADE_HREF} style={s.upgradeLink}>Upgrade</a>
        </div>
      )}

      {shownAthletes.length === 0 ? (
        <div style={s.empty}>
          {mode === "starred"
            ? "No athletes starred. Open an athlete's page and tap ☆ to add them."
            : `No athletes in group "${selGroup || groups[0]}".`}
        </div>
      ) : (
        <>
          {/* Athlete tabs */}
          <div style={s.tabBar} ref={tabBarRef}>
            {shownAthletes.map((athlete) => {
              const sess = getActiveSession(athlete.id);
              const isActive = athlete.id === (activeTab || shownAthletes[0]?.id);
              const tm = TYPE_META[sess?.type ?? "strength"];
              return (
                <button key={athlete.id} data-id={athlete.id}
                  style={{ ...s.tab, ...(isActive ? { ...s.tabActive, borderBottomColor: tm.color } : {}) }}
                  onClick={() => changeTab(athlete.id)}>
                  {athlete.name.split(" ")[0]}
                  {sess && <span style={{ ...s.tabDot, background: tm.color }} />}
                </button>
              );
            })}
          </div>

          {/* Active athlete panel */}
          {activeAthlete && (
            <div style={s.panel}>
              {/* Athlete name + session selector */}
              <div style={s.panelHead}>
                <div>
                  <div style={s.panelName}>{activeAthlete.name}</div>
                  {activeAthlete.group && <div style={s.panelGroup}>{activeAthlete.group}</div>}
                </div>
                <div style={s.sesRow}>
                  {dayChoices.length > 1 || (!activeSess && dayChoices.length > 0) ? (
                    <select style={s.sesSelect} value={daySessions[0]?.id ?? ""}
                      onChange={(e) => setSessionPin(activeAthlete.id, e.target.value || null)}>
                      {!activeSess && <option value="">No upcoming sessions</option>}
                      {dayChoices.map((d) => (
                        <option key={d.date} value={d.sessions[0].id}>
                          {d.date === lastDay ? "Last workout · " : ""}{fmtDate(d.date)} - {d.sessions.map((x) => x.name || "Session").join(" + ")}
                          {d.date === lastDay ? ` (${exercisesDone(d.sessions).done}/${exercisesDone(d.sessions).total} done)` : ""}
                        </option>
                      ))}
                    </select>
                  ) : multiDay ? (
                    <div style={s.sesSingle}>{fmtDate(daySessions[0].date)} - {daySessions.length} sessions</div>
                  ) : activeSess ? (
                    <div style={s.sesSingle}>{fmtDate(activeSess.date)} - {activeSess.name}</div>
                  ) : (
                    <div style={s.sesNone}>No upcoming sessions</div>
                  )}
                  {activeSess && !multiDay && (
                    <button
                      style={{ ...s.noteBtn, ...(activeSess.session_notes?.trim() ? s.noteBtnActive : {}) }}
                      disabled={control.readOnly}
                      onClick={() => openSessionNote(activeSess)}
                      title={activeSess.session_notes?.trim() ? "Edit session note" : "Add session note"}
                    >
                      <Icon name="note" size={14} style={{ marginRight: 5 }} />{activeSess.session_notes?.trim() ? "Session note" : "Add note"}
                    </button>
                  )}
                  {checkinEnabled && (
                    <button style={s.noteBtn} onClick={() => setCheckInOpen(true)} title="Session check-in" aria-label="Session check-in">
                      <Icon name="check-circle" size={15} />
                    </button>
                  )}
                  {activeSess && !multiDay && (
                    <button style={s.openBtn}
                      onClick={() => router.push(`/athletes/${activeAthlete.id}/sessions/${activeSess.id}`)}>
                      Open full session →
                    </button>
                  )}
                </div>
              </div>

              {lookingBack && (() => {
                const { done, total } = exercisesDone(daySessions);
                const ago = Math.round((Date.parse(todayISO()) - Date.parse(daySessions[0].date)) / 864e5);
                return (
                  <div style={s.lookBack}>
                    <span>
                      <b>{daySessions[0].date === lastDay ? "Last workout" : "Past session"}</b> · {fmtDate(daySessions[0].date)}
                      {ago > 1 ? ` (${ago} days ago)` : ""} · {done} of {total} exercise{total === 1 ? "" : "s"} completed
                    </span>
                    <button style={s.lookBackBtn} onClick={() => setSessionPin(activeAthlete.id, null)}>Back to today</button>
                  </div>
                );
              })()}

              {daySessions.map((activeSess, dayIdx) => {
              const meta = TYPE_META[activeSess.type ?? "strength"];
              return (
              <div key={activeSess.id} style={multiDay ? s.daySession : undefined}>
              {multiDay && (
                <div style={s.daySessionHead}>
                  <div style={s.daySessionName}>
                    <span style={s.daySessionCount}>{dayIdx + 1}/{daySessions.length}</span>
                    {activeSess.name || "Session"}
                  </div>
                  <div style={s.sesRow}>
                    <button
                      style={{ ...s.noteBtn, ...(activeSess.session_notes?.trim() ? s.noteBtnActive : {}) }}
                      disabled={control.readOnly}
                      onClick={() => openSessionNote(activeSess)}
                      title={activeSess.session_notes?.trim() ? "Edit session note" : "Add session note"}
                    >
                      <Icon name="note" size={14} style={{ marginRight: 5 }} />{activeSess.session_notes?.trim() ? "Session note" : "Add note"}
                    </button>
                    <button style={s.openBtn}
                      onClick={() => router.push(`/athletes/${activeAthlete.id}/sessions/${activeSess.id}`)}>
                      Open full session →
                    </button>
                  </div>
                </div>
              )}
              {/* Everything editable below is locked while another
                  device controls Live Group (rows still expand). */}
              <fieldset disabled={control.readOnly} style={s.lockFieldset}>
              {activeSess && (
                <div style={{ ...s.typeBadge, background: meta.dim, color: meta.color }}>
                  {meta.label}
                </div>
              )}

              {/* Exercise list */}
              {activeSess && activeSess.type === "strength" && (
                <div style={s.exList}>
                  {(activeSess.exercises ?? []).length === 0 && (
                    <div style={s.noEx}>No exercises in this session yet.</div>
                  )}
                  {(activeSess.exercises ?? []).map((ex, i) => {
                    if (isPSRow(ex, activeSess.type)) return renderPSExercise(activeSess, ex);
                    const isExpanded = expandedEx === ex.id;
                    const doneSets  = (ex.log ?? []).filter((l) => l.done).length;
                    const totalSets = ex.log?.length ?? 0;
                    // Same rule as the athlete app and coach session
                    // builder - a bodyweight exercise has no weight to
                    // enter, and a time-based one (e.g. a plank hold)
                    // needs a Time column, not Reps. Without this,
                    // every exercise showed kg + reps regardless of
                    // how it was actually prescribed.
                    // Banded / assisted work logs the band used instead of kg.
                    const bandMode = isBandExercise(ex, bands);
                    const showWeight = bandMode || !(ex.is_bodyweight || isMiniBandExercise(ex.name));
                    const timeMode = (ex.time ?? "").trim().length > 0;
                    const completionOnly = !!ex.completion_only;
                    const showVelocity = !!ex.track_velocity && !completionOnly;
                    const showPause = !!ex.track_pause && !completionOnly && !timeMode;
                    const setGridCols = completionOnly
                      ? "32px 44px"
                      : [showWeight ? "1fr" : "", "1fr", showVelocity ? "1fr" : "", showPause ? "1fr" : "", "40px", "44px"]
                          .filter(Boolean).join(" ").replace(/^/, "32px ");
                    // What the athlete actually did last time on this
                    // exercise, so the coach doesn't have to leave
                    // Live Group and dig through past sessions to see
                    // what to load the bar with.
                    const prevEx = findPreviousExercise(sessions, activeAthlete.id, ex.name, activeSess.date);
                    const prevLabel = formatPrevSets(prevEx);
                    // Two independent, data-driven complements to the
                    // coach's own 👍/👎 call below: the single best set
                    // (heaviest load, or reps/time when there's no load)
                    // and total tonnage across every completed set - a
                    // coach adding an extra working set at the same
                    // weight raises total load even though the best-set
                    // comparison alone would read "same". Total stays
                    // null (and hidden) for bodyweight/time-mode
                    // exercises, where there's no weight to sum.
                    const bestSignal = computeBestSetSignal(ex, prevEx);
                    const totalSignal = computeTotalLoadSignal(ex, prevEx);
                    // Before any set is ticked done this session there's
                    // nothing yet to compare - fall back to what the
                    // coach recorded last time instead of showing
                    // nothing, in the same line slot the real signal
                    // will take over once data comes in.
                    const expectedProgress = !bestSignal && !totalSignal ? (prevEx?.progress || null) : null;
                    return (
                      <div key={ex.id} style={{ ...s.exBlock, ...(isExpanded ? s.exBlockActive : {}) }}>
                        {/* Clickable exercise header row */}
                        <div style={{ ...s.exRow, ...(isMobile ? s.exRowMobile : {}) }} onClick={() => setExpandedEx(isExpanded ? null : ex.id)}>
                          <span style={s.exOrder}>{ex.order || String(i + 1)}</span>
                          <div style={s.exMeta}>
                            <span style={{ ...s.exName, ...(isMobile ? s.exNameMobile : {}), ...(isExpanded ? s.exNameActive : {}) }}>{ex.name || "-"}</span>
                            {(ex.sets || ex.reps || ex.time || ex.target_load) && (
                              <span style={s.exPrescription}>
                                {[ex.sets ? `${ex.sets}×` : "", ex.time || ex.reps, ex.target_load]
                                  .filter(Boolean).join(" ")}
                              </span>
                            )}
                            {prevLabel && (
                              <span style={s.exPrevLine}>Last: {prevLabel}</span>
                            )}
                            {expectedProgress === "yes" && (
                              <span style={{ ...s.exProgression, ...s.exProgressionUp }}><Icon name="lightbulb" size={12} style={{ marginRight: 4 }} />Marked ready to progress last time</span>
                            )}
                            {expectedProgress === "no" && (
                              <span style={{ ...s.exProgression, ...s.exProgressionSame }}><Icon name="lightbulb" size={12} style={{ marginRight: 4 }} />Marked not ready to progress last time</span>
                            )}
                            {bestSignal && (
                              <span style={{ ...s.exProgression, ...progressionDirStyle(bestSignal.direction) }}>
                                {progressionArrow(bestSignal.direction)} Best: {bestSignal.label}
                              </span>
                            )}
                            {totalSignal && (
                              <span style={{ ...s.exProgression, ...progressionDirStyle(totalSignal.direction) }}>
                                {progressionArrow(totalSignal.direction)} Total: {totalSignal.label}
                              </span>
                            )}
                          </div>
                          <div style={{ ...s.exRight, ...(isMobile ? s.exRightMobile : {}) }}>
                            {/* Compact dots */}
                            <div style={s.dotsRow}>
                              <div style={s.dots}>
                                {(ex.log ?? []).map((set, si) => (
                                  <button key={si}
                                    title={
                                      showWeight && set.weight ? (bandMode ? set.weight : `${set.weight}kg`)
                                      : timeMode && set.time ? `${set.time}s`
                                      : `Set ${si + 1}`
                                    }
                                    onClick={(e) => { e.stopPropagation(); handleToggleDot(activeSess.id, ex.id, si, ex.log ?? [], oneRmTargets[ex.id]?.[si] ?? null); }}
                                    style={{ ...s.dot, ...(set.done ? s.dotOn : {}) }} />
                                ))}
                              </div>
                              <span style={s.setCount}>{doneSets}/{totalSets}</span>
                              {!isMobile && <span style={s.chevron}>{isExpanded ? "▴" : "▾"}</span>}
                            </div>
                            {/* Coach's own progress call - no prompt,
                                just tap. Toggles off on a repeat tap.
                                Stacked below the dots on mobile so the
                                exercise name isn't squeezed for space. */}
                            <div style={s.thumbRow} onClick={(e) => e.stopPropagation()}>
                              <button
                                title="Swap exercise / change sets, reps, or time"
                                onClick={() => openEditExercise(activeSess.id, ex)}
                                style={s.thumbBtn}>
                                ✏️
                              </button>
                              <button
                                title={ex.notes?.trim() ? "Edit exercise note" : "Add exercise note"}
                                onClick={() => openExerciseNote(activeSess.id, ex)}
                                style={{ ...s.exNoteBtn, ...(ex.notes?.trim() ? s.thumbBtnNoted : {}) }}>
                                <Icon name="file-text" size={13} />Note
                              </button>
                              <button
                                title="Athlete could progress this next time"
                                onClick={() => handleSetProgress(activeSess.id, ex.id, "yes")}
                                style={{ ...s.thumbBtn, ...(ex.progress === "yes" ? s.thumbBtnYes : {}) }}>
                                👍
                              </button>
                              <button
                                title="Not ready to progress this yet"
                                onClick={() => handleSetProgress(activeSess.id, ex.id, "no")}
                                style={{ ...s.thumbBtn, ...(ex.progress === "no" ? s.thumbBtnNo : {}) }}>
                                👎
                              </button>
                              {isMobile && <span style={s.chevron}>{isExpanded ? "▴" : "▾"}</span>}
                            </div>
                          </div>
                        </div>

                        {/* Expanded set editor */}
                        {isExpanded && (
                          <div style={s.setEditor}>
                            <div style={{ ...s.setHeaderRow, gridTemplateColumns: setGridCols }}>
                              <span style={s.setColLabel}>Set</span>
                              {!completionOnly && showWeight && <span style={s.setColLabel}>{bandMode ? "Band" : "Weight (kg)"}</span>}
                              {!completionOnly && <span style={s.setColLabel}>{timeMode ? "Time (s)" : "Reps"}</span>}
                              {showVelocity && <span style={s.setColLabel}>Speed (m/s)</span>}
                              {showPause && <span style={s.setColLabel}>Pause (s)</span>}
                              {!completionOnly && <span style={s.setColLabel} />}
                              <span style={s.setColLabel}>Done</span>
                            </div>
                            {(ex.log ?? []).map((set, si) => completionOnly ? (
                              <div key={si} style={{ ...s.setRow, gridTemplateColumns: setGridCols }}>
                                <span style={s.setNum}>{si + 1}</span>
                                <button
                                  onClick={() => handleLogChange(activeSess.id, ex.id, si, { done: !set.done })}
                                  style={{ ...s.doneBtn, ...(set.done ? s.doneBtnOn : {}) }}>
                                  ✓
                                </button>
                              </div>
                            ) : (
                              <Fragment key={si}>
                              <div style={{ ...s.setRow, gridTemplateColumns: setGridCols }}>
                                <span style={s.setNum}>{si + 1}</span>
                                {showWeight && bandMode && (
                                  <select
                                    value={bandOf(set.weight, bands) ? bandLabel(bandOf(set.weight, bands)!) : ""}
                                    onChange={(e) => {
                                      const v = e.target.value;
                                      const patch: Partial<SetLog> = { weight: v, done: v ? true : set.done };
                                      const singleRep = singleRepValue(repsForSet(ex.reps, si));
                                      if (v && !set.reps.trim() && singleRep) patch.reps = singleRep;
                                      handleLogChange(activeSess.id, ex.id, si, patch);
                                    }}
                                    aria-label={`Band for set ${si + 1}`}
                                    style={{ ...s.setInput, padding: "0 4px", borderLeft: `4px solid ${(bandOf(set.weight, bands) ?? bandOf(ex.target_load, bands))?.colour ?? "var(--line)"}` }}
                                  >
                                    <option value="">{bandOf(ex.target_load, bands)?.name ?? "Band"}</option>
                                    {bands.map((b) => <option key={b.name} value={bandLabel(b)}>{b.name}</option>)}
                                  </select>
                                )}
                                {showWeight && !bandMode && (
                                  <input
                                    key={`w-${ex.id}-${si}-${set.weight}`}
                                    defaultValue={set.weight}
                                    type="number"
                                    step="0.5"
                                    placeholder={oneRmTargets[ex.id]?.[si] != null ? String(oneRmTargets[ex.id][si]) : (ex.target_load || "kg")}
                                    inputMode="decimal"
                                    style={s.setInput}
                                    onFocus={() => setLoadFocus(`${ex.id}:${si}`)}
                                    onBlur={(e) => {
                                      const v = e.target.value;
                                      if (v === set.weight) return;
                                      const willBeDone = v.trim().length > 0 ? true : set.done;
                                      const patch: Partial<SetLog> = { weight: v, done: willBeDone };
                                      // Tabbing forward into the reps box for this same set
                                      // is a normal keyboard move, not "leaving the set" - the
                                      // reps box's own key includes set.reps, so filling it in
                                      // here would remount it out from under the incoming Tab
                                      // focus. Skip the carry-over in that case and let the reps
                                      // box's own onBlur below fill it in once it's actually left.
                                      const tabbingIntoReps = e.relatedTarget instanceof HTMLElement
                                        && e.relatedTarget.id === `reps-${ex.id}-${si}`;
                                      const singleRep = singleRepValue(repsForSet(ex.reps, si));
                                      if (willBeDone && !tabbingIntoReps && !set.reps.trim() && singleRep) patch.reps = singleRep;
                                      handleLogChange(activeSess.id, ex.id, si, patch);
                                    }}
                                  />
                                )}
                                {timeMode ? (
                                  <input
                                    key={`t-${ex.id}-${si}-${set.time}`}
                                    data-after-load={`${ex.id}:${si}`}
                                    defaultValue={set.time ?? ""}
                                    type="number"
                                    placeholder={ex.time || "sec"}
                                    inputMode="numeric"
                                    style={s.setInput}
                                    onBlur={(e) => {
                                      const v = e.target.value;
                                      if (v === (set.time ?? "")) return;
                                      handleLogChange(activeSess.id, ex.id, si, { time: v, done: v.trim().length > 0 ? true : set.done });
                                    }}
                                  />
                                ) : (
                                  <input
                                    id={`reps-${ex.id}-${si}`}
                                    key={`r-${ex.id}-${si}-${set.reps}`}
                                    defaultValue={set.reps}
                                    type="number"
                                    placeholder={repsForSet(ex.reps, si) || "-"}
                                    inputMode="numeric"
                                    style={s.setInput}
                                    onBlur={(e) => {
                                      const v = e.target.value;
                                      if (v === set.reps) {
                                        // Weight's onBlur deliberately skipped carrying over the
                                        // prescribed reps when tabbing forward into this box
                                        // (see there) - if it's still empty now that it's
                                        // actually being left, fill it in here instead.
                                        const singleRep = singleRepValue(repsForSet(ex.reps, si));
                                        if (set.done && !v.trim() && singleRep) {
                                          handleLogChange(activeSess.id, ex.id, si, { reps: singleRep });
                                        }
                                        return;
                                      }
                                      handleLogChange(activeSess.id, ex.id, si, { reps: v, done: v.trim().length > 0 ? true : set.done });
                                    }}
                                  />
                                )}
                                {showVelocity && (
                                  <input
                                    key={`v-${ex.id}-${si}-${set.velocity}`}
                                    defaultValue={set.velocity ?? ""}
                                    type="number"
                                    step="0.01"
                                    placeholder={ex.target_velocity ? `${ex.target_velocity} m/s` : "m/s"}
                                    inputMode="decimal"
                                    style={s.setInput}
                                    onBlur={(e) => {
                                      const v = e.target.value;
                                      if (v === (set.velocity ?? "")) return;
                                      handleLogChange(activeSess.id, ex.id, si, { velocity: v });
                                    }}
                                  />
                                )}
                                {showPause && (
                                  <input
                                    key={`p-${ex.id}-${si}-${set.pause}`}
                                    defaultValue={set.pause ?? ""}
                                    type="number"
                                    step="0.5"
                                    placeholder={ex.target_pause ? `${ex.target_pause}s` : "pause"}
                                    inputMode="numeric"
                                    style={s.setInput}
                                    onBlur={(e) => {
                                      const v = e.target.value;
                                      if (v === (set.pause ?? "")) return;
                                      handleLogChange(activeSess.id, ex.id, si, { pause: v });
                                    }}
                                  />
                                )}
                                {(() => {
                                  const prev = si > 0 ? (ex.log ?? [])[si - 1] : null;
                                  const hasPrev = !!prev && (prev.weight?.trim() || prev.reps?.trim() || prev.time?.trim());
                                  return (
                                    <button
                                      title={hasPrev ? "Copy the previous set" : undefined}
                                      disabled={!hasPrev}
                                      onClick={() => {
                                        if (!prev) return;
                                        const patch: Partial<SetLog> = { done: true };
                                        if (showWeight) patch.weight = prev.weight;
                                        if (timeMode) patch.time = prev.time;
                                        else patch.reps = prev.reps;
                                        if (showVelocity && (prev.velocity ?? "").trim()) patch.velocity = prev.velocity;
                                        if (showPause && (prev.pause ?? "").trim()) patch.pause = prev.pause;
                                        handleLogChange(activeSess.id, ex.id, si, patch);
                                      }}
                                      style={{ ...s.repeatBtn, ...(hasPrev ? {} : s.repeatBtnDisabled) }}>
                                      ↻
                                    </button>
                                  );
                                })()}
                                <button
                                  onClick={() => handleToggleDot(activeSess.id, ex.id, si, ex.log ?? [], oneRmTargets[ex.id]?.[si] ?? null, ex.reps)}
                                  style={{ ...s.doneBtn, ...(set.done ? s.doneBtnOn : {}) }}>
                                  {set.done ? "✓" : "○"}
                                </button>
                              </div>
                              {(() => {
                                if (!showWeight || bandMode || set.done || loadFocus !== `${ex.id}:${si}`) return null;
                                const lastKg = (prevEx?.log ?? []).filter((l) => l.done).map((l) => parseFloat(l.weight)).filter((n) => n > 0);
                                const picks = guessLoads(
                                  { ...ex, computed_targets: oneRmTargets[ex.id] ?? undefined },
                                  si,
                                  lastKg,
                                  resolveIncrements(activeAthlete.load_increments, orgIncrements)
                                );
                                if (!picks.length) return null;
                                return (
                                  <div style={s.quickLoads}>
                                    <span style={s.quickLoadLabel}>Quick pick:</span>
                                    {picks.map((kg) => (
                                      <button
                                        key={kg}
                                        type="button"
                                        style={s.quickLoadBtn}
                                        onClick={() => {
                                          const patch: Partial<SetLog> = { weight: String(kg), done: true };
                                          const singleRep = singleRepValue(repsForSet(ex.reps, si));
                                          if (!set.reps.trim() && singleRep) patch.reps = singleRep;
                                          setLoadFocus(null);
                                          handleLogChange(activeSess.id, ex.id, si, patch);
                                          // On to this set's reps (or time), highlighted, ready to change.
                                          setTimeout(() => {
                                            const next = document.getElementById(`reps-${ex.id}-${si}`) as HTMLInputElement | null
                                              ?? document.querySelector<HTMLInputElement>(`[data-after-load="${ex.id}:${si}"]`);
                                            next?.focus();
                                            next?.select();
                                          }, 80);
                                        }}
                                      >
                                        {kg}kg
                                      </button>
                                    ))}
                                  </div>
                                );
                              })()}
                              </Fragment>
                            ))}
                            {(() => {
                              const log = ex.log ?? [];
                              const last = log[log.length - 1];
                              const canRemove = log.length > 1 && !!last && !last.done && !setHasData(last);
                              return (
                                <div style={s.addRemoveRow}>
                                  <button
                                    onClick={() => handleAddSet(activeSess.id, ex.id)}
                                    style={s.addSetBtn}
                                    title="Add another set"
                                  >
                                    <span style={s.addSetPlus}>＋</span> Add set
                                  </button>
                                  {canRemove && (
                                    <button
                                      onClick={() => handleRemoveLastSet(activeSess.id, ex.id)}
                                      style={s.removeSetBtn}
                                      title="Remove the empty last set"
                                    >
                                      − Remove
                                    </button>
                                  )}
                                </div>
                              );
                            })()}
                          </div>
                        )}
                      </div>
                    );
                  })}
                  <button style={s.addExBtn} onClick={() => openAddExercise(activeSess.id)}>
                    + Add exercise
                  </button>
                </div>
              )}

              {activeSess && (activeSess.type === "hyrox" || activeSess.type === "cardio") && (
                <HyroxCardioLog
                  session={activeSess}
                  onPatch={(patch) => {
                    const field = activeSess.type === "hyrox" ? "hyrox_config" : "cardio_config";
                    const currentCfg: any = (activeSess as any)[field] ?? {};
                    const next = { ...currentCfg, ...patch };
                    setSessions((prev) => prev.map((sess) => sess.id !== activeSess.id ? sess : { ...sess, [field]: next } as Session));
                    saveOp({ kind: "session", sessionId: activeSess.id, patch: { [field]: next } });
                  }}
                  compact
                />
              )}

              {activeSess && activeSess.type === "power_speed" && (
                <div style={s.exList}>
                  {(activeSess.exercises ?? []).length === 0 && (
                    <div style={s.noEx}>No exercises in this session yet.</div>
                  )}
                  {(activeSess.exercises ?? []).map((ex) => renderPSExercise(activeSess, ex))}
                </div>
              )}

              </fieldset>

              {activeSess && activeSess.type !== "strength" && activeSess.type !== "hyrox" && activeSess.type !== "cardio" && activeSess.type !== "power_speed" && (
                <div style={s.noEx}>
                  {meta.label} session - use "Open full session" above for the timer &amp; log.
                </div>
              )}
              </div>
              );
              })}

              {!activeSess && (
                <div style={s.noEx}>
                  No upcoming sessions.{" "}
                  <span style={{ color: "var(--accent)", cursor: "pointer" }}
                    onClick={() => router.push(`/athletes/${activeAthlete.id}`)}>
                    Open athlete page →
                  </span>
                </div>
              )}
            </div>
          )}
        </>
      )}

      {control.state === "full" && (
        <div style={s.noteOverlay}>
          <div style={s.notePanel}>
            <div style={s.noteTitle}>
              {control.others[0]
                ? `Live Group is running on ${describeDevice(control.others[0])}${control.others.length > 1 ? ` and ${control.others.length - 1} other device${control.others.length > 2 ? "s" : ""}` : ""}. Take over here?`
                : "Live Group is running on another device. Take over here?"}
            </div>
            <div style={s.noteBtns}>
              <button style={s.noteCancelBtn} onClick={control.viewOnly}>View only</button>
              <button style={s.noteSaveBtn} onClick={handleTakeOver}>Take over</button>
            </div>
            {control.upsell && (
              <div style={s.upsellText}>
                {control.upsell}{" "}
                <a href={UPGRADE_HREF} style={s.upgradeLink}>Upgrade</a>
              </div>
            )}
          </div>
        </div>
      )}

      {checkInOpen && <CheckInModal onClose={() => setCheckInOpen(false)} />}

      {challengePanelOpen && (
        <LiveChallengePanel matchGroupName={selGroup || groups[0]} onClose={() => setChallengePanelOpen(false)} />
      )}

      {noteModal && (
        <div style={s.noteOverlay} onClick={closeNoteModal}>
          <div style={s.notePanel} onClick={(e) => e.stopPropagation()}>
            <div style={s.noteTitle}>
              {noteModal.kind === "session" ? "Session note" : `Note - ${noteModal.exerciseName}`}
            </div>
            <textarea
              autoFocus
              value={noteDraft}
              onChange={(e) => setNoteDraft(e.target.value)}
              placeholder={noteModal.kind === "session" ? "Note for this session…" : "Coaching cue for this exercise…"}
              style={s.noteTextarea}
            />
            <div style={s.noteBtns}>
              <button style={s.noteCancelBtn} onClick={closeNoteModal}>Cancel</button>
              <button style={{ ...s.noteSaveBtn, opacity: savingNote ? 0.6 : 1 }} disabled={savingNote} onClick={saveNote}>
                {savingNote ? "Saving…" : "Save"}
              </button>
            </div>
          </div>
        </div>
      )}

      {editModal && (
        <div style={s.noteOverlay} onClick={closeEditExercise}>
          <div style={s.notePanel} onClick={(e) => e.stopPropagation()}>
            <div style={s.noteTitle}>{editModal.exercise ? "Edit exercise" : "Add exercise"}</div>
            <div style={s.editFieldLabel}>Name</div>
            <div style={s.editNameWrap}>
              <input
                autoFocus
                value={editDraft.name}
                onChange={(e) => { setEditDraft((d) => ({ ...d, name: e.target.value })); setEditNameDropdownOpen(true); }}
                // Only opens on typing (or an empty name) - opening on focus
                // covered the Sets / Reps-Time row the moment the box opened.
                onFocus={() => { if (!editDraft.name.trim()) setEditNameDropdownOpen(true); }}
                onBlur={() => setTimeout(() => setEditNameDropdownOpen(false), 150)}
                style={s.editInput}
              />
              {editNameDropdownOpen && editNameQuery && editNameMatches.length > 0 && (
                <div style={s.editNameDropdown}>
                  {editNameMatches.map((entry) => (
                    <button
                      key={entry.id}
                      style={s.editNameDropdownItem}
                      onMouseDown={(e) => { e.preventDefault(); applyEditLibraryPreset(entry); }}
                    >
                      {entry.name}
                    </button>
                  ))}
                </div>
              )}
            </div>
            <div style={s.editRow}>
              <div style={{ flex: 1 }}>
                <div style={s.editFieldLabelRow}>
                  <div style={s.editFieldLabel}>Sets</div>
                </div>
                <input
                  value={editDraft.sets}
                  onChange={(e) => setEditDraft((d) => ({ ...d, sets: e.target.value }))}
                  inputMode="numeric"
                  style={s.editInput}
                />
              </div>
              <div style={{ flex: 2 }}>
                <div style={s.editFieldLabelRow}>
                  <div style={s.editFieldLabel}>Reps / Time</div>
                  <div style={s.editModeToggle}>
                    <button
                      style={{ ...s.editModeBtn, ...(editDraft.mode === "reps" ? s.editModeBtnActive : {}) }}
                      onClick={() => setEditDraft((d) => ({ ...d, mode: "reps" }))}>
                      Reps
                    </button>
                    <button
                      style={{ ...s.editModeBtn, ...(editDraft.mode === "time" ? s.editModeBtnActive : {}) }}
                      onClick={() => setEditDraft((d) => ({ ...d, mode: "time" }))}>
                      Time
                    </button>
                  </div>
                </div>
                <input
                  value={editDraft.mode === "reps" ? editDraft.reps : editDraft.time}
                  onChange={(e) => setEditDraft((d) => d.mode === "reps" ? { ...d, reps: e.target.value } : { ...d, time: e.target.value })}
                  placeholder={editDraft.mode === "reps" ? "e.g. 8" : "e.g. 45s"}
                  style={s.editInput}
                />
              </div>
            </div>
            <div style={s.editRow}>
              <div style={{ flex: 1 }}>
                <div style={s.editFieldLabel}>Rest</div>
                <input
                  value={editDraft.rest}
                  onChange={(e) => setEditDraft((d) => ({ ...d, rest: e.target.value }))}
                  placeholder="90s"
                  style={s.editInput}
                />
              </div>
              <div style={{ flex: 1 }}>
                <div style={s.editFieldLabel}>Load</div>
                <input
                  value={editDraft.target_load}
                  onChange={(e) => setEditDraft((d) => ({ ...d, target_load: e.target.value }))}
                  placeholder="e.g. 60kg"
                  style={s.editInput}
                />
              </div>
            </div>
            <div style={s.noteBtns}>
              <button style={s.noteCancelBtn} onClick={closeEditExercise}>Cancel</button>
              <button
                style={{ ...s.noteSaveBtn, opacity: !editDraft.name.trim() || savingEdit ? 0.6 : 1 }}
                disabled={!editDraft.name.trim() || savingEdit}
                onClick={saveEditExercise}
              >
                {savingEdit ? "Saving…" : editModal.exercise ? "Save" : "Add"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

const s: Record<string, React.CSSProperties> = {
  page:         { maxWidth: 860, padding: "0 0 40px" },
  header:       { display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, marginBottom: 16, flexWrap: "wrap" as const },
  title:        { fontFamily: "'Barlow Condensed', sans-serif", fontSize: 28, fontWeight: 700, margin: 0 },
  headerRight:  { display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" as const },
  modeToggle:   { display: "flex", border: "1px solid var(--line)", borderRadius: 8, overflow: "hidden" },
  modeBtn:      { background: "transparent", border: "none", color: "var(--mute)", padding: "7px 14px", fontSize: 12, fontWeight: 600, cursor: "pointer" },
  modeBtnActive:{ background: "var(--accent-dim)", color: "var(--accent)" },
  groupSelect:  { background: "var(--ink)", border: "1px solid var(--line)", color: "var(--text)", borderRadius: 8, padding: "7px 10px", fontSize: 13 },
  refreshBtn:   { background: "transparent", border: "1px solid var(--line)", color: "var(--mute)", borderRadius: 8, padding: "7px 12px", fontSize: 14, cursor: "pointer" },
  errorBox:     { background: "#2a0c0c", border: "1px solid #FF6B6B44", color: "#FF6B6B", borderRadius: 8, padding: "10px 12px", fontSize: 13, marginBottom: 16 },
  empty:        { color: "var(--mute)", fontSize: 14, padding: "40px 0", textAlign: "center" as const },
  tabBar:       { display: "flex", overflowX: "auto" as const, borderBottom: "1px solid var(--line)", marginBottom: 16, gap: 2, scrollbarWidth: "none" as const },
  tab:          { background: "transparent", border: "none", borderBottom: "2px solid transparent", color: "var(--mute)", padding: "10px 14px", fontSize: 13, fontWeight: 600, cursor: "pointer", display: "flex", alignItems: "center", gap: 6, whiteSpace: "nowrap" as const, flexShrink: 0 },
  tabActive:    { color: "var(--text)" },
  tabDot:       { width: 6, height: 6, borderRadius: "50%", flexShrink: 0 },
  panel:        { background: "var(--panel)", border: "1px solid var(--line)", borderRadius: 14, padding: 20, display: "flex", flexDirection: "column" as const, gap: 14 },
  panelHead:    { display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 12, flexWrap: "wrap" as const },
  panelName:    { fontSize: 20, fontWeight: 700, color: "var(--text)" },
  panelGroup:   { fontSize: 12, color: "var(--mute)", marginTop: 2 },
  sesRow:       { display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" as const },
  sesSelect:    { background: "var(--ink)", border: "1px solid var(--line)", color: "var(--text)", borderRadius: 8, padding: "7px 10px", fontSize: 13 },
  sesSingle:    { fontSize: 13, color: "var(--mute)" },
  daySession:   { borderTop: "1px solid var(--line)", paddingTop: 14, marginTop: 14 },
  daySessionHead: { display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 8, marginBottom: 10 },
  daySessionName: { display: "flex", alignItems: "center", gap: 8, fontSize: 15, fontWeight: 700, color: "var(--text)", minWidth: 0 },
  daySessionCount: { fontSize: 11, fontWeight: 700, color: "var(--mute)", border: "1px solid var(--line)", borderRadius: 6, padding: "2px 6px" },
  lookBack:     { display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap" as const, background: "var(--accent-dim)", border: "1px solid var(--accent)", borderRadius: 8, padding: "8px 12px", margin: "0 0 10px 0", fontSize: 13, color: "var(--text)" },
  lookBackBtn:  { background: "transparent", border: "1px solid var(--accent)", color: "var(--text)", borderRadius: 8, padding: "5px 10px", fontSize: 12, fontWeight: 600, cursor: "pointer" },
  sesNone:      { fontSize: 13, color: "var(--mute)", fontStyle: "italic" as const },
  openBtn:      { background: "var(--accent)", color: "#0a1420", border: "none", borderRadius: 8, padding: "8px 16px", fontSize: 13, fontWeight: 700, cursor: "pointer" },
  noteBtn:      { background: "transparent", border: "1px solid var(--line)", color: "var(--mute)", borderRadius: 8, padding: "8px 12px", fontSize: 12, fontWeight: 600, cursor: "pointer" },
  noteBtnActive:{ background: "var(--accent-dim)", borderColor: "var(--accent)", color: "var(--accent)" },
  typeBadge:    { fontSize: 11, fontWeight: 700, padding: "4px 10px", borderRadius: 6, alignSelf: "flex-start" as const },
  exList:       { display: "flex", flexDirection: "column" as const, gap: 6 },
  noEx:         { fontSize: 13, color: "var(--mute)", padding: "8px 0" },
  addExBtn:     { marginTop: 4, width: "100%", background: "transparent", border: "1px dashed var(--line)", color: "var(--mute)", borderRadius: 8, padding: "10px 0", fontSize: 13, cursor: "pointer" },
  // Border set as width/style/colour separately: mixing the "border"
  // shorthand with the active state's borderColor left a white border
  // (text colour) on an exercise after it was closed.
  exBlock:      { background: "var(--ink)", borderRadius: 10, overflow: "hidden", borderWidth: 2, borderStyle: "solid", borderColor: "transparent" },
  // The exercise being logged (expanded) - theme-colour border + name so
  // it's obvious which one you're entering sets for.
  exBlockActive: { borderColor: "var(--accent)", boxShadow: "0 0 0 3px var(--accent-dim)" },
  exNameActive: { color: "var(--accent)" },
  exRow:        { display: "flex", alignItems: "center", gap: 10, padding: "10px 12px", cursor: "pointer" },
  exOrder:      { fontSize: 12, fontWeight: 800, color: "var(--accent)", minWidth: 24, flexShrink: 0 },
  exMeta:       { display: "flex", flexDirection: "column" as const, flex: 1, minWidth: 0 },
  exName:       { fontSize: 14, fontWeight: 600, color: "var(--text)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" as const },
  exPrescription:{ fontSize: 11, color: "var(--mute)", marginTop: 1 },
  exPrevLine:   { fontSize: 11, color: "var(--accent)", marginTop: 1 },
  exProgression:     { fontSize: 11, fontWeight: 700, marginTop: 1, display: "block" },
  exProgressionUp:   { color: "var(--good)" },
  exProgressionDown: { color: "#ff7d7d" },
  exProgressionSame: { color: "var(--mute)" },
  exRight:      { display: "flex", alignItems: "center", gap: 8, flexShrink: 0 },
  // Stacks dots+count above thumbs instead of one long row, so exMeta
  // (the exercise name, flex:1 minWidth:0) gets more of the row's
  // width back on a narrow phone screen instead of being the only
  // thing that shrinks.
  // Phones: wrap long names instead of cutting them to "Bulga…".
  exNameMobile: { whiteSpace: "normal" as const },
  // Phones: name gets the full width, dots + buttons go on a line below.
  exRowMobile:  { flexWrap: "wrap" as const, rowGap: 6 },
  exRightMobile:{ flexBasis: "100%", justifyContent: "space-between", flexWrap: "wrap" as const, gap: 6 },
  dotsRow:      { display: "flex", alignItems: "center", gap: 8 },
  thumbRow:     { display: "flex", alignItems: "center", gap: 2 },
  thumbBtn:     { background: "transparent", border: "1px solid var(--line)", borderRadius: 6, padding: "2px 5px", fontSize: 12, cursor: "pointer", opacity: 0.5, lineHeight: 1 },
  thumbBtnYes:  { opacity: 1, background: "var(--good-dim)", borderColor: "var(--good)" },
  thumbBtnNo:   { opacity: 1, background: "var(--panel2)", borderColor: "var(--mute)" },
  thumbBtnNoted:{ opacity: 1, background: "var(--accent-dim)", borderColor: "var(--accent)" },
  // Labelled and full strength - a faint icon-only pencil beside the edit
  // button was easy to miss.
  exNoteBtn:    { display: "inline-flex", alignItems: "center", gap: 4, background: "transparent", border: "1px solid var(--line)", borderRadius: 6, padding: "2px 7px", fontSize: 11, fontWeight: 600, color: "var(--text)", cursor: "pointer", lineHeight: 1.4 },
  dots:         { display: "flex", gap: 4 },
  dot:          { width: 16, height: 16, borderRadius: "50%", border: "1px solid var(--line)", background: "transparent", cursor: "pointer", padding: 0, flexShrink: 0 },
  dotOn:        { background: "var(--good)", borderColor: "var(--good)" },
  setCount:     { fontSize: 11, color: "var(--mute)", minWidth: 24 },
  chevron:      { fontSize: 22, color: "var(--mute)", marginLeft: 2 },
  setEditor:    { borderTop: "1px solid var(--line)", padding: "10px 12px", display: "flex", flexDirection: "column" as const, gap: 6 },
  setHeaderRow: { display: "grid", gridTemplateColumns: "32px 1fr 1fr 44px", gap: 8, paddingBottom: 4 },
  setColLabel:  { fontSize: 10, fontWeight: 700, color: "var(--mute)", textTransform: "uppercase" as const, letterSpacing: "0.05em" },
  setRow:       { display: "grid", gridTemplateColumns: "32px 1fr 1fr 44px", gap: 8, alignItems: "center" },
  setNum:       { fontSize: 12, fontWeight: 700, color: "var(--mute)", textAlign: "center" as const },
  setInput:     { background: "var(--panel)", border: "1px solid var(--line)", color: "var(--text)", borderRadius: 7, padding: "6px 8px", fontSize: 14, fontWeight: 600, width: "100%", boxSizing: "border-box" as const },
  doneBtn:      { background: "transparent", border: "1px solid var(--line)", color: "var(--mute)", borderRadius: 7, padding: "6px 0", fontSize: 16, cursor: "pointer", width: "100%", textAlign: "center" as const },
  doneBtnOn:    { background: "var(--good-dim)", color: "var(--good)", borderColor: "var(--good)" },
  psSetBlock:   { background: "var(--panel)", borderRadius: 8, padding: 8, display: "flex", flexDirection: "column" as const, gap: 6 },
  psSetHead:    { display: "flex", alignItems: "center", justifyContent: "space-between" },
  psDoneBtn:    { width: 30, height: 30, borderRadius: 6, border: "1px solid var(--line)", background: "transparent", color: "var(--mute)", cursor: "pointer", fontSize: 13, flexShrink: 0 },
  psBoxRow:     { display: "flex", flexWrap: "wrap" as const, gap: 8 },
  psBox:        { display: "flex", flexDirection: "column" as const, gap: 2, flex: "1 1 90px" },
  psBoxLabel:   { fontSize: 10, fontWeight: 700, color: "var(--mute)", textTransform: "uppercase" as const },
  psRepRow:     { display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" as const },
  repLabelPS:   { fontSize: 11, fontWeight: 700, color: "var(--mute)", width: 24, flexShrink: 0 },
  psRepBox:     { display: "flex", alignItems: "center", gap: 3, width: 92 },
  psRepUnit:    { fontSize: 10, color: "var(--mute)" },
  // Copies the previous set's weight/reps (or time) into this one and
  // marks it done - straight sets (same weight/reps across sets) are
  // the common case, so this saves re-typing the same numbers for set
  // 2, 3, 4... Disabled on set 1 (nothing to copy from) and on any set
  // whose predecessor is itself still empty.
  repeatBtn:    { background: "transparent", border: "1px solid var(--line)", color: "var(--mute)", borderRadius: 7, padding: "6px 0", fontSize: 15, cursor: "pointer", width: "100%", textAlign: "center" as const },
  repeatBtnDisabled: { opacity: 0.3, cursor: "default" as const },
  addRemoveRow: { display: "flex", gap: 6, marginTop: 2 },
  addSetBtn:    { display: "flex", alignItems: "center", gap: 6, background: "transparent", border: "1px dashed var(--line)", color: "var(--mute)", borderRadius: 7, padding: "5px 10px", fontSize: 12, fontWeight: 700, cursor: "pointer" },
  addSetPlus:   { color: "var(--accent)", fontSize: 15, lineHeight: 1 },
  removeSetBtn: { background: "transparent", border: "1px solid var(--line)", color: "var(--mute)", borderRadius: 7, padding: "5px 10px", fontSize: 12, fontWeight: 700, cursor: "pointer" },
  noteOverlay:  { position: "fixed" as const, inset: 0, background: "rgba(0,0,0,0.6)", display: "flex", alignItems: "center", justifyContent: "center", padding: 20, zIndex: 100 },
  notePanel:    { background: "var(--panel)", border: "1px solid var(--line)", borderRadius: 14, padding: 18, width: "100%", maxWidth: 420, display: "flex", flexDirection: "column" as const, gap: 10 },
  noteTitle:    { fontSize: 15, fontWeight: 700, color: "var(--text)" },
  noteTextarea: { background: "var(--ink)", border: "1px solid var(--line)", color: "var(--text)", borderRadius: 8, padding: "10px 12px", fontSize: 14, minHeight: 120, resize: "vertical" as const, fontFamily: "inherit" },
  noteBtns:     { display: "flex", gap: 8, justifyContent: "flex-end" },
  // Live Group limits (device control + athlete cap)
  lockBanner:   { display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" as const, background: "var(--accent-dim)", border: "1px solid var(--accent)", color: "var(--text)", borderRadius: 8, padding: "10px 12px", fontSize: 13, marginBottom: 16 },
  lockBtn:      { background: "var(--accent)", color: "#0a1420", border: "none", borderRadius: 8, padding: "7px 14px", fontSize: 13, fontWeight: 700, cursor: "pointer", flexShrink: 0 },
  lockFieldset: { border: 0, padding: 0, margin: 0, minWidth: 0 },
  queueNote:    { color: "var(--warn)", fontSize: 13, marginBottom: 12 },
  dismissBtn:   { background: "transparent", border: "1px solid currentColor", color: "inherit", borderRadius: 6, padding: "2px 8px", fontSize: 12, cursor: "pointer" },
  capNote:      { color: "var(--mute)", fontSize: 13, marginBottom: 12 },
  upgradeLink:  { color: "var(--accent)", fontWeight: 700 },
  upsellText:   { color: "var(--mute)", fontSize: 12, lineHeight: 1.5 },
  noteCancelBtn:{ background: "transparent", border: "1px solid var(--line)", color: "var(--mute)", borderRadius: 8, padding: "9px 16px", fontSize: 13, fontWeight: 600, cursor: "pointer" },
  noteSaveBtn:  { background: "var(--accent)", color: "#0a1420", border: "none", borderRadius: 8, padding: "9px 16px", fontSize: 13, fontWeight: 700, cursor: "pointer" },
  editFieldLabel: { fontSize: 11, fontWeight: 700, color: "var(--mute)", textTransform: "uppercase" as const, letterSpacing: "0.04em" },
  // Label sits on its own row, height-matched across every field in a
  // given editRow (with or without a mode toggle alongside it) so the
  // inputs below always start at the same y position - previously the
  // Reps/Time column had an extra toggle row between its label and
  // input that Sets didn't, pushing its input down out of alignment.
  editFieldLabelRow: { display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, marginBottom: 4, minHeight: 20 },
  editInput:    { width: "100%", background: "var(--ink)", border: "1px solid var(--line)", color: "var(--text)", borderRadius: 8, padding: "9px 12px", fontSize: 14, boxSizing: "border-box" as const },
  editRow:      { display: "flex", gap: 10 },
  editNameWrap: { position: "relative" as const },
  editNameDropdown: {
    position: "absolute" as const, top: "100%", left: 0, right: 0, zIndex: 10, marginTop: 4,
    background: "var(--panel)", border: "1px solid var(--line)", borderRadius: 8,
    maxHeight: 200, overflowY: "auto" as const, boxShadow: "0 4px 16px rgba(0,0,0,.3)",
  },
  editNameDropdownItem: {
    display: "block", width: "100%", textAlign: "left" as const, background: "transparent", border: "none",
    color: "var(--text)", padding: "8px 12px", fontSize: 13, cursor: "pointer",
  },
  editModeToggle: { display: "flex", gap: 4, background: "var(--ink)", borderRadius: 6, padding: 2 },
  editModeBtn:  { background: "transparent", border: "none", color: "var(--mute)", borderRadius: 5, padding: "2px 8px", fontSize: 11, fontWeight: 600, cursor: "pointer" },
  editModeBtnActive: { background: "var(--accent)", color: "#0a1420" },
  quickLoads: { display: "flex", alignItems: "center", flexWrap: "nowrap", gap: 5, padding: "2px 0 6px 0" },
  quickLoadLabel: { fontSize: 12, fontWeight: 600, color: "var(--mute)", marginRight: 2 },
  // Share the row's width equally so three buttons always fit on one line, even "102.5kg" on a small phone.
  quickLoadBtn: { flex: "1 1 0", minWidth: 0, maxWidth: 96, background: "var(--accent-dim)", border: "1px solid var(--accent)", color: "var(--text)", borderRadius: 8, padding: "7px 4px", fontSize: 13, fontWeight: 700, cursor: "pointer", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "clip" },
};
