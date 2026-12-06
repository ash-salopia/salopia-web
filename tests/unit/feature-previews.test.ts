// Load monitoring is forced off in the beta for every organisation, except
// one with it as a feature preview (0148 - the demo account).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mergeOrgSettings } from "@/lib/data/settings";

test("load monitoring stays forced off without a preview, whatever is stored", () => {
  assert.equal(mergeOrgSettings({ load_monitoring_enabled: true }).load_monitoring_enabled, false);
  assert.equal(mergeOrgSettings({ load_monitoring_enabled: true }, "trial", []).load_monitoring_enabled, false);
  assert.equal(mergeOrgSettings({ load_monitoring_enabled: true }, "trial", ["something_else"]).load_monitoring_enabled, false);
  assert.equal(mergeOrgSettings({ load_monitoring_enabled: true }).load_monitoring_preview, false);
});

test("a preview organisation keeps its stored on/off and is marked as a preview", () => {
  const on = mergeOrgSettings({ load_monitoring_enabled: true }, "trial", ["load_monitoring"]);
  assert.equal(on.load_monitoring_enabled, true);
  assert.equal(on.load_monitoring_preview, true);
  const off = mergeOrgSettings({ load_monitoring_enabled: false }, "trial", ["load_monitoring"]);
  assert.equal(off.load_monitoring_enabled, false);
  assert.equal(off.load_monitoring_preview, true);
});
