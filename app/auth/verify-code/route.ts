import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase-server";
import { ensureCoachProvisioned } from "@/lib/auth/ensure-coach-provisioned";

// Sign in with the one-time code from the sign-in email - the backup for
// inboxes whose link scanners (Microsoft Safe Links on NHS and university
// email, for example) "click" the magic link first and use it up. Does
// exactly what app/auth/callback does after a link: verify, start the
// session (cookies), and provision a first-time coach.
//
// Supabase rate-limits verification attempts itself, and a code is only
// valid for the email it was sent to, for a short time.
export async function POST(request: Request) {
  let email = "";
  let code = "";
  try {
    const body = await request.json();
    email = String(body.email ?? "").trim().toLowerCase();
    code = String(body.code ?? "").replace(/\s+/g, "");
  } catch {
    return NextResponse.json({ error: "Enter your email and the code from the email." }, { status: 400 });
  }
  if (!email || !/^\d{6,10}$/.test(code)) {
    return NextResponse.json({ error: "Enter the code from the email (numbers only)." }, { status: 400 });
  }

  const supabase = await createClient();
  const { data, error } = await supabase.auth.verifyOtp({ email, token: code, type: "email" });
  if (error || !data.user) {
    return NextResponse.json({ error: "That code is wrong or has expired. Check the latest email, or send a new code." }, { status: 401 });
  }

  try {
    await ensureCoachProvisioned(data.user.id, data.user.email ?? email, data.user.user_metadata);
  } catch (e) {
    console.error("Coach provisioning failed (code sign-in):", e);
    return NextResponse.json({ error: "Signed in, but couldn't set up your account. Please try again, or contact support." }, { status: 500 });
  }
  return NextResponse.json({ ok: true, next: "/" });
}
