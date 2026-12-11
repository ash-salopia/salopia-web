import { createServerClient, type CookieOptions } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { isReadOnlyRestricted } from "@/lib/billing/access";

// Next 16's "proxy" (formerly proxy.ts - same job, renamed, now on
// the Node.js runtime). Runs on every request. Two jobs:
// 1. Refresh the Supabase auth session so it doesn't silently expire.
// 2. Redirect to /login if someone tries to load a coach page while
//    signed out, and redirect away from /login if already signed in.
//
// RULES OF THUMB when adding new routes:
// - Any athlete-facing API belongs under /api/athlete-link/ — that whole
//   prefix bypasses auth automatically (token validation happens inside
//   each route handler). No proxy change needed.
// - API routes NEVER get redirected to /login. Redirecting an API call
//   returns HTML to a fetch() that expected JSON, which surfaces as
//   confusing parse errors client-side. They get a 401 JSON response.
export async function proxy(request: NextRequest) {
  const path = request.nextUrl.pathname;

  // These never look at `user` at all (auth callback, the athlete
  // share-link app, its token-validated APIs, and the public demo
  // login link) — skip the auth check entirely rather than paying a
  // real network round-trip to Supabase's auth server for a value
  // that's never used. `/login` is excluded here even though it's
  // also unauthenticated-accessible, because it still needs `user`
  // below to redirect an already-signed-in visitor away.
  const skipsAuthCheck =
    path.startsWith("/auth") ||
    path.startsWith("/a/") ||               // athlete share-link pages
    path.startsWith("/g/") ||               // public Home Programme links (0058) — share-code-validated in the route itself, no identity at all
    path.startsWith("/api/athlete-link/") || // athlete APIs — token-validated in each handler
    path.startsWith("/api/webhooks/") ||    // Stripe (and future) webhooks — signature-verified in the handler itself, no Supabase session exists
    path.startsWith("/api/cron/") ||        // Vercel Cron — no session; each route checks Authorization: Bearer CRON_SECRET itself (without this the proxy 401'd every cron run)
    path.startsWith("/demo") ||             // public demo login link — always signs in as the fixed demo coach, regardless of any existing session
    path === "/privacy" || path === "/terms" || path === "/data-processing" || // public legal pages, linked from /start and sign-up
    path.startsWith("/start") ||            // public marketing/signup landing page — no session implications either way, unlike /login it doesn't need to redirect an already-signed-in visitor away
    path.startsWith("/r/") ||               // shared Training Report links (0122) — uuid-keyed, served read-only by app/r/[id]/route.ts
    path.startsWith("/store/") ||           // public Programme Store pages (0124) — no login for buyers
    path.startsWith("/screen/") ||          // Gym Screen TV display (0149) — private token in the URL, checked by /api/screen/[token]
    path.startsWith("/api/screen/") ||      // its data API — token-validated in the handler, read-only
    path.startsWith("/api/store/");         // store APIs — public checkout/confirm; the coach-only Connect route checks auth.getUser() itself

  if (skipsAuthCheck) {
    return NextResponse.next({ request });
  }

  const isPublicPath = path.startsWith("/login");

  let response = NextResponse.next({ request });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet: { name: string; value: string; options: CookieOptions }[]) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
          response = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) =>
            response.cookies.set(name, value, options)
          );
        },
      },
    }
  );

  // getSession() decodes the JWT from cookies locally — no network
  // call — unlike getUser(), which re-validates against Supabase's
  // auth server on every request (~40-160ms measured against this
  // project, paid on every coach page load and API call since a
  // logged-in coach always carries a session cookie). This is only
  // deciding whether to show the dashboard shell or redirect to
  // /login; actual data access is separately protected by RLS
  // (my_organisation_id() / auth.uid()), which re-validates the JWT
  // itself on every query regardless of what this check decides. Only
  // consequence of the swap: a revoked session can pass this redirect
  // gate until its JWT naturally expires (~1hr) instead of being
  // caught immediately — it still can't read/write anything via RLS.
  const {
    data: { session },
  } = await supabase.auth.getSession();
  const user = session?.user ?? null;

  if (!user && !isPublicPath) {
    // API routes get a JSON 401, never an HTML redirect
    if (path.startsWith("/api/")) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    return NextResponse.redirect(url);
  }

  if (user && isPublicPath && !request.nextUrl.searchParams.has("error")) {
    const url = request.nextUrl.clone();
    url.pathname = "/";
    return NextResponse.redirect(url);
  }

  // Payment-failure grace period enforcement. Scoped narrowly to
  // mutating requests against coach API routes (reads always work, so
  // a restricted coach can still see all their existing data) and
  // never against /api/billing/* itself, so a restricted org can
  // still reach checkout/portal to actually fix the problem. This is
  // the one central choke point rather than a check duplicated into
  // every write route.
  const needsBillingCheck =
    user &&
    request.method !== "GET" &&
    path.startsWith("/api/") &&
    !path.startsWith("/api/billing/");

  if (needsBillingCheck) {
    const { data: coach } = await supabase
      .from("coaches")
      .select("organisation_id")
      .eq("id", user.id)
      .single();

    if (coach) {
      const { data: org } = await supabase
        .from("organisations")
        .select("*")
        .eq("id", coach.organisation_id)
        .single();

      if (org && isReadOnlyRestricted(org)) {
        return NextResponse.json(
          {
            error: org.subscription_status
              ? "Your subscription payment needs attention before you can make changes. Update your card details in Settings > Billing."
              : "The free beta has ended - choose a plan in Settings > Billing to make changes. Your data is all still here.",
          },
          { status: 403 }
        );
      }
    }
  }

  return response;
}

export const config = {
  // Run on everything except static assets and Next.js internals. The
  // public/ files a signed-out visitor must be able to fetch are listed
  // too: the PWA manifest and the push service worker (athletes never
  // have a login, so redirecting /sw.js to /login stopped their phones
  // registering for push at all), the logo images emails link to, and
  // robots.txt.
  matcher: ["/((?!_next/static|_next/image|favicon.ico|manifest.json|sw.js|robots.txt|logo/|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)"],
};
