import { NextRequest, NextResponse } from "next/server";
import { runBetaReminders } from "@/lib/billing/beta-reminders";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

// GET /api/cron/billing-reminders - run daily from the morning cron via lib/daily-jobs.ts (Hobby allows only two cron entries); this route is for running it by hand. End-of-beta
// emails (lib/billing/beta-reminders.ts); does nothing until
// NEXT_PUBLIC_BETA_END_DATE is set.
export async function GET(req: NextRequest) {
  const auth = req.headers.get("authorization");
  if (!process.env.CRON_SECRET || auth !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorised" }, { status: 401 });
  }
  try {
    return NextResponse.json(await runBetaReminders(req.nextUrl.origin));
  } catch (e) {
    console.error("[billing-reminders] error:", e);
    return NextResponse.json({ error: e instanceof Error ? e.message : "Failed" }, { status: 500 });
  }
}
