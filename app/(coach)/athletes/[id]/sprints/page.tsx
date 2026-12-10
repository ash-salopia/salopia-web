"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { createClient } from "@/lib/supabase-browser";
import SprintTrainingPanel, { type SaveInput } from "@/components/sprint/SprintTrainingPanel";
import SprintLVChart from "@/components/sprint/SprintLVChart";
import SprintSettingsButton from "@/components/sprint/SprintSettingsButton";
import {
  getSprintSettings, listSprintAttempts, listSprintPrescriptions, addSprint, editSprintAttempt,
  removeSprintAttempt, setSprintContext, addSprintPrescription, addSprintLibraryEntries, listSprintExternal, refreshSprintBaselines,
} from "@/lib/data/sprints";
import {
  testTable, testDates, sprintDays, testPoints, interpolateLoad, zoneFor, averageVelocity, attemptReduction, progressionFlags,
  dailyBests, comparableKey, loadLabel, timeImprovementPct, nextAttemptNo, addedFromTotal, isNewPB, formal,
  distancesOn, guidelineFor, defaultZone, cautionPct, ageOn,
  DECISION_LABEL, SPRINT_KIND_LABEL, fmtDist, reductionLabel, conditionLabel,
  type SprintAttempt, type SprintPrescription, type SprintSettings, type SprintDecision, type SprintKind,
  type ExternalBaseline, type SprintGuideline,
} from "@/lib/sprint";
import { todayISO } from "@/lib/date-utils";
import PlanLock from "@/components/PlanLock";
import { usePlanAllows } from "@/lib/billing/use-plan";

// An athlete's resisted sprint profile (0143): formal sled testing, the
// load-velocity graph, coach-approved prescriptions (with history),
// progression flags, progress at each load and every attempt (verify,
// correct, invalidate). Nothing here changes the athlete's programme on
// its own - suggestions only become a prescription when a coach saves one.

const fmt = (n: number | null | undefined, d = 2) => (n == null || !isFinite(n) ? "-" : n.toFixed(d));

export default function AthleteSprintsPage() {
  const planAllows = usePlanAllows();
  const { id: athleteId } = useParams<{ id: string }>();
  const [name, setName] = useState("");
  const [dob, setDob] = useState<string | null>(null);
  const [external, setExternal] = useState<ExternalBaseline[]>([]);
  const [resDist, setResDist] = useState<number | null>(null);
  const [settings, setSettings] = useState<SprintSettings | null>(null);
  const [attempts, setAttempts] = useState<SprintAttempt[]>([]);
  const [prescriptions, setPrescriptions] = useState<SprintPrescription[]>([]);
  const [error, setError] = useState("");
  const [flash, setFlash] = useState("");
  const [loading, setLoading] = useState(true);

  const [testDate, setTestDate] = useState("");
  const [testCond, setTestCond] = useState<number>(0); // 0 = unresisted, else total kg
  const [extraLoads, setExtraLoads] = useState<number[]>([]);
  const [customLoad, setCustomLoad] = useState("");
  const [showAll, setShowAll] = useState(false);
  const [markedTest, setMarkedTest] = useState<{ date: string; ids: string[] } | null>(null);
  const [marking, setMarking] = useState(false);
  const [form, setForm] = useState<PrescForm | null>(null);

  const load = useCallback(async () => {
    try {
      const sb = createClient();
      const [st, pr, ath, ext] = await Promise.all([
        getSprintSettings(), listSprintPrescriptions(athleteId),
        sb.from("athletes").select("name, date_of_birth").eq("id", athleteId).single(),
        listSprintExternal(athleteId),
      ]);
      // Testing results added since (e.g. a new 10m Sprint test) become
      // the baseline for sled sprints they now apply to.
      await refreshSprintBaselines(athleteId, st).catch(() => 0);
      const at = await listSprintAttempts(athleteId);
      setSettings(st);
      setAttempts(at);
      setPrescriptions(pr);
      setExternal(ext);
      setName(ath.data?.name ?? "");
      setDob(ath.data?.date_of_birth ?? null);
      // ?date= from the Sprint Station opens that day.
      const fromUrl = new URLSearchParams(window.location.search).get("date");
      const urlDate = fromUrl && /^\d{4}-\d{2}-\d{2}$/.test(fromUrl) ? fromUrl : "";
      setTestDate((d) => d || urlDate || testDates(at)[0] || todayISO());
      if (urlDate) setTimeout(() => document.getElementById("formal-sled-test")?.scrollIntoView(), 50);
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Couldn't load";
      setError(/sprint_/.test(msg) ? "The sprint tables aren't set up yet - run migration 0143 in the Supabase SQL editor." : msg);
    } finally {
      setLoading(false);
    }
  }, [athleteId]);
  useEffect(() => { load(); }, [load]);

  const current = prescriptions[prescriptions.length - 1] ?? null;
  const dayDistances = useMemo(() => distancesOn(attempts, testDate), [attempts, testDate]);
  const shownDist = resDist != null && dayDistances.includes(resDist) ? resDist : (settings && dayDistances.includes(settings.distance_m) ? settings.distance_m : dayDistances[0] ?? settings?.distance_m ?? 10);
  const table = useMemo(() => (settings && testDate ? testTable(attempts, testDate, settings.baseline_days, shownDist, external) : []), [attempts, testDate, settings, shownDist, external]);
  const flags = useMemo(() => (settings ? progressionFlags(attempts, current, settings, todayISO(), { external }) : []), [attempts, current, settings, external]);

  if (loading) return <div style={s.page}><div style={s.muted}>Loading…</div></div>;
  if (!settings) return <div style={s.page}><div style={s.errorBox}>{error || "Couldn't load"}</div></div>;

  const guideline = guidelineFor(current, dob, settings, todayISO());
  const age = ageOn(dob, todayISO());
  const [defMin, defMax] = defaultZone(guideline, settings);
  const zoneMin = current?.zone_min_pct ?? defMin;
  const zoneMax = current?.zone_max_pct ?? defMax;
  const caution = cautionPct(guideline, settings);
  const points = testPoints(table);
  const baselineRow = table.find((r) => r.total_kg === 0) ?? null;
  const estimates = [zoneMin, (zoneMin + zoneMax) / 2, zoneMax]
    .map((pct) => ({ pct, est: interpolateLoad(points, pct) }))
    .filter((e) => e.est);
  const estFor = (pct: number) => interpolateLoad(points, pct);
  const velocityAt = (kg: number) => {
    // straight line between the measured points either side - display only
    const sorted = table.slice().sort((a, b) => a.total_kg - b.total_kg);
    for (let i = 0; i < sorted.length - 1; i++) {
      const a = sorted[i], b = sorted[i + 1];
      if (kg >= a.total_kg && kg <= b.total_kg && a.velocity != null && b.velocity != null) {
        return a.velocity + ((kg - a.total_kg) / Math.max(1e-9, b.total_kg - a.total_kg)) * (b.velocity - a.velocity);
      }
    }
    return null;
  };

  const testLoads = [...new Set([...settings.test_loads, ...extraLoads])].sort((a, b) => a - b);
  const conditions = [0, ...testLoads];

  const saveTest = async (input: SaveInput) => {
    const kind: SprintKind = testCond === 0 ? "unresisted" : "lv_assessment";
    const like = { kind, total_kg: testCond === 0 ? 0 : input.sled_mass_kg + input.added_kg };
    const saved = await addSprint({
      athlete_id: athleteId, date: testDate, kind, context: "testing",
      sled_mass_kg: input.sled_mass_kg, added_kg: input.added_kg,
      attempt_no: nextAttemptNo(attempts, athleteId, testDate, like),
      competent: input.competent, valid: input.valid, coach_comment: input.coach_comment,
      protocol: `${input.times.map((t) => fmtDist(t.distance_m, settings.distance_unit)).join("/")}${kind === "unresisted" ? "" : `, ${input.sled_mass_kg}kg sled`}`,
    }, input.times, settings);
    setAttempts(await listSprintAttempts(athleteId));
    return saved;
  };

  // Sprints logged as training (e.g. on the Sprint Station) on a day that
  // was really a sled test: relabel them so the day counts as a formal test.
  const dayAttempts = attempts.filter((a) => a.date === testDate);
  const dayIsTest = dayAttempts.some((a) => a.context === "testing");
  const countDayAsTest = async () => {
    setMarking(true);
    setError("");
    try {
      const ids = await setSprintContext(dayAttempts.filter((a) => a.context !== "testing").map((a) => a.id), "testing");
      setMarkedTest({ date: testDate, ids });
      setAttempts(await listSprintAttempts(athleteId));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't mark this day as a test");
    } finally {
      setMarking(false);
    }
  };
  const undoCountDayAsTest = async () => {
    if (!markedTest) return;
    setMarking(true);
    setError("");
    try {
      await setSprintContext(markedTest.ids, "training");
      setMarkedTest(null);
      setAttempts(await listSprintAttempts(athleteId));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't undo");
    } finally {
      setMarking(false);
    }
  };

  const patch = async (a: SprintAttempt, p: Parameters<typeof editSprintAttempt>[1]) => {
    try {
      await editSprintAttempt(a.id, p, settings);
      setAttempts(await listSprintAttempts(athleteId));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save");
    }
  };
  const del = async (rep: SprintAttempt[]) => {
    if (!confirm(`Delete this sprint (${rep.map((a) => `${fmtDist(a.distance_m, settings.distance_unit)} ${a.time_s}s`).join(", ")}) on ${rep[0].date}? This can't be undone.`)) return;
    for (const a of rep) await removeSprintAttempt(a.id, settings);
    setAttempts(await listSprintAttempts(athleteId));
  };

  const openForm = (preset: Partial<PrescForm> = {}) => setForm({
    decision: current ? "maintain" : "initial",
    guideline,
    sled_kg: String(current?.empty_sled_kg ?? settings.empty_sled_kg),
    total_kg: String(current?.total_kg ?? settings.empty_sled_kg),
    attempts: String(current?.attempts ?? 4),
    target_time_s: current?.target_time_s != null ? String(current.target_time_s) : "",
    zone_min: String(zoneMin),
    zone_max: String(zoneMax),
    emphasis: current?.emphasis ?? "",
    notes: "",
    ...preset,
  });

  const savePrescription = async () => {
    if (!form) return;
    try {
      const total = parseFloat(form.total_kg);
      await addSprintPrescription({
        athlete_id: athleteId,
        total_kg: total,
        empty_sled_kg: parseFloat(form.sled_kg) || settings.empty_sled_kg,
        distance_m: settings.distance_m,
        attempts: parseInt(form.attempts) || 4,
        target_time_s: parseFloat(form.target_time_s) || null,
        zone_min_pct: parseFloat(form.zone_min),
        zone_max_pct: parseFloat(form.zone_max),
        decision: form.decision,
        emphasis: form.emphasis.trim(),
        notes: form.notes.trim(),
        guideline: form.guideline,
      });
      setForm(null);
      setPrescriptions(await listSprintPrescriptions(athleteId));
      setFlash("Prescription saved.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save");
    }
  };

  // Progress at each load (verified, valid, competent only).
  const groups = new Map<string, SprintAttempt>();
  for (const a of attempts) if (formal(a) && !groups.has(comparableKey(a))) groups.set(comparableKey(a), a);
  const progress = [...groups.values()]
    .map((like) => {
      const days = dailyBests(attempts, like, { formalOnly: true });
      const best = [...days].sort((x, y) => x.best.time_s - y.best.time_s)[0];
      return { like, days, best, first: days[0], last: days[days.length - 1] };
    })
    .sort((x, y) => (x.like.kind === "unresisted" ? -1 : 0) - (y.like.kind === "unresisted" ? -1 : 0) || x.like.total_kg - y.like.total_kg);

  const listed = [...attempts].reverse().slice(0, showAll ? undefined : 40);

  return (
    <div style={s.page}>
      <div style={s.crumbs}><Link href={`/athletes/${athleteId}`} style={s.crumbLink}>{name || "Athlete"}</Link> / Sprints</div>
      <div style={s.headRow}>
        <h1 style={s.title}>Resisted sprint profile</h1>
        <div style={s.btnRow}>
          <SprintSettingsButton onSaved={setSettings} />
          <Link href="/sprints" style={s.secondary}>Open Sprint Station →</Link>
        </div>
      </div>
      {error && <div style={s.errorBox}>{error}</div>}
      {flash && <div style={s.flash}>{flash}</div>}

      {/* Current prescription */}
      <section style={s.card}>
        <div style={s.cardHead}>
          <div style={s.cardTitle}>Current prescription</div>
          <button style={s.primary} onClick={() => openForm()}>{current ? "Review / change" : "Set sled load"}</button>
        </div>
        {current ? (
          <div style={s.statRow}>
            <Stat label="Total sled mass" value={`${current.total_kg} kg`} sub={`add ${addedFromTotal(current.total_kg, current.empty_sled_kg)} kg to the ${current.empty_sled_kg} kg sled`} />
            <Stat label="Target zone" value={`${current.zone_min_pct ?? zoneMin}-${current.zone_max_pct ?? zoneMax}%`} sub={`${guideline === "youth" ? "Youth" : "Adult"} guidelines`} />
            <Stat label="Attempts" value={String(current.attempts)} sub={fmtDist(current.distance_m, settings.distance_unit)} />
            <Stat label="Target time" value={current.target_time_s ? `${fmt(current.target_time_s)}s` : "-"} />
            {current.emphasis && <Stat label="Emphasis" value={current.emphasis} />}
          </div>
        ) : (
          <div style={s.muted}>
            No sled load prescribed yet. Run a formal test below, then choose a load - suggested loads are only estimates until you save one.
            {" "}Using <b>{guideline}</b> guidelines ({defMin}-{defMax}% target){age != null ? ` - age ${age}` : " - no date of birth, so the account default"}.
          </div>
        )}
        {flags.length > 0 && (
          <div style={s.flags}>
            {flags.map((f, i) => (
              <div key={i} style={{ ...s.flag, borderColor: f.kind === "increase" ? "#22C55E66" : f.kind === "reduce" ? "#EF444466" : "#F59E0B66" }}>
                {f.kind === "increase" ? "↑" : f.kind === "reduce" ? "↓" : "!"} {f.text}
                {f.date && <button style={s.linkBtn} onClick={() => { setTestDate(f.date!); document.getElementById("formal-sled-test")?.scrollIntoView({ behavior: "smooth" }); }}>Open {f.date}</button>}
                {(f.kind === "increase" || f.kind === "reduce") && (
                  <button style={s.linkBtn} onClick={() => openForm({ decision: f.kind as SprintDecision })}>Review</button>
                )}
              </div>
            ))}
            <div style={s.mutedSmall}>Suggestions only - nothing changes until you save a new prescription.</div>
          </div>
        )}
        {form && (
          <div style={s.form}>
            <div style={s.formGrid}>
              <label style={s.field}><span style={s.fieldLabel}>Decision</span>
                <select style={s.input} value={form.decision} onChange={(e) => setForm({ ...form, decision: e.target.value as SprintDecision })}>
                  {(Object.keys(DECISION_LABEL) as SprintDecision[]).map((d) => <option key={d} value={d}>{DECISION_LABEL[d]}</option>)}
                </select>
              </label>
              <label style={s.field}><span style={s.fieldLabel}>Guidelines</span>
                <select style={s.input} value={form.guideline} onChange={(e) => {
                  const g = e.target.value as SprintGuideline;
                  const [mn, mx] = defaultZone(g, settings);
                  setForm({ ...form, guideline: g, zone_min: String(mn), zone_max: String(mx) });
                }}>
                  <option value="youth">Youth (lighter target, caution above {settings.youth_caution_pct}%)</option>
                  <option value="adult">Adult</option>
                </select>
              </label>
              <label style={s.field}><span style={s.fieldLabel}>Sled (kg)</span>
                <input style={s.input} inputMode="decimal" value={form.sled_kg} onChange={(e) => setForm({ ...form, sled_kg: e.target.value })} />
              </label>
              <label style={s.field}><span style={s.fieldLabel}>Total sled mass (kg)</span>
                <input style={s.input} inputMode="decimal" value={form.total_kg} onChange={(e) => setForm({ ...form, total_kg: e.target.value })} />
              </label>
              <label style={s.field}><span style={s.fieldLabel}>Attempts</span>
                <input style={s.input} inputMode="numeric" value={form.attempts} onChange={(e) => setForm({ ...form, attempts: e.target.value })} />
              </label>
              <label style={s.field}><span style={s.fieldLabel}>Target time (s, optional)</span>
                <input style={s.input} inputMode="decimal" value={form.target_time_s} onChange={(e) => setForm({ ...form, target_time_s: e.target.value })} />
              </label>
              <label style={s.field}><span style={s.fieldLabel}>Target zone from (%)</span>
                <input style={s.input} inputMode="decimal" value={form.zone_min} onChange={(e) => setForm({ ...form, zone_min: e.target.value })} />
              </label>
              <label style={s.field}><span style={s.fieldLabel}>to (%)</span>
                <input style={s.input} inputMode="decimal" value={form.zone_max} onChange={(e) => setForm({ ...form, zone_max: e.target.value })} />
              </label>
            </div>
            <label style={s.field}><span style={s.fieldLabel}>Training emphasis / development priority</span>
              <input style={s.input} value={form.emphasis} placeholder="e.g. Acceleration posture, front-side mechanics" onChange={(e) => setForm({ ...form, emphasis: e.target.value })} />
            </label>
            <label style={s.field}><span style={s.fieldLabel}>Coach notes (shown in reports)</span>
              <textarea style={{ ...s.input, minHeight: 60 }} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
            </label>
            {form.guideline === "youth" && parseFloat(form.zone_max) > settings.youth_caution_pct && (
              <div style={s.warnText}>The zone goes above the youth guideline of {settings.youth_caution_pct}% reduction - make sure technique holds at this load.</div>
            )}
            <div style={s.mutedSmall}>
              {parseFloat(form.total_kg) > 0 ? `Plates: add ${addedFromTotal(parseFloat(form.total_kg) || 0, parseFloat(form.sled_kg) || settings.empty_sled_kg)} kg to the ${parseFloat(form.sled_kg) || settings.empty_sled_kg} kg sled. ` : ""}
              Saving adds a new prescription - earlier ones stay in the history.
            </div>
            <div style={s.btnRow}>
              <button style={s.primary} onClick={savePrescription}>Save prescription</button>
              <button style={s.secondaryBtn} onClick={() => setForm(null)}>Cancel</button>
            </div>
          </div>
        )}
      </section>

      {/* Formal testing */}
      <section style={s.card} id="formal-sled-test">
        <div style={s.cardHead}>
          <div style={s.cardTitle}>Formal sled test</div>
          <div style={s.btnRow}>
            <select style={s.input} value={sprintDays(attempts).some((d) => d.date === testDate) ? testDate : ""} onChange={(e) => e.target.value && setTestDate(e.target.value)}>
              <option value="">Past sprint days…</option>
              {sprintDays(attempts).map((d) => (
                <option key={d.date} value={d.date}>
                  {d.date} · {d.isTest ? "formal test" : "training"}{d.loads ? ` · ${d.loads} sled load${d.loads === 1 ? "" : "s"}` : ""}
                </option>
              ))}
            </select>
            <input type="date" style={s.input} value={testDate} onChange={(e) => setTestDate(e.target.value)} />
          </div>
        </div>
        {testDate && dayAttempts.length > 0 && !dayIsTest && (
          <div style={s.estBox}>
            <div style={s.text}>
              The sprints on {testDate} were logged as training (e.g. on the Sprint Station). If this was a sled test, count it as one so it shows as a formal test and the re-test reminder counts from it. Times and results don&apos;t change.
            </div>
            <button style={s.secondaryBtn} disabled={marking} onClick={countDayAsTest}>{marking ? "Saving…" : "Count this day as a formal test"}</button>
          </div>
        )}
        {markedTest && markedTest.date === testDate && dayIsTest && (
          <div style={{ ...s.flash, display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
            <span>{markedTest.date} now counts as a formal test.</span>
            <button style={s.linkBtn} disabled={marking} onClick={undoCountDayAsTest}>Undo</button>
          </div>
        )}
        <div style={s.muted}>
          Record the unresisted sprint first, then the empty sled, then heavier loads as competency allows - skip any load that isn&apos;t appropriate. The fastest valid, competent attempt at each load is used.
        </div>
        <div style={s.chips}>
          {conditions.map((kg) => {
            const done = table.find((r) => r.total_kg === kg && r.attempts > 0);
            return (
              <button key={kg} style={{ ...s.chip, ...(testCond === kg && !customLoad ? s.chipOn : {}) }} onClick={() => { setCustomLoad(""); setTestCond(kg); }}>
                {kg === 0 ? "Unresisted" : `${kg} kg`}{done ? ` ✓ ${fmt(done.best.time_s)}s` : ""}
              </button>
            );
          })}
          <input
            style={{ ...s.input, width: 120, ...(customLoad && parseFloat(customLoad) === testCond ? { borderColor: "var(--accent)" } : {}) }}
            inputMode="decimal"
            placeholder="Other kg total"
            value={customLoad}
            onChange={(e) => { setCustomLoad(e.target.value); const v = parseFloat(e.target.value); if (v > 0) setTestCond(v); }}
            onBlur={() => { const v = parseFloat(customLoad); if (v > 0) { setExtraLoads((x) => (x.includes(v) ? x : [...x, v])); setCustomLoad(""); } }}
          />
        </div>
        <SprintTrainingPanel
          key={`test-${testDate}-${testCond}-${settings.distance_unit}-${settings.distance_m}`}
          mode="coach"
          kind={testCond === 0 ? "unresisted" : "lv_assessment"}
          date={testDate}
          settings={settings}
          prescription={null}
          totalKg={testCond === 0 ? undefined : testCond}
          history={attempts}
          external={external}
          guideline={guideline}
          onSave={saveTest}
          onDelete={del}
        />

        {table.length > 0 && (
          <>
            <div style={s.cardHead}>
              <div style={s.subHead}>Results · {testDate} · {fmtDist(shownDist, settings.distance_unit)}</div>
              {dayDistances.length > 1 && (
                <div style={s.chips}>
                  {dayDistances.map((d) => (
                    <button key={d} style={{ ...s.smallBtn, ...(d === shownDist ? { borderColor: "var(--accent)", color: "var(--accent)" } : {}) }} onClick={() => setResDist(d)}>{fmtDist(d, settings.distance_unit)}</button>
                  ))}
                </div>
              )}
            </div>
            <div style={s.tableWrap}>
              <table style={s.table}>
                <thead>
                  <tr>{["Total sled", "Added", "Best time", "Avg velocity", reductionLabel(shownDist, settings.distance_unit), "Zone", "Attempts"].map((h) => <th key={h} style={s.th}>{h}</th>)}</tr>
                </thead>
                <tbody>
                  {table.map((r) => {
                    const z = r.total_kg ? zoneFor(r.reductionPct, settings.zones) : null;
                    return (
                      <tr key={r.total_kg}>
                        <td style={s.td}>{r.total_kg ? `${r.total_kg} kg` : "Unresisted"}</td>
                        <td style={s.td}>{r.total_kg ? `${r.added_kg} kg` : "-"}</td>
                        <td style={s.tdStrong}>{fmt(r.best.time_s)}s</td>
                        <td style={s.td}>{fmt(r.velocity)} m/s</td>
                        <td style={s.td}>{r.total_kg ? (r.reductionPct != null ? `${r.reductionPct}%` : "no baseline") : r.attempts ? "baseline" : `baseline (${r.best.protocol === "testing" ? "Testing" : "sprint"} ${r.best.date})`}</td>
                        <td style={{ ...s.td, color: z?.color }}>{z?.label ?? ""}{caution != null && (r.reductionPct ?? 0) > caution ? " ⚠ above youth guideline" : ""}</td>
                        <td style={s.td}>{r.attempts}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {!planAllows("sprint_lv_profile") ? (
              <PlanLock feature="sprint_lv_profile" what="The load-velocity profile and sled-load estimate" />
            ) : (
            <>
            <SprintLVChart
              points={table.filter((r) => r.total_kg > 0 && r.velocity != null).map((r) => ({ total_kg: r.total_kg, velocity: r.velocity as number }))}
              baselineVelocity={baselineRow?.velocity ?? null}
              estimates={estimates.map((e) => ({ total_kg: e.est!.total_kg, velocity: velocityAt(e.est!.total_kg) ?? 0, label: `${e.est!.total_kg}kg (${Math.round(e.pct)}%)` })).filter((e) => e.velocity > 0)}
            />
            <div style={s.estBox}>
              <div style={s.fieldLabel}>Estimated sled mass for the {zoneMin}-{zoneMax}% target zone</div>
              {estimates.length ? (
                <>
                  <div style={s.text}>
                    {[zoneMin, zoneMax].map((p) => estFor(p)).every(Boolean)
                      ? <>About <b>{estFor(zoneMin)!.total_kg}-{estFor(zoneMax)!.total_kg} kg</b> total</>
                      : <>Part of the zone is outside the loads tested - only <b>{estimates.map((e) => `${e.est!.total_kg} kg (${Math.round(e.pct)}%)`).join(", ")}</b> can be estimated</>}
                    {" "}- <i>estimated</i> by straight-line interpolation between measured loads, not measured.
                  </div>
                  {estFor((zoneMin + zoneMax) / 2) && (
                    <button style={s.secondaryBtn} onClick={() => openForm({ decision: current ? "change_emphasis" : "initial", total_kg: String(Math.round(estFor((zoneMin + zoneMax) / 2)!.total_kg)) })}>
                      Use ~{Math.round(estFor((zoneMin + zoneMax) / 2)!.total_kg)} kg in a prescription…
                    </button>
                  )}
                </>
              ) : (
                <div style={s.text}>Not enough data inside the tested loads to estimate this zone - test heavier or lighter loads. Loads are never extrapolated beyond what was tested.</div>
              )}
            </div>
            </>
            )}
          </>
        )}
      </section>

      {/* Progress at each load */}
      <section style={s.card}>
        <div style={s.cardTitle}>Progress at each load</div>
        {!progress.length && <div style={s.muted}>No checked, valid, competent sprints yet.</div>}
        {progress.length > 0 && (
          <div style={s.tableWrap}>
            <table style={s.table}>
              <thead><tr>{["Condition", "First", "Latest", "Best", "Time improvement", "Sessions"].map((h) => <th key={h} style={s.th}>{h}</th>)}</tr></thead>
              <tbody>
                {progress.map((g) => {
                  const imp = g.days.length > 1 ? timeImprovementPct(g.first.best.time_s, g.last.best.time_s) : null;
                  return (
                    <tr key={comparableKey(g.like)}>
                      <td style={s.td}>{conditionLabel(g.like, settings.distance_unit)}</td>
                      <td style={s.td}>{fmt(g.first.best.time_s)}s <span style={s.mutedSmall}>{g.first.date}</span></td>
                      <td style={s.td}>{fmt(g.last.best.time_s)}s <span style={s.mutedSmall}>{g.last.date}</span></td>
                      <td style={s.tdStrong}>{fmt(g.best.best.time_s)}s</td>
                      <td style={{ ...s.td, color: imp == null ? undefined : imp >= 0 ? "#22C55E" : "#EF4444" }}>{imp == null ? "-" : `${imp > 0 ? "+" : ""}${imp}%`}</td>
                      <td style={s.td}>{g.days.length}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Every attempt */}
      <section style={s.card}>
        <div style={s.cardTitle}>All sprints</div>
        <div style={s.muted}>
          Correct, invalidate or confirm any attempt. Only valid, competent, checked sprints count for PBs, reports and comparisons.
          {" "}<b>Competent</b> = technique held. <b>Valid timing</b> = the time can be trusted (clean start, gates fired, sled ran freely).
        </div>
        {!attempts.length && <div style={s.muted}>No sprints recorded yet.</div>}
        {listed.map((a) => {
          const red = attemptReduction(a);
          const z = zoneFor(red, settings.zones);
          return (
            <div key={a.id} style={s.attRow}>
              <div style={{ flex: "1 1 220px", minWidth: 0 }}>
                <div style={{ fontWeight: 700 }}>
                  {fmt(a.time_s)}s <span style={s.mutedSmall}>{fmt(averageVelocity(a.distance_m, a.time_s))} m/s</span>
                  {red != null && <span style={{ ...s.mutedSmall, color: z?.color }}> · {red}%</span>}
                  {isNewPB(a, attempts) && <span style={s.pbTag}>PB</span>}
                </div>
                <div style={s.mutedSmall}>
                  {a.date} · {fmtDist(Number(a.distance_m), settings.distance_unit)} · {loadLabel(a)}{a.kind !== "unresisted" ? ` (${a.sled_mass_kg} kg sled + ${a.added_kg} kg)` : ""} · {SPRINT_KIND_LABEL[a.kind]} · {a.context} · #{a.attempt_no} · {a.entered_by === "athlete" ? "athlete-entered" : "coach-entered"}
                  {a.baseline_date ? ` · baseline ${fmt(a.baseline_time_s)}s (${a.baseline_source === "testing" ? "Testing, " : ""}${a.baseline_date})` : a.kind !== "unresisted" ? " · no baseline" : ""}
                </div>
                {a.coach_comment && <div style={s.comment}>“{a.coach_comment}”</div>}
                {!a.verified && <div style={{ ...s.mutedSmall, color: "var(--accent)" }}>Athlete-entered - awaiting your check</div>}
              </div>
              <div style={s.btnRow}>
                {!a.verified && <button style={s.okBtn} onClick={() => patch(a, { verified: true })}>✓ Confirm</button>}
                <button style={a.competent ? s.okBtn : s.warnBtn} title="Technique held. Tap to change." onClick={() => patch(a, { competent: !a.competent, verified: true })}>{a.competent ? "✓ Competent" : "Not yet competent"}</button>
                <button style={a.valid ? s.okBtn : s.warnBtn} title="The time can be trusted. Tap to change." onClick={() => patch(a, { valid: !a.valid, verified: true })}>{a.valid ? "✓ Valid timing" : "Invalid timing"}</button>
                <button style={s.smallBtn} onClick={() => { const v = prompt("Correct the time (seconds)", String(a.time_s)); if (v && parseFloat(v) > 0) patch(a, { time_s: parseFloat(v), verified: true }); }}>Edit time</button>
                <button style={s.smallBtn} onClick={() => { const v = prompt("Coach comment", a.coach_comment); if (v !== null) patch(a, { coach_comment: v }); }}>Comment</button>
                <button style={s.smallBtn} onClick={() => del([a])} aria-label="Delete">✕</button>
              </div>
            </div>
          );
        })}
        {attempts.length > 40 && !showAll && <button style={s.linkBtn} onClick={() => setShowAll(true)}>Show all {attempts.length}</button>}
      </section>

      {/* Prescription history */}
      {prescriptions.length > 0 && (
        <section style={s.card}>
          <div style={s.cardTitle}>Prescription history</div>
          {[...prescriptions].reverse().map((p) => (
            <div key={p.id} style={s.attRow}>
              <div style={{ flex: "1 1 220px" }}>
                <div style={{ fontWeight: 700 }}>{p.total_kg} kg · {DECISION_LABEL[p.decision] ?? p.decision}</div>
                <div style={s.mutedSmall}>{p.created_at.slice(0, 10)} · zone {p.zone_min_pct ?? "-"}-{p.zone_max_pct ?? "-"}% · {p.attempts} attempts{p.target_time_s ? ` · target ${fmt(p.target_time_s)}s` : ""}{p.emphasis ? ` · ${p.emphasis}` : ""}</div>
                {p.notes && <div style={s.comment}>{p.notes}</div>}
              </div>
            </div>
          ))}
        </section>
      )}

      <section style={s.card}>
        <div style={s.cardTitle}>Programming</div>
        <div style={s.muted}>
          To put sprints in {name || "this athlete"}&apos;s programme, add a Power/Speed exercise and set its <b>Sprint tracking</b> (10m unresisted, resisted sled, or load-velocity assessment). The athlete then logs it with the sprint logger and sees their sled load, PB and target.
        </div>
        <button style={s.secondaryBtn} onClick={async () => {
          try { const n = await addSprintLibraryEntries(); setFlash(n ? `Added ${n} sprint exercise${n === 1 ? "" : "s"} to your library.` : "The sprint exercises are already in your library."); }
          catch (e) { setError(e instanceof Error ? e.message : "Couldn't add"); }
        }}>Add the 3 sprint exercises to my library</button>
      </section>
    </div>
  );
}

interface PrescForm {
  decision: SprintDecision;
  guideline: SprintGuideline;
  sled_kg: string;
  total_kg: string;
  attempts: string;
  target_time_s: string;
  zone_min: string;
  zone_max: string;
  emphasis: string;
  notes: string;
}

function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div style={s.stat}>
      <div style={s.fieldLabel}>{label}</div>
      <div style={s.statValue}>{value}</div>
      {sub && <div style={s.mutedSmall}>{sub}</div>}
    </div>
  );
}

const s: Record<string, React.CSSProperties> = {
  page: { maxWidth: 1000, display: "flex", flexDirection: "column", gap: 14 },
  crumbs: { fontSize: 12, color: "var(--mute)" },
  crumbLink: { color: "var(--accent)", textDecoration: "none" },
  headRow: { display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap" },
  title: { fontFamily: "'Barlow Condensed', sans-serif", fontSize: 28, fontWeight: 700, margin: 0 },
  muted: { fontSize: 13, color: "var(--mute)", lineHeight: 1.45 },
  mutedSmall: { fontSize: 12, color: "var(--mute)", lineHeight: 1.4 },
  text: { fontSize: 13, color: "var(--text)", lineHeight: 1.5 },
  errorBox: { background: "#2a0c0c", border: "1px solid #FF6B6B44", color: "#FF6B6B", borderRadius: 8, padding: "10px 14px", fontSize: 13 },
  flash: { background: "#22C55E14", border: "1px solid #22C55E55", color: "#22C55E", borderRadius: 8, padding: "8px 12px", fontSize: 13 },
  card: { background: "var(--panel)", border: "1px solid var(--line)", borderRadius: 12, padding: 16, display: "flex", flexDirection: "column", gap: 10, minWidth: 0 },
  cardHead: { display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap" },
  cardTitle: { fontSize: 16, fontWeight: 800 },
  subHead: { fontSize: 11, fontWeight: 700, color: "var(--mute)", textTransform: "uppercase", letterSpacing: "0.05em", marginTop: 6 },
  statRow: { display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(150px, 1fr))", gap: 8 },
  stat: { background: "var(--ink)", border: "1px solid var(--line)", borderRadius: 10, padding: "8px 10px", minWidth: 0 },
  statValue: { fontSize: 18, fontWeight: 800, marginTop: 2, overflowWrap: "anywhere" },
  flags: { display: "flex", flexDirection: "column", gap: 6 },
  flag: { border: "1px solid", borderRadius: 8, padding: "8px 10px", fontSize: 13, lineHeight: 1.45, display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" },
  form: { borderTop: "1px solid var(--line)", paddingTop: 10, display: "flex", flexDirection: "column", gap: 10 },
  formGrid: { display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(160px, 1fr))", gap: 10 },
  field: { display: "flex", flexDirection: "column", gap: 4, minWidth: 0 },
  fieldLabel: { fontSize: 11, fontWeight: 700, color: "var(--mute)", textTransform: "uppercase", letterSpacing: "0.05em" },
  input: { background: "var(--ink)", border: "1px solid var(--line)", color: "var(--text)", borderRadius: 8, padding: "9px 10px", fontSize: 14, minWidth: 0 },
  btnRow: { display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" },
  primary: { background: "var(--accent)", color: "#0a1420", border: "none", borderRadius: 8, padding: "9px 14px", fontSize: 13, fontWeight: 700, cursor: "pointer" },
  secondary: { color: "var(--accent)", fontSize: 13, fontWeight: 600, textDecoration: "none" },
  secondaryBtn: { background: "var(--ink)", color: "var(--text)", border: "1px solid var(--line)", borderRadius: 8, padding: "9px 12px", fontSize: 13, fontWeight: 600, cursor: "pointer", alignSelf: "flex-start" },
  linkBtn: { background: "none", border: "none", color: "var(--accent)", fontSize: 13, fontWeight: 600, cursor: "pointer", padding: 0 },
  chips: { display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" },
  chip: { background: "var(--ink)", border: "1px solid var(--line)", color: "var(--text)", borderRadius: 10, padding: "10px 12px", fontSize: 14, fontWeight: 700, cursor: "pointer", minHeight: 44 },
  chipOn: { borderColor: "var(--accent)", color: "var(--accent)" },
  tableWrap: { overflowX: "auto" },
  table: { width: "100%", borderCollapse: "collapse", fontSize: 13 },
  th: { textAlign: "left", fontSize: 11, color: "var(--mute)", fontWeight: 700, padding: "6px 8px", borderBottom: "1px solid var(--line)", whiteSpace: "nowrap" },
  td: { padding: "7px 8px", borderBottom: "1px solid var(--line)", whiteSpace: "nowrap" },
  tdStrong: { padding: "7px 8px", borderBottom: "1px solid var(--line)", fontWeight: 800, whiteSpace: "nowrap" },
  estBox: { background: "#F59E0B10", border: "1px dashed #F59E0B88", borderRadius: 10, padding: "10px 12px", display: "flex", flexDirection: "column", gap: 6 },
  attRow: { display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", background: "var(--ink)", border: "1px solid var(--line)", borderRadius: 10, padding: "8px 10px" },
  comment: { fontSize: 12, color: "var(--text)", fontStyle: "italic", marginTop: 2 },
  pbTag: { fontSize: 10.5, fontWeight: 800, color: "#22C55E", border: "1px solid #22C55E", borderRadius: 999, padding: "0 6px", marginLeft: 6 },
  warnText: { fontSize: 12, color: "#F59E0B", fontWeight: 600 },
  okBtn: { background: "#22C55E22", color: "#22C55E", border: "1px solid #22C55E66", borderRadius: 8, padding: "6px 10px", fontSize: 12, fontWeight: 700, cursor: "pointer" },
  warnBtn: { background: "#F59E0B14", color: "#F59E0B", border: "1px solid #F59E0B55", borderRadius: 8, padding: "6px 10px", fontSize: 12, fontWeight: 700, cursor: "pointer" },
  smallBtn: { background: "var(--panel)", color: "var(--mute)", border: "1px solid var(--line)", borderRadius: 8, padding: "6px 10px", fontSize: 12, fontWeight: 600, cursor: "pointer" },
};
