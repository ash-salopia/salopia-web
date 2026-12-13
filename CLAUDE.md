# VIS BUILD — Project Context for Claude Code

This file is read automatically by Claude Code at the start of every session
in this folder. It exists so you don't have to re-explain the project from
scratch each time.

## What this is

VIS BUILD (formerly Salopia, then AthletiQ) is a commercial coaching platform
for sports coaches and athletes. Ash is the solo developer and owner, and
also a practicing coach who uses the platform himself. Long-term goal: sell
seat-based licenses to other coaches.

## Stack

Next.js 16 (App Router, built with webpack via `next build --webpack`), React 19, TypeScript, Tailwind CSS, Supabase (Postgres + RLS
+ Auth), Vercel, Node v24, npm 11.

## Architecture — two separate surfaces

1. **Coach dashboard** — `/app/(coach)/...` — requires Supabase Auth login,
   RLS-protected via `my_organisation_id()` (defined in
   `0001_organisations_and_coaches.sql`), which derives from `auth.uid()`.
   Every coach-facing table's RLS policy checks against this.

2. **Athlete share-link app** — `/app/a/[token]/...` and
   `/app/api/athlete-link/*` — athletes have NO Supabase Auth account.
   They access their data via a unique `share_token` on the athletes table.
   These routes use `createServiceRoleClient()` (from `lib/supabase-service.ts`),
   which **bypasses RLS entirely**. This means: every athlete-link route
   MUST manually verify the resolved athlete (from
   `getAthleteByShareToken(token)`) owns whatever it's reading/writing.
   Never trust an `athleteId` passed in a request body — always resolve
   it from the token first, then use that resolved ID for all queries.

## Critical gotchas (learned the hard way — don't repeat these)

- **`/api/athlete-link/*` proxy rule**: this whole prefix bypasses the
  login-redirect check in `proxy.ts` (Next 16's name for middleware;
  athletes have no login session).
  API routes under this prefix must NEVER redirect to `/login` — always
  return JSON errors. Any NEW route under this prefix must do its OWN
  security check if it's actually coach-only (see `detect-pb/route.ts` for
  the pattern — it lives under `/api/athlete-link/` for historical reasons
  but is coach-only, so it checks `auth.getUser()` itself).

- **`lib/supabase-service.ts` must stay untouched/minimal.** Do not add a
  custom `global.fetch` override to force cache behaviour — this broke
  every WRITE operation (POST/PATCH/DELETE) in production because
  Node's undici fetch rejects a `cache` option on non-GET requests.
  If you need fresh reads, use `unstable_noStore()` from `next/cache`
  inside the specific data function instead (see
  `getAthleteSessions` in `lib/data/athlete-share-link.ts` for the
  correct pattern).

- **Next.js caching is layered and easy to get wrong.** For any
  athlete-facing page/route that must always show fresh data:
  `export const dynamic = "force-dynamic";` at the top of the
  page/route, AND `unstable_noStore()` inside the actual data-fetching
  function. Client-side fetches also need `{ cache: "no-store" }`
  explicitly — mobile Safari caches aggressively otherwise.

- **`personal-bests.ts` corrupts if opened in TextEdit** (emoji chars
  break encoding). Always edit via VS Code or direct file write, never
  copy/paste through TextEdit.

- **PB detection (`detectPBAsync` in `app/api/athlete-link/log/route.ts`)**
  must NEVER use `sessions!inner(date)` style embedded joins — use two
  separate queries (get exercise → get session) with explicit error
  logging. Silent join failures previously caused PBs to not be
  recorded with zero visible error.

- **Weight/reps inputs in the athlete app save on `onBlur`, not
  `onChange`.** Saving on every keystroke caused false PB detection
  (e.g. typing "50" would fire a save for "5" first, with `done: true`
  already set, registering a fake 5kg PB before the full value landed).

- **`source_session_id`** (added in `0029_source_session_id.sql`) is a
  self-referencing FK into `sessions(id)`, linking a copied session
  back to its original and enabling "update all future occurrences"
  propagation (`propagateFutureOccurrences` in `lib/data/sessions.ts`).
  Only sessions created via `copySessionToDates` or `copySessionsRange`
  have this set — both copy from a real prior `sessions` row, so the FK
  is satisfiable. `loadProgrammeSessionForAthlete` and
  `loadTemplateForAthlete` deliberately leave it unset: their source is
  a `programme_sessions`/`template_defs` row, a different table/id-space
  that can never satisfy that FK (2026-08-10 fix — it previously set
  `source_session_id: programmeSession.id` here, which violated the FK
  constraint on literally every "Load onto athlete" / "Assign
  programme" attempt). Scratch-built sessions never have it either —
  the "update future occurrences" UI only shows when it's present.

## Reliability infrastructure (in place as of this session)

- **Error monitoring (Sentry, dormant by default)**: `@sentry/nextjs`
  installed: `instrumentation-client.ts` (browser), `sentry.server.config.ts`
  + `sentry.edge.config.ts` loaded by `instrumentation.ts`, which also
  exports `onRequestError` for server-render errors. `next.config.js` is
  wrapped with `withSentryConfig` (webpack build - Turbopack is Next 16's
  default, so `build`/`dev` pass `--webpack` explicitly). Everything reads one `NEXT_PUBLIC_SENTRY_DSN` env
  var (DSNs are public, not secret) and is a genuine no-op — confirmed via
  `npm run build` — until it's set. `app/error.tsx` (renamed component
  `ErrorBoundary`, not `GlobalError`) and the new `app/global-error.tsx`
  (root-layout crashes — didn't exist before, Next requires it define its
  own `<html>/<body>`) both call `Sentry.captureException` AND POST to
  `/api/client-error`, which `console.error`s server-side so a crash
  shows up in Vercel's Runtime Logs even with no Sentry DSN configured at
  all — that fallback has no dependency on Sentry being set up.
  `SENTRY_ORG`/`SENTRY_PROJECT`/`SENTRY_AUTH_TOKEN` are build-time-only
  (source-map upload); the build succeeds identically without them.
  **To activate:** create a Sentry project, paste its DSN into
  `NEXT_PUBLIC_SENTRY_DSN` in Vercel env vars, redeploy.
- **`.env.example`** exists now (README referenced it for years; it was
  never actually committed) — every env var this app reads, with a note
  on which are required vs. which features silently no-op without theirs.
- **Husky pre-push hook** runs `tsc --noEmit` automatically before every
  push (installed via `npm install`, hook lives in `.husky/pre-push`).
  If a push is blocked and you're certain it's a false positive, bypass
  with `git push --no-verify`, but treat that as a last resort.
- **Seat licensing groundwork**: `organisations.seat_limit` +
  `organisations.plan` columns, enforced by a DB trigger
  (`check_seat_limit()` in `0030_seat_licensing.sql`). `createAthlete`
  in `lib/data/athletes.ts` translates the trigger's exception into a
  friendly error message.
- **Session RPE**: `sessions.rpe` (1-10) + `rpe_logged_at`, logged by
  the athlete via `/api/athlete-link/rpe` once every set in a session
  is ticked done. Wired into the Training Load Report's "Session RPE"
  section (`ReportModal.tsx`, gated by `options.sessionRpe`): range
  average, a weekly-trend line chart (reuses `MultiTrendLineChart` with
  a fixed 0-10 y-axis via its `yDomain` prop), then the chronological
  per-session list. `lib/report-calc.ts`'s `collectRPE()` builds both
  `rpeEntries` (flat) and `rpeWeekly` (weekly avg) from `allSessions`.
- **Save retry queue** (`lib/save-queue.ts`): athlete app saves that
  fail (bad gym signal) get queued and retried every 30s + immediately
  on reconnect, rather than just failing silently or losing data.
  Network-failure retries never expire on their own (a session can run
  well past a short retry window); a retry that reaches the server but
  is actively rejected moves to a separate `failed` list instead of
  being silently dequeued as if it had succeeded.
- **Web Push notifications** (`lib/push/`, `0061_push_subscriptions.sql`):
  VAPID-based, no third-party push service. `PushNotificationToggle.tsx`
  is the shared subscribe/unsubscribe UI for both surfaces (coach
  Settings page, athlete `/a/[token]/settings`) — once subscribed, it
  also shows per-notification-type checkboxes (`notify_pb` on
  `coaches`; `notify_missed_session`/`notify_rpe_reminder`/
  `notify_morning_reminder` on `athletes`, `0062`/`0063`), so turning
  off one alert doesn't require unsubscribing from push entirely. Coach
  prefs save via a direct Supabase client update (RLS already lets a
  coach update their own row); athlete prefs go through
  `/api/athlete-link/notification-settings` since athletes have no
  auth session. There's no "subscribe by default" on the web platform
  — a permission prompt always needs an explicit user tap, and
  triggering it unprompted on page load risks browsers auto-denying it
  as spam — so `AthleteLinkShell.tsx` shows a one-time dismissible
  banner on an athlete's first visit instead (tracked per-athlete in
  localStorage), rather than burying the toggle in Settings.
  Coaches get a push the moment an athlete hits a PB (`notifyCoachesOfPB`,
  wired into `detectPB` in `api/athlete-link/log/route.ts`, already
  filters by `notify_pb`). Athletes get two kinds of reminder: a
  morning "you have a session today" push at whatever time they picked
  via the native `<input type="time">` in `PushNotificationToggle.tsx`
  (`api/cron/morning-reminder`, runs every 15 min so each athlete's
  chosen time actually lands in its own window — needs a Vercel plan
  whose cron supports sub-daily schedules, Hobby is daily-only), and
  the original evening "haven't started / haven't rated" reminder
  (`api/cron/notifications`, once daily) if today's session is still
  outstanding by then. Neither cron is timezone-aware yet (no
  per-athlete/org timezone field exists) - times are compared against
  server/UTC "today", treated as ~= the coach's local time (`dub1`
  region implies UK/Ireland). Requires `NEXT_PUBLIC_VAPID_PUBLIC_KEY` /
  `VAPID_PRIVATE_KEY` / `VAPID_SUBJECT` / `CRON_SECRET` set in
  Vercel's env vars (generate VAPID keys via `npx web-push
  generate-vapid-keys`) — silently no-ops without them, never breaks
  the write that would have triggered a notification. iOS Safari only
  delivers push to a site added to the home screen, hence
  `public/manifest.json` + `apple-mobile-web-app` metadata in
  `app/layout.tsx`.

## Workflow preferences

- **Diagnose before building.** Don't propose fixes or make assumptions
  before understanding the actual root cause — read the relevant code
  first.
- **Tests (Dec 2026):** `npm test` = fast logic tests in `tests/unit/`
  (billing/plans, beta-end rules, testing norms + ratings, 1RM, check-in,
  athlete help search) - also run by the pre-push hook. `npm run
  test:smoke -- http://localhost:3100` = the main flows in Chrome against a
  running build, on the demo account (creates one "ZZ Smoke Test" session
  and deletes it). `npm run security:check` = cross-organisation access
  check (two throwaway orgs). `npm run security:athletes -- http://localhost:3100`
  = one athlete's share link tries to read/change another athlete's data
  through every /api/athlete-link/ route. Run smoke + both security checks
  after database or auth changes. `npx tsx scripts/tests/parse-eval.ts [voice|notes]`
  = the Build · Voice / Build · Notes parser against 24 coach-shorthand
  inputs (calls the AI - a few pence a run); run after changing
  `lib/ai/session-parse-rules.ts` or the parse prompts.
- **Run `npm run build` locally before considering a task done.** This
  is the whole point of using Claude Code over the previous manual
  zip-based workflow — catch type errors and build failures before
  they reach Vercel.
- **Commit after each logical fix**, not batched into one giant commit.
- **Deploy command**: `git add -A && git commit -m "..." && git push origin main`
  — pushing to `main` auto-deploys to production via Vercel. (A `dev`
  branch + staging Supabase project may exist by the time you read
  this — check `git branch -a` and ask Ash if unsure which branch to
  work on for a given task, since production data safety matters a lot
  here — this app has real coaches and athletes using it.)
- **SQL migrations**: numbered sequentially in `supabase/migrations/`,
  run manually via the Supabase SQL editor (not an automated migration
  tool). Check the highest existing number before creating a new one.
- Ash is not a professional developer — explain technical tradeoffs in
  plain language when they matter for a decision he needs to make, but
  don't over-explain implementation details he doesn't need.

## Product context

- Testing system (youth physical testing, dual elite/general-population
  norms) is the platform's genuine competitive differentiator — treat
  changes to `lib/data/testing.ts`, `TestReportModal.tsx`, and the norms
  logic with extra care, and reference `salopia_report_engine.py` /
  `Salopia_Report_Engine_README.md` (original Python prototype) if
  norms or commentary logic need clarifying — they contain important
  documented reasoning (e.g. why gen-pop sprint norms can't use the
  standard step-down extrapolation method).
- Outstanding roadmap items: structured clinical notes field on athlete
  model, testing admin UI commentary fields for custom (non-seeded)
  metrics, wiring session RPE into Training Load Report, "recent
  testing results" card on athlete profile to bridge testing and PB
  systems (kept deliberately separate as data sources, per product
  decision — don't merge them without discussing first). Athlete
  comparisons (side-by-side, likely on the Reporting tab) — explicitly
  deferred by Ash on 2026-08-14 while building the Reporting tab/Squad
  Report, logged here rather than built then.
  Standard Library admin editor (requested by Ash 2026-12-05): a page
  under /admin to add, edit and remove starter-library exercises and
  watch/swap their stock videos, instead of editing
  `lib/standard-library.ts` by hand - would move the list into a
  database table, keeping the same "only add what's missing" copy rules.
- **Security: Next.js upgraded 14.2.35 → 16.4.6** (2026-11-22, with
  React 19.3.1, @sentry/nextjs 10.78, @supabase/ssr 0.12) - clears the
  critical/high `next` + `postcss` advisories found 2026-08-17. Request
  APIs (`cookies()`, `params`) are async; `middleware.ts` became
  `proxy.ts`; builds stay on webpack. Remaining `npm audit` items: build-
  time-only Sentry plugin deps (moderate) and `xlsx` (below). `xlsx` (also flagged, high
  — Prototype Pollution + ReDoS) has **no available npm fix at all**:
  SheetJS stopped publishing security patches to the public npm
  package and moved them to their own CDN instead. Used client-side in
  `components/NotesSessionModal.tsx` to parse a coach-uploaded
  `.xlsx`/`.xls` file for session-notes import — real but bounded
  exposure (a coach's own file in their own browser tab, not
  server-side parsing of internet-facing input). Options if this needs
  closing: switch to SheetJS's CDN-hosted build, swap to a different
  xlsx-parsing library, or accept the risk given the bounded exposure.
