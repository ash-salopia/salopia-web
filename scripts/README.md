# Demo / seed scripts

All read `.env.local` for `NEXT_PUBLIC_SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY`
(and `DEMO_COACH_EMAIL` / `DEMO_COACH_PASSWORD` for the base org). They target
the **"VIS BUILD Demo"** org only — a coach signs into it via `/demo`.

## Run order for a full demo

```bash
node scripts/seed-demo-org.js            # wipes + rebuilds the demo org:
                                         #   org + owner coach, library, 7 athletes,
                                         #   strength sessions + PBs, testing setup
                                         #   (cloned from the real org), 1 template,
                                         #   1 programme, 1 pinned announcement
node scripts/seed-demo-feature-data.js   # additive: check-ins, direct messages,
                                         #   VBT velocity profiles, testing histories
                                         #   + a group test session, recent sessions
                                         #   for "progress vs last time"
node scripts/seed-demo-extras.js         # additive: 2nd coach, groups + group chat,
                                         #   competitions, PB reactions/comments,
                                         #   challenges, weekly reflections, recovery
                                         #   sessions, cardio/hybrid + aerobic profiles,
                                         #   sport sessions, documents, Coach Forum
node scripts/seed-mas-hr-zones-demo.js   # "Marcus Vale (MAS)" — aerobic profile +
                                         #   weekly zoned cardio/hybrid block: 6 weeks
                                         #   logged, planned through END_DATE
node scripts/seed-training-load-rtp-demo.js  # "Rico Alvarez (RTP)" — 13 weeks of
                                             #   load/RTP data (ACWR spike, monotony,
                                             #   pain check-ins, return-to-play status),
                                             #   then planned sessions through END_DATE
node scripts/seed-rir-demo.js            # "Priya Anand (RIR)" — fixed 1RMs + a
                                         #   6-week Target RIR block (8 reps then
                                         #   5 reps, each 3→2→1 RIR); week 4 is
                                         #   today, unlogged, so the suggested-kg
                                         #   placeholder shows live
```

## `seed-demo-leaderboard-tests.js`

Two test days each for the six programme showcase athletes (Tom, Daniel,
Oliver, Chloe, Hannah, Mia), scaled from a same-sex squad athlete's latest
test, so the Community leaderboards have several names per age band.
Replaces only the test days it made. Safe to re-run.

```bash
node scripts/seed-demo-leaderboard-tests.js
```

## `seed-demo-report-presets.mjs`

Saved report presets on the demo account so a demo is "athlete -> Reports
-> pick preset -> Generate": **Strength** (Jake Morrison), **VBT** (Marcus
Webb), **Speed & power** (any sprint athlete, e.g. Ava Thompson), **Cardio
& hybrid** (Marcus Vale), **Return to play** (Rico Alvarez) and **Full
report** (Noah Patel / Jake Morrison). Upserts by name - the coach's own
presets are never touched. Safe to re-run.

```bash
node --import tsx scripts/seed-demo-report-presets.mjs
```

## `seed-demo-vbt.js`

Keeps "Marcus Webb (VBT)" showing bar-speed data: from 1 Sep 2026 on it
turns velocity tracking on for his squat, bench and overhead press and
writes a bar speed for every logged set (carrying on from his August
numbers along his load-velocity profile). The top-up scripts add plain
strength sessions with tracking off, so run this after
`seed-demo-fill-gaps.js` / `seed-demo-log-past.js`. Safe to re-run.

```bash
node scripts/seed-demo-vbt.js
```

## `seed-demo-fill-gaps.js`

Non-destructive top-up, NOT part of the full-rebuild chain above — only
ever INSERTS new sessions on dates that don't already exist (the tail after
each athlete's last session, plus any gap longer than 7 days), for the 7 base
athletes + Marcus Webb (VBT) + Ryan Foster (continues each athlete's actual
last logged weight per exercise). Run this any time the demo's calendar has
gone stale (nothing scheduled past whenever it was last seeded) to restore
continuous no-gaps coverage through `END_DATE` (currently 2027-01-31 — bump
this constant in the file as time passes). Safe to re-run.

Marcus Vale (MAS) and Rico Alvarez (RTP) aren't covered by this script —
their own dedicated scripts above already regenerate relative to "today"
when re-run, so just re-run those directly to freshen them instead. Each
of those (and `seed-rir-demo.js`) has its own `END_DATE` constant too —
bump all four together.

```bash
node scripts/seed-demo-fill-gaps.js
DRY_RUN=1 node scripts/seed-demo-fill-gaps.js   # preview only, no writes
```

`seed-demo-org.js` is destructive (rebuilds the org). The rest are additive and
idempotent — safe to re-run individually; each deletes the rows it owns first.

## Requires migrations applied

`seed-demo-extras.js` uses tables from `0010`, `0011`, `0024`, `0025`, `0026`,
`0074`, `0085` (guarded — skips a section whose table is missing).
`seed-training-load-rtp-demo.js` and the RTP parts of `seed-demo-extras.js`
need `0088` + `0089`. `seed-mas-hr-zones-demo.js` needs `0086`.
`seed-rir-demo.js` needs `0112`.

## Not covered by any script

Power/Speed sprint/jump sessions, the Session Library grant flow, guided
multi-block recovery routines. Add these by hand in the demo org if needed.

## `seed-demo-log-past.js` - run before any demo

Sessions scheduled ahead stay unlogged as their dates pass, so after a few
weeks the dashboard and reports show the whole demo squad as having missed
a month. This logs every past, still-unlogged session after each athlete's
last logged one (strength: continuing their own weights, with RPE and the
odd PB; cardio / hybrid / power & speed: repeating what they logged last
time), leaving about 1 in 12 as missed so compliance looks real. Covers the
7 base athletes + Marcus Webb (VBT); re-run the MAS / RTP / RIR scripts for
those three. Deterministic and only fills empty sessions - safe to re-run.

```bash
DRY_RUN=1 node scripts/seed-demo-log-past.js   # preview
node scripts/seed-demo-log-past.js
```

Note: the MAS / RTP / RIR scripts delete their athlete before rebuilding,
so a network drop mid-run leaves that athlete missing - just run it again.

## `seed-programming-showcase.js`

Six athletes named after a programming method - Tom Reid (5/3/1), Chloe
Evans (Block), Daniel Hughes (DUP), Hannah Brooks (5x5), Mia Collins
(Hypertrophy), Oliver Grant (Youth) - with fixed 1RMs, plus six
"Showcase - ..." templates to build their programmes from in the builder.
Re-running deletes and recreates those athletes (their sessions go too)
and templates; programmes are left alone.

## `set-demo-programme-status.js`

Standalone — sets one athlete's marker session date so the dashboard
"Programme status" panel shows a chosen state. Takes an offset in days.

## `seed-demo-weekly-bulk.js`

Additive, safe to re-run. Fills out the 7 base athletes + Marcus Webb (VBT)
with a weekly mix beyond the twice-weekly strength: power/speed (10m sprint,
broad jump, box jump), zone-2 runs and hybrid SkiErg/Row intervals for the
last 12 weeks (~88% logged, with progressions) and 4 weeks planned, plus
check-ins on training days. Skips any week that already has that session
and any day that already has a session. Deterministic numbers per athlete.

```bash
node scripts/seed-demo-weekly-bulk.js
DRY_RUN=1 node scripts/seed-demo-weekly-bulk.js
```

## Demo 2 (website screenshots)

`npx tsx scripts/seed-demo2-org.ts` builds/refreshes "VIS BUILD Demo 2": six
athletes, each giving one clean example of a dashboard panel (programme
expired, session comment, athlete message, two below 70%, poor check-in,
test due, report due, three PBs). "This week" is built from the day it runs,
so run it just before screenshots (best Wed-Sun). Only touches its own org.
Sign in at `/demo2` (needs `DEMO2_COACH_EMAIL` / `DEMO2_COACH_PASSWORD`,
which the first run adds to `.env.local` - copy both into Vercel for the
live site).

## Gym Screen demo content

`node scripts/seed-demo-gym-screen.js` (needs migration 0149) gives both demo
accounts a Gym Screen link, four notices, a County Cup Final and an LA 2028
Olympics countdown, three upcoming competitions and a fresh "Wall balls"
challenge. Re-run before a demo so the competitions and challenge stay current.

## Daily demo refresh (automatic)

Every morning the cron runs `lib/demo/daily-refresh.ts` on the /demo account:
logs yesterday's sessions (same rules as seed-demo-log-past.js), keeps 8 weeks
of sessions booked ahead per athlete (repeating their latest 4-week block), and
keeps chat, messages, announcements, reflections, challenge results,
competitions, PB comments/reactions, check-ins and the Gym Screen countdown
within the last week. Run it by hand with:

    NODE_OPTIONS="--conditions=react-server" npx tsx scripts/refresh-demo.ts

Demo 2 (screenshots) is not touched - re-run seed-demo2-org.ts for that.
