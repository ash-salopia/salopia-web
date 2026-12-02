import { NextRequest, NextResponse } from "next/server";
import { unstable_noStore as noStore } from "next/cache";
import { getAthleteByShareToken } from "@/lib/data/athlete-share-link";
import { createServiceRoleClient } from "@/lib/supabase-service";
import { getMessagingAccess } from "@/lib/messaging-access";
import { notifyCoachesOfMessage } from "@/lib/push/send";
import { feedDisplayName } from "@/lib/feed-name";
import { sendEmail, escapeHtml } from "@/lib/email";

export const dynamic = "force-dynamic";

// Athlete app Help page -> "Message my coach". The question goes into the
// athlete's normal coach message thread (so the coach answers in the app,
// like any other message) and the coaches who look after the athlete get
// an email too, so it isn't missed. Token-resolved athlete only. Only when
// coach messaging is on for this athlete - if the coach has switched it
// off, the help page doesn't offer it (and this refuses), rather than
// emailing around their choice.

const PREFIX = "❓ Help question: ";
const DAILY_LIMIT = 5;
const MAX_MESSAGE = 1000;

// GET ?token= -> can this athlete message their coach from the help page.
export async function GET(req: NextRequest) {
  noStore();
  const token = req.nextUrl.searchParams.get("token");
  if (!token) return NextResponse.json({ error: "Missing token" }, { status: 400 });
  const athlete = await getAthleteByShareToken(token);
  if (!athlete) return NextResponse.json({ error: "Invalid link" }, { status: 404 });
  return NextResponse.json({ canMessage: (await getMessagingAccess(athlete as any)).directMessages });
}

// POST { token, message, topic? }
export async function POST(req: NextRequest) {
  noStore();
  let body: any;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid body" }, { status: 400 });
  }
  const athlete = typeof body.token === "string" ? await getAthleteByShareToken(body.token) : null;
  if (!athlete) return NextResponse.json({ error: "Invalid link" }, { status: 404 });
  if (!(await getMessagingAccess(athlete as any)).directMessages) {
    return NextResponse.json({ error: "Messaging your coach is turned off - ask them next time you see them." }, { status: 403 });
  }
  const message = typeof body.message === "string" ? body.message.trim().slice(0, MAX_MESSAGE) : "";
  if (!message) return NextResponse.json({ error: "Type your question first." }, { status: 400 });
  const topic = typeof body.topic === "string" ? body.topic.trim().slice(0, 120) : "";

  const supabase = createServiceRoleClient();
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const { count } = await supabase
    .from("direct_messages")
    .select("id", { count: "exact", head: true })
    .eq("athlete_id", athlete.id)
    .eq("sender_type", "athlete")
    .like("body", `${PREFIX}%`)
    .gte("created_at", since);
  if ((count ?? 0) >= DAILY_LIMIT) {
    return NextResponse.json({ error: "You've sent a few questions today - your coach will get back to you." }, { status: 429 });
  }

  const orgId = (athlete as any).organisation_id as string;
  const senderName = feedDisplayName((athlete as any).name ?? "Athlete", (athlete as any).feed_first_name_only);
  const { error } = await supabase.from("direct_messages").insert({
    organisation_id: orgId,
    athlete_id: athlete.id,
    sender_type: "athlete",
    sender_id: athlete.id,
    sender_name: senderName,
    body: `${PREFIX}${message}`,
  });
  if (error) {
    console.error("[help-request] message insert failed", error);
    return NextResponse.json({ error: "Couldn't send that - try again" }, { status: 500 });
  }

  notifyCoachesOfMessage(orgId, {
    title: `${senderName} asked for help`,
    body: message.slice(0, 120),
    url: `/athletes/${athlete.id}?openMessages=1`,
  }).catch(() => {});

  // Email the coaches who look after this athlete: the owner, "all
  // athletes" coaches, and anyone assigned to them (same rule as
  // coach_can_access_athlete / report requests).
  const [{ data: coaches }, { data: assigned }, { data: org }] = await Promise.all([
    supabase.from("coaches").select("id, name, email, role, athlete_access").eq("organisation_id", orgId).eq("archived", false),
    supabase.from("coach_athletes").select("coach_id").eq("athlete_id", athlete.id),
    supabase.from("organisations").select("name").eq("id", orgId).maybeSingle(),
  ]);
  const assignedIds = new Set((assigned ?? []).map((a) => a.coach_id));
  const to = (coaches ?? [])
    .filter((c) => c.email && (c.role === "owner" || c.athlete_access === "all" || assignedIds.has(c.id)))
    .map((c) => c.email as string);
  if (to.length) {
    const name = (athlete as any).name ?? "An athlete";
    const link = `${req.nextUrl.origin}/athletes/${athlete.id}?openMessages=1`;
    const font = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
    const html = `<div style="font-family:${font};font-size:14px;color:#1a1f26;line-height:1.5;">
      <p style="margin:0 0 12px;"><strong>${escapeHtml(name)}</strong> asked for help in their athlete app${topic ? ` (while reading "${escapeHtml(topic)}")` : ""}:</p>
      <div style="border-left:3px solid #1f6fd6;padding:6px 12px;background:#f4f6f9;">${escapeHtml(message).replace(/\n/g, "<br>")}</div>
      <p style="margin:16px 0 0;"><a href="${escapeHtml(link)}" style="color:#1f6fd6;font-weight:600;">Reply in VIS BUILD</a> - it's in ${escapeHtml(name)}'s coach messages, so your reply goes straight to their app.</p>
      <p style="margin:16px 0 0;font-size:11px;color:#8a94a1;">For your information - replying to this email won't reach ${escapeHtml(name)}.${org?.name ? ` ${escapeHtml(org.name)}.` : ""}</p>
    </div>`;
    const res = await sendEmail({
      to,
      subject: `${name} asked for help in the app`,
      html,
      text: [
        `${name} asked for help in their athlete app${topic ? ` (while reading "${topic}")` : ""}:`,
        "",
        message,
        "",
        `Reply in VIS BUILD (it's in their coach messages): ${link}`,
        `Replying to this email won't reach ${name}.`,
      ].join("\n"),
      fromName: "VIS BUILD",
    });
    if (!res.ok) console.error("[help-request] coach email not sent:", res.reason);
  }

  return NextResponse.json({ ok: true });
}
