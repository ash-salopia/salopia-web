# Staging: a test copy of VIS BUILD

A second copy of the app and database, with the same structure as live but
no real athletes, so changes can be tried before they reach real coaches.

```
  branch "staging"  ->  Vercel preview  ->  staging Supabase (demo data only)
  branch "main"     ->  Vercel production ->  live Supabase (real clubs)
```

## One-off setup

### 1. Create the staging database (Ash, ~5 min)
Supabase -> New project:
- Name `visbuild-staging`, region **West EU (Ireland)**, Free plan is fine.
- Save the database password it shows you.

### 2. Fill in `.env.staging.local` (Ash, ~5 min)
Copy `.env.staging.example` to `.env.staging.local` in the project folder and
fill it in (instructions are in the file). It's git-ignored - never commit it.

### 3. Copy the structure across (Claude)
```
bash scripts/staging/clone-schema.sh           # dry run - shows what it would do
bash scripts/staging/clone-schema.sh --apply   # loads it into staging
```
Copies tables, functions, access rules, file buckets and realtime from live.
**No data is copied.** It stops if both URLs point at the same database, or if
staging already has tables.

### 4. Seed the demo account (Claude)
```
ENV_FILE=.env.staging.local node scripts/seed-demo-org.js
ENV_FILE=.env.staging.local node scripts/seed-demo-log-past.js
```

### 5. Point Vercel previews at staging (Ash, ~10 min)
Vercel -> Project -> Settings -> Environment Variables. For each of these,
make sure the **Production** value is the live one and add a **Preview** value
with the staging one:
- `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`
- `DEMO_COACH_EMAIL`, `DEMO_COACH_PASSWORD` (the staging demo coach)

**Important:** if these are currently set for "All environments", every
preview deployment today talks to the LIVE database. Splitting them is what
makes previews safe.

Leave Stripe on test keys for Preview, and leave `RESEND_API_KEY` unset for
Preview so staging never emails anyone. Crons only run on Production.

In the staging Supabase project: Authentication -> URL Configuration -> add
the preview URL (`https://*-ash-salopia.vercel.app/**`) to Redirect URLs so
magic-link log-ins work there.

## Day to day
1. Claude pushes changes to the `staging` branch; Vercel builds a preview.
2. Run the checks against it:
   ```
   ENV_FILE=.env.staging.local npm run test:smoke -- https://<preview-url>
   ENV_FILE=.env.staging.local npm run security:check
   ```
3. Try it yourself on the preview link (log in via `/demo`).
4. Happy -> merge into `main` -> live.

**Migrations:** run each new migration on **staging first**, check, then live.
