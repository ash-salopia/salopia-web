"use client";

import PlanLock from "@/components/PlanLock";
import { usePlanAllows } from "@/lib/billing/use-plan";
import { useEffect, useState, useRef } from "react";
import { useParams, useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase-browser";
import { updatePB, deletePBsForExercise, createManualPB, formatPBValue } from "@/lib/data/personal-bests";
import { listLibrary } from "@/lib/data/library";
import { archiveAthlete, updateAthleteRtpStatus, deleteAthlete, getAthleteDeleteAccess } from "@/lib/data/athletes";
import DeleteAthleteModal from "@/components/DeleteAthleteModal";
import { RTP_STATUSES } from "@/lib/rtp";
import { updateAthleteAvatar } from "@/lib/data/avatars";
import { listAthleteOneRMs, upsertAthleteOneRM, deleteAthleteOneRM } from "@/lib/data/one-rm";
import { listVelocityProfiles, upsertVelocityProfile, deleteVelocityProfile } from "@/lib/data/velocity-profiles";
import { fitLinearRegression } from "@/lib/velocity-profile";
import { getOrgSettings } from "@/lib/data/settings";
import { DEFAULT_ZONE_MODEL, type ZoneModel } from "@/lib/training-zones";
import { todayISO } from "@/lib/date-utils";
import ExportModal from "@/components/ExportModal";
import { getAthleteContact, setAthleteContact, type AthleteContact } from "@/lib/data/athlete-contact";
import { useCoachPermissions } from "@/lib/use-coach-permissions";
import AerobicProfileSection from "@/components/AerobicProfileSection";
import Avatar from "@/components/Avatar";
import type { Athlete, AthleteOneRM, AthleteVelocityProfile } from "@/types";
import { exerciseMatchesQuery } from "@/lib/exercise-name-match";

import ComingSoonNote from "@/components/ComingSoonNote";
import PBBadge from "@/components/ui/PBBadge";
import Icon from "@/components/ui/Icon";
// ── Types ─────────────────────────────────────────────────────────────────────

interface PBRecord {
  id: string;
  exercise_name: string;
  weight_kg: number | null;
  reps: number | null;
  time_seconds: number | null;
  date: string;
}

// A single comparable "how good is this PB" number, used to pick the
// best record and sort the list - safe across weighted/reps/time
// shapes because a given exercise name only ever produces one shape
// in practice (is_bodyweight is set per exercise, not per PB row).
function pbSortValue(pb: { weight_kg: number | null; reps: number | null; time_seconds: number | null }): number {
  return pb.weight_kg ?? pb.time_seconds ?? pb.reps ?? 0;
}

interface ProgressPoint {
  date: string;
  weight: number;
}

interface SessionStat {
  total: number;
  thisMonth: number;
  completedSets: number;
  totalSets: number;
}

// ── Mini SVG progress chart ───────────────────────────────────────────────────

function ProgressChart({ points, exerciseName }: { points: ProgressPoint[]; exerciseName: string }) {
  if (points.length < 2) {
    return (
      <div style={c.noChart}>
        Not enough data to chart - needs 2+ logged sessions.
      </div>
    );
  }

  const W = 340, H = 120, PAD = { top: 10, right: 10, bottom: 24, left: 36 };
  const plotW = W - PAD.left - PAD.right;
  const plotH = H - PAD.top - PAD.bottom;

  const minW = Math.min(...points.map((p) => p.weight));
  const maxW = Math.max(...points.map((p) => p.weight));
  const range = maxW - minW || 1;

  const dates = points.map((p) => new Date(p.date + "T12:00:00Z").getTime());
  const minD = Math.min(...dates);
  const maxD = Math.max(...dates);
  const dateRange = maxD - minD || 1;

  const toX = (date: string) =>
    PAD.left + ((new Date(date + "T12:00:00Z").getTime() - minD) / dateRange) * plotW;
  const toY = (w: number) =>
    PAD.top + plotH - ((w - minW) / range) * plotH;

  const pathD = points
    .map((p, i) => `${i === 0 ? "M" : "L"}${toX(p.date).toFixed(1)},${toY(p.weight).toFixed(1)}`)
    .join(" ");

  // Y-axis tick values
  const yTicks = [minW, minW + range / 2, maxW].map((v) => Math.round(v));

  // X-axis: first and last date labels
  const fmtDate = (iso: string) =>
    new Date(iso + "T12:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "short" });

  const pbPoint = points.reduce((best, p) => (p.weight > best.weight ? p : best), points[0]);

  return (
    <div style={c.chartWrap}>
      <div style={c.chartTitle}>{exerciseName} - weight over time</div>
      <svg viewBox={`0 0 ${W} ${H}`} style={{ width: "100%", maxWidth: W }}>
        {/* Y axis ticks */}
        {yTicks.map((v, i) => {
          const y = toY(v);
          return (
            <g key={i}>
              <line x1={PAD.left - 4} y1={y} x2={PAD.left} y2={y} stroke="var(--line)" strokeWidth={1} />
              <text x={PAD.left - 6} y={y + 4} textAnchor="end" fontSize={9} fill="var(--mute)">{v}kg</text>
            </g>
          );
        })}

        {/* Grid lines */}
        {yTicks.map((v, i) => (
          <line key={i} x1={PAD.left} y1={toY(v)} x2={W - PAD.right} y2={toY(v)}
            stroke="var(--line)" strokeWidth={0.5} strokeDasharray="3,3" />
        ))}

        {/* X axis */}
        <line x1={PAD.left} y1={H - PAD.bottom} x2={W - PAD.right} y2={H - PAD.bottom}
          stroke="var(--line)" strokeWidth={1} />
        <text x={PAD.left} y={H - 6} fontSize={9} fill="var(--mute)">{fmtDate(points[0].date)}</text>
        <text x={W - PAD.right} y={H - 6} textAnchor="end" fontSize={9} fill="var(--mute)">
          {fmtDate(points[points.length - 1].date)}
        </text>

        {/* Line */}
        <path d={pathD} fill="none" stroke="var(--accent)" strokeWidth={1.5} strokeLinejoin="round" />

        {/* Dots */}
        {points.map((p, i) => {
          const isPB = p.date === pbPoint.date && p.weight === pbPoint.weight;
          return (
            <circle
              key={i}
              cx={toX(p.date)}
              cy={toY(p.weight)}
              r={isPB ? 5 : 3}
              fill={isPB ? "var(--accent)" : "var(--panel)"}
              stroke="var(--accent)"
              strokeWidth={1.5}
            />
          );
        })}

        {/* PB label */}
        <text
          x={toX(pbPoint.date)}
          y={toY(pbPoint.weight) - 8}
          textAnchor="middle"
          fontSize={9}
          fill="var(--accent)"
          fontWeight={700}
        >
          PB {pbPoint.weight}kg
        </text>
      </svg>
    </div>
  );
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function formatDate(iso: string): string {
  if (!iso) return "unknown";
  // Supabase returns full timestamps like "2024-01-15T10:30:00.000000+00:00"
  // and plain dates like "2024-01-15" - handle both
  const d = new Date(iso.length === 10 ? iso + "T12:00:00Z" : iso);
  if (isNaN(d.getTime())) return "unknown";
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

// ── Page ──────────────────────────────────────────────────────────────────────

export default function AthleteProfilePage() {
  const { canExport } = useCoachPermissions();
  const params = useParams();
  const router = useRouter();
  const athleteId = params?.id as string;

  const [athlete, setAthlete] = useState<Athlete | null>(null);
  const [contact, setContact] = useState<AthleteContact | null>(null);
  useEffect(() => {
    if (athleteId) getAthleteContact(athleteId).then(setContact).catch(() => setContact({ visible: false, email: null, hasEmail: false }));
  }, [athleteId]);
  const [pbs, setPbs] = useState<PBRecord[]>([]);
  const [stats, setStats] = useState<SessionStat | null>(null);
  const [progressData, setProgressData] = useState<Record<string, ProgressPoint[]>>({});
  const [expandedExercise, setExpandedExercise] = useState<string | null>(null);
  const [editingPB, setEditingPB] = useState<string | null>(null); // exercise_name being edited
  const [editValues, setEditValues] = useState<{ weight: string; reps: string; date: string }>({ weight: "", reps: "", date: "" });
  const [savingPB, setSavingPB] = useState(false);
  const [addingPB, setAddingPB] = useState(false);
  const [newPB, setNewPB] = useState({ exercise_name: "", weight: "", reps: "", date: "" });
  const [library, setLibrary] = useState<{ name: string }[]>([]);
  const [pbNameDropdownOpen, setPbNameDropdownOpen] = useState(false);
  const [oneRMs, setOneRMs] = useState<AthleteOneRM[]>([]);
  const [avatarUploading, setAvatarUploading] = useState(false);
  const avatarFileRef = useRef<HTMLInputElement>(null);
  const [orgPbEnabled, setOrgPbEnabled] = useState(true);
  const [rtpEnabled, setRtpEnabled] = useState(false);
  const [wellnessCheckInOn, setWellnessCheckInOn] = useState(false);
  const [zoneModel, setZoneModel] = useState<ZoneModel>(DEFAULT_ZONE_MODEL);
  const [aerobicZonesEnabled, setAerobicZonesEnabled] = useState(true);
  const pbEnabled = orgPbEnabled && (athlete as any)?.pb_enabled !== false;

  const handleAvatarUpload = async (file: File) => {
    setAvatarUploading(true);
    setError("");
    try {
      const url = await updateAthleteAvatar(athleteId, file);
      setAthlete((prev) => (prev ? { ...prev, avatar_url: url } : prev));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not upload photo");
    } finally {
      setAvatarUploading(false);
    }
  };
  const [addingOneRM, setAddingOneRM] = useState(false);
  const [newOneRM, setNewOneRM] = useState({ exercise_name: "", weight: "" });
  const [oneRmNameDropdownOpen, setOneRmNameDropdownOpen] = useState(false);
  const [savingOneRM, setSavingOneRM] = useState(false);
  const [velocityProfiles, setVelocityProfiles] = useState<AthleteVelocityProfile[]>([]);
  const planAllows = usePlanAllows();
  const [addingProfile, setAddingProfile] = useState(false);
  const [newProfile, setNewProfile] = useState<{ exercise_name: string; mvt: string; points: { load: string; velocity: string }[] }>({
    exercise_name: "",
    mvt: "",
    points: [{ load: "", velocity: "" }, { load: "", velocity: "" }],
  });
  const [profileNameDropdownOpen, setProfileNameDropdownOpen] = useState(false);
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileError, setProfileError] = useState("");
  const [loading, setLoading] = useState(true);
  const [progressLoading, setProgressLoading] = useState(false);
  const [error, setError] = useState("");
  const [canDelete, setCanDelete] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  useEffect(() => {
    getAthleteDeleteAccess().then((a) => setCanDelete(a.canDelete)).catch(() => {});
  }, []);
  const [exportOpen, setExportOpen] = useState(false);

  useEffect(() => {
    if (!athleteId) return;
    load();
    listLibrary().then((entries) => setLibrary(entries)).catch(() => {});
    listAthleteOneRMs(athleteId).then(setOneRMs).catch(() => {});
    listVelocityProfiles(athleteId).then(setVelocityProfiles).catch(() => {});
    getOrgSettings().then((s) => {
      setOrgPbEnabled(s.pb_enabled !== false);
      // The availability control is shown whenever load monitoring is on — it
      // also drives which athletes get the pain/wellness check-in questions, so
      // it has to be reachable even if the "show on dashboards" tick-box is off.
      setRtpEnabled(s.load_monitoring_enabled);
      setWellnessCheckInOn(s.load_monitoring_enabled && (s.load_monitoring.daily_wellness || s.load_monitoring.pain_tracking));
      setAerobicZonesEnabled(s.aerobic_zones_enabled !== false);
      if (s.zone_model) setZoneModel(s.zone_model);
    }).catch(() => {});
  }, [athleteId]);

  const load = async () => {
    setLoading(true);
    setError("");
    const supabase = createClient();
    const today = todayISO();
    const monthStart = today.slice(0, 7) + "-01";

    try {
      const [{ data: athleteData }, { data: pbData }, { data: sessionData }, { data: exerciseData }] = await Promise.all([
        supabase.from("athletes").select("*").eq("id", athleteId).single(),
        // Excludes 'e1rm'/'volume' (0110 added those lanes, which also
        // populate weight_kg for display elsewhere) - this profile card
        // is specifically "heaviest weight / most reps / longest hold
        // ever per exercise", the classic single-PB-per-exercise view.
        supabase.from("personal_bests").select("id, exercise_name, weight_kg, reps, time_seconds, date")
          .eq("athlete_id", athleteId).in("pb_type", ["weight", "bw_reps", "bw_time"]).order("weight_kg", { ascending: false }),
        supabase.from("sessions").select("date, session_exercises(log)").eq("athlete_id", athleteId),
        // Also calculate PBs directly from session logs to catch coach-logged sessions
        supabase.from("session_exercises")
          .select("name, log, reps, sessions!inner(date, athlete_id)")
          .eq("sessions.athlete_id", athleteId),
      ]);

      setAthlete(athleteData);

      // Build PB map from personal_bests table
      const bestPerExercise = new Map<string, PBRecord>();
      for (const pb of pbData ?? []) {
        const key = pb.exercise_name.toLowerCase();
        const record: PBRecord = { id: pb.id, exercise_name: pb.exercise_name, weight_kg: pb.weight_kg, reps: pb.reps, time_seconds: (pb as any).time_seconds ?? null, date: pb.date };
        if (!bestPerExercise.has(key) || pbSortValue(record) > pbSortValue(bestPerExercise.get(key)!)) {
          bestPerExercise.set(key, record);
        }
      }

      // Also scan session_exercises logs — but ONLY to surface exercises
      // that have no stored personal_bests row at all (old data, or a
      // detectPB miss). A stored row is authoritative and never overwritten
      // here: that's what makes "Delete PB" stick even when a heavier set is
      // still logged in a session (detectPB now runs from the athlete app,
      // the session builder AND Live Group, so the stored row stays current).
      for (const ex of exerciseData ?? []) {
        const log: any[] = ex.log ?? [];
        const session = Array.isArray(ex.sessions) ? ex.sessions[0] : ex.sessions as any;
        const sessionDate: string = session?.date ?? today;
        const prescribedReps = parseInt(String(ex.reps ?? "1")) || 1;

        for (const set of log) {
          if (!set.done) continue;
          const w = parseFloat(String(set.weight));
          if (isNaN(w) || w <= 0) continue;
          const r = parseInt(String(set.reps)) || prescribedReps;
          const key = ex.name.toLowerCase();
          const existing = bestPerExercise.get(key);
          if (!existing) {
            bestPerExercise.set(key, { id: "", exercise_name: ex.name, weight_kg: w, reps: r, time_seconds: null, date: sessionDate });
          } else if (!existing.id && existing.weight_kg != null && w > existing.weight_kg) {
            // Both from the scan (no stored row) — keep the heaviest.
            bestPerExercise.set(key, { id: "", exercise_name: ex.name, weight_kg: w, reps: r, time_seconds: null, date: sessionDate });
          }
        }
      }

      // 0092 — drop PBs the coach has explicitly hidden (covers values
      // re-derived from logged sessions, which deleting a personal_bests
      // row can't remove).
      const hidden = new Set<string>(((athleteData as any)?.pb_hidden ?? []).map((s: string) => s.toLowerCase()));
      for (const k of hidden) bestPerExercise.delete(k);

      setPbs(Array.from(bestPerExercise.values()).sort((a, b) => pbSortValue(b) - pbSortValue(a)));

      // Session stats
      let totalSets = 0, completedSets = 0, thisMonth = 0;
      for (const s of sessionData ?? []) {
        if (s.date >= monthStart) thisMonth++;
        for (const ex of (s.session_exercises ?? []) as any[]) {
          const log = ex.log ?? [];
          totalSets += log.length;
          completedSets += log.filter((l: any) => l.done).length;
        }
      }
      setStats({ total: sessionData?.length ?? 0, thisMonth, completedSets, totalSets });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load profile");
    } finally {
      setLoading(false);
    }
  };

  const loadProgressForExercise = async (exerciseName: string) => {
    if (progressData[exerciseName]) {
      // Toggle - if already loaded, just expand/collapse
      setExpandedExercise(expandedExercise === exerciseName ? null : exerciseName);
      return;
    }

    setProgressLoading(true);
    setExpandedExercise(exerciseName);

    try {
      const supabase = createClient();
      // Get all logged sets for this exercise, with session dates
      const { data } = await supabase
        .from("session_exercises")
        .select("log, sessions!inner(date, athlete_id)")
        .ilike("name", exerciseName)
        .eq("sessions.athlete_id", athleteId)
        .order("date", { ascending: true, foreignTable: "sessions" });

      const points: ProgressPoint[] = [];
      for (const row of data ?? []) {
        const session = Array.isArray(row.sessions) ? row.sessions[0] : row.sessions as any;
        const date: string = session?.date;
        const log: any[] = row.log ?? [];
        const maxWeight = Math.max(...log.filter((s) => s.done && s.weight).map((s) => parseFloat(s.weight)).filter((w) => !isNaN(w) && w > 0));
        if (maxWeight > 0 && date) {
          points.push({ date, weight: maxWeight });
        }
      }

      // Deduplicate by date - take max weight per date
      const byDate = new Map<string, number>();
      for (const p of points) {
        byDate.set(p.date, Math.max(byDate.get(p.date) ?? 0, p.weight));
      }
      const deduplicated = Array.from(byDate.entries())
        .map(([date, weight]) => ({ date, weight }))
        .sort((a, b) => a.date.localeCompare(b.date));

      setProgressData((prev) => ({ ...prev, [exerciseName]: deduplicated }));
    } catch {
      setProgressData((prev) => ({ ...prev, [exerciseName]: [] }));
    } finally {
      setProgressLoading(false);
    }
  };

  // Live fit preview as the coach edits calibration points - lets them
  // see slope/intercept/R² (fit quality) before committing, rather
  // than only finding out after save whether the points were usable.
  const newProfileFit = fitLinearRegression(
    newProfile.points
      .map((pt) => ({ load: parseFloat(pt.load), velocity: parseFloat(pt.velocity) }))
      .filter((pt) => isFinite(pt.load) && isFinite(pt.velocity))
  );

  const resetProfileForm = () => {
    setNewProfile({ exercise_name: "", mvt: "", points: [{ load: "", velocity: "" }, { load: "", velocity: "" }] });
    setProfileError("");
  };

  const handleSaveProfile = async () => {
    setProfileError("");
    const mvtVal = parseFloat(newProfile.mvt);
    if (!newProfile.exercise_name.trim() || !isFinite(mvtVal) || mvtVal <= 0) {
      setProfileError("Exercise name and a minimum velocity threshold are required.");
      return;
    }
    const points = newProfile.points
      .map((pt) => ({ load: parseFloat(pt.load), velocity: parseFloat(pt.velocity) }))
      .filter((pt) => isFinite(pt.load) && isFinite(pt.velocity));
    setSavingProfile(true);
    try {
      const saved = await upsertVelocityProfile(athleteId, newProfile.exercise_name, points, mvtVal);
      setVelocityProfiles((prev) => [...prev.filter((r) => r.id !== saved.id), saved].sort((a, b) => a.exercise_name.localeCompare(b.exercise_name)));
      setAddingProfile(false);
      resetProfileForm();
    } catch (e) {
      setProfileError(e instanceof Error ? e.message : "Could not save velocity profile");
    } finally {
      setSavingProfile(false);
    }
  };

  const handleEditProfile = (profile: AthleteVelocityProfile) => {
    setNewProfile({
      exercise_name: profile.exercise_name,
      mvt: String(profile.mvt),
      points: profile.calibration_points.length
        ? profile.calibration_points.map((pt) => ({ load: String(pt.load), velocity: String(pt.velocity) }))
        : [{ load: "", velocity: "" }, { load: "", velocity: "" }],
    });
    setProfileError("");
    setAddingProfile(true);
  };

  if (loading) return <div style={p.loading}>Loading profile…</div>;

  return (
    <div style={p.page}>
      <div style={p.backRow}>
        <button style={p.backBtn} onClick={() => router.push(`/athletes/${athleteId}`)}>
          ← Back to sessions
        </button>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          {canExport && (
            <button style={p.ghostBtn} onClick={() => setExportOpen(true)}>
              <Icon name="download" size={14} style={{ marginRight: 6 }} />Export
            </button>
          )}
          {canDelete && (
            <button style={p.dangerBtn} onClick={() => athlete && setDeleteOpen(true)}>
              Delete athlete
            </button>
          )}
          <button style={p.dangerBtn} onClick={async () => {
            if (!athlete) return;
            if (!confirm(`Archive ${athlete.name}? They will be hidden from your active roster but nothing is deleted.`)) return;
            try {
              await archiveAthlete(athleteId);
              router.push("/athletes");
            } catch { setError("Could not archive athlete"); }
          }}>
            <Icon name="archive" size={14} style={{ marginRight: 6 }} />Archive
          </button>
        </div>
      </div>

      {error && <div style={p.errorBox}>{error}</div>}

      {deleteOpen && athlete && (
        <DeleteAthleteModal
          title={`Permanently delete ${athlete.name}?`}
          message="This removes all their sessions, exercises, PBs and test results. It cannot be undone. If you just want to hide them, use Archive instead."
          onConfirm={async (password) => {
            await deleteAthlete(athleteId, password);
            router.push("/athletes");
          }}
          onClose={() => setDeleteOpen(false)}
        />
      )}

      {athlete && (
        <div style={p.header}>
          <div style={{ position: "relative" }}>
            <Avatar name={athlete.name} avatarUrl={athlete.avatar_url} size={64} />
            <input
              ref={avatarFileRef}
              type="file"
              accept="image/*"
              style={{ display: "none" }}
              onChange={(e) => { const f = e.target.files?.[0]; if (f) handleAvatarUpload(f); e.target.value = ""; }}
            />
            <button
              style={p.avatarEditBtn}
              onClick={() => avatarFileRef.current?.click()}
              disabled={avatarUploading}
              title={athlete.avatar_url ? "Change photo" : "Upload photo"}
            >
              {avatarUploading ? "…" : "✎"}
            </button>
          </div>
          <div>
            <h1 style={p.name}>{athlete.name}</h1>
            {athlete.group && <div style={p.group}>{athlete.group}</div>}
            <div style={p.since}>Client since {formatDate(athlete.created_at)}</div>
          </div>
        </div>
      )}

      {/* Stats */}
      {stats && (
        <div style={p.statsRow}>
          {[
            { num: stats.total, label: "Total sessions" },
            { num: stats.thisMonth, label: "This month" },
            { num: stats.totalSets > 0 ? `${Math.round((stats.completedSets / stats.totalSets) * 100)}%` : "0%", label: "Set completion" },
            { num: pbs.length, label: "PB records" },
          ].map(({ num, label }) => (
            <div key={label} style={p.statCard}>
              <div style={p.statNum}>{num}</div>
              <div style={p.statLabel}>{label}</div>
            </div>
          ))}
        </div>
      )}

      {/* Settings section */}
      <div style={p.section}>
        <div style={p.sectionTitle}>Settings</div>

        <div style={p.checkinCard}>
          <div style={{ flex: 1 }}>
            <div style={{ fontSize: 14, fontWeight: 600, color: "var(--text)" }}>Session check-in</div>
            <div style={{ fontSize: 12, color: "var(--mute)", marginTop: 3 }}>
              {(athlete as any).checkin_enabled !== false
                ? "Check-in is enabled for this athlete. They will see readiness questions before each session."
                : "Check-in is disabled for this athlete. The check-in button will be hidden from their sessions."}
            </div>
            <div style={{ fontSize: 12, color: "var(--mute)", marginTop: 3 }}>
              {athlete?.health_consent === "agreed"
                ? `Agreed to share check-ins${athlete.health_consent_at ? ` on ${new Date(athlete.health_consent_at).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}` : ""}.`
                : athlete?.health_consent === "declined"
                  ? "Said no to sharing check-ins (or withdrew), so nothing is saved and they're never locked out."
                  : "Not asked yet - they'll be asked to agree in their app before their first check-in."}
            </div>
          </div>
          <button
            style={{
              width: 44, height: 24, borderRadius: 12, border: "none", cursor: "pointer",
              background: (athlete as any).checkin_enabled !== false ? "var(--accent)" : "var(--panel2)",
              position: "relative" as const, flexShrink: 0, transition: "background 0.2s",
            }}
            onClick={async () => {
              const next = !((athlete as any).checkin_enabled !== false);
              const supabase = createClient();
              await supabase.from("athletes").update({ checkin_enabled: next }).eq("id", athleteId);
              setAthlete((prev) => prev ? { ...prev, checkin_enabled: next } as any : prev);
            }}
          >
            <div style={{
              position: "absolute" as const, top: 3, left: 3, width: 18, height: 18,
              borderRadius: "50%", background: "#fff", transition: "transform 0.2s",
              transform: (athlete as any).checkin_enabled !== false ? "translateX(20px)" : "translateX(0)",
            }} />
          </button>
        </div>

        {rtpEnabled && athlete && (
          <div style={{ ...p.checkinCard, marginTop: 8, flexDirection: "column" as const, alignItems: "stretch" as const, gap: 10 }}>
            <div>
              <div style={{ fontSize: 14, fontWeight: 600, color: "var(--text)" }}>Availability / return-to-play<ComingSoonNote compact /></div>
              <div style={{ fontSize: 12, color: "var(--mute)", marginTop: 3 }}>
                Shown on the athletes list, your dashboard and their reports.
                {wellnessCheckInOn && " Setting anything other than Available also adds the pain / wellness questions to this athlete's daily check-in."}
              </div>
            </div>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" as const }}>
              {RTP_STATUSES.map((st) => {
                const active = (athlete.rtp_status ?? "available") === st.value;
                return (
                  <button
                    key={st.value}
                    style={{
                      padding: "7px 12px", borderRadius: 999, fontSize: 12, fontWeight: 700, cursor: "pointer",
                      border: `1px solid ${active ? st.color : "var(--line)"}`,
                      background: active ? `${st.color}22` : "var(--panel2)",
                      color: active ? st.color : "var(--text)",
                    }}
                    onClick={async () => {
                      const prev = { rtp_status: athlete.rtp_status, rtp_note: athlete.rtp_note, rtp_since: athlete.rtp_since };
                      const rtp_since = st.value !== "available" && !athlete.rtp_since ? todayISO() : athlete.rtp_since;
                      setAthlete((a) => a ? { ...a, rtp_status: st.value, rtp_since } : a);
                      try {
                        await updateAthleteRtpStatus(athleteId, { rtp_status: st.value, rtp_since });
                      } catch {
                        setAthlete((a) => a ? { ...a, ...prev } : a);
                      }
                    }}
                  >
                    {st.label}
                  </button>
                );
              })}
            </div>
            {(athlete.rtp_status ?? "available") !== "available" && (
              <div style={{ display: "flex", flexDirection: "column" as const, gap: 8 }}>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" as const, alignItems: "center" }}>
                  <input
                    placeholder="Note — coaches only (e.g. L hamstring strain grade 2, running progression)"
                    defaultValue={athlete.rtp_note ?? ""}
                    onBlur={async (e) => {
                      const note = e.target.value.trim() || null;
                      if (note === (athlete.rtp_note ?? null)) return;
                      setAthlete((a) => a ? { ...a, rtp_note: note } : a);
                      try { await updateAthleteRtpStatus(athleteId, { rtp_note: note }); } catch {}
                    }}
                    style={{ flex: 1, minWidth: 220, background: "var(--panel2)", border: "1px solid var(--line)", color: "var(--text)", borderRadius: 8, padding: "9px 11px", fontSize: 13 }}
                  />
                  <label style={{ fontSize: 12, color: "var(--mute)", display: "flex", gap: 6, alignItems: "center" }}>
                    since
                    <input
                      type="date"
                      value={athlete.rtp_since ?? ""}
                      onChange={async (e) => {
                        const d = e.target.value || null;
                        setAthlete((a) => a ? { ...a, rtp_since: d } : a);
                        try { await updateAthleteRtpStatus(athleteId, { rtp_since: d }); } catch {}
                      }}
                      style={{ background: "var(--panel2)", border: "1px solid var(--line)", color: "var(--text)", borderRadius: 8, padding: "7px 9px", fontSize: 13 }}
                    />
                  </label>
                </div>
                <textarea
                  placeholder="What the athlete can / can't do — they see this in their app (e.g. Upper body + bike only, no running or jumping. Reassess Friday.)"
                  defaultValue={athlete.rtp_athlete_note ?? ""}
                  rows={2}
                  onBlur={async (e) => {
                    const note = e.target.value.trim() || null;
                    if (note === (athlete.rtp_athlete_note ?? null)) return;
                    setAthlete((a) => a ? { ...a, rtp_athlete_note: note } : a);
                    try { await updateAthleteRtpStatus(athleteId, { rtp_athlete_note: note }); } catch {}
                  }}
                  style={{ width: "100%", background: "var(--panel2)", border: "1px solid var(--line)", color: "var(--text)", borderRadius: 8, padding: "9px 11px", fontSize: 13, resize: "vertical" as const }}
                />
              </div>
            )}
            {wellnessCheckInOn && (athlete.rtp_status ?? "available") === "available" && (
              <label style={{ display: "flex", gap: 8, alignItems: "flex-start", fontSize: 12, color: "var(--mute)", cursor: "pointer" }}>
                <input
                  type="checkbox"
                  checked={!!athlete.monitor_wellness}
                  onChange={async (e) => {
                    const next = e.target.checked;
                    const prev = !!athlete.monitor_wellness;
                    setAthlete((a) => a ? { ...a, monitor_wellness: next } : a);
                    try { await updateAthleteRtpStatus(athleteId, { monitor_wellness: next }); }
                    catch { setAthlete((a) => a ? { ...a, monitor_wellness: prev } : a); }
                  }}
                  style={{ marginTop: 1 }}
                />
                <span>Keep the pain &amp; wellness check-in questions on for this athlete even while they&apos;re available (a chronic niggle, a heavy competition block).</span>
              </label>
            )}
          </div>
        )}

        <div style={{ ...p.checkinCard, marginTop: 8 }}>
          <div style={{ flex: 1 }}>
            <div style={{ fontSize: 14, fontWeight: 600, color: "var(--text)" }}>Hybrid sessions</div>
            <div style={{ fontSize: 12, color: "var(--mute)", marginTop: 3 }}>
              {(athlete as any).hyrox_enabled !== false
                ? "Hybrid sessions are enabled for this athlete."
                : "Hybrid sessions are hidden for this athlete - they won’t see the Hybrid type when sessions are created."}
            </div>
          </div>
          <button
            style={{
              width: 44, height: 24, borderRadius: 12, border: "none", cursor: "pointer",
              background: (athlete as any).hyrox_enabled !== false ? "var(--accent)" : "var(--panel2)",
              position: "relative" as const, flexShrink: 0, transition: "background 0.2s",
            }}
            onClick={async () => {
              const current = (athlete as any).hyrox_enabled;
              const next = current === false ? true : false;
              setAthlete((prev) => prev ? { ...prev, hyrox_enabled: next } as any : prev);
              const supabase = createClient();
              const { error: upErr } = await supabase.from("athletes").update({ hyrox_enabled: next }).eq("id", athleteId);
              if (upErr) {
                setAthlete((prev) => prev ? { ...prev, hyrox_enabled: current } as any : prev);
                setError("Could not update Hybrid setting: " + upErr.message);
              }
            }}
          >
            <div style={{
              position: "absolute" as const, top: 3, left: 3, width: 18, height: 18,
              borderRadius: "50%", background: "#fff", transition: "transform 0.2s",
              transform: (athlete as any).hyrox_enabled !== false ? "translateX(20px)" : "translateX(0)",
            }} />
          </button>
        </div>

        <div style={{ ...p.checkinCard, marginTop: 8 }}>
          <div style={{ flex: 1 }}>
            <div style={{ fontSize: 14, fontWeight: 600, color: "var(--text)" }}>Personal Bests</div>
            <div style={{ fontSize: 12, color: "var(--mute)", marginTop: 3 }}>
              {(athlete as any).pb_enabled !== false
                ? "PB tracking is enabled for this athlete."
                : "PB tracking is disabled for this athlete - no new PBs will be detected, celebrated, or shown for them."}
            </div>
          </div>
          <button
            style={{
              width: 44, height: 24, borderRadius: 12, border: "none", cursor: "pointer",
              background: (athlete as any).pb_enabled !== false ? "var(--accent)" : "var(--panel2)",
              position: "relative" as const, flexShrink: 0, transition: "background 0.2s",
            }}
            onClick={async () => {
              const current = (athlete as any).pb_enabled;
              const next = current === false ? true : false;
              setAthlete((prev) => prev ? { ...prev, pb_enabled: next } as any : prev);
              const supabase = createClient();
              const { error: upErr } = await supabase.from("athletes").update({ pb_enabled: next }).eq("id", athleteId);
              if (upErr) {
                setAthlete((prev) => prev ? { ...prev, pb_enabled: current } as any : prev);
                setError("Could not update Personal Bests setting: " + upErr.message);
              }
            }}
          >
            <div style={{
              position: "absolute" as const, top: 3, left: 3, width: 18, height: 18,
              borderRadius: "50%", background: "#fff", transition: "transform 0.2s",
              transform: (athlete as any).pb_enabled !== false ? "translateX(20px)" : "translateX(0)",
            }} />
          </button>
        </div>

        <div style={{ ...p.checkinCard, marginTop: 8 }}>
          <div style={{ flex: 1 }}>
            <div style={{ fontSize: 14, fontWeight: 600, color: "var(--text)" }}>Challenges</div>
            <div style={{ fontSize: 12, color: "var(--mute)", marginTop: 3 }}>
              {(athlete as any).challenges_enabled !== false
                ? "Challenges are enabled for this athlete."
                : "Challenges are hidden for this athlete - they won't see the Challenges tab or launched challenges."}
            </div>
          </div>
          <button
            style={{
              width: 44, height: 24, borderRadius: 12, border: "none", cursor: "pointer",
              background: (athlete as any).challenges_enabled !== false ? "var(--accent)" : "var(--panel2)",
              position: "relative" as const, flexShrink: 0, transition: "background 0.2s",
            }}
            onClick={async () => {
              const current = (athlete as any).challenges_enabled;
              const next = current === false ? true : false;
              setAthlete((prev) => prev ? { ...prev, challenges_enabled: next } as any : prev);
              const supabase = createClient();
              const { error: upErr } = await supabase.from("athletes").update({ challenges_enabled: next }).eq("id", athleteId);
              if (upErr) {
                setAthlete((prev) => prev ? { ...prev, challenges_enabled: current } as any : prev);
                setError("Could not update Challenges setting: " + upErr.message);
              }
            }}
          >
            <div style={{
              position: "absolute" as const, top: 3, left: 3, width: 18, height: 18,
              borderRadius: "50%", background: "#fff", transition: "transform 0.2s",
              transform: (athlete as any).challenges_enabled !== false ? "translateX(20px)" : "translateX(0)",
            }} />
          </button>
        </div>

        <div style={{ ...p.checkinCard, marginTop: 8 }}>
          <div style={{ flex: 1 }}>
            <div style={{ fontSize: 14, fontWeight: 600, color: "var(--text)" }}>Coach messages</div>
            <div style={{ fontSize: 12, color: "var(--mute)", marginTop: 3 }}>
              {(athlete as any).direct_messages_enabled !== false
                ? "This athlete can message their coaches (unless it's off in Settings or for one of their groups)."
                : "Coach messages are off for this athlete - the Coach tab is hidden and nobody can send new messages. Past messages are kept."}
            </div>
          </div>
          <button
            aria-label="Coach messages"
            style={{
              width: 44, height: 24, borderRadius: 12, border: "none", cursor: "pointer",
              background: (athlete as any).direct_messages_enabled !== false ? "var(--accent)" : "var(--panel2)",
              position: "relative" as const, flexShrink: 0, transition: "background 0.2s",
            }}
            onClick={async () => {
              const current = (athlete as any).direct_messages_enabled;
              const next = current === false ? true : false;
              setAthlete((prev) => prev ? { ...prev, direct_messages_enabled: next } as any : prev);
              const supabase = createClient();
              const { error: upErr } = await supabase.from("athletes").update({ direct_messages_enabled: next }).eq("id", athleteId);
              if (upErr) {
                setAthlete((prev) => prev ? { ...prev, direct_messages_enabled: current } as any : prev);
                setError("Could not update Coach messages setting: " + upErr.message);
              }
            }}
          >
            <div style={{
              position: "absolute" as const, top: 3, left: 3, width: 18, height: 18,
              borderRadius: "50%", background: "#fff", transition: "transform 0.2s",
              transform: (athlete as any).direct_messages_enabled !== false ? "translateX(20px)" : "translateX(0)",
            }} />
          </button>
        </div>

        <div style={{ ...p.checkinCard, marginTop: 8 }}>
          <div style={{ flex: 1 }}>
            <div style={{ fontSize: 14, fontWeight: 600, color: "var(--text)" }}>Group chat</div>
            <div style={{ fontSize: 12, color: "var(--mute)", marginTop: 3 }}>
              {(athlete as any).group_chat_enabled !== false
                ? "This athlete can see and post in their groups' chats (unless chat is off in Settings or for that group)."
                : "Group chat is off for this athlete - they won't see any group chats. Past messages are kept."}
            </div>
          </div>
          <button
            aria-label="Group chat"
            style={{
              width: 44, height: 24, borderRadius: 12, border: "none", cursor: "pointer",
              background: (athlete as any).group_chat_enabled !== false ? "var(--accent)" : "var(--panel2)",
              position: "relative" as const, flexShrink: 0, transition: "background 0.2s",
            }}
            onClick={async () => {
              const current = (athlete as any).group_chat_enabled;
              const next = current === false ? true : false;
              setAthlete((prev) => prev ? { ...prev, group_chat_enabled: next } as any : prev);
              const supabase = createClient();
              const { error: upErr } = await supabase.from("athletes").update({ group_chat_enabled: next }).eq("id", athleteId);
              if (upErr) {
                setAthlete((prev) => prev ? { ...prev, group_chat_enabled: current } as any : prev);
                setError("Could not update Group chat setting: " + upErr.message);
              }
            }}
          >
            <div style={{
              position: "absolute" as const, top: 3, left: 3, width: 18, height: 18,
              borderRadius: "50%", background: "#fff", transition: "transform 0.2s",
              transform: (athlete as any).group_chat_enabled !== false ? "translateX(20px)" : "translateX(0)",
            }} />
          </button>
        </div>

        <div style={{ ...p.checkinCard, marginTop: 8 }}>
          <div style={{ flex: 1 }}>
            <div style={{ fontSize: 14, fontWeight: 600, color: "var(--text)" }}>Squad comparison</div>
            <div style={{ fontSize: 12, color: "var(--mute)", marginTop: 3 }}>
              {(athlete as any).squad_comparison_enabled !== false
                ? "\"Compare to squad\" is available when generating this athlete's report."
                : "\"Compare to squad\" is hidden for this athlete's reports."}
            </div>
          </div>
          <button
            style={{
              width: 44, height: 24, borderRadius: 12, border: "none", cursor: "pointer",
              background: (athlete as any).squad_comparison_enabled !== false ? "var(--accent)" : "var(--panel2)",
              position: "relative" as const, flexShrink: 0, transition: "background 0.2s",
            }}
            onClick={async () => {
              const current = (athlete as any).squad_comparison_enabled;
              const next = current === false ? true : false;
              setAthlete((prev) => prev ? { ...prev, squad_comparison_enabled: next } as any : prev);
              const supabase = createClient();
              const { error: upErr } = await supabase.from("athletes").update({ squad_comparison_enabled: next }).eq("id", athleteId);
              if (upErr) {
                setAthlete((prev) => prev ? { ...prev, squad_comparison_enabled: current } as any : prev);
                setError("Could not update Squad Comparison setting: " + upErr.message);
              }
            }}
          >
            <div style={{
              position: "absolute" as const, top: 3, left: 3, width: 18, height: 18,
              borderRadius: "50%", background: "#fff", transition: "transform 0.2s",
              transform: (athlete as any).squad_comparison_enabled !== false ? "translateX(20px)" : "translateX(0)",
            }} />
          </button>
        </div>

        {/* Date of birth + sex - used for testing age calculation */}
        <div style={{ ...p.checkinCard, marginTop: 8, flexDirection: "column" as const, alignItems: "flex-start", gap: 10 }}>
          <div style={{ fontSize: 14, fontWeight: 600, color: "var(--text)" }}>Athlete details</div>
          <div style={{ display: "flex", gap: 16, flexWrap: "wrap" as const, width: "100%" }}>
            <div style={{ display: "flex", flexDirection: "column" as const, gap: 4, flex: 1, minWidth: 140 }}>
              <label style={{ fontSize: 11, fontWeight: 700, color: "var(--mute)", textTransform: "uppercase" as const }}>Date of birth</label>
              <input
                type="date"
                defaultValue={athlete?.date_of_birth ?? ""}
                key={athlete?.date_of_birth ?? "dob"}
                style={{ background: "var(--ink)", border: "1px solid var(--line)", color: "var(--text)", borderRadius: 8, padding: "7px 10px", fontSize: 13 }}
                onBlur={async (e) => {
                  const val = e.target.value || null;
                  const supabase = createClient();
                  await supabase.from("athletes").update({ date_of_birth: val }).eq("id", athleteId);
                  setAthlete((prev) => prev ? { ...prev, date_of_birth: val } : prev);
                }}
              />
            </div>
            <div style={{ display: "flex", flexDirection: "column" as const, gap: 4, flex: 1, minWidth: 120 }}>
              <label style={{ fontSize: 11, fontWeight: 700, color: "var(--mute)", textTransform: "uppercase" as const }}>Sex</label>
              <select
                value={athlete?.sex ?? ""}
                style={{ background: "var(--ink)", border: "1px solid var(--line)", color: "var(--text)", borderRadius: 8, padding: "7px 10px", fontSize: 13 }}
                onChange={async (e) => {
                  const val = (e.target.value as "male" | "female") || null;
                  const supabase = createClient();
                  await supabase.from("athletes").update({ sex: val }).eq("id", athleteId);
                  setAthlete((prev) => prev ? { ...prev, sex: val } : prev);
                }}
              >
                <option value=""> - Not set - </option>
                <option value="male">Male</option>
                <option value="female">Female</option>
              </select>
            </div>
            <div style={{ display: "flex", flexDirection: "column" as const, gap: 4, flex: 1, minWidth: 120 }}>
              <label style={{ fontSize: 11, fontWeight: 700, color: "var(--mute)", textTransform: "uppercase" as const }}>Bodyweight (kg)</label>
              <input
                type="number"
                inputMode="decimal"
                step="0.1"
                defaultValue={athlete?.bodyweight_kg ?? ""}
                key={athlete?.bodyweight_kg ?? "bw"}
                placeholder="e.g. 68.5"
                style={{ background: "var(--ink)", border: "1px solid var(--line)", color: "var(--text)", borderRadius: 8, padding: "7px 10px", fontSize: 13 }}
                onBlur={async (e) => {
                  const raw = e.target.value.trim();
                  const val = raw ? parseFloat(raw) : null;
                  if (val != null && (isNaN(val) || val <= 0)) return;
                  if (val === athlete?.bodyweight_kg) return;
                  const supabase = createClient();
                  await supabase.from("athletes").update({ bodyweight_kg: val }).eq("id", athleteId);
                  setAthlete((prev) => prev ? { ...prev, bodyweight_kg: val } : prev);
                }}
              />
            </div>
            <div style={{ display: "flex", flexDirection: "column" as const, gap: 4, flex: "1 1 100%", minWidth: 200 }}>
              <label style={{ fontSize: 11, fontWeight: 700, color: "var(--mute)", textTransform: "uppercase" as const }}>Email (for reports)</label>
              {contact && !contact.visible ? (
                <div style={{ fontSize: 13, color: "var(--mute)", padding: "7px 0" }}>
                  <Icon name="lock" size={13} style={{ marginRight: 4 }} />{contact.hasEmail ? "Saved - hidden." : "Hidden."} Only the account owner can see or change contact details.
                </div>
              ) : (
                <input
                  type="email"
                  defaultValue={contact?.email ?? ""}
                  key={contact ? contact.email ?? "none" : "loading"}
                  disabled={!contact}
                  placeholder="Athlete's or parent's email"
                  style={{ background: "var(--ink)", border: "1px solid var(--line)", color: "var(--text)", borderRadius: 8, padding: "7px 10px", fontSize: 13 }}
                  onBlur={async (e) => {
                    const val = e.target.value.trim().toLowerCase() || null;
                    if (val === (contact?.email ?? null)) return;
                    if (val && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(val)) {
                      setError("That email address doesn't look right.");
                      return;
                    }
                    try {
                      await setAthleteContact(athleteId, val);
                      setContact({ visible: true, email: val, hasEmail: !!val });
                    } catch (err) {
                      setError("Could not save email: " + (err instanceof Error ? err.message : String((err as { message?: string })?.message ?? err)));
                    }
                  }}
                />
              )}
            </div>
          </div>
        </div>
      </div>

      {athlete && aerobicZonesEnabled && (
        <AerobicProfileSection
          athleteId={athleteId}
          dob={athlete.date_of_birth ?? null}
          initial={{
            max_hr: (athlete as any).max_hr ?? null,
            resting_hr: (athlete as any).resting_hr ?? null,
            mas_kmh: (athlete as any).mas_kmh ?? null,
          }}
          zoneModel={zoneModel}
        />
      )}

      {/* 1RM Tracker */}
      <div style={p.section}>
        <div style={{ ...p.sectionTitle, display: "flex", alignItems: "center", gap: 8 }}><Icon name="dumbbell" size={16} style={{ color: "var(--mute)" }} />1RM Tracker</div>
        <p style={p.sectionHint}>
          These values are used to turn %1RM prescriptions into kg targets in the athlete app. Exercises without a value here fall back to an estimate from training logs.
        </p>

        <div style={{ display: "flex", justifyContent: "flex-end", marginBottom: 8 }}>
          <button style={p.ghostBtn} onClick={() => setAddingOneRM(v => !v)}>
            {addingOneRM ? "Cancel" : "+ Add 1RM"}
          </button>
        </div>

        {addingOneRM && (
          <div style={{ background: "var(--ink)", border: "1px solid var(--line)", borderRadius: 12, padding: 14, marginBottom: 12, display: "flex", flexDirection: "column", gap: 8 }}>
            <div style={p.sectionTitle}>Add 1RM</div>
            <div style={{ position: "relative" as const }}>
              <input
                placeholder="Exercise name"
                value={newOneRM.exercise_name}
                onChange={e => { setNewOneRM(v => ({ ...v, exercise_name: e.target.value })); setOneRmNameDropdownOpen(true); }}
                onFocus={() => setOneRmNameDropdownOpen(true)}
                onBlur={() => setTimeout(() => setOneRmNameDropdownOpen(false), 150)}
                style={p.editInput}
              />
              {oneRmNameDropdownOpen && newOneRM.exercise_name.trim() && (
                <div style={p.pbNameDropdown}>
                  {library
                    .filter(entry => exerciseMatchesQuery(entry.name, newOneRM.exercise_name))
                    .slice(0, 8)
                    .map((entry, i) => (
                      <button
                        key={i}
                        style={p.pbNameDropdownItem}
                        onMouseDown={() => { setNewOneRM(v => ({ ...v, exercise_name: entry.name })); setOneRmNameDropdownOpen(false); }}
                      >
                        {entry.name}
                      </button>
                    ))}
                </div>
              )}
            </div>
            <div style={{ display: "flex", gap: 8 }}>
              <input
                placeholder="1RM (kg)"
                value={newOneRM.weight}
                onChange={e => setNewOneRM(v => ({ ...v, weight: e.target.value }))}
                style={{ ...p.editInput, flex: 1 }}
                inputMode="decimal"
              />
              <button
                style={{ ...p.ghostBtn, background: "var(--accent)", color: "#0a1420", border: "none", opacity: (!newOneRM.exercise_name.trim() || !(parseFloat(newOneRM.weight) > 0) || savingOneRM) ? 0.5 : 1 }}
                disabled={!newOneRM.exercise_name.trim() || !(parseFloat(newOneRM.weight) > 0) || savingOneRM}
                onClick={async () => {
                  setSavingOneRM(true);
                  try {
                    const saved = await upsertAthleteOneRM(athleteId, newOneRM.exercise_name, parseFloat(newOneRM.weight));
                    setOneRMs(prev => [...prev.filter(r => r.id !== saved.id), saved].sort((a, b) => a.exercise_name.localeCompare(b.exercise_name)));
                    setAddingOneRM(false);
                    setNewOneRM({ exercise_name: "", weight: "" });
                  } catch (e) {
                    setError(e instanceof Error ? e.message : "Could not save 1RM");
                  } finally {
                    setSavingOneRM(false);
                  }
                }}
              >
                {savingOneRM ? "Saving…" : "Save"}
              </button>
            </div>
          </div>
        )}

        {oneRMs.length === 0 ? (
          <div style={p.empty}>No fixed 1RMs set for this athlete yet.</div>
        ) : (
          <div style={p.pbList}>
            {oneRMs.map((rm) => (
              <div key={rm.id} style={{ ...p.checkinCard, gap: 12 }}>
                <div style={{ flex: 1 }}>
                  <div style={p.pbExercise}>{rm.exercise_name}</div>
                  <div style={p.pbDate}>Updated {formatDate(rm.updated_at)}</div>
                </div>
                <input
                  key={`${rm.id}-${rm.one_rm_kg}`}
                  defaultValue={String(rm.one_rm_kg)}
                  inputMode="decimal"
                  style={{ ...p.editInput, width: 90, textAlign: "right" as const }}
                  onFocus={(e) => e.target.select()}
                  onBlur={async (e) => {
                    const val = parseFloat(e.target.value);
                    if (isNaN(val) || val <= 0 || val === Number(rm.one_rm_kg)) return;
                    try {
                      const saved = await upsertAthleteOneRM(athleteId, rm.exercise_name, val);
                      setOneRMs(prev => prev.map(r => (r.id === saved.id ? saved : r)));
                    } catch (err) {
                      setError(err instanceof Error ? err.message : "Could not update 1RM");
                    }
                  }}
                />
                <span style={{ fontSize: 12, color: "var(--mute)" }}>kg</span>
                <button
                  style={{ background: "transparent", border: "none", color: "#FF6B6B", cursor: "pointer", fontSize: 14, padding: "0 4px" }}
                  title="Delete this 1RM"
                  onClick={async () => {
                    if (!confirm(`Delete the fixed 1RM for ${rm.exercise_name}?`)) return;
                    try {
                      await deleteAthleteOneRM(rm.id);
                      setOneRMs(prev => prev.filter(r => r.id !== rm.id));
                    } catch (err) {
                      setError(err instanceof Error ? err.message : "Could not delete 1RM");
                    }
                  }}
                >
                  ✕
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Velocity profile (VBT) - calibrated load-velocity regression per
          exercise, used to estimate 1RM from bar speed in reports.
          Separate from the 1RM Tracker above (a manual fixed value) -
          this is derived from test points the coach enters. */}
      <div style={p.section}>
        <div style={{ ...p.sectionTitle, display: "flex", alignItems: "center", gap: 8 }}><Icon name="trending-up" size={16} style={{ color: "var(--mute)" }} />Velocity profile (VBT)</div>
        <p style={p.sectionHint}>
          Enter a few test reps at different loads for an exercise (at least 2 different loads) to fit a
          load-velocity line. Reports then estimate that exercise&apos;s 1RM from ordinary logged bar-speed data,
          re-anchored through your calibrated line. Exercises without a profile here just show the raw bar-speed
          trend, unchanged.
        </p>

        {!planAllows("vbt") ? (
          <div style={{ marginBottom: 8 }}><PlanLock feature="vbt" what="Velocity profiles" /></div>
        ) : (
        <div style={{ display: "flex", justifyContent: "flex-end", marginBottom: 8 }}>
          <button style={p.ghostBtn} onClick={() => { if (addingProfile) resetProfileForm(); setAddingProfile((v) => !v); }}>
            {addingProfile ? "Cancel" : "+ Add profile"}
          </button>
        </div>
        )}

        {addingProfile && (
          <div style={{ background: "var(--ink)", border: "1px solid var(--line)", borderRadius: 12, padding: 14, marginBottom: 12, display: "flex", flexDirection: "column", gap: 8 }}>
            <div style={p.sectionTitle}>Velocity profile</div>
            {profileError && <div style={{ color: "#FF6B6B", fontSize: 12 }}>{profileError}</div>}

            <div style={{ position: "relative" as const }}>
              <input
                placeholder="Exercise name"
                value={newProfile.exercise_name}
                onChange={(e) => { setNewProfile((v) => ({ ...v, exercise_name: e.target.value })); setProfileNameDropdownOpen(true); }}
                onFocus={() => setProfileNameDropdownOpen(true)}
                onBlur={() => setTimeout(() => setProfileNameDropdownOpen(false), 150)}
                style={p.editInput}
              />
              {profileNameDropdownOpen && newProfile.exercise_name.trim() && (
                <div style={p.pbNameDropdown}>
                  {library
                    .filter((entry) => exerciseMatchesQuery(entry.name, newProfile.exercise_name))
                    .slice(0, 8)
                    .map((entry, i) => (
                      <button
                        key={i}
                        style={p.pbNameDropdownItem}
                        onMouseDown={() => { setNewProfile((v) => ({ ...v, exercise_name: entry.name })); setProfileNameDropdownOpen(false); }}
                      >
                        {entry.name}
                      </button>
                    ))}
                </div>
              )}
            </div>

            <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
              <input
                placeholder="Minimum velocity threshold"
                value={newProfile.mvt}
                onChange={(e) => setNewProfile((v) => ({ ...v, mvt: e.target.value }))}
                style={{ ...p.editInput, flex: 1 }}
                inputMode="decimal"
              />
              <span style={{ fontSize: 12, color: "var(--mute)" }}>m/s</span>
            </div>

            <div style={{ fontSize: 11, color: "var(--mute)", fontWeight: 700, textTransform: "uppercase" as const, marginTop: 4 }}>
              Test points
            </div>
            {newProfile.points.map((pt, i) => (
              <div key={i} style={{ display: "flex", gap: 8, alignItems: "center" }}>
                <input
                  placeholder="Load (kg)"
                  value={pt.load}
                  onChange={(e) => setNewProfile((v) => ({ ...v, points: v.points.map((p2, j) => (j === i ? { ...p2, load: e.target.value } : p2)) }))}
                  style={{ ...p.editInput, flex: 1 }}
                  inputMode="decimal"
                />
                <input
                  placeholder="Velocity (m/s)"
                  value={pt.velocity}
                  onChange={(e) => setNewProfile((v) => ({ ...v, points: v.points.map((p2, j) => (j === i ? { ...p2, velocity: e.target.value } : p2)) }))}
                  style={{ ...p.editInput, flex: 1 }}
                  inputMode="decimal"
                />
                {newProfile.points.length > 2 && (
                  <button
                    style={{ background: "transparent", border: "none", color: "#FF6B6B", cursor: "pointer", fontSize: 14, padding: "0 4px" }}
                    onClick={() => setNewProfile((v) => ({ ...v, points: v.points.filter((_, j) => j !== i) }))}
                  >
                    ✕
                  </button>
                )}
              </div>
            ))}
            <button
              style={{ ...p.ghostBtn, alignSelf: "flex-start" }}
              onClick={() => setNewProfile((v) => ({ ...v, points: [...v.points, { load: "", velocity: "" }] }))}
            >
              + Add point
            </button>

            <div style={{ fontSize: 12, color: newProfileFit ? "var(--accent)" : "var(--mute)", marginTop: 4 }}>
              {newProfileFit
                ? `Fitted: slope ${newProfileFit.slope.toFixed(4)}, intercept ${newProfileFit.intercept.toFixed(3)}, R² ${newProfileFit.rSquared.toFixed(2)}`
                : "Add at least 2 points at different loads to fit a profile."}
            </div>

            <button
              style={{ ...p.ghostBtn, background: "var(--accent)", color: "#0a1420", border: "none", opacity: (!newProfile.exercise_name.trim() || !newProfileFit || savingProfile) ? 0.5 : 1 }}
              disabled={!newProfile.exercise_name.trim() || !newProfileFit || savingProfile}
              onClick={handleSaveProfile}
            >
              {savingProfile ? "Saving…" : "Save"}
            </button>
          </div>
        )}

        {velocityProfiles.length === 0 ? (
          <div style={p.empty}>No velocity profiles set for this athlete yet.</div>
        ) : (
          <div style={p.pbList}>
            {velocityProfiles.map((profile) => {
              const fit = fitLinearRegression(profile.calibration_points);
              return (
                <div key={profile.id} style={{ ...p.checkinCard, gap: 12 }}>
                  <div style={{ flex: 1 }}>
                    <div style={p.pbExercise}>{profile.exercise_name}</div>
                    <div style={p.pbDate}>
                      MVT {profile.mvt}m/s · slope {profile.slope.toFixed(4)} · intercept {profile.intercept.toFixed(3)}
                      {fit && ` · R² ${fit.rSquared.toFixed(2)}`} · {profile.calibration_points.length} points · updated {formatDate(profile.updated_at)}
                    </div>
                  </div>
                  <button style={p.ghostBtn} onClick={() => handleEditProfile(profile)}>Edit</button>
                  <button
                    style={{ background: "transparent", border: "none", color: "#FF6B6B", cursor: "pointer", fontSize: 14, padding: "0 4px" }}
                    title="Delete this velocity profile"
                    onClick={async () => {
                      if (!confirm(`Delete the velocity profile for ${profile.exercise_name}?`)) return;
                      try {
                        await deleteVelocityProfile(profile.id);
                        setVelocityProfiles((prev) => prev.filter((r) => r.id !== profile.id));
                      } catch (err) {
                        setError(err instanceof Error ? err.message : "Could not delete velocity profile");
                      }
                    }}
                  >
                    ✕
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* PBs - hidden entirely when PB tracking is off for this athlete (org setting AND athlete override) */}
      {pbEnabled && (
      <div style={p.section}>
        <div style={{ ...p.sectionTitle, display: "flex", alignItems: "center", gap: 8 }}><PBBadge size="md" /> Personal bests</div>
        <p style={p.sectionHint}>Click any exercise to see weight progression over time.</p>

        {/* Add manual PB button */}
        <div style={{ display: "flex", justifyContent: "flex-end", marginBottom: 8 }}>
          <button
            style={p.ghostBtn}
            onClick={() => setAddingPB(v => !v)}
          >
            {addingPB ? "Cancel" : "+ Add manual PB"}
          </button>
        </div>

        {/* Add manual PB form */}
        {addingPB && (
          <div style={{ background: "var(--ink)", border: "1px solid var(--line)", borderRadius: 12, padding: 14, marginBottom: 12, display: "flex", flexDirection: "column", gap: 8 }}>
            <div style={p.sectionTitle}>Add manual PB</div>
            <div style={{ position: "relative" as const }}>
              <input
                placeholder="Exercise name"
                value={newPB.exercise_name}
                onChange={e => { setNewPB(v => ({ ...v, exercise_name: e.target.value })); setPbNameDropdownOpen(true); }}
                onFocus={() => setPbNameDropdownOpen(true)}
                onBlur={() => setTimeout(() => setPbNameDropdownOpen(false), 150)}
                style={p.editInput}
              />
              {pbNameDropdownOpen && newPB.exercise_name.trim() && (
                <div style={p.pbNameDropdown}>
                  {library
                    .filter(entry => exerciseMatchesQuery(entry.name, newPB.exercise_name))
                    .slice(0, 8)
                    .map((entry, i) => (
                      <button
                        key={i}
                        style={p.pbNameDropdownItem}
                        onMouseDown={() => { setNewPB(v => ({ ...v, exercise_name: entry.name })); setPbNameDropdownOpen(false); }}
                      >
                        {entry.name}
                      </button>
                    ))}
                </div>
              )}
            </div>
            <div style={{ display: "flex", gap: 8 }}>
              <input
                placeholder="Weight (kg)"
                value={newPB.weight}
                onChange={e => setNewPB(v => ({ ...v, weight: e.target.value }))}
                style={{ ...p.editInput, flex: 1 }}
                inputMode="decimal"
              />
              <input
                placeholder="Reps"
                value={newPB.reps}
                onChange={e => setNewPB(v => ({ ...v, reps: e.target.value }))}
                style={{ ...p.editInput, flex: 1 }}
                inputMode="numeric"
              />
              <input
                type="date"
                value={newPB.date}
                onChange={e => setNewPB(v => ({ ...v, date: e.target.value }))}
                style={{ ...p.editInput, flex: 1 }}
              />
            </div>
            <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
              <button style={p.ghostBtn} onClick={() => { setAddingPB(false); setNewPB({ exercise_name: "", weight: "", reps: "", date: "" }); }}>
                Cancel
              </button>
              <button
                style={{ ...p.ghostBtn, background: "var(--accent)", color: "#0a1420", border: "none", opacity: (!newPB.exercise_name.trim() || !newPB.weight || !newPB.date || savingPB) ? 0.5 : 1 }}
                disabled={!newPB.exercise_name.trim() || !newPB.weight || !newPB.date || savingPB}
                onClick={async () => {
                  setSavingPB(true);
                  try {
                    const created = await createManualPB({
                      athleteId,
                      exerciseName: newPB.exercise_name.trim(),
                      weightKg: parseFloat(newPB.weight) || null,
                      reps: parseInt(newPB.reps) || null,
                      date: newPB.date,
                    });
                    // Un-hide the exercise if it was previously deleted (0092).
                    const key = newPB.exercise_name.trim().toLowerCase();
                    const curHidden = (((athlete as any)?.pb_hidden ?? []) as string[]);
                    if (curHidden.some(s => s.toLowerCase() === key)) {
                      const nextHidden = curHidden.filter(s => s.toLowerCase() !== key);
                      await createClient().from("athletes").update({ pb_hidden: nextHidden }).eq("id", athleteId);
                      setAthlete(a => a ? ({ ...a, pb_hidden: nextHidden } as any) : a);
                    }
                    setPbs(prev => [...prev, { id: created.id, exercise_name: created.exercise_name, weight_kg: created.weight_kg, reps: created.reps, time_seconds: null, date: created.date }].sort((a, b) => pbSortValue(b) - pbSortValue(a)));
                    setAddingPB(false);
                    setNewPB({ exercise_name: "", weight: "", reps: "", date: "" });
                  } catch (e) {
                    setError(e instanceof Error ? e.message : "Could not create PB");
                  } finally {
                    setSavingPB(false);
                  }
                }}
              >
                {savingPB ? "Saving…" : "Save PB"}
              </button>
            </div>
          </div>
        )}

        {pbs.length === 0 ? (
          <div style={p.empty}>
            No PBs recorded yet. They appear automatically when athletes log heavier weights.
          </div>
        ) : (
          <div style={p.pbList}>
            {pbs.map((pb) => {
              const isExpanded = expandedExercise === pb.exercise_name;
              const chartPoints = progressData[pb.exercise_name];
              const isEditing = editingPB === pb.exercise_name;
              return (
                <div key={pb.exercise_name} style={p.pbCard}>
                  {isEditing ? (
                    /* Edit mode */
                    <div style={{ padding: "12px 14px", display: "flex", flexDirection: "column", gap: 8 }}>
                      <div style={{ fontSize: 13, fontWeight: 700, color: "var(--text)", marginBottom: 2 }}>{pb.exercise_name}</div>
                      <div style={{ display: "flex", gap: 8 }}>
                        <div style={{ flex: 1 }}>
                          <div style={p.editLabel}>Weight (kg)</div>
                          <input
                            value={editValues.weight}
                            onChange={e => setEditValues(v => ({ ...v, weight: e.target.value }))}
                            style={p.editInput}
                            inputMode="decimal"
                            autoFocus
                          />
                        </div>
                        <div style={{ flex: 1 }}>
                          <div style={p.editLabel}>Reps</div>
                          <input
                            value={editValues.reps}
                            onChange={e => setEditValues(v => ({ ...v, reps: e.target.value }))}
                            style={p.editInput}
                            inputMode="numeric"
                          />
                        </div>
                        <div style={{ flex: 1 }}>
                          <div style={p.editLabel}>Date</div>
                          <input
                            type="date"
                            value={editValues.date}
                            onChange={e => setEditValues(v => ({ ...v, date: e.target.value }))}
                            style={p.editInput}
                          />
                        </div>
                      </div>
                      <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
                        <button
                          style={{ ...p.dangerBtn, fontSize: 12, padding: "5px 10px" }}
                          onClick={async () => {
                            if (!confirm(`Delete PB for ${pb.exercise_name}? A later heavier set will set a new one — or add it back manually.`)) return;
                            const key = pb.exercise_name.toLowerCase();
                            try {
                              // Clear every stored PB row for this exercise so the
                              // next logged set is a PB from zero, not from the
                              // second-best row.
                              await deletePBsForExercise(athleteId, pb.exercise_name);
                              // Hide it so a value re-derived from a logged session
                              // doesn't just reappear next load. Cleared again the
                              // moment a genuine new PB is detected, or on manual add.
                              const supabase = createClient();
                              const nextHidden = Array.from(new Set([
                                ...(((athlete as any)?.pb_hidden ?? []) as string[]).map(s => s.toLowerCase()),
                                key,
                              ]));
                              const { error: hErr } = await supabase.from("athletes").update({ pb_hidden: nextHidden }).eq("id", athleteId);
                              if (hErr) throw hErr;
                              setAthlete(a => a ? ({ ...a, pb_hidden: nextHidden } as any) : a);
                              setPbs(prev => prev.filter(r => r.exercise_name.toLowerCase() !== key));
                              setEditingPB(null);
                            } catch (e) {
                              setError(e instanceof Error ? e.message : "Could not delete PB");
                            }
                          }}
                        >
                          Delete PB
                        </button>
                        <button style={p.ghostBtn} onClick={() => setEditingPB(null)}>Cancel</button>
                        <button
                          style={{ ...p.ghostBtn, background: "var(--accent)", color: "#0a1420", border: "none", opacity: savingPB ? 0.5 : 1 }}
                          disabled={savingPB}
                          onClick={async () => {
                            setSavingPB(true);
                            try {
                              const wKg = parseFloat(editValues.weight);
                              const reps = parseInt(editValues.reps) || null;
                              if (pb.id) {
                                await updatePB(pb.id, {
                                  weight_kg: isNaN(wKg) ? null : wKg,
                                  reps,
                                  date: editValues.date || pb.date,
                                });
                              } else {
                                // Log-derived PB — no row to update, so pin it as a
                                // manual PB with the corrected value instead.
                                await createManualPB({
                                  athleteId,
                                  exerciseName: pb.exercise_name,
                                  weightKg: isNaN(wKg) ? null : wKg,
                                  reps,
                                  date: editValues.date || pb.date,
                                });
                              }
                              setPbs(prev => prev.map(r =>
                                r.exercise_name === pb.exercise_name
                                  ? { ...r, weight_kg: isNaN(wKg) ? r.weight_kg : wKg, reps, date: editValues.date || r.date }
                                  : r
                              ));
                              setEditingPB(null);
                            } catch (e) {
                              setError(e instanceof Error ? e.message : "Could not update PB");
                            } finally {
                              setSavingPB(false);
                            }
                          }}
                        >
                          {savingPB ? "Saving…" : "Save"}
                        </button>
                      </div>
                    </div>
                  ) : (
                    /* View mode */
                    <div style={{ display: "flex", alignItems: "center" }}>
                      <button
                        style={{ ...p.pbCardBtn, flex: 1 }}
                        onClick={() => loadProgressForExercise(pb.exercise_name)}
                      >
                        <div style={{ flex: 1 }}>
                          <div style={p.pbExercise}>{pb.exercise_name}</div>
                          <div style={p.pbDate}>{formatDate(pb.date)}</div>
                        </div>
                        <div style={p.pbWeightGroup}>
                          <div style={p.pbWeight}>{formatPBValue(pb)}</div>
                        </div>
                        <div style={{ ...p.chevron, transform: isExpanded ? "rotate(180deg)" : "rotate(0deg)" }}>▾</div>
                      </button>
                      <button
                        style={{ background: "transparent", border: "none", color: "var(--mute)", cursor: "pointer", padding: "0 14px", fontSize: 14 }}
                        title="Edit this PB"
                        onClick={() => {
                          setEditingPB(pb.exercise_name);
                          setEditValues({ weight: String(pb.weight_kg ?? ""), reps: String(pb.reps ?? ""), date: pb.date });
                          setExpandedExercise(null);
                        }}
                      >
                        ✎
                      </button>
                    </div>
                  )}

                  {!isEditing && isExpanded && (
                    <div style={p.chartArea}>
                      {progressLoading && !chartPoints ? (
                        <div style={p.chartLoading}>Loading history…</div>
                      ) : (
                        <ProgressChart
                          points={chartPoints ?? []}
                          exerciseName={pb.exercise_name}
                        />
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
      )}

      {exportOpen && (
        <ExportModal
          mode="single"
          athleteId={athleteId}
          athleteName={athlete?.name}
          onClose={() => setExportOpen(false)}
        />
      )}
    </div>
  );
}

// ── Styles ────────────────────────────────────────────────────────────────────

const p: Record<string, React.CSSProperties> = {
  page: { maxWidth: 700, margin: "0 auto" },
  loading: { fontSize: 14, color: "var(--mute)", padding: 24 },
  backRow: { marginBottom: 20, display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 },
  backBtn: { background: "transparent", border: "1px solid var(--line)", color: "var(--mute)", borderRadius: 8, padding: "7px 14px", fontSize: 13, cursor: "pointer" },
  ghostBtn: { background: "transparent", border: "1px solid var(--line)", color: "var(--mute)", borderRadius: 8, padding: "7px 14px", fontSize: 13, fontWeight: 600, cursor: "pointer" },
  dangerBtn: { background: "transparent", border: "1px solid #FF6B6B44", color: "#FF6B6B", borderRadius: 8, padding: "7px 14px", fontSize: 13, fontWeight: 600, cursor: "pointer" },
  errorBox: { background: "#2a0c0c", border: "1px solid #FF6B6B44", color: "#FF6B6B", borderRadius: 8, padding: "10px 12px", fontSize: 13, marginBottom: 16 },
  header: { display: "flex", alignItems: "center", gap: 16, marginBottom: 24 },
  avatarEditBtn: {
    position: "absolute", bottom: -4, right: -4, width: 24, height: 24, borderRadius: "50%",
    background: "var(--accent)", color: "#0a1420", border: "2px solid var(--panel)",
    fontSize: 12, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", padding: 0,
  },
  name: { fontFamily: "'Barlow Condensed', sans-serif", fontSize: 28, fontWeight: 700, color: "var(--text)", margin: 0 },
  group: { fontSize: 13, color: "var(--mute)", marginTop: 2 },
  since: { fontSize: 12, color: "var(--mute)", marginTop: 2 },
  statsRow: { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(120px, 1fr))", gap: 10, marginBottom: 28 },
  statCard: { background: "var(--panel)", border: "1px solid var(--line)", borderRadius: 12, padding: "16px 12px", textAlign: "center" },
  statNum: { fontSize: 26, fontWeight: 700, color: "var(--text)", fontVariantNumeric: "tabular-nums" },
  statLabel: { fontSize: 10, color: "var(--mute)", fontWeight: 600, textTransform: "uppercase", marginTop: 4, letterSpacing: "0.04em" },
  checkinCard: { background: "var(--ink)", border: "1px solid var(--line)", borderRadius: 10, padding: "12px 14px", display: "flex", alignItems: "center", gap: 16 },
  sectionTitle: { fontSize: 16, fontWeight: 700, color: "var(--text)", marginBottom: 4 },
  sectionHint: { fontSize: 12, color: "var(--mute)", margin: "0 0 12px" },
  empty: { fontSize: 13, color: "var(--mute)", fontStyle: "italic" },
  pbList: { display: "flex", flexDirection: "column", gap: 8 },
  pbCard: { background: "var(--panel)", border: "1px solid var(--line)", borderRadius: 12, overflow: "hidden" },
  pbCardBtn: { width: "100%", display: "flex", alignItems: "center", gap: 12, padding: "12px 14px", background: "transparent", border: "none", cursor: "pointer", textAlign: "left" },
  pbExercise: { fontSize: 14, fontWeight: 700, color: "var(--text)" },
  pbDate: { fontSize: 11, color: "var(--mute)", marginTop: 2 },
  pbWeightGroup: { marginLeft: "auto", textAlign: "right" },
  pbWeight: { fontSize: 20, fontWeight: 700, color: "var(--accent)" },
  pbReps: { fontSize: 11, color: "var(--mute)" },
  chevron: { fontSize: 16, color: "var(--mute)", transition: "transform 0.2s", flexShrink: 0 },
  chartArea: { borderTop: "1px solid var(--line)", padding: "12px 14px", background: "var(--ink)" },
  chartLoading: { fontSize: 13, color: "var(--mute)", textAlign: "center", padding: 8 },
  editInput: {
    width: "100%", background: "var(--ink)", border: "1px solid var(--line)",
    color: "var(--text)", borderRadius: 8, padding: "8px 10px", fontSize: 13, fontFamily: "inherit",
  },
  editLabel: { fontSize: 10, fontWeight: 700, color: "var(--mute)", textTransform: "uppercase" as const, letterSpacing: "0.04em", marginBottom: 3 },
  pbNameDropdown: {
    position: "absolute" as const, top: "100%", left: 0, right: 0, marginTop: 4,
    background: "var(--panel)", border: "1px solid var(--line)", borderRadius: 8,
    zIndex: 20, maxHeight: 200, overflowY: "auto" as const,
  },
  pbNameDropdownItem: {
    width: "100%", textAlign: "left" as const, padding: "8px 10px", background: "transparent",
    border: "none", borderBottom: "1px solid var(--line)", color: "var(--text)", fontSize: 13, cursor: "pointer",
  },
};

const c: Record<string, React.CSSProperties> = {
  chartWrap: { display: "flex", flexDirection: "column", gap: 6 },
  chartTitle: { fontSize: 11, color: "var(--mute)", fontWeight: 600, textTransform: "uppercase" },
  noChart: { fontSize: 12, color: "var(--mute)", fontStyle: "italic", textAlign: "center", padding: 8 },
};
