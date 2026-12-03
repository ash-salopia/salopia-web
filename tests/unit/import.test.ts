import { test } from "node:test";
import assert from "node:assert/strict";
import { pdfLinesToImport, suggestMetric, matchAthlete, unitScale, isRawForceTrace } from "@/lib/import/test-results";
import type { TestMetric } from "@/types";

// Text as read from a Meloq CMJ report (made-up athlete).
const MELOQ = [
  "Counter Movement Jump Report",
  "Jo O’Neil-Smith",
  "Date: 2026/10/13",
  "Phase  Metric  Total  Left  Right  Asymmetry  Relative",
  "Reactive Strength Index  0.64  N/A  N/A  N/A  N/A",
  "Unweighting  Duration (ms)  317.50  N/A  N/A  N/A  N/A",
  "Peak Force (KG)  55.02  21.71  33.31  34.82  0.98",
  "Braking  Duration (ms)  190.00  N/A  N/A  N/A  N/A",
  "Peak Force (KG)  115.13  57.90  57.24  1.14  2.06",
  "RFD 0-200ms (KG/s)  N/A  N/A  N/A  N/A  0.000",
  "Propulsion  Duration (ms)  257.50  N/A  N/A  N/A  N/A",
  "Peak Force (KG)  127.59  67.69  60.01  11.35  2.28",
  "Flight  Duration (ms)  487.50  N/A  N/A  N/A  N/A",
  "Height (cm)  31.04  N/A  N/A  N/A  N/A",
  "RFD 0-100ms (Braking) The Rate of Force Development in the first 100",
];

const metric = (id: string, name: string, unit: string, is_bilateral = false) => ({ id, name, unit, is_bilateral }) as TestMetric;
const METRICS = [
  metric("cmj", "Countermovement Jump", "cm"),
  metric("cmjpf", "CMJ Peak Force (kg)", "kg"),
  metric("imtp", "IMTP Peak Force (kg)", "kg"),
];

test("force plate PDF: Meloq CMJ report", () => {
  const { fields, records } = pdfLinesToImport(MELOQ, "r.pdf", ["Jo O'Neil Smith"]);
  assert.equal(records[0].date, "2026-10-13");
  assert.equal(records[0].athleteLabel, "Jo O'Neil Smith");
  const matched = fields.map((f) => [f, suggestMetric(f, METRICS)] as const).filter(([, m]) => m);
  assert.deepEqual(
    matched.map(([f, m]) => [f.label, f.samples[0], m!.id]),
    [["Propulsion Peak Force (KG) · Total", 127.59, "cmjpf"], ["Flight Height (cm) · Total", 31.04, "cmj"]],
    "only the jump height and propulsive peak force - no braking/landing force into IMTP",
  );
  assert.equal(fields.find((f) => f.label === "Braking Peak Force (KG) · Left")?.sideHint, "left");
  assert.equal(fields.find((f) => f.label.includes("RFD 0-200ms"))?.label, "Braking RFD 0-200ms (KG/s) · Relative");
  assert.ok(!fields.some((f) => /Rate of Force/.test(f.label)), "glossary sentences skipped");
});

test("athlete names ignore apostrophes and hyphens", () => {
  const a = [{ id: "1", name: "Lizzie Daniels Sanders" }];
  assert.equal(matchAthlete("Lizzie Daniel’s-Sanders", a)?.id, "1");
});

test("units: newtons convert to kg metrics", () => {
  assert.equal(unitScale("N", "kg"), 0.101972);
  assert.equal(unitScale("kg", "N"), 9.80665);
  assert.equal(unitScale("m", "cm"), 100);
  assert.equal(unitScale("cm", "s"), 1);
});

test("a CMJ export's Peak Force goes to CMJ Peak Force, not IMTP", () => {
  const f = { key: "k", label: "Peak Force [N]", baseLabel: "Peak Force", testType: "CMJ", unit: "N", sideHint: null, samples: [1500], count: 1 };
  assert.equal(suggestMetric(f, METRICS)?.id, "cmjpf");
  assert.equal(suggestMetric({ ...f, testType: "SJ" }, METRICS), null);
  assert.equal(suggestMetric({ ...f, testType: "IMTP" }, METRICS)?.id, "imtp");
});

test("a drop jump report's height and peak force don't land on the CMJ metrics", () => {
  const lines = ["Drop Jump Report", "Assessments: Drop Jump", ...MELOQ.slice(1)];
  const { fields } = pdfLinesToImport(lines, "dj.pdf", []);
  assert.equal(fields[0].testType, "Drop Jump");
  assert.deepEqual(fields.filter((f) => suggestMetric(f, METRICS)).map((f) => f.label), []);
});

test("a raw force recording CSV is recognised", () => {
  const rows = [{ Date: "2026/12/02, 18:23", "App Version": "1.2.4" }, { Date: "Time(s)", "App Version": "Left0" },
    ...Array.from({ length: 400 }, () => ({ Date: "0", "App Version": "9.1" }))];
  assert.equal(isRawForceTrace({ headers: ["Date", "App Version"], rows }), true);
  assert.equal(isRawForceTrace({ headers: ["Athlete", "Date", "Jump Height (cm)"], rows: rows.slice(2) }), false);
});

test("a drop jump report goes to the metric for its box height", () => {
  const lines = ["Drop Jump Report", "Phase  Metric  Total  Left  Right  Asymmetry  Relative",
    "Reactive Strength Index  1.14  N/A  N/A  N/A  N/A", "Box Height (cm)  N/A  30.00  30.00  0.00  N/A",
    "Reactive Strength Index (Flight Time)  1.99  N/A  N/A  N/A  N/A"];
  const metrics = [...METRICS, metric("dj30", "Reactive Strength Index (Drop Jump 30cm)", "m/s"),
    metric("dj45", "Reactive Strength Index (Drop Jump 45cm)", "m/s"), metric("rsi105", "Reactive Strength Index (10-5)", "m/s")];
  const { fields } = pdfLinesToImport(lines, "dj.pdf", []);
  assert.equal(fields[0].testType, "Drop Jump (30cm)");
  assert.deepEqual(fields.map((f) => [f.label, suggestMetric(f, metrics)?.id ?? null]).filter(([, id]) => id),
    [["Reactive Strength Index · Total", "dj30"]]);
  const f45 = pdfLinesToImport(lines.map((l) => l.replace("30.00  30.00", "45.00  45.00")), "dj45.pdf", []).fields;
  assert.equal(suggestMetric(f45[0], metrics)?.id, "dj45");
});

test("DSI and IMTP N/kg work out from the other results", async () => {
  const { derivedMetricValue } = await import("@/lib/data/testing");
  const ms = [metric("cmjpf", "CMJ Peak Force (kg)", "kg"), metric("imtp", "IMTP Peak Force (kg)", "kg"),
    metric("dsi", "DSI (CMJ/IMTP)", ""), metric("rel", "IMTP Relative (N/kg)", "N/kg")];
  const best = (vals: Record<string, number>) => (m: TestMetric) => vals[m.id] ?? null;
  assert.equal(derivedMetricValue(ms[2], ms, best({ cmjpf: 180.97, imtp: 213.25 }), null), 0.85);
  assert.equal(derivedMetricValue(ms[2], ms, best({ imtp: 213.25 }), null), null, "no CMJ peak force - nothing to work out");
  assert.equal(derivedMetricValue(ms[3], ms, best({ imtp: 200 }), 56), 35);
  assert.equal(derivedMetricValue(ms[3], ms, best({ imtp: 200 }), null), null, "needs bodyweight");
});

test("suggests the nearest group session only when every file date is close to it", async () => {
  const { nearestGroupSession } = await import("@/lib/import/test-results");
  const groups = [{ id: "dec", date: "2026-12-02" }, { id: "jul22", date: "2026-07-22" }, { id: "oct", date: "2026-10-13" }];
  assert.equal(nearestGroupSession(["2026-07-15"], groups)?.id, "jul22");
  assert.equal(nearestGroupSession(["2026-10-13", "2026-10-14"], groups)?.id, "oct");
  assert.equal(nearestGroupSession(["2026-05-01"], groups), null);
  assert.equal(nearestGroupSession(["2026-07-15", "2026-10-13"], groups), null); // spans months: no suggestion
  assert.equal(nearestGroupSession([], groups), null);
});

test("picks the battery holding the most imported tests", async () => {
  const { bestBatteryFor } = await import("@/lib/import/test-results");
  const batteries = [
    { id: "speed", metrics: [{ id: "10m" }, { id: "20m" }] },
    { id: "youth", metrics: [{ id: "cmj" }, { id: "cmjpf" }, { id: "10m" }] },
  ];
  assert.equal(bestBatteryFor(["cmj", "cmjpf"], batteries)?.id, "youth");
  assert.equal(bestBatteryFor(["other"], batteries), null);
});
