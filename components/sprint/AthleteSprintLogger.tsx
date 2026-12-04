"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import SprintTrainingPanel from "@/components/sprint/SprintTrainingPanel";
import { fmtDist, parseDistances } from "@/lib/sprint";
import type { ExternalBaseline, SprintAttempt, SprintGuideline, SprintKind, SprintPrescription, SprintSettings } from "@/lib/sprint";

// The athlete's own sprint logger (0143), shown in place of the metric
// grid for a Power/Speed exercise with sprint tracking. Everything goes
// through /api/athlete-link/sprints (token-checked); attempts are saved as
// "awaiting coach check" until a coach confirms them.

interface Ctx {
  exercise: { id: string; session_id: string; name: string; sprint_kind: SprintKind; sets: number; reps: number; distance: string; date: string };
  settings: SprintSettings;
  prescription: SprintPrescription | null;
  guideline: SprintGuideline;
  external: ExternalBaseline[];
  attempts: SprintAttempt[];
}

export default function AthleteSprintLogger({ token, exerciseId, onCount }: { token: string; exerciseId: string; onCount?: (done: number, prescribed: number) => void }) {
  const [ctx, setCtx] = useState<Ctx | null>(null);
  const [error, setError] = useState("");
  const countRef = useRef(onCount);
  countRef.current = onCount;

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/athlete-link/sprints?token=${encodeURIComponent(token)}&exerciseId=${encodeURIComponent(exerciseId)}`, { cache: "no-store" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Couldn't load");
      setCtx(data);
      const mine = (data as Ctx).attempts.filter((a) => a.session_exercise_id === exerciseId);
      countRef.current?.(new Set(mine.map((a) => a.rep_group ?? a.id)).size, Math.max(1, data.exercise.sets) * Math.max(1, data.exercise.reps));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't load");
    }
  }, [token, exerciseId]);
  useEffect(() => { load(); }, [load]);
  // Pick up sprints the coach enters on the Sprint Station meanwhile.
  useEffect(() => {
    const t = setInterval(() => { if (document.visibilityState === "visible") load(); }, 20000);
    const onFocus = () => load();
    window.addEventListener("focus", onFocus);
    return () => { clearInterval(t); window.removeEventListener("focus", onFocus); };
  }, [load]);

  const call = async (method: string, body: Record<string, unknown>) => {
    const res = await fetch("/api/athlete-link/sprints", {
      method,
      headers: { "Content-Type": "application/json" },
      cache: "no-store",
      body: JSON.stringify({ token, ...body }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || "Couldn't save - check your connection and try again");
    return data;
  };

  if (error && !ctx) return <div style={{ color: "#FF6B6B", fontSize: 13 }}>{error}</div>;
  if (!ctx) return <div style={{ color: "var(--mute)", fontSize: 13 }}>Loading…</div>;

  return (
    <SprintTrainingPanel
      mode="athlete"
      kind={ctx.exercise.sprint_kind}
      date={ctx.exercise.date}
      settings={ctx.settings}
      prescription={ctx.prescription}
      history={ctx.attempts}
      external={ctx.external}
      guideline={ctx.guideline}
      prescribedAttempts={Math.max(1, ctx.exercise.sets) * Math.max(1, ctx.exercise.reps)}
      defaultDistances={parseDistances(ctx.exercise.distance, ctx.settings.distance_unit)}
      onSave={async (input) => {
        const data = await call("POST", { exerciseId, times: input.times, added_kg: input.added_kg, sled_mass_kg: input.sled_mass_kg });
        await load();
        return data.attempts as SprintAttempt[];
      }}
      onDelete={async (rep) => {
        if (!confirm(`Remove this sprint (${rep.map((a) => `${fmtDist(a.distance_m, ctx.settings.distance_unit)} ${a.time_s}s`).join(", ")})?`)) return;
        for (const a of rep) await call("DELETE", { attemptId: a.id });
        await load();
      }}
    />
  );
}
