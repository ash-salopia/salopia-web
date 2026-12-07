"use client";

import { Analytics } from "@vercel/analytics/next";
import { scrubAnalyticsUrl } from "@/lib/analytics-scrub";

// Vercel Web Analytics (cookie-free page views), with private keys taken
// out of every address first - see lib/analytics-scrub.ts.
export default function SiteAnalytics() {
  return <Analytics beforeSend={(event) => ({ ...event, url: scrubAnalyticsUrl(event.url) })} />;
}
