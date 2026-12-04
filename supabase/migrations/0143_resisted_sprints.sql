-- ============================================================
-- 0143_resisted_sprints.sql
-- ============================================================
-- Resisted sprint testing and monitoring (10m unresisted sprints, 10m
-- sled sprints, sled load-velocity assessments).
--
--  * sprint_attempts - one row per timed sprint, from the Sprint
--    Station (coach), the athlete's own app, or a formal sled test.
--    The source of truth for sprint PBs, velocity reduction, the
--    load-velocity profile and the report section. Attempts logged
--    against a programmed exercise also keep that exercise's normal
--    log in step (done sets, time, load), so session completion,
--    history and the existing Power/Speed charts carry on working.
--    baseline_time_s / baseline_date store the unresisted 10m result a
--    resisted attempt's velocity reduction was worked out from.
--  * sprint_prescriptions - the coach-approved sled load (and target
--    zone, attempts, emphasis) per athlete. Never edited in place: each
--    change or progression review adds a row, so the history of
--    prescribed loads is kept for reports.
--  * session_exercises.sprint_kind / library_entries.default_sprint_kind
--    - marks a Power/Speed exercise as one of the three sprint types,
--    so the athlete app shows the sprint logger for it.
--
-- Zones, the empty sled mass and the suggested test loads live in
-- organisations.settings (sprint key) like the other settings.
-- Nothing existing is changed or removed. Safe to re-run.
-- ============================================================

create table if not exists sprint_attempts (
  id                  uuid primary key default gen_random_uuid(),
  athlete_id          uuid not null references athletes(id) on delete cascade,
  date                date not null,
  session_id          uuid references sessions(id) on delete set null,
  session_exercise_id uuid references session_exercises(id) on delete set null,
  kind                text not null check (kind in ('unresisted', 'resisted', 'lv_assessment')),
  context             text not null default 'training' check (context in ('training', 'testing')),
  distance_m          numeric not null default 10 check (distance_m > 0 and distance_m <= 100),
  sled_mass_kg        numeric not null default 0 check (sled_mass_kg >= 0),
  added_kg            numeric not null default 0 check (added_kg >= 0),
  total_kg            numeric generated always as (sled_mass_kg + added_kg) stored,
  time_s              numeric not null check (time_s > 0 and time_s < 60),
  attempt_no          int not null default 1,
  competent           boolean not null default true,
  valid               boolean not null default true,
  verified            boolean not null default false,
  verified_by         uuid references coaches(id) on delete set null,
  verified_at         timestamptz,
  entered_by          text not null default 'coach' check (entered_by in ('coach', 'athlete')),
  coach_comment       text not null default '',
  protocol            text not null default '',
  baseline_time_s     numeric,
  baseline_date       date,
  created_at          timestamptz not null default now(),
  constraint sprint_unresisted_no_sled check (kind <> 'unresisted' or (sled_mass_kg = 0 and added_kg = 0))
);

create index if not exists sprint_attempts_athlete_date_idx on sprint_attempts(athlete_id, date);
create index if not exists sprint_attempts_exercise_idx on sprint_attempts(session_exercise_id);
create index if not exists sprint_attempts_unverified_idx on sprint_attempts(athlete_id) where not verified;

alter table sprint_attempts enable row level security;

drop policy if exists "Coaches manage sprint attempts" on sprint_attempts;
create policy "Coaches manage sprint attempts" on sprint_attempts
  for all using (
    exists (select 1 from athletes a where a.id = sprint_attempts.athlete_id and a.organisation_id = my_organisation_id())
  )
  with check (
    exists (select 1 from athletes a where a.id = sprint_attempts.athlete_id and a.organisation_id = my_organisation_id())
  );

create table if not exists sprint_prescriptions (
  id               uuid primary key default gen_random_uuid(),
  athlete_id       uuid not null references athletes(id) on delete cascade,
  created_at       timestamptz not null default now(),
  created_by       uuid references coaches(id) on delete set null,
  total_kg         numeric not null check (total_kg >= 0),
  empty_sled_kg    numeric not null default 15 check (empty_sled_kg >= 0),
  distance_m       numeric not null default 10 check (distance_m > 0),
  attempts         int not null default 4 check (attempts between 1 and 20),
  target_time_s    numeric check (target_time_s is null or target_time_s > 0),
  zone_min_pct     numeric,
  zone_max_pct     numeric,
  -- what the coach decided at this review: initial | maintain | increase
  -- | reduce | change_emphasis | retest
  decision         text not null default 'initial',
  emphasis         text not null default '',
  notes            text not null default ''
);

create index if not exists sprint_prescriptions_athlete_idx on sprint_prescriptions(athlete_id, created_at);

alter table sprint_prescriptions enable row level security;

drop policy if exists "Coaches manage sprint prescriptions" on sprint_prescriptions;
create policy "Coaches manage sprint prescriptions" on sprint_prescriptions
  for all using (
    exists (select 1 from athletes a where a.id = sprint_prescriptions.athlete_id and a.organisation_id = my_organisation_id())
  )
  with check (
    exists (select 1 from athletes a where a.id = sprint_prescriptions.athlete_id and a.organisation_id = my_organisation_id())
  );

alter table session_exercises add column if not exists sprint_kind text
  check (sprint_kind is null or sprint_kind in ('unresisted', 'resisted', 'lv_assessment'));
alter table library_entries add column if not exists default_sprint_kind text
  check (default_sprint_kind is null or default_sprint_kind in ('unresisted', 'resisted', 'lv_assessment'));

-- Check: expect 2 tables and 2 new columns.
select 'sprint_attempts' as item, to_regclass('public.sprint_attempts') is not null as ok
union all select 'sprint_prescriptions', to_regclass('public.sprint_prescriptions') is not null
union all select 'session_exercises.sprint_kind', exists (select 1 from information_schema.columns where table_name = 'session_exercises' and column_name = 'sprint_kind')
union all select 'library_entries.default_sprint_kind', exists (select 1 from information_schema.columns where table_name = 'library_entries' and column_name = 'default_sprint_kind');
