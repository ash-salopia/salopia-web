import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase-server";

// Signs the visitor in as a fixed demo coach and drops them on the
// dashboard. The credentials are read from env vars and only ever used in
// this server-side signInWithPassword call - they never reach the client.
export async function demoLogin(request: Request, email: string | undefined, password: string | undefined) {
  const { origin } = new URL(request.url);

  if (!email || !password) {
    return NextResponse.redirect(`${origin}/login?error=demo_unavailable`);
  }

  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) {
    console.error("Demo login failed:", error.message);
    return NextResponse.redirect(`${origin}/login?error=demo_unavailable`);
  }

  return NextResponse.redirect(`${origin}/dashboard`);
}
