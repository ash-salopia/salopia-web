import { NextRequest, NextResponse } from "next/server";
import { runAccountCleanup } from "@/lib/account-closure";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

// GET /api/cron/account-cleanup - run daily from the morning cron via lib/daily-jobs.ts (Hobby allows only two cron entries); this route is for running it by hand. Warns, then
// closes, accounts left without a paid plan; sends the last reminder before
// a closed account is deleted, then deletes it (lib/account-closure.ts).
// Emails support whenever anything was closed, deleted or failed.
export async function GET(req: NextRequest) {
  const auth = req.headers.get("authorization");
  if (!process.env.CRON_SECRET || auth !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorised" }, { status: 401 });
  }
  try {
    const result = await runAccountCleanup(req.nextUrl.origin);
    if (result.failed.length) console.error("[account-cleanup] failed:", result.failed);
    return NextResponse.json(result);
  } catch (e) {
    console.error("[account-cleanup] error:", e);
    return NextResponse.json({ error: e instanceof Error ? e.message : "Failed" }, { status: 500 });
  }
}
