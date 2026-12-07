// No private key or query string may reach Vercel Analytics.
import { test } from "node:test";
import assert from "node:assert/strict";
import { scrubAnalyticsUrl } from "@/lib/analytics-scrub";

const O = "https://app.visbuild.co.uk";

test("athlete share links lose their token", () => {
  assert.equal(scrubAnalyticsUrl(`${O}/a/806e0524-a224-4686-b4b5-07c423ae1903/community`), `${O}/a/[token]/community`);
});

test("Gym Screen, shared reports and Home Programme links lose their key", () => {
  assert.equal(scrubAnalyticsUrl(`${O}/screen/${"ab".repeat(32)}?preview=1`), `${O}/screen/[token]`);
  assert.equal(scrubAnalyticsUrl(`${O}/r/3f2c9a10-1111-4222-8333-944455556666`), `${O}/r/[id]`);
  assert.equal(scrubAnalyticsUrl(`${O}/g/XYZ123`), `${O}/g/[code]`);
});

test("query strings (login codes, checkout ids) are dropped", () => {
  assert.equal(scrubAnalyticsUrl(`${O}/auth/callback?code=secret`), `${O}/auth/callback`);
  assert.equal(scrubAnalyticsUrl(`${O}/store/thanks?session_id=cs_live_123`), `${O}/store/thanks`);
});

test("ids in coach pages become placeholders; plain pages are untouched", () => {
  assert.equal(scrubAnalyticsUrl(`${O}/athletes/294a1231-c185-41e2-bfe7-6a7b836de065/testing`), `${O}/athletes/[id]/testing`);
  assert.equal(scrubAnalyticsUrl(`${O}/dashboard`), `${O}/dashboard`);
});
