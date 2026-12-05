import { createServiceRoleClient } from "@/lib/supabase-service";
import { addStandardLibrary } from "@/lib/standard-library-seed";

// Shared by both auth entry points — app/auth/callback/route.ts (magic-link
// login, PKCE ?code= flow) and app/auth/confirm/route.ts (invite links,
// token_hash flow). Both exchange their respective token for a session
// first, then call this to make sure a coaches row exists before the
// coach reaches any page (no coach row = every RLS-scoped query 403s).
export async function ensureCoachProvisioned(
  userId: string,
  email: string,
  metadata: { name?: string; org_name?: string }
): Promise<void> {
  const supabase = createServiceRoleClient();

  const { data: existing, error: lookupError } = await supabase
    .from("coaches")
    .select("id, accepted_at")
    .eq("id", userId)
    .maybeSingle();
  if (lookupError) throw lookupError;

  if (existing) {
    // Already provisioned. If this is an invited coach's first login,
    // the invite endpoint pre-created this row with accepted_at null —
    // flip it now so Settings can distinguish pending from active.
    if (!existing.accepted_at) {
      const { error: acceptError } = await supabase
        .from("coaches")
        .update({ accepted_at: new Date().toISOString() })
        .eq("id", userId);
      if (acceptError) throw acceptError;
    }
    return;
  }

  // First-ever sign-in for this user with no pre-created row: a
  // self-signup, not an invite. Create a new organisation and make
  // them its owner. The org/coach name fields are optional (a
  // returning user clicking an old magic link won't have them set),
  // so fall back to sensible defaults rather than failing the signup.
  const orgName = metadata.org_name?.trim() || "My Organisation";
  const coachName = metadata.name?.trim() || "";

  // New organisations start with the shared exercise library and its
  // demo videos (0146). Organisations that existed before it are left
  // as they were. Falls back to a plain insert if 0146 hasn't been run,
  // so a sign-up never fails over it.
  let { data: org, error: orgError } = await supabase
    .from("organisations")
    .insert({ name: orgName, exercise_video_provider: "musclewiki" })
    .select()
    .single();
  if (orgError && /exercise_video_provider/.test(orgError.message ?? "")) {
    ({ data: org, error: orgError } = await supabase.from("organisations").insert({ name: orgName }).select().single());
  }
  if (orgError || !org) throw orgError ?? new Error("Organisation not created");

  const { error: coachError } = await supabase.from("coaches").insert({
    id: userId,
    organisation_id: org.id,
    name: coachName,
    email,
    role: "owner",
    accepted_at: new Date().toISOString(),
  });
  if (coachError) throw coachError;

  // New organisations start with the VIS BUILD Standard Library. A failure
  // here never blocks sign-up - the coach can add it from the Library page.
  try {
    await addStandardLibrary(supabase, org.id, { providerOn: !!org.exercise_video_provider });
  } catch (e) {
    console.error("Standard library seed failed for new organisation", org.id, e);
  }
}
