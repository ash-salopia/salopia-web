"use client";

import { useCallback, useEffect, useState } from "react";
import SprintTrainingPanel from "@/components/sprint/SprintTrainingPanel";
import type { SprintAttempt, SprintKind, SprintPrescription, SprintSettings } from "@/lib/sprint";

// The athlete's own sprint logger (0143), shown in place of the metric
// grid for a Power/Speed exercise with sprint tracking. Everything goes
// through /api/athlete-link/sprints (token-checked); attempts are saved as
// "awaiting coach check" until a coach confirms them.

interface Ctx {
  exercise: { id: string; session_id: string; name: string; sprint_kind: SprintKind; sets: number; date: string };
  settings: SprintSettings;
  prescription: SprintPrescription | null;
  attempts: SprintAttempt[];
}

export default function AthleteSprintLogger({ token, exerciseId, onCount }: { token: string; exerciseId: string; onCount?: (n: number) => void }) {
  const [ctx, setCtx] = useState<Ctx | null>(null);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/athlete-link/sprints?token=${encodeURIComponent(token)}&exerciseId=${encodeURIComponent(exerciseId)}`, { cache: "no-store" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Couldn't load");
      setCtx(data);
      onCount?.((data as Ctx).attempts.filter((a) => a.session_exercise_id === exerciseId).length);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't load");
    }
  }, [token, exerciseId, onCount]);
  useEffect(() => { load(); }, [load]);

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
      prescribedAttempts={ctx.exercise.sets}
      onSave={async (input) => {
        const data = await call("POST", { exerciseId, time_s: input.time_s, added_kg: input.added_kg, sled_mass_kg: input.sled_mass_kg });
        await load();
        return data.attempt as SprintAttempt;
      }}
      onDelete={async (a) => {
        if (!confirm(`Remove your ${a.time_s}s sprint?`)) return;
        await call("DELETE", { attemptId: a.id });
        await load();
      }}
    />
  );
}
