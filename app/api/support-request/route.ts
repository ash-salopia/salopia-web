import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase-server";
import { createServiceRoleClient } from "@/lib/supabase-service";
import { sendEmail, escapeHtml } from "@/lib/email";

export const dynamic = "force-dynamic";

// "Email support" from the help assistant. Always saved to
// support_requests (0116) first, so nothing is lost; then emailed to
// support via Resend if RESEND_API_KEY is set (silently skipped if not -
// same "no-ops without its key" pattern as the other optional services).
// Reply-to is the coach, so answering the email reaches them directly.

const DAILY_LIMIT = 5;
const MAX_MESSAGE = 4000;
const MAX_TRANSCRIPT = 8000;

// Sent through the same Resend sender as report emails (lib/email.ts),
// which is known to deliver - this route used to build its own sender
// from SUPPORT_EMAIL_FROM and failed silently while reports went out.
async function sendSupportEmail(opts: { replyTo: string; subject: string; text: string; html: string }): Promise<boolean> {
  const to = process.env.SUPPORT_EMAIL_TO || "support@visbuild.co.uk";
  const res = await sendEmail({
    to: [to],
    replyTo: opts.replyTo,
    subject: opts.subject,
    text: opts.text,
    html: opts.html,
    fromName: "VIS BUILD Support",
  });
  if (!res.ok) console.error("[support-request] email not sent:", res.reason);
  return res.ok;
}

// The help chat transcript ("Coach: ...\n\nAssistant: ...") as one block
// per turn - speaker on its own line, then what they said - so the
// conversation scans instead of reading as one long paragraph. Line
// breaks become <br> (email clients don't all honour pre-wrap).
function transcriptHtml(transcript: string): string {
  const turns = transcript.split(/\n\n(?=(?:Coach|Assistant): )/);
  return turns
    .map((t) => {
      const m = t.match(/^(Coach|Assistant): ([\s\S]*)$/);
      const who = m?.[1] ?? "";
      const said = escapeHtml((m?.[2] ?? t).trim()).replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>").replace(/\n/g, "<br>");
      const coach = who === "Coach";
      return `<div style="margin-top:10px;padding:8px 12px;border-radius:8px;background:${coach ? "#eef4fd" : "#f4f6f9"};">
        ${who ? `<div style="font-size:12px;font-weight:700;color:${coach ? "#1f6fd6" : "#4a525c"};margin-bottom:3px;">${who}</div>` : ""}
        <div style="font-size:13px;color:#1a1f26;line-height:1.5;">${said}</div>
      </div>`;
    })
    .join("");
}

export async function POST(req: NextRequest) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });

  const { data: coach } = await supabase
    .from("coaches")
    .select("id, name, organisation_id")
    .eq("id", user.id)
    .single();
  if (!coach) return NextResponse.json({ error: "Not signed in" }, { status: 401 });

  const body = await req.json().catch(() => ({}));
  const message = typeof body.message === "string" ? body.message.trim().slice(0, MAX_MESSAGE) : "";
  const transcript = typeof body.transcript === "string" ? body.transcript.slice(0, MAX_TRANSCRIPT) : "";
  const page = typeof body.page === "string" ? body.page.slice(0, 200) : null;
  if (!message) return NextResponse.json({ error: "Tell us what you need help with." }, { status: 400 });

  const service = createServiceRoleClient();
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const { count } = await service
    .from("support_requests")
    .select("id", { count: "exact", head: true })
    .eq("coach_id", coach.id)
    .gte("created_at", since);
  if ((count ?? 0) >= DAILY_LIMIT) {
    return NextResponse.json(
      { error: "You've sent a few requests today already - we'll reply to those as soon as we can." },
      { status: 429 }
    );
  }

  const { data: org } = await service.from("organisations").select("name").eq("id", coach.organisation_id).maybeSingle();
  const orgName: string = org?.name ?? "";
  const { data: saved, error } = await service
    .from("support_requests")
    .insert({
      organisation_id: coach.organisation_id,
      coach_id: coach.id,
      coach_email: user.email ?? null,
      coach_name: coach.name ?? null,
      message,
      transcript: transcript || null,
      page,
    })
    .select("id")
    .single();
  if (error || !saved) {
    console.error("[support-request] save failed", error);
    return NextResponse.json(
      { error: "Couldn't send that. Please email support@visbuild.co.uk directly." },
      { status: 500 }
    );
  }

  // Who sent it, up front - name, email, organisation - and the page they
  // were on in words (an athlete page names the athlete) with a full link,
  // so nobody has to look anything up before replying.
  let where = page || "-";
  const athleteId = page?.match(/^\/athletes\/([0-9a-f-]{36})/i)?.[1];
  if (athleteId) {
    const { data: a } = await service
      .from("athletes")
      .select("name")
      .eq("id", athleteId)
      .eq("organisation_id", coach.organisation_id)
      .maybeSingle();
    if (a?.name) where = `Athlete page - ${a.name}`;
  }
  const pageUrl = page ? `${req.nextUrl.origin}${page}` : null;
  const details: [string, string][] = [
    ["Coach", coach.name || "-"],
    ["Email", user.email ?? "-"],
    ["Organisation", orgName || "-"],
    ["Page", where],
  ];
  const font = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
  const html = `<div style="font-family:${font};font-size:14px;color:#1a1f26;line-height:1.5;">
    <table style="border-collapse:collapse;margin-bottom:14px;">${details
      .map(([k, v]) => `<tr><td style="padding:2px 14px 2px 0;color:#6b7480;">${k}</td><td style="padding:2px 0;font-weight:600;">${escapeHtml(v)}</td></tr>`)
      .join("")}${pageUrl ? `<tr><td></td><td style="padding:2px 0;"><a href="${escapeHtml(pageUrl)}" style="color:#1f6fd6;font-size:12px;">Open the page they were on</a></td></tr>` : ""}</table>
    <div style="border-left:3px solid #1f6fd6;padding:6px 12px;background:#f4f6f9;">${escapeHtml(message).replace(/\n/g, "<br>")}</div>
    ${transcript ? `<div style="margin-top:18px;font-size:12px;font-weight:700;color:#6b7480;text-transform:uppercase;letter-spacing:.05em;">Help assistant conversation</div>${transcriptHtml(transcript)}` : ""}
    <div style="margin-top:16px;font-size:11px;color:#8a94a1;">Reply to this email to answer ${escapeHtml(coach.name || "them")} directly. Request ${saved.id}.</div>
  </div>`;

  const emailed = user.email
    ? await sendSupportEmail({
        replyTo: user.email,
        subject: `Support request: ${coach.name || user.email}${orgName ? ` (${orgName})` : ""}`,
        html,
        text: [
          ...details.map(([k, v]) => `${k}: ${v}`),
          ...(pageUrl ? [`Link: ${pageUrl}`] : []),
          "",
          message,
          ...(transcript ? ["", "--- Help assistant conversation ---", transcript] : []),
          "",
          `Reply to this email to answer them directly. (Request ${saved.id})`,
        ].join("\n"),
      })
    : false;
  if (emailed) await service.from("support_requests").update({ emailed: true }).eq("id", saved.id);

  return NextResponse.json({ ok: true });
}
