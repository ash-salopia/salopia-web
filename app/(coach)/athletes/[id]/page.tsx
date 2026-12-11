"use client";
import { reviewTag } from "@/lib/review";
import { reorderSessionsOnDay, copySessionToDates, reactToSessionNote, acknowledgeSessionNote } from "@/lib/data/sessions";
import { compareSameDay } from "@/lib/session-order";
import { reportAiBody } from "@/lib/report-ai-request";
import { exerciseDose } from "@/lib/exercise-dose";
import dynamic from "next/dynamic";

import { useEffect, useState, useMemo } from "react";
import { useRouter, useParams, useSearchParams } from "next/navigation";
import { createClient } from "@/lib/supabase-browser";
import {
  listSessionsForAthlete,
  listSessionsForAthleteInRange,
  createSession,
  deleteSession,
  copySessionsRange,
  deleteSessionsRange,
  updateSession,
} from "@/lib/data/sessions";
import { createProgrammeFromSessions } from "@/lib/data/programmes";
import { todayISO } from "@/lib/date-utils";
import { listTemplates, loadTemplateForAthlete } from "@/lib/data/templates";
import { generateReport, type ReportData } from "@/lib/data/reports";
import { listGroupMembers } from "@/lib/data/groups";
import { computeSquadComparison, type SquadComparisonContext } from "@/lib/squad-comparison";
import { archiveAthlete, toggleLiveGroup, LiveGroupCapError, listGroups as listAthleteGroupTags, regenerateShareLink } from "@/lib/data/athletes";
import LiveGroupCapNotice from "@/components/LiveGroupCapNotice";
import ReportRangeModal, { DEFAULT_REPORT_OPTIONS, type ReportOptions } from "@/components/ReportRangeModal";
import { getReportSchedule, markScheduledReportSent } from "@/lib/data/report-shares";
import { getReportRequest, dismissReportRequest, requestReportOptions } from "@/lib/data/report-requests";
import type { ReportRequest } from "@/lib/report-requests";
import { updateAthleteTestingSchedule, updateAthlete } from "@/lib/data/athletes";
import { recoverySessionCardLine } from "@/lib/recovery-constants";

// Dynamically imported (0111) - every one of these is either a modal
// only rendered after a button click, or a tab view that's just one of
// several - none are needed for the page's first paint, but a plain
// static import bundles a component's full code (and whatever it
// imports - chart libs, etc.) into this page's main chunk regardless
// of whether it's ever opened. This page had become the single
// heaviest route in the app (159KB of its own JS, 436KB first load)
// almost entirely from these. `ssr: false` costs nothing here since
// the whole page is already client-only ("use client" above).
const CopySessionModal = dynamic(() => import("@/components/CopySessionModal"), { ssr: false });
const ReportModal = dynamic(() => import("@/components/ReportModal"), { ssr: false });
const VoiceSessionModal = dynamic(() => import("@/components/VoiceSessionModal"), { ssr: false });
const NotesSessionModal = dynamic(() => import("@/components/NotesSessionModal"), { ssr: false });
const ModifySessionsModal = dynamic(() => import("@/components/ModifySessionsModal"), { ssr: false });
const DirectMessageThread = dynamic(() => import("@/components/DirectMessageThread"), { ssr: false });
const AssignProgrammeModal = dynamic(() => import("@/components/AssignProgrammeModal"), { ssr: false });
const SessionLibraryAccessModal = dynamic(() => import("@/components/SessionLibraryAccessModal"), { ssr: false });
const GoalsManager = dynamic(() => import("@/components/GoalsManager"), { ssr: false });
const ExportModal = dynamic(() => import("@/components/ExportModal"), { ssr: false });
const RecoverySessionModal = dynamic(() => import("@/components/RecoverySessionModal"), { ssr: false });
const AthleteDashboard = dynamic(() => import("@/components/AthleteDashboard"), { ssr: false });
const SessionEditorModal = dynamic(() => import("@/components/SessionEditorModal"), { ssr: false });
import type { SessionEditorModalItem } from "@/components/SessionEditorModal";
import type { Athlete, Session, SessionType, Template } from "@/types";
import { getOrgSettings } from "@/lib/data/settings";
import { getMyBranding } from "@/lib/data/branding";
import { DEFAULT_BRANDING, type ResolvedBranding } from "@/types/branding";
import { listGoalMilestones, type GoalMilestone } from "@/lib/data/goals";
import { DEFAULT_CHECKIN_RULES, type CheckInRules } from "@/lib/checkin";
import { getAthleteContact, type AthleteContact } from "@/lib/data/athlete-contact";
import Icon from "@/components/ui/Icon";

// "4×5 @ 80kg" - compact prescription for the Week / By day cards.
// A bare number in the time field is seconds ("45" -> "45s"); anything
// that already says how it's measured ("1:30", "2min", "45s") is left as is.
const TYPE_META: Record<SessionType, { label: string; color: string }> = {
  strength: { label: "Strength", color: "#3B8BEB" },
  hyrox: { label: "Hybrid", color: "#B388FF" },
  cardio: { label: "Cardio", color: "#4DC3FF" },
  power_speed: { label: "Power/Speed", color: "#A855F7" },
  recovery: { label: "Recovery", color: "#2DD4BF" },
  sport: { label: "Sport / Other", color: "#F59E0B" },
};

// The athlete has written a note on this session (0033). Shown as an
// orange dot on the session title in the calendar so a coach can see
// at a glance which sessions have athlete feedback to read.
function hasAthleteNote(s: Session): boolean {
  return !!(s.athlete_notes && s.athlete_notes.trim());
}

function EditableName({ name, onSave }: { name: string; onSave: (n: string) => Promise<void> }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(name);
  const [saving, setSaving] = useState(false);

  const handleSave = async () => {
    if (!value.trim() || value === name) { setEditing(false); return; }
    setSaving(true);
    try { await onSave(value.trim()); setEditing(false); }
    catch {}
    finally { setSaving(false); }
  };

  if (editing) {
    return (
      <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
        <input
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") handleSave(); if (e.key === "Escape") setEditing(false); }}
          style={{ fontFamily: "'Barlow Condensed', sans-serif", fontSize: 24, fontWeight: 700, background: "var(--ink)", border: "1px solid var(--accent)", borderRadius: 6, color: "var(--text)", padding: "2px 8px" }}
          autoFocus
        />
        <button onClick={handleSave} disabled={saving} style={{ background: "var(--accent)", color: "#0a1420", border: "none", borderRadius: 6, padding: "4px 10px", fontSize: 12, fontWeight: 700, cursor: "pointer" }}>
          {saving ? "..." : "Save"}
        </button>
        <button onClick={() => setEditing(false)} style={{ background: "transparent", border: "1px solid var(--line)", color: "var(--mute)", borderRadius: 6, padding: "4px 10px", fontSize: 12, cursor: "pointer" }}>
          Cancel
        </button>
      </div>
    );
  }

  return (
    <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
      <h1 style={{ fontFamily: "'Barlow Condensed', sans-serif", fontSize: 28, fontWeight: 700, color: "var(--text)", margin: 0 }}>{name}</h1>
      <button onClick={() => setEditing(true)} style={{ background: "transparent", border: "none", color: "var(--mute)", cursor: "pointer", fontSize: 13, padding: "0 4px" }} title="Edit name">
        ✎
      </button>
    </div>
  );
}

// There was no way to change an athlete's group after creation at all
// (reported live as "can't edit group names") - group could only ever
// be set once, at "Add athlete" time. Suggests existing group tags via
// a datalist so a rename doesn't introduce a near-duplicate spelling
// that then doesn't group with the others anywhere group filters by
// exact match (Live Group's group tab, GroupTestReports, etc.) (0110).
function EditableGroup({ group, existing, onSave }: { group: string; existing: string[]; onSave: (g: string) => Promise<void> }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(group);
  const [saving, setSaving] = useState(false);

  const handleSave = async () => {
    const trimmed = value.trim();
    if (trimmed === group) { setEditing(false); return; }
    setSaving(true);
    try { await onSave(trimmed); setEditing(false); }
    catch {}
    finally { setSaving(false); }
  };

  if (editing) {
    return (
      <div style={{ display: "flex", alignItems: "center", gap: 6, marginTop: 2 }}>
        <input
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") handleSave(); if (e.key === "Escape") setEditing(false); }}
          placeholder="e.g. U15 Squad"
          list="athlete-group-tags"
          autoFocus
          style={{ fontSize: 13, background: "var(--ink)", border: "1px solid var(--accent)", borderRadius: 6, color: "var(--text)", padding: "3px 8px" }}
        />
        <datalist id="athlete-group-tags">
          {existing.map((g) => <option key={g} value={g} />)}
        </datalist>
        <button onClick={handleSave} disabled={saving} style={{ background: "var(--accent)", color: "#0a1420", border: "none", borderRadius: 6, padding: "2px 8px", fontSize: 11, fontWeight: 700, cursor: "pointer" }}>
          {saving ? "…" : "Save"}
        </button>
        <button onClick={() => setEditing(false)} style={{ background: "transparent", border: "1px solid var(--line)", color: "var(--mute)", borderRadius: 6, padding: "2px 8px", fontSize: 11, cursor: "pointer" }}>
          Cancel
        </button>
      </div>
    );
  }

  return (
    <div style={{ display: "flex", alignItems: "center", gap: 6, marginTop: 2 }}>
      {group ? (
        <div style={{ fontSize: 13, color: "var(--mute)" }}>{group}</div>
      ) : (
        <button onClick={() => setEditing(true)} style={{ background: "transparent", border: "none", color: "var(--mute)", cursor: "pointer", fontSize: 12, padding: 0, textDecoration: "underline" }}>
          + Add group
        </button>
      )}
      {group && (
        <button onClick={() => setEditing(true)} style={{ background: "transparent", border: "none", color: "var(--mute)", cursor: "pointer", fontSize: 12, padding: "0 4px" }} title="Edit group">
          ✎
        </button>
      )}
    </div>
  );
}

export default function AthleteDetailPage() {
  const router = useRouter();
  const params = useParams<{ id: string }>();
  const searchParams = useSearchParams();
  const athleteId = params.id;
  const [contact, setContact] = useState<AthleteContact | null>(null);
  // Contact email for "Email report" (0134 - may be hidden from this coach).
  useEffect(() => {
    if (athleteId) getAthleteContact(athleteId).then(setContact).catch(() => {});
  }, [athleteId]);

  const [athlete, setAthlete] = useState<Athlete | null>(null);
  const [sessions, setSessions] = useState<Session[]>([]);
  const [templates, setTemplates] = useState<Template[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [capMessage, setCapMessage] = useState("");
  const [flash, setFlash] = useState("");
  const [typePicker, setTypePicker] = useState(false);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [hyroxEnabled, setHyroxEnabled] = useState(true);
  const [loadMonitoringEnabled, setLoadMonitoringEnabled] = useState(false);
  const [squadComparisonEnabled, setSquadComparisonEnabled] = useState(true);
  // Existing group tags (the free-text athlete.group field), suggested
  // when editing this athlete's own group so a rename doesn't introduce
  // a near-duplicate spelling (0110).
  const [existingGroupTags, setExistingGroupTags] = useState<string[]>([]);
  const [copyModal, setCopyModal] = useState<{ sessionId: string; sessionName: string; sessionDate: string } | null>(null);
  // Last-used copy-to-range dates, shared across CopySessionModal opens
  // for different sessions within this programme-editing visit - a
  // fresh CopySessionModal mount is created every open/close cycle
  // (see the `copyModal &&` render below), so without this it resets
  // to blank each time even when copying several session types to the
  // same date range back to back.
  const [lastCopyRangeStart, setLastCopyRangeStart] = useState("");
  const [lastCopyRangeEnd, setLastCopyRangeEnd] = useState("");
  const [libraryAccessOpen, setLibraryAccessOpen] = useState(false);
  const [calView, setCalView] = useState<"dashboard" | "month" | "week" | "day">("week");
  // "By day" view: one weekday (0 = Mon) across the next N weeks, e.g.
  // every Tuesday, so a coach can tweak a recurring session week to week.
  const [byDayIndex, setByDayIndex] = useState<number>(() => (new Date().getDay() + 6) % 7);
  const [byDayWeeks, setByDayWeeks] = useState(6);
  // Session editor pop-up (Week / By day views), stepping through `items`.
  const [editorModal, setEditorModal] = useState<{ items: SessionEditorModalItem[]; initialId: string } | null>(null);
  const [checkinEnabled, setCheckinEnabled] = useState(true);
  const [branding, setBranding] = useState<ResolvedBranding>(DEFAULT_BRANDING);
  const [goalMilestones, setGoalMilestones] = useState<GoalMilestone[]>([]);
  const [checkinRules, setCheckinRules] = useState<CheckInRules>(DEFAULT_CHECKIN_RULES);
  const [weekStart, setWeekStart] = useState<string>(() => {
    const d = new Date();
    const dow = d.getDay();
    const monday = new Date(d);
    monday.setDate(d.getDate() - (dow === 0 ? 6 : dow - 1));
    return monday.toISOString().slice(0, 10);
  });
  const [linkCopied, setLinkCopied] = useState(false);
  const [loadTemplateOpen, setLoadTemplateOpen] = useState(false);
  const [loadTemplateId, setLoadTemplateId] = useState("");
  const [loadStart, setLoadStart] = useState(todayISO());
  const [loadEnd, setLoadEnd] = useState(todayISO());
  // End date follows the start date until the coach picks an end date themselves.
  const [loadEndTouched, setLoadEndTouched] = useState(false);
  const [loadingTemplate, setLoadingTemplate] = useState(false);
  const [saveProgrammeOpen, setSaveProgrammeOpen] = useState(false);
  const [saveProgrammeName, setSaveProgrammeName] = useState("");
  const [saveProgrammeStart, setSaveProgrammeStart] = useState(todayISO());
  const [saveProgrammeEnd, setSaveProgrammeEnd] = useState(todayISO());
  const [savingProgramme, setSavingProgramme] = useState(false);
  const [reportRangeOpen, setReportRangeOpen] = useState(false);
  const [reportData, setReportData] = useState<ReportData | null>(null);
  const [reportOptions, setReportOptions] = useState<ReportOptions>(DEFAULT_REPORT_OPTIONS);
  const [squadComparison, setSquadComparison] = useState<SquadComparisonContext[] | null>(null);
  const [generatingReport, setGeneratingReport] = useState(false);
  const [reportError, setReportError] = useState(""); // shown inside the report options pop-up
  const [aiReportSummary, setAiReportSummary] = useState<{ summary: string; themes: string; verdict?: { wentWell: string; workOn: string; nextFocus: string } } | null>(null);
  const [aiReportLoading, setAiReportLoading] = useState(false);
  const [rangeToolOpen, setRangeToolOpen] = useState<"copy" | "delete" | null>(null);
  const [rangeStart, setRangeStart] = useState(todayISO());
  const [rangeEnd, setRangeEnd] = useState(todayISO());
  const [copyWeeks, setCopyWeeks] = useState(1);
  const [rangeWorking, setRangeWorking] = useState(false);
  const [voiceOpen, setVoiceOpen] = useState(false);
  const [notesOpen, setNotesOpen] = useState(false);
  const [modifyOpen, setModifyOpen] = useState(false);
  const [messageOpen, setMessageOpen] = useState(false);
  // Set when the thread is opened from a session comment's 💬 button:
  // pre-fills the reply, and sending it marks that comment as read.
  const [messageDraft, setMessageDraft] = useState<{ text: string; sessionId: string } | null>(null);
  const [coachId, setCoachId] = useState("");
  const [coachName, setCoachName] = useState("");
  const [assignOpen, setAssignOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [lastTestDate, setLastTestDate] = useState("");
  const [retestWeeks, setRetestWeeks] = useState<number | "">(8);
  const [testSaving, setTestSaving] = useState(false);
  const [goalsOpen, setGoalsOpen] = useState(false);

  // Calendar view state
  const [calendarMonth, setCalendarMonth] = useState<{ year: number; month: number }>(() => {
    const now = new Date();
    return { year: now.getFullYear(), month: now.getMonth() };
  });
  const [calendarAddDate, setCalendarAddDate] = useState<string | null>(null);
  const [recoveryModalDate, setRecoveryModalDate] = useState<string | null>(null);

  const handleCopyShareLink = async () => {
    if (!athlete) return;
    const url = `${window.location.origin}/a/${athlete.share_token}`;
    try {
      await navigator.clipboard.writeText(url);
      setLinkCopied(true);
      setTimeout(() => setLinkCopied(false), 2000);
    } catch {
      setError("Could not copy link - your browser may be blocking clipboard access.");
    }
  };

  // A link that's been shared somewhere it shouldn't (forwarded, posted
  // in a group chat, an old phone): give the athlete a new one. The old
  // link stops working straight away; their data, notifications and
  // settings stay - they just need the new link (copied here to send).
  const handleResetShareLink = async () => {
    if (!athlete) return;
    if (
      !confirm(
        `Give ${athlete.name} a new link?\n\nTheir current link (and any home-screen icon made from it) stops working straight away. Nothing they've logged is lost - you'll just need to send them the new link, which will be copied for you.`
      )
    )
      return;
    try {
      const token = await regenerateShareLink(athlete.id);
      setAthlete((a) => (a ? { ...a, share_token: token } : a));
      const url = `${window.location.origin}/a/${token}`;
      try {
        await navigator.clipboard.writeText(url);
        setFlash("New link made and copied - send it to the athlete. The old one no longer works.");
      } catch {
        setFlash("New link made - use Copy share link to send it. The old one no longer works.");
      }
      setTimeout(() => setFlash(""), 5000);
    } catch {
      setError("Couldn't reset the link - try again.");
    }
  };

  const load = async () => {
    setLoading(true);
    setError("");
    try {
      const supabase = createClient();
      const { data: athleteData, error: athleteError } = await supabase
        .from("athletes")
        .select("*")
        .eq("id", athleteId)
        .single();
      if (athleteError) throw athleteError;
      setAthlete(athleteData);
      setLastTestDate((athleteData as any).last_test_date ?? "");
      setRetestWeeks((athleteData as any).retest_weeks ?? 8);

      const sessionData = await listSessionsForAthlete(athleteId);
      setSessions(sessionData);

      const templateData = await listTemplates();
      setTemplates(templateData);

      listAthleteGroupTags().then(setExistingGroupTags).catch(() => {});
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load athlete");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (athleteId) load();
    getOrgSettings().then((s) => {
      setHyroxEnabled(s.hyrox_enabled !== false);
      setLoadMonitoringEnabled(s.load_monitoring_enabled === true);
      setSquadComparisonEnabled(s.squad_comparison_enabled !== false);
      setCheckinEnabled(s.checkin_enabled !== false);
      if (s.checkin_rules) setCheckinRules(s.checkin_rules);
    }).catch(() => {});
    getMyBranding().then(setBranding).catch(() => {});
    if (athleteId) listGoalMilestones([athleteId]).then((m) => setGoalMilestones(m[athleteId] ?? [])).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [athleteId]);

  const milestonesByDate = useMemo(() => {
    const m = new Map<string, GoalMilestone[]>();
    for (const ms of goalMilestones) {
      const list = m.get(ms.target_date) ?? [];
      list.push(ms);
      m.set(ms.target_date, list);
    }
    return m;
  }, [goalMilestones]);

  // Deep link from the dashboard's "Athlete messages" panel
  useEffect(() => {
    if (searchParams.get("openMessages") === "1") setMessageOpen(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Deep link from an athlete's report request (0135): build the report
  // for the period they asked for, then open the Email dialog.
  const [reportRequest, setReportRequest] = useState<ReportRequest | null>(null);
  useEffect(() => {
    const id = searchParams.get("reportRequest");
    if (!id) return;
    getReportRequest(id).then(async (r) => {
      if (!r || r.athlete_id !== athleteId) return;
      if (r.status !== "open" && r.status !== "failed" && r.status !== "processing") {
        setFlash(r.status === "sent" ? "That report request has already been answered." : "That report request was cancelled.");
        setTimeout(() => setFlash(""), 4000);
        return;
      }
      setReportRequest(r);
      handleGenerateReport(r.range_start, r.range_end, await requestReportOptions(r));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Deep link from a report-schedule reminder (0123): build the report
  // with the schedule's saved options over the last N weeks. The Email
  // dialog is NOT opened for them - the coach checks and tweaks the
  // report first, then presses Email report.
  useEffect(() => {
    if (searchParams.get("scheduledReport") !== "1") return;
    getReportSchedule(athleteId).then((s) => {
      const weeks = s?.every_weeks ?? 4;
      const end = todayISO();
      const d = new Date(end + "T12:00:00Z");
      d.setUTCDate(d.getUTCDate() - (weeks * 7 - 1));
      handleGenerateReport(d.toISOString().slice(0, 10), end, { ...DEFAULT_REPORT_OPTIONS, ...(s?.options ?? {}) } as ReportOptions);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const supabase = createClient();
    // Coaches RLS returns every colleague in the org, not just this one
    // - .single() with no filter silently breaks for any org with more
    // than one coach, so this has to resolve auth.uid() first (same
    // pattern as the Community page's GroupChat identity resolution).
    supabase.auth.getUser().then(({ data: auth }) => {
      const uid = auth.user?.id;
      if (!uid) return;
      supabase.from("coaches").select("id, name").eq("id", uid).single().then(({ data }) => {
        if (data) { setCoachId(data.id); setCoachName(data.name); }
      });
    });
  }, []);

  const handleAddSession = async (type: SessionType) => {
    setTypePicker(false);
    const date = calendarAddDate ?? todayISO();
    setCalendarAddDate(null);
    // Recovery has its own creation flow (format picker + Quick
    // Prescription fields) rather than landing on an empty session
    // builder page the way every other type does.
    if (type === "recovery") {
      setRecoveryModalDate(date);
      return;
    }
    try {
      const session = await createSession(
        athleteId,
        type,
        date,
        type === "sport" ? "Sport session" : TYPE_META[type]?.label ?? "Session",
        []
      );
      router.push(`/athletes/${athleteId}/sessions/${session.id}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not create session");
    }
  };

  const handleReorderSessions = async (date: string, daySess: Session[], direction: "up" | "down", sessionId: string) => {
    const sorted = [...daySess].sort((a, b) => compareSameDay(a as any, b as any));
    const idx = sorted.findIndex(s => s.id === sessionId);
    if (direction === "up" && idx === 0) return;
    if (direction === "down" && idx === sorted.length - 1) return;
    const swapIdx = direction === "up" ? idx - 1 : idx + 1;
    [sorted[idx], sorted[swapIdx]] = [sorted[swapIdx], sorted[idx]];
    const orderedIds = sorted.map(s => s.id);
    setSessions(prev => {
      const updated = [...prev];
      orderedIds.forEach((id, i) => {
        const s = updated.find(x => x.id === id);
        if (s) (s as any).sort_order = i;
      });
      return [...updated];
    });
    await reorderSessionsOnDay(athleteId, date, orderedIds);
  };

  // Drag and drop: moves a session to a day - dropped on another session
  // it goes just above that one (reordering within a day, or between
  // days), dropped on empty space in the day it goes to the end.
  const handleMoveSessionToDay = async (sessionId: string, newDate: string, beforeId: string | null = null) => {
    const session = sessions.find((s) => s.id === sessionId);
    if (!session || beforeId === sessionId) return;
    const targetDay = [...(sessionsByDate.get(newDate) ?? [])]
      .filter((s) => s.id !== sessionId)
      .sort((a, b) => compareSameDay(a as any, b as any));
    const at = beforeId ? targetDay.findIndex((s) => s.id === beforeId) : -1;
    const ordered = [...targetDay];
    ordered.splice(at >= 0 ? at : ordered.length, 0, session);
    const orderedIds = ordered.map((s) => s.id);
    if (session.date === newDate && orderedIds.join() === [...(sessionsByDate.get(newDate) ?? [])].sort((a, b) => compareSameDay(a as any, b as any)).map((s) => s.id).join()) return;
    setSessions((prev) =>
      prev.map((s) => {
        const i = orderedIds.indexOf(s.id);
        if (i < 0) return s;
        return { ...s, date: newDate, sort_order: i } as any;
      })
    );
    try {
      if (session.date !== newDate) await updateSession(sessionId, { date: newDate });
      await reorderSessionsOnDay(athleteId, newDate, orderedIds);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not move session");
    }
  };

  const [draggingSessionId, setDraggingSessionId] = useState<string | null>(null);
  const [dragOverDate, setDragOverDate] = useState<string | null>(null);
  const [dragOverSession, setDragOverSession] = useState<string | null>(null);
  // Drop target on each session card: the dragged session lands above it.
  const sessionDropProps = (target: Session) => ({
    onDragOver: (e: React.DragEvent) => { if (!draggingSessionId) return; e.preventDefault(); e.stopPropagation(); setDragOverSession(target.id); setDragOverDate(null); },
    onDragLeave: () => setDragOverSession((d) => (d === target.id ? null : d)),
    onDrop: (e: React.DragEvent) => {
      e.preventDefault(); e.stopPropagation();
      setDragOverSession(null); setDragOverDate(null);
      if (draggingSessionId) handleMoveSessionToDay(draggingSessionId, target.date, target.id);
    },
  });
  const dropMarker = (id: string) => (dragOverSession === id && draggingSessionId !== id ? { boxShadow: "0 -3px 0 0 var(--accent)" } : {});

  const handleDeleteSession = async (session: Session) => {
    if (!confirm(`Delete "${session.name}"? This can't be undone.`)) return;
    try {
      await deleteSession(session.id);
      setSessions((prev) => prev.filter((s) => s.id !== session.id));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not delete session");
    }
  };

  const handleLoadTemplate = async () => {
    if (!loadTemplateId) return;
    setLoadingTemplate(true);
    setError("");
    try {
      const result = await loadTemplateForAthlete(loadTemplateId, athleteId, loadStart, loadEnd);
      // Refetch rather than reconstruct locally - a template load can
      // create anywhere from 1 to 90 sessions across multiple defs,
      // and a clean reload is simpler and less error-prone than
      // building all of that up client-side.
      const sessionData = await listSessionsForAthlete(athleteId);
      setSessions(sessionData);
      setFlash(`Added ${result.sessionsCreated} session${result.sessionsCreated !== 1 ? "s" : ""}`);
      setTimeout(() => setFlash(""), 3000);
      setLoadTemplateOpen(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load template");
    } finally {
      setLoadingTemplate(false);
    }
  };

  const handleSaveAsProgramme = async () => {
    const name = saveProgrammeName.trim();
    if (!name || !saveProgrammeStart || !saveProgrammeEnd) return;
    setSavingProgramme(true);
    setError("");
    try {
      const rangeSessions = await listSessionsForAthleteInRange(athleteId, saveProgrammeStart, saveProgrammeEnd);
      if (!rangeSessions.length) {
        setError("No sessions found in that date range.");
        return;
      }
      await createProgrammeFromSessions(rangeSessions, name);
      setFlash(`Saved as programme: "${name}" (${rangeSessions.length} session${rangeSessions.length === 1 ? "" : "s"})`);
      setTimeout(() => setFlash(""), 3000);
      setSaveProgrammeOpen(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save as programme");
    } finally {
      setSavingProgramme(false);
    }
  };

  const handleGenerateReport = async (start: string | null, end: string | null, options: ReportOptions) => {
    setGeneratingReport(true);
    setReportError("");
    setAiReportSummary(null);
    setSquadComparison(null);
    try {
      const data = await generateReport(athleteId, start, end, { visuals: true });
      setReportData(data);
      setReportOptions(options);
      setReportRangeOpen(false);

      if (options.squadComparison && options.squadComparisonGroupId) {
        try {
          const members = await listGroupMembers(options.squadComparisonGroupId);
          const memberReports = await Promise.all(
            members.map(async (m) => ({ athleteId: m.athlete_id, data: await generateReport(m.athlete_id, start, end) }))
          );
          setSquadComparison(computeSquadComparison(athleteId, memberReports, options.squadComparisonMetrics));
        } catch {
          setSquadComparison(null); // squad context failing shouldn't block the report itself
        }
      }
      // The same AI call also drafts the Coach's verdict.
      if (options.aiSummary || options.coachVerdict !== false) {
        setAiReportLoading(true);
        fetch("/api/training-report-ai", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(reportAiBody(athleteId, start, end, options)),
        })
          .then((res) => (res.ok ? res.json() : Promise.reject(new Error("AI request failed"))))
          .then((json) => setAiReportSummary({ summary: json.summary, themes: json.themes, verdict: json.verdict }))
          .catch(() => setAiReportSummary({ summary: "", themes: "" })) // coach writes it instead
          .finally(() => setAiReportLoading(false));
      }
    } catch (e) {
      setReportError(e instanceof Error ? e.message : "Could not generate report");
    } finally {
      setGeneratingReport(false);
    }
  };

  const handleArchive = async () => {
    if (!athlete) return;
    if (
      !confirm(
        `Archive ${athlete.name}? They'll be hidden from your active roster, but nothing is deleted - you can restore them from Athletes → Archived any time.`
      )
    )
      return;
    try {
      await archiveAthlete(athleteId);
      router.push("/athletes");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not archive athlete");
    }
  };

  const handleToggleLiveGroup = async () => {
    if (!athlete) return;
    const next = !athlete.in_live_group;
    setAthlete((prev) => (prev ? { ...prev, in_live_group: next } : prev));
    try {
      await toggleLiveGroup(athleteId, next);
    } catch (e) {
      setAthlete((prev) => (prev ? { ...prev, in_live_group: !next } : prev)); // revert on failure
      if (e instanceof LiveGroupCapError) setCapMessage(e.message);
      else setError(e instanceof Error ? e.message : "Could not update live group");
    }
  };

  const handleCopyRange = async () => {
    setRangeWorking(true);
    setError("");
    try {
      const result = await copySessionsRange(athleteId, rangeStart, rangeEnd, copyWeeks);
      if (!result.sourceCount) {
        setError("No sessions found in that date range.");
        return;
      }
      const sessionData = await listSessionsForAthlete(athleteId);
      setSessions(sessionData);
      setFlash(
        `Copied ${result.sourceCount} session${result.sourceCount !== 1 ? "s" : ""} × ${copyWeeks} week${copyWeeks !== 1 ? "s" : ""} (${result.createdCount} new sessions)`
      );
      setTimeout(() => setFlash(""), 3000);
      setRangeToolOpen(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not copy sessions");
    } finally {
      setRangeWorking(false);
    }
  };

  const handleDeleteRange = async () => {
    if (
      !confirm(
        `Delete every session for ${athlete?.name} between ${rangeStart} and ${rangeEnd}? This can't be undone.`
      )
    )
      return;
    setRangeWorking(true);
    setError("");
    try {
      const count = await deleteSessionsRange(athleteId, rangeStart, rangeEnd);
      setSessions((prev) => prev.filter((s) => !(s.date >= rangeStart && s.date <= rangeEnd)));
      setFlash(`Deleted ${count} session${count !== 1 ? "s" : ""}`);
      setTimeout(() => setFlash(""), 3000);
      setRangeToolOpen(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not delete sessions");
    } finally {
      setRangeWorking(false);
    }
  };

  // Calendar helpers - must be before any early returns (Rules of Hooks)
  // Library sessions (athlete-started, informal) are excluded from the
  // calendar so they don't read as an extra, unscheduled session on
  // whatever day the athlete happened to log one.
  const sessionsByDate = useMemo(() => {
    const map = new Map<string, Session[]>();
    for (const s of sessions) {
      if (s.session_source === "library") continue;
      const list = map.get(s.date) ?? [];
      map.set(s.date, [...list, s]);
    }
    return map;
  }, [sessions]);

  const calendarWeeks = useMemo(() => {
    const { year, month } = calendarMonth;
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
  }, [calendarMonth]);

  if (loading) return <div style={styles.empty}>Loading…</div>;
  if (error && !athlete) return <div style={styles.errorBox}>{error}</div>;
  if (!athlete) return <div style={styles.empty}>Athlete not found.</div>;

  const sortedSessions = [...sessions].sort((a, b) => (a.date < b.date ? 1 : -1));

  const calendarTitle = new Date(calendarMonth.year, calendarMonth.month, 1)
    .toLocaleDateString("en-GB", { month: "long", year: "numeric" });

  const todayStr = new Date().toISOString().slice(0, 10);

  function dateToISO(d: Date): string {
    return d.getFullYear() + "-" +
      String(d.getMonth() + 1).padStart(2, "0") + "-" +
      String(d.getDate()).padStart(2, "0");
  }

  const weekDates: string[] = (() => {
    const dates: string[] = [];
    const start = new Date(weekStart + "T12:00:00Z");
    for (let i = 0; i < 7; i++) {
      const d = new Date(start);
      d.setDate(start.getDate() + i);
      dates.push(d.toISOString().slice(0, 10));
    }
    return dates;
  })();

  const weekTitle = (() => {
    const s = new Date(weekStart + "T12:00:00Z");
    const e = new Date(weekStart + "T12:00:00Z");
    e.setDate(e.getDate() + 6);
    const fmt = (d: Date) => d.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
    return fmt(s) + " – " + fmt(e) + " " + e.getFullYear();
  })();

  // By day: the chosen weekday in the week being viewed, then every week after.
  const byDayDates: string[] = Array.from({ length: byDayWeeks }, (_, k) => {
    const d = new Date(weekStart + "T12:00:00Z");
    d.setUTCDate(d.getUTCDate() + byDayIndex + 7 * k);
    return d.toISOString().slice(0, 10);
  });

  const byDayTitle = (() => {
    const fmt = (iso: string) => new Date(iso + "T12:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "short" });
    const dayName = new Date(byDayDates[0] + "T12:00:00Z").toLocaleDateString("en-GB", { weekday: "long" });
    return `${dayName}s · ${fmt(byDayDates[0])} – ${fmt(byDayDates[byDayDates.length - 1])}`;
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

  const prevMonth = () => setCalendarMonth(({ year, month }) =>
    month === 0 ? { year: year - 1, month: 11 } : { year, month: month - 1 }
  );
  const nextMonth = () => setCalendarMonth(({ year, month }) =>
    month === 11 ? { year: year + 1, month: 0 } : { year, month: month + 1 }
  );

  return (
    <div style={calView === "week" || calView === "day" ? styles.pageWide : styles.page}>
      <button style={styles.backLink} onClick={() => router.push("/athletes")}>
        ← All athletes
      </button>

      <div style={styles.headerRow}>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <button
            style={{ ...styles.starBtn, color: athlete.in_live_group ? "var(--warn)" : "var(--mute)" }}
            onClick={handleToggleLiveGroup}
            title={athlete.in_live_group ? "Remove from live group" : "Add to live group"}
          >
            {athlete.in_live_group ? "★" : "☆"}
          </button>
          <div>
            <EditableName
              name={athlete.name}
              onSave={async (name) => {
                await updateAthlete(athleteId, { name });
                setAthlete((prev) => prev ? { ...prev, name } : prev);
              }}
            />
            <EditableGroup
              group={athlete.group ?? ""}
              existing={existingGroupTags}
              onSave={async (group) => {
                await updateAthlete(athleteId, { group });
                setAthlete((prev) => (prev ? { ...prev, group } : prev));
              }}
            />
          </div>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", justifyContent: "flex-end", position: "relative" }}>
          {(() => {
            const toolbarActions: { key: string; label: string; onClick: () => void; groupStart?: boolean }[] = [
              // Ordered by how often a coach actually reaches for each one
              // day-to-day, grouped with related actions kept adjacent
              // rather than alphabetically/by when they were added.

              // Session content tools - used constantly while building/logging
              { key: "voice", label: "Build · Voice", onClick: () => setVoiceOpen(true) },
              { key: "notes", label: "Build · Notes", onClick: () => setNotesOpen(true) },
              { key: "modify", label: "Modify", onClick: () => setModifyOpen(true) },
              { key: "message", label: "Message", onClick: () => setMessageOpen(true) },

              // Bulk calendar operations
              {
                key: "copyrange",
                groupStart: true,
                label: "Copy range",
                onClick: () => {
                  setRangeStart(todayISO());
                  setRangeEnd(todayISO());
                  setCopyWeeks(1);
                  setRangeToolOpen("copy");
                },
              },
              {
                key: "deleterange",
                label: "Delete range",
                onClick: () => {
                  setRangeStart(todayISO());
                  setRangeEnd(todayISO());
                  setRangeToolOpen("delete");
                },
              },

              // Templates & programmes
              {
                key: "template",
                groupStart: true,
                label: "Load template",
                onClick: () => {
                  setLoadTemplateId(templates[0]?.id ?? "");
                  setLoadStart(todayISO());
                  setLoadEnd(todayISO());
                  setLoadEndTouched(false);
                  setLoadTemplateOpen(true);
                },
              },
              { key: "assign", label: "Assign programme", onClick: () => setAssignOpen(true) },
              {
                key: "saveprogramme",
                label: "Save as programme",
                onClick: () => {
                  setSaveProgrammeName("");
                  setSaveProgrammeStart(todayISO());
                  setSaveProgrammeEnd(todayISO());
                  setSaveProgrammeOpen(true);
                },
              },

              // Reference / occasional
              { key: "library", groupStart: true, label: "Session Library", onClick: () => setLibraryAccessOpen(true) },
              { key: "reports", label: "Reports", onClick: () => setReportRangeOpen(true) },
              { key: "share", label: linkCopied ? "Copied!" : "Copy share link", onClick: handleCopyShareLink },
              { key: "resetlink", label: "Reset share link", onClick: handleResetShareLink },
              { key: "profile", label: "Profile", onClick: () => router.push(`/athletes/${athleteId}/profile`) },
              { key: "goals", label: "Goals", onClick: () => setGoalsOpen(true) },
            ];

            // These 12 buttons in a row looked cluttered even wrapped
            // across multiple lines on a full desktop screen - collapsed
            // into one dropdown at every screen size instead, with Add
            // session kept separate since it's the primary action.
            return (
              <div style={{ position: "relative" }}>
                <button style={styles.ghostBtn} onClick={() => setMoreMenuOpen((v) => !v)}>
                  Manage
                </button>
                {moreMenuOpen && (
                  <div style={styles.moreMenu}>
                    {toolbarActions.map((a) => (
                      <div key={a.key}>
                        {a.groupStart && <div style={styles.menuDivider} />}
                        <button
                          style={styles.typeOption}
                          onClick={() => {
                            setMoreMenuOpen(false);
                            a.onClick();
                          }}
                        >
                          {a.label}
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })()}
          <button style={styles.primaryBtn} onClick={() => setTypePicker((v) => !v)}>
            + {calendarAddDate && calendarAddDate !== todayStr
              ? `Add session - ${new Date(calendarAddDate + "T12:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "short" })}`
              : "Add session"}
          </button>
          {editorModal && (
        <SessionEditorModal
          athleteId={athleteId}
          items={editorModal.items}
          initialId={editorModal.initialId}
          onClose={async () => {
            setEditorModal(null);
            // Edits saved inside the pop-up - refresh the calendar cards.
            try { setSessions(await listSessionsForAthlete(athleteId)); } catch {}
          }}
        />
      )}

      {copyModal && (
        <CopySessionModal
          sessionId={copyModal.sessionId}
          sessionName={copyModal.sessionName}
          sessionDate={copyModal.sessionDate}
          athleteId={athleteId}
          initialRangeStart={lastCopyRangeStart}
          initialRangeEnd={lastCopyRangeEnd}
          onRangeChange={(start, end) => { setLastCopyRangeStart(start); setLastCopyRangeEnd(end); }}
          onDone={(count) => { setCopyModal(null); load(); setFlash("Copied to " + count + " date" + (count !== 1 ? "s" : "")); setTimeout(() => setFlash(""), 3000); }}
          onClose={() => setCopyModal(null)}
        />
      )}
      {typePicker && (
            <div style={styles.typePopover}>
              {calendarAddDate && (
                <div style={{ fontSize: 11, color: "var(--accent)", fontWeight: 700, padding: "4px 12px 8px", borderBottom: "1px solid var(--line)", marginBottom: 4 }}>
                  {new Date(calendarAddDate + "T12:00:00Z").toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" })}
                </div>
              )}
              {(Object.keys(TYPE_META) as SessionType[])
                .filter(t => t !== "hyrox" || hyroxEnabled)
                .filter(t => t !== "sport" || loadMonitoringEnabled)
                .map((t) => (
                <button
                  key={t}
                  style={styles.typeOption}
                  onClick={() => handleAddSession(t)}
                >
                  <span
                    style={{
                      width: 8,
                      height: 8,
                      borderRadius: 4,
                      background: TYPE_META[t].color,
                      display: "inline-block",
                      marginRight: 8,
                    }}
                  />
                  {TYPE_META[t].label}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {flash && <div style={styles.flashBox}>{flash}</div>}
      {error && <div style={styles.errorBox}>{error}</div>}
      {capMessage && <LiveGroupCapNotice message={capMessage} onClose={() => setCapMessage("")} />}

      {/* Calendar view */}
      <div style={styles.calendarWrap}>
        {/* Month navigation */}
        <div style={styles.calendarHeader}>
          {calView !== "dashboard" && (
            <>
              <button style={styles.calNavBtn} onClick={calView === "month" ? prevMonth : prevWeek}>‹</button>
              <span style={styles.calTitle}>{calView === "month" ? calendarTitle : calView === "day" ? byDayTitle : weekTitle}</span>
              <button style={styles.calNavBtn} onClick={calView === "month" ? nextMonth : nextWeek}>›</button>
            </>
          )}
          <div style={{ display: "flex", gap: 4, marginLeft: "auto" }}>
            {(["dashboard", "month", "week", "day"] as const).map(v => (
              <button key={v} style={{ ...styles.viewTabBtn, ...(calView === v ? styles.viewTabBtnActive : {}) }} onClick={() => setCalView(v)}>
                {v === "dashboard" ? "Dashboard" : v === "month" ? "Month" : v === "week" ? "Week" : "By day"}
              </button>
            ))}
          </div>
        </div>

        {calView === "dashboard" ? (
          <AthleteDashboard
            athleteId={athleteId}
            athleteName={athlete.name}
            sessions={sessions}
            lastTestDate={lastTestDate}
            retestWeeks={retestWeeks}
            checkinEnabled={checkinEnabled}
            checkinRules={checkinRules}
            loadMonitoringEnabled={loadMonitoringEnabled}
            rtpStatus={(athlete as any).rtp_status ?? null}
            rtpSince={(athlete as any).rtp_since ?? null}
            onOpenMessages={() => { setMessageDraft(null); setMessageOpen(true); }}
            onMessageAboutNote={(sess) => {
              setMessageDraft({ text: `Re: your note on "${sess.name}" (${sess.date}) — `, sessionId: sess.id });
              setMessageOpen(true);
            }}
            onReactToNote={async (sess, reaction) => {
              const before = sessions;
              setSessions((prev) => prev.map((x) => (x.id === sess.id
                ? { ...x, athlete_notes_reaction: reaction, athlete_notes_reaction_by: reaction ? coachName : null, ...(reaction ? { athlete_notes_acknowledged: true } : {}) }
                : x)));
              try {
                await reactToSessionNote(sess.id, reaction, coachName || "Coach");
              } catch {
                setSessions(before);
                setError("Could not save reaction - the reaction column may be missing (migration 0120)");
              }
            }}
            onOpenSession={(sid) => router.push(`/athletes/${athleteId}/sessions/${sid}`)}
          />
        ) : calView === "week" || calView === "day" ? (
          <>
            {calView === "day" && (
              <div style={styles.byDayBar}>
                {["Mon","Tue","Wed","Thu","Fri","Sat","Sun"].map((d, i) => (
                  <button
                    key={d}
                    style={{ ...styles.viewTabBtn, ...(byDayIndex === i ? styles.viewTabBtnActive : {}) }}
                    onClick={() => setByDayIndex(i)}
                  >
                    {d}
                  </button>
                ))}
                <select
                  value={byDayWeeks}
                  onChange={(e) => setByDayWeeks(Number(e.target.value))}
                  style={styles.byDaySelect}
                  aria-label="Number of weeks"
                >
                  {[4, 6, 8, 12].map((n) => (
                    <option key={n} value={n}>{n} weeks</option>
                  ))}
                </select>
              </div>
            )}
            <div style={styles.weekScrollWrap}>
              <div style={styles.weekGrid}>
                {(() => {
                  const columns = calView === "week" ? weekDates : byDayDates;
                  // Everything visible, in date order - what ‹ › steps through in the pop-up.
                  const series: SessionEditorModalItem[] = columns.flatMap((iso) =>
                    [...(sessionsByDate.get(iso) ?? [])]
                      .sort((x, y) => compareSameDay(x as any, y as any))
                      .map((sess) => ({
                        id: sess.id,
                        label: `${new Date(iso + "T12:00:00Z").toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" })} · ${sess.name}`,
                      }))
                  );
                  const openEditor = (id: string) => setEditorModal({ items: series, initialId: id });
                  return columns.map((iso) => {
              const daySess = [...(sessionsByDate.get(iso) ?? [])].sort((a, b) => compareSameDay(a as any, b as any));
              const isToday = iso === todayStr;
              const dayDate = new Date(iso + "T12:00:00Z");
              const dayLabel = dayDate.toLocaleDateString("en-GB", { weekday: "short" });
              return (
                <div key={iso} style={{ ...styles.weekCol, ...(isToday ? { borderColor: "var(--accent)44" } : {}) }}>
                  <div style={styles.weekDayHeader}>
                    <div style={{ fontSize: 10, fontWeight: 700, color: "var(--mute)", textTransform: "uppercase" as const }}>{dayLabel}</div>
                    <div style={{ fontSize: 13, color: isToday ? "var(--accent)" : "var(--mute)", fontWeight: isToday ? 700 : 400 }}>
                      {dayDate.getDate()} {dayDate.toLocaleDateString("en-GB", { month: "short" })}
                    </div>
                  </div>
                  <div
                    style={{
                      ...styles.weekDayBody,
                      ...(dragOverDate === iso ? { background: "var(--accent-dim)", outline: "2px dashed var(--accent)" } : {}),
                    }}
                    onClick={() => { setCalendarAddDate(iso); setTypePicker(false); }}
                    onDragOver={(e) => { e.preventDefault(); setDragOverDate(iso); }}
                    onDragLeave={() => setDragOverDate((d) => (d === iso ? null : d))}
                    onDrop={(e) => {
                      e.preventDefault();
                      setDragOverDate(null);
                      if (draggingSessionId) handleMoveSessionToDay(draggingSessionId, iso);
                    }}
                  >
                    {(milestonesByDate.get(iso) ?? []).map((ms) => (
                      <div key={ms.id} style={styles.milestoneCard} title={ms.label}>
                        <Icon name="target" size={12} style={{ marginRight: 4 }} />{ms.label}
                      </div>
                    ))}
                    {daySess.map((session, si) => {
                      const meta = TYPE_META[session.type] ?? TYPE_META.strength;
                      return (
                        <div
                          key={session.id}
                          draggable
                          onDragStart={(e) => { e.stopPropagation(); setDraggingSessionId(session.id); }}
                          onDragEnd={() => { setDraggingSessionId(null); setDragOverDate(null); setDragOverSession(null); }}
                          {...sessionDropProps(session)}
                          onClick={(e) => { e.stopPropagation(); openEditor(session.id); }}
                          title="Click to edit - drag to move or reorder"
                          style={{ ...styles.weekSessionCard, borderLeftColor: meta.color, cursor: "pointer", opacity: draggingSessionId === session.id ? 0.4 : 1, ...dropMarker(session.id) }}
                        >
                          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                            <span style={{ fontSize: 9, fontWeight: 700, color: meta.color, textTransform: "uppercase" as const }}>{meta.label}</span>
                            <div style={{ display: "flex", gap: 2 }}>
                              <button style={{ ...styles.reorderBtn, opacity: si === 0 ? 0.2 : 1 }} onClick={e => { e.stopPropagation(); handleReorderSessions(iso, daySess, "up", session.id); }}>▴</button>
                              <button style={{ ...styles.reorderBtn, opacity: si === daySess.length - 1 ? 0.2 : 1 }} onClick={e => { e.stopPropagation(); handleReorderSessions(iso, daySess, "down", session.id); }}>▾</button>
                            </div>
                          </div>
                          <div style={styles.weekSessionName}>
                            {hasAthleteNote(session) && <span style={styles.athleteNoteDot} title="Athlete left a note on this session" />}
                            {session.name}
                          </div>
                          {(() => {
                            const tag = reviewTag(session);
                            return tag && (
                              <span style={{ ...styles.reviewTag, ...(tag.tone === "back" ? styles.reviewTagBack : {}) }} title={session.review_hold ? "Hidden from the athlete until a reviewer approves it" : "Waiting for a reviewer - the athlete can see it"}>
                                {tag.text}
                              </span>
                            );
                          })()}
                          {session.type === "recovery" ? (
                            <div style={{ fontSize: 10, color: "var(--mute)" }}>{recoverySessionCardLine(session)}</div>
                          ) : session.exercises && session.exercises.length > 0 && (
                            <div style={styles.weekExList}>
                              {session.exercises.map((ex) => (
                                <div key={ex.id} style={styles.weekExRow}>
                                  <span style={styles.weekExName}>
                                    {ex.order ? <span style={{ color: "var(--mute)" }}>{ex.order} </span> : null}
                                    {ex.name || "Untitled"}
                                  </span>
                                  <span style={styles.weekExDose}>{exerciseDose(ex)}</span>
                                </div>
                              ))}
                            </div>
                          )}
                          <button style={{ ...styles.copySessionBtn, alignSelf: "flex-start" }} onClick={e => { e.stopPropagation(); setCopyModal({ sessionId: session.id, sessionName: session.name, sessionDate: session.date }); }} title="Copy">⧉</button>
                        </div>
                      );
                    })}
                    {daySess.length === 0 && <div style={{ fontSize: 11, color: "var(--line)", textAlign: "center" as const, padding: "16px 0" }}>+ Add</div>}
                  </div>
                </div>
              );
                  });
                })()}
              </div>
            </div>
          </>
        ) : (
        <div style={styles.calGrid}>
          {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => (
            <div key={d} style={styles.calDayHeader}>{d}</div>
          ))}
          {calendarWeeks.map((week, wi) =>
            week.map((day) => {
              const iso = dateToISO(day);
              const isCurrentMonth = day.getMonth() === calendarMonth.month;
              const isToday = iso === todayStr;
              const daySess = [...(sessionsByDate.get(iso) ?? [])].sort((a, b) => compareSameDay(a as any, b as any));
              return (
                <div key={iso} style={{ ...styles.calCell, opacity: isCurrentMonth ? 1 : 0.35, background: dragOverDate === iso ? "var(--accent-dim)" : calendarAddDate === iso ? "var(--accent-dim)" : isToday ? "rgba(59,139,235,0.08)" : "var(--panel)", borderColor: dragOverDate === iso ? "var(--accent)" : calendarAddDate === iso ? "var(--accent)" : isToday ? "var(--accent)44" : "var(--line)", cursor: isCurrentMonth ? "pointer" : "default" }}
                  onClick={() => { if (!isCurrentMonth) return; setCalendarAddDate(iso); setTypePicker(false); }}
                  onDragOver={(e) => { if (!isCurrentMonth) return; e.preventDefault(); setDragOverDate(iso); }}
                  onDragLeave={() => setDragOverDate((d) => (d === iso ? null : d))}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDragOverDate(null);
                    if (isCurrentMonth && draggingSessionId) handleMoveSessionToDay(draggingSessionId, iso);
                  }}>
                  <div style={{ ...styles.calDayNum, color: isToday ? "var(--accent)" : isCurrentMonth ? "var(--mute)" : "var(--line)", fontWeight: isToday ? 700 : 400 }}>
                    {day.getDate()}
                  </div>
                  {(milestonesByDate.get(iso) ?? []).map((ms) => (
                    <div key={ms.id} style={styles.milestoneChip} title={ms.label}><Icon name="target" size={11} style={{ marginRight: 3 }} />{ms.label}</div>
                  ))}
                  {daySess.map((session, si) => {
                    const meta = TYPE_META[session.type] ?? TYPE_META.strength;
                    return (
                      <div
                        key={session.id}
                        draggable
                        onDragStart={(e) => { e.stopPropagation(); setDraggingSessionId(session.id); }}
                        onDragEnd={() => { setDraggingSessionId(null); setDragOverDate(null); setDragOverSession(null); }}
                        {...sessionDropProps(session)}
                        title="Drag to move or reorder"
                        style={{ display: "flex", alignItems: "center", gap: 2, cursor: "grab", opacity: draggingSessionId === session.id ? 0.4 : 1, ...dropMarker(session.id) }}
                      >
                        <div style={{ display: "flex", flexDirection: "column" as const }}>
                          <button style={{ ...styles.reorderBtn, opacity: si === 0 ? 0.2 : 1 }} onClick={e => { e.stopPropagation(); handleReorderSessions(iso, daySess, "up", session.id); }}>▴</button>
                          <button style={{ ...styles.reorderBtn, opacity: si === daySess.length - 1 ? 0.2 : 1 }} onClick={e => { e.stopPropagation(); handleReorderSessions(iso, daySess, "down", session.id); }}>▾</button>
                        </div>
                        <button style={{ ...styles.calSessionChip, background: meta.color + "22", borderColor: meta.color + "66", color: meta.color, flex: 1 }} onClick={e => { e.stopPropagation(); if (session.id) router.push(`/athletes/${athleteId}/sessions/${session.id}`); }} title={hasAthleteNote(session) ? `${session.name} — athlete left a note` : (session.type === "recovery" ? `${session.name} - ${recoverySessionCardLine(session)}` : session.name)}>
                          {hasAthleteNote(session) && <span style={styles.athleteNoteDot} />}
                          {reviewTag(session) && <span title={reviewTag(session)!.text}>{session.review_hold ? "⏸ " : "⏳ "}</span>}
                          {session.name.length > 12 ? session.name.slice(0, 11) + "…" : session.name}
                        </button>
                        <button style={styles.copySessionBtn} onClick={e => { e.stopPropagation(); setCopyModal({ sessionId: session.id, sessionName: session.name, sessionDate: session.date }); }} title="Copy">⧉</button>
                      </div>
                    );
                  })}
                </div>
              );
            })
          )}
        </div>
        )}

        {sessions.length === 0 && (
          <div style={styles.empty}>No sessions yet. Add one above or click a date.</div>
        )}
      </div>

      {loadTemplateOpen && (
        <div style={styles.overlay} onClick={() => setLoadTemplateOpen(false)}>
          <div style={styles.modal} onClick={(e) => e.stopPropagation()}>
            <div style={styles.modalTitle}>Load template</div>
            {!templates.length ? (
              <p style={styles.modalNote}>
                No templates yet - build one in the Template Library first.
              </p>
            ) : (
              <>
                <div style={styles.fieldLabel}>Template</div>
                <select
                  value={loadTemplateId}
                  onChange={(e) => setLoadTemplateId(e.target.value)}
                  style={styles.modalInput}
                >
                  {templates.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
                <div style={styles.modalRow}>
                  <div style={{ flex: 1 }}>
                    <div style={styles.fieldLabel}>Start date</div>
                    <input
                      type="date"
                      value={loadStart}
                      onChange={(e) => {
                    const v = e.target.value;
                    setLoadStart(v);
                    if (v && (!loadEndTouched || loadEnd < v)) setLoadEnd(v);
                  }}
                      style={styles.modalInput}
                    />
                  </div>
                  <div style={{ flex: 1 }}>
                    <div style={styles.fieldLabel}>End date</div>
                    <input
                      type="date"
                      value={loadEnd}
                      onChange={(e) => { setLoadEnd(e.target.value); setLoadEndTouched(true); }}
                      style={styles.modalInput}
                    />
                  </div>
                </div>
                <p style={styles.modalNote}>
                  Sessions with repeat days set will be added on every matching weekday in this
                  range. Sessions with no repeat days are added once, on the start date.
                </p>
                <button
                  disabled={loadingTemplate}
                  style={{ ...styles.primaryBtn, width: "100%", opacity: loadingTemplate ? 0.6 : 1 }}
                  onClick={handleLoadTemplate}
                >
                  {loadingTemplate ? "Loading…" : "Load template"}
                </button>
              </>
            )}
          </div>
        </div>
      )}

      {saveProgrammeOpen && (
        <div style={styles.overlay} onClick={() => setSaveProgrammeOpen(false)}>
          <div style={styles.modal} onClick={(e) => e.stopPropagation()}>
            <div style={styles.modalTitle}>Save as programme</div>
            <div style={styles.fieldLabel}>Programme name</div>
            <input
              autoFocus
              value={saveProgrammeName}
              onChange={(e) => setSaveProgrammeName(e.target.value)}
              style={styles.modalInput}
            />
            <div style={styles.modalRow}>
              <div style={{ flex: 1 }}>
                <div style={styles.fieldLabel}>Start date</div>
                <input
                  type="date"
                  value={saveProgrammeStart}
                  onChange={(e) => setSaveProgrammeStart(e.target.value)}
                  style={styles.modalInput}
                />
              </div>
              <div style={{ flex: 1 }}>
                <div style={styles.fieldLabel}>End date</div>
                <input
                  type="date"
                  value={saveProgrammeEnd}
                  onChange={(e) => setSaveProgrammeEnd(e.target.value)}
                  style={styles.modalInput}
                />
              </div>
            </div>
            <p style={styles.modalNote}>
              Every session on this athlete&apos;s calendar within this range is saved into the new
              programme, in date order.
            </p>
            <button
              disabled={!saveProgrammeName.trim() || !saveProgrammeStart || !saveProgrammeEnd || savingProgramme}
              style={{
                ...styles.primaryBtn,
                width: "100%",
                opacity: saveProgrammeName.trim() && saveProgrammeStart && saveProgrammeEnd && !savingProgramme ? 1 : 0.5,
              }}
              onClick={handleSaveAsProgramme}
            >
              {savingProgramme ? "Saving…" : "Save as programme"}
            </button>
          </div>
        </div>
      )}

      {reportRangeOpen && (
        <ReportRangeModal
          athleteName={athlete.name}
          hyroxEnabled={hyroxEnabled && (athlete as any).hyrox_enabled !== false}
          athleteId={athleteId}
          squadComparisonEnabled={squadComparisonEnabled && (athlete as any).squad_comparison_enabled !== false}
          loadMonitoringEnabled={loadMonitoringEnabled}
          onGenerate={handleGenerateReport}
          generating={generatingReport}
          error={reportError}
          onClose={() => { setReportRangeOpen(false); setReportError(""); }}
        />
      )}

      {recoveryModalDate && (
        <RecoverySessionModal
          athleteId={athleteId}
          athleteName={athlete.name}
          defaultDate={recoveryModalDate}
          onCreated={(sessions) => {
            setRecoveryModalDate(null);
            if (sessions[0]) router.push(`/athletes/${athleteId}/sessions/${sessions[0].id}`);
          }}
          onClose={() => setRecoveryModalDate(null)}
        />
      )}

      {reportData && (
        <ReportModal
          data={reportData}
          athleteName={athlete.name}
          athleteGroup={athlete.group}
          options={reportOptions}
          aiSummary={aiReportSummary}
          aiLoading={aiReportLoading}
          squadComparison={squadComparison}
          branding={branding}
          athleteId={athleteId}
          athleteEmail={contact?.email ?? null}
          contactHidden={contact ? !contact.visible : false}
          hasSavedContact={contact?.hasEmail ?? false}
          onAthleteEmailSaved={(email) => setContact({ visible: true, email, hasEmail: true })}
          onShared={() => { markScheduledReportSent(athleteId).catch(() => {}); setReportRequest(null); }}
          onClose={() => { setReportData(null); setAiReportSummary(null); setSquadComparison(null); }}
          requestBanner={reportRequest ? {
            rangeLabel: reportRequest.range_label,
            note: reportRequest.note,
            onDismiss: () => {
              if (!confirm(`Dismiss ${athlete.name.split(" ")[0]}'s report request without sending a report?`)) return;
              dismissReportRequest(reportRequest.id).then(() => setReportRequest(null)).catch((e) => setError(e instanceof Error ? e.message : "Could not dismiss"));
            },
          } : undefined}
        />
      )}

      {rangeToolOpen && (
        <div style={styles.overlay} onClick={() => setRangeToolOpen(null)}>
          <div style={styles.modal} onClick={(e) => e.stopPropagation()}>
            <div style={styles.modalTitle}>
              {rangeToolOpen === "copy" ? "Copy sessions" : "Delete sessions"}
            </div>
            <p style={styles.modalNote}>
              {rangeToolOpen === "copy"
                ? "Every session for this athlete in the date range below will be duplicated, repeated weekly. Logged weights are not carried over."
                : "Every session for this athlete in the date range below will be permanently deleted."}
            </p>
            <div style={styles.modalRow}>
              <div style={{ flex: 1 }}>
                <div style={styles.fieldLabel}>Start date</div>
                <input
                  type="date"
                  value={rangeStart}
                  onChange={(e) => setRangeStart(e.target.value)}
                  style={styles.modalInput}
                />
              </div>
              <div style={{ flex: 1 }}>
                <div style={styles.fieldLabel}>End date</div>
                <input
                  type="date"
                  value={rangeEnd}
                  onChange={(e) => setRangeEnd(e.target.value)}
                  style={styles.modalInput}
                />
              </div>
            </div>
            {rangeToolOpen === "copy" && (
              <>
                <div style={styles.fieldLabel}>Repeat for how many weeks?</div>
                <input
                  value={copyWeeks}
                  inputMode="numeric"
                  onChange={(e) => setCopyWeeks(Math.max(1, parseInt(e.target.value, 10) || 1))}
                  style={styles.modalInput}
                />
              </>
            )}
            <button
              disabled={rangeWorking}
              style={{ ...styles.primaryBtn, width: "100%", opacity: rangeWorking ? 0.6 : 1 }}
              onClick={rangeToolOpen === "copy" ? handleCopyRange : handleDeleteRange}
            >
              {rangeWorking
                ? "Working…"
                : rangeToolOpen === "copy"
                  ? "Copy sessions"
                  : "Delete sessions"}
            </button>
          </div>
        </div>
      )}

      <div style={styles.linkCardRow}>
        <button
          style={{ ...styles.linkCard, borderColor: "#A855F744", background: "#A855F70a" }}
          onClick={() => router.push(`/athletes/${athleteId}/power-speed`)}
        >
          <div style={{ minWidth: 0 }}>
            <div style={{ ...styles.linkCardTitle, color: "#A855F7", display: "flex", alignItems: "center", gap: 8 }}><Icon name="zap" size={17} />Power / Speed Benchmarks</div>
            <div style={styles.linkCardSub}>10m, 20m, CMJ, RSI, Broad Jump, 505</div>
          </div>
          <span style={{ ...styles.linkCardArrow, color: "#A855F7" }}>›</span>
        </button>
        <button
          style={{ ...styles.linkCard, borderColor: "#F59E0B44", background: "#F59E0B0a" }}
          onClick={() => router.push(`/athletes/${athleteId}/sprints`)}
        >
          <div style={{ minWidth: 0 }}>
            <div style={{ ...styles.linkCardTitle, color: "#F59E0B", display: "flex", alignItems: "center", gap: 8 }}><Icon name="timer" size={17} />Resisted Sprints</div>
            <div style={styles.linkCardSub}>Sled testing, load-velocity profile, sled load, PBs</div>
          </div>
          <span style={{ ...styles.linkCardArrow, color: "#F59E0B" }}>›</span>
        </button>
        <button
          style={{ ...styles.linkCard, borderColor: "#4DC3FF44", background: "#4DC3FF0a" }}
          onClick={() => router.push(`/athletes/${athleteId}/testing`)}
        >
          <div style={{ minWidth: 0 }}>
            <div style={{ ...styles.linkCardTitle, color: "#4DC3FF", display: "flex", alignItems: "center", gap: 8 }}><Icon name="activity" size={17} />Testing</div>
            <div style={styles.linkCardSub}>Log test sessions, track progress, generate reports</div>
          </div>
          <span style={{ ...styles.linkCardArrow, color: "#4DC3FF" }}>›</span>
        </button>
      </div>

      {/* Testing schedule card */}
      <div style={styles.testingCard}>
        <div style={{ ...styles.testingTitle, display: "flex", alignItems: "center", gap: 8 }}><Icon name="calendar" size={16} style={{ color: "var(--mute)" }} />Testing schedule</div>
        <div style={styles.testingRow}>
          <div>
            <div style={styles.testingLabel}>Last test date</div>
            <input
              type="date"
              value={lastTestDate}
              onChange={(e) => setLastTestDate(e.target.value)}
              style={styles.testingInput}
            />
          </div>
          <div>
            <div style={styles.testingLabel}>Retest every</div>
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <input
                type="number"
                min={1}
                max={52}
                value={retestWeeks}
                onChange={(e) => setRetestWeeks(e.target.value ? Number(e.target.value) : "")}
                style={{ ...styles.testingInput, width: 60 }}
              />
              <span style={{ fontSize: 13, color: "var(--mute)" }}>weeks</span>
            </div>
          </div>
          <div>
            <div style={styles.testingLabel}>Next test due</div>
            <div style={{ fontSize: 13, fontWeight: 700, color: "var(--accent)", paddingTop: 9 }}>
              {lastTestDate && retestWeeks
                ? (() => {
                    const d = new Date(lastTestDate + "T12:00:00Z");
                    d.setDate(d.getDate() + Number(retestWeeks) * 7);
                    return d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
                  })()
                : "-"}
            </div>
          </div>
          <button
            style={{ ...styles.ghostBtn, alignSelf: "flex-end", opacity: testSaving ? 0.5 : 1 }}
            disabled={testSaving}
            onClick={async () => {
              setTestSaving(true);
              try {
                await updateAthleteTestingSchedule(
                  athleteId,
                  lastTestDate || null,
                  retestWeeks ? Number(retestWeeks) : null
                );
                setFlash("Testing schedule saved");
                setTimeout(() => setFlash(""), 2000);
              } catch {}
              finally { setTestSaving(false); }
            }}
          >
            {testSaving ? "Saving…" : "Save"}
          </button>
        </div>
      </div>

      {voiceOpen && (
        <VoiceSessionModal
          mode="new"
          athleteId={athleteId}
          sessionCount={sessions.length}
          onCreated={(session) => {
            setVoiceOpen(false);
            router.push(`/athletes/${athleteId}/sessions/${session.id}`);
          }}
          onClose={() => setVoiceOpen(false)}
        />
      )}

      {goalsOpen && athlete && (
        <GoalsManager
          athleteId={athleteId}
          athleteName={athlete.name}
          onClose={() => setGoalsOpen(false)}
        />
      )}


      {exportOpen && (
        <ExportModal
          mode="single"
          athleteId={athleteId}
          athleteName={athlete?.name}
          onClose={() => setExportOpen(false)}
        />
      )}

      {libraryAccessOpen && athlete && (
        <SessionLibraryAccessModal
          athleteId={athleteId}
          athleteName={athlete.name}
          onClose={() => setLibraryAccessOpen(false)}
        />
      )}

      {assignOpen && athlete && (
        <AssignProgrammeModal
          athleteId={athleteId}
          athleteName={athlete.name}
          onScheduled={(count) => {
            setAssignOpen(false);
            setFlash(`Scheduled ${count} session${count !== 1 ? "s" : ""} on calendar`);
            setTimeout(() => setFlash(""), 3000);
            load();
          }}
          onClose={() => setAssignOpen(false)}
        />
      )}

      {modifyOpen && (
        <ModifySessionsModal
          upcomingSessions={sessions.filter((s) => s.date >= new Date().toISOString().slice(0, 10))}
          onApplied={() => { setModifyOpen(false); load(); }}
          onClose={() => setModifyOpen(false)}
        />
      )}

      {notesOpen && (
        <NotesSessionModal
          athleteId={athleteId}
          sessionCount={sessions.length}
          onCreated={(newSessions) => {
            setSessions((prev) => [...prev, ...newSessions]);
            setNotesOpen(false);
            setFlash(
              `Added ${newSessions.length} session${newSessions.length !== 1 ? "s" : ""} to calendar`
            );
            setTimeout(() => setFlash(""), 3000);
          }}
          onClose={() => setNotesOpen(false)}
        />
      )}

      {messageOpen && athlete && (
        <div style={styles.overlay} onClick={() => { setMessageOpen(false); setMessageDraft(null); }}>
          <div style={{ ...styles.modal, maxWidth: 480, padding: 0, overflow: "hidden" }} onClick={(e) => e.stopPropagation()}>
            <div style={{ ...styles.modalTitle, padding: "16px 16px 0" }}>Message {athlete.name}</div>
            <div style={{ padding: 16 }}>
              {coachId ? (
                <DirectMessageThread
                  athleteId={athleteId}
                  athleteName={athlete.name}
                  coachId={coachId}
                  coachName={coachName}
                  initialText={messageDraft?.text}
                  onSent={() => {
                    // Replied about a session comment - that counts as read.
                    if (messageDraft) acknowledgeSessionNote(messageDraft.sessionId).catch(() => {});
                  }}
                />
              ) : (
                <p style={styles.modalNote}>Loading…</p>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

const styles: Record<string, React.CSSProperties> = {
  page: { maxWidth: 900 },
  // Week / By day: use the screen width so a whole week's exercises fit.
  pageWide: { maxWidth: 1600 },
  backLink: {
    background: "transparent",
    border: "none",
    color: "var(--mute)",
    fontSize: 13,
    cursor: "pointer",
    padding: 0,
    marginBottom: 16,
  },
  headerRow: {
    display: "flex",
    justifyContent: "space-between",
    alignItems: "flex-start",
    flexWrap: "wrap",
    gap: 10,
    marginBottom: 20,
  },
  title: { fontFamily: "'Barlow Condensed', sans-serif", fontSize: 28, fontWeight: 700, margin: 0 },
  groupLabel: { fontSize: 13, color: "var(--mute)", marginTop: 2 },
  starBtn: {
    background: "transparent",
    border: "none",
    fontSize: 28,
    cursor: "pointer",
    padding: "0 2px",
    lineHeight: 1,
  },
  primaryBtn: {
    background: "var(--accent)",
    color: "#0a1420",
    border: "none",
    borderRadius: 10,
    padding: "10px 16px",
    fontSize: 14,
    fontWeight: 700,
    cursor: "pointer",
  },
  ghostBtn: {
    background: "transparent",
    border: "1px solid var(--line)",
    color: "var(--mute)",
    borderRadius: 10,
    padding: "10px 14px",
    fontSize: 13,
    fontWeight: 600,
    cursor: "pointer",
  },
  // Power/Speed + Testing shortcuts: equal-width cards side by side,
  // wrapping to one per row on a phone.
  linkCardRow: { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: 10, marginTop: 16 },
  linkCard: {
    display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12,
    width: "100%", textAlign: "left", border: "1px solid", borderRadius: 12, padding: "14px 16px", cursor: "pointer", color: "var(--text)",
  },
  linkCardTitle: { fontSize: 14, fontWeight: 700 },
  linkCardSub: { fontSize: 12, color: "var(--mute)", marginTop: 3 },
  linkCardArrow: { fontSize: 22, lineHeight: 1, flexShrink: 0 },
  testingCard: {
    background: "var(--panel)",
    border: "1px solid var(--line)",
    borderRadius: 12,
    padding: "14px 16px",
    marginTop: 16,
  },
  testingTitle: {
    fontSize: 13,
    fontWeight: 700,
    color: "var(--text)",
    marginBottom: 10,
  },
  testingRow: {
    display: "flex",
    gap: 16,
    alignItems: "flex-start",
    flexWrap: "wrap" as const,
  },
  testingLabel: {
    fontSize: 11,
    color: "var(--mute)",
    fontWeight: 600,
    textTransform: "uppercase" as const,
    marginBottom: 4,
    letterSpacing: "0.04em",
  },
  testingInput: {
    background: "var(--ink)",
    border: "1px solid var(--line)",
    color: "var(--text)",
    borderRadius: 8,
    padding: "8px 10px",
    fontSize: 13,
  },
  typePopover: {
    position: "absolute",
    top: "calc(100% + 6px)",
    right: 0,
    background: "var(--panel2)",
    border: "1px solid var(--line)",
    borderRadius: 10,
    padding: 6,
    display: "flex",
    flexDirection: "column",
    gap: 4,
    minWidth: 140,
    boxShadow: "0 8px 24px rgba(0,0,0,0.4)",
    zIndex: 10,
  },
  moreMenu: {
    position: "absolute",
    top: "calc(100% + 6px)",
    left: 0,
    background: "var(--panel2)",
    border: "1px solid var(--line)",
    borderRadius: 10,
    padding: 6,
    display: "flex",
    flexDirection: "column",
    gap: 2,
    minWidth: 200,
    maxHeight: "70vh",
    overflowY: "auto",
    boxShadow: "0 8px 24px rgba(0,0,0,0.4)",
    zIndex: 20,
  },
  typeOption: {
    display: "flex",
    alignItems: "center",
    padding: "8px 10px",
    borderRadius: 8,
    border: "none",
    background: "transparent",
    color: "var(--text)",
    fontSize: 13,
    fontWeight: 600,
    cursor: "pointer",
    textAlign: "left",
  },
  menuDivider: { height: 1, background: "var(--line)", margin: "6px 4px" },
  errorBox: {
    background: "#2a0c0c",
    border: "1px solid #FF6B6B44",
    color: "#FF6B6B",
    borderRadius: 8,
    padding: "10px 12px",
    fontSize: 13,
    marginBottom: 16,
  },
  empty: { color: "var(--mute)", fontSize: 14, padding: "40px 0", textAlign: "center" },
  sessionList: { display: "flex", flexDirection: "column", gap: 8 },
  sessionRow: {
    display: "flex",
    alignItems: "center",
    gap: 12,
    background: "var(--panel)",
    border: "1px solid var(--line)",
    borderRadius: 10,
    padding: "12px 14px",
    cursor: "pointer",
  },
  // Calendar
  calendarWrap: { marginTop: 8 },
  calendarHeader: { display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" as const, marginBottom: 12 },
  calTitle: { fontFamily: "'Barlow Condensed', sans-serif", fontSize: 18, fontWeight: 700, color: "var(--text)" },
  calNavBtn: { background: "transparent", border: "1px solid var(--line)", color: "var(--mute)", borderRadius: 8, width: 32, height: 32, fontSize: 18, cursor: "pointer", flexShrink: 0 },
  calGrid: { display: "grid", gridTemplateColumns: "repeat(7, 1fr)", gap: 4 },
  calDayHeader: { fontSize: 11, fontWeight: 700, color: "var(--mute)", textAlign: "center" as const, padding: "4px 0", textTransform: "uppercase" as const },
  calCell: { background: "var(--panel)", border: "1px solid var(--line)", borderRadius: 8, padding: "6px 6px 4px", minHeight: 72, cursor: "pointer", display: "flex", flexDirection: "column" as const, gap: 3 },
  calDayNum: { fontSize: 11, marginBottom: 2, textAlign: "right" as const },
  viewTabBtn: { background: "transparent", border: "1px solid var(--line)", color: "var(--mute)", borderRadius: 6, padding: "5px 12px", fontSize: 12, fontWeight: 600, cursor: "pointer" },
  viewTabBtnActive: { background: "var(--accent-dim)", border: "1px solid var(--accent)", color: "var(--accent)" },
  reorderBtn: { background: "transparent", border: "none", color: "var(--mute)", fontSize: 8, cursor: "pointer", padding: "1px 2px", lineHeight: 1 },
  copySessionBtn: { background: "transparent", border: "1px solid var(--line)", color: "var(--mute)", borderRadius: 4, fontSize: 10, cursor: "pointer", padding: "1px 4px", flexShrink: 0 },
  weekScrollWrap: { overflowX: "auto" as const, marginTop: 8 },
  weekGrid: { display: "flex", gap: 6 },
  weekCol: { background: "var(--panel)", border: "1px solid var(--line)", borderRadius: 10, overflow: "hidden", minHeight: 180, minWidth: 150, flex: "1 1 0", display: "flex", flexDirection: "column" as const },
  weekDayHeader: { padding: "8px 10px", borderBottom: "1px solid var(--line)", background: "var(--ink)" },
  weekDayBody: { flex: 1, padding: 8, display: "flex", flexDirection: "column" as const, gap: 6, cursor: "pointer" },
  weekSessionCard: { background: "var(--ink)", border: "1px solid var(--line)", borderLeft: "3px solid", borderRadius: 6, padding: "6px 8px", display: "flex", flexDirection: "column" as const, gap: 3 },
  weekExList: { display: "flex", flexDirection: "column" as const, gap: 2, marginTop: 2, paddingTop: 4, borderTop: "1px solid var(--line)" },
  weekExRow: { display: "flex", flexDirection: "column" as const, fontSize: 11, lineHeight: 1.3, padding: "2px 0" },
  weekExName: { color: "var(--text)", wordBreak: "break-word" as const },
  weekExDose: { color: "var(--mute)", fontSize: 10.5 },
  byDayBar: { display: "flex", gap: 4, flexWrap: "wrap" as const, alignItems: "center", marginBottom: 4 },
  byDaySelect: { marginLeft: "auto", background: "var(--ink)", border: "1px solid var(--line)", color: "var(--text)", borderRadius: 6, padding: "5px 8px", fontSize: 12 },
  weekSessionName: { background: "transparent", border: "none", color: "var(--text)", fontSize: 12, fontWeight: 600, cursor: "pointer", padding: 0, textAlign: "left" as const },
  calSessionChip: { fontSize: 10, fontWeight: 700, borderRadius: 4, padding: "2px 5px", border: "1px solid", lineHeight: 1.4, cursor: "pointer", overflow: "hidden", whiteSpace: "nowrap" as const },
  milestoneCard: { background: "var(--accent-dim)", border: "1px dashed var(--accent)66", borderRadius: 6, padding: "5px 8px", fontSize: 11, fontWeight: 700, color: "var(--accent)" },
  milestoneChip: { fontSize: 10, fontWeight: 700, borderRadius: 4, padding: "2px 5px", border: "1px dashed var(--accent)66", background: "var(--accent-dim)", color: "var(--accent)", lineHeight: 1.4, overflow: "hidden", whiteSpace: "nowrap" as const, textOverflow: "ellipsis" },
  reviewTag: { alignSelf: "flex-start", fontSize: 9.5, fontWeight: 800, color: "#F59E0B", border: "1px solid #F59E0B88", borderRadius: 999, padding: "0 6px", marginTop: 2 },
  reviewTagBack: { color: "#EF4444", borderColor: "#EF444488" },
  athleteNoteDot: { display: "inline-block", width: 9, height: 9, borderRadius: "50%", background: "#FF8A00", boxShadow: "0 0 0 1.5px var(--panel), 0 0 5px #FF8A00", marginRight: 5, flexShrink: 0, verticalAlign: "middle" as const },
  typeDot: { width: 8, height: 8, borderRadius: 4, flexShrink: 0 },
  sessionName: { fontWeight: 700, fontSize: 14, color: "var(--text)" },
  sessionMeta: { fontSize: 12, color: "var(--mute)", marginTop: 2 },
  deleteBtn: {
    background: "transparent",
    border: "none",
    color: "var(--mute)",
    fontSize: 18,
    cursor: "pointer",
    padding: 4,
  },
  flashBox: {
    background: "var(--good-dim)",
    border: "1px solid var(--good)",
    color: "var(--good)",
    borderRadius: 8,
    padding: "10px 12px",
    fontSize: 13,
    marginBottom: 16,
  },
  overlay: {
    position: "fixed",
    inset: 0,
    background: "rgba(6,9,12,.75)",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    zIndex: 60,
    padding: 16,
  },
  modal: {
    background: "var(--panel)",
    border: "1px solid var(--line)",
    borderRadius: 16,
    padding: 20,
    width: "100%",
    maxWidth: 380,
  },
  modalTitle: {
    fontFamily: "'Barlow Condensed', sans-serif",
    fontSize: 18,
    fontWeight: 700,
    marginBottom: 14,
  },
  modalRow: { display: "flex", gap: 10 },
  modalNote: { fontSize: 12, color: "var(--mute)", lineHeight: 1.5, marginBottom: 12 },
  fieldLabel: { fontSize: 11, color: "var(--mute)", marginBottom: 4, fontWeight: 600 },
  modalInput: {
    width: "100%",
    background: "var(--ink)",
    border: "1px solid var(--line)",
    color: "var(--text)",
    borderRadius: 8,
    padding: "9px 12px",
    fontSize: 14,
    marginBottom: 12,
  },
};
