-- ============================================================
-- 0152_gym_screen_displays.sql
-- ============================================================
-- Gym Screen, more than one TV (Ash, 9 Dec 2026).
--
-- 1. gym_screen_displays - one row per TV. Each has its own private
--    link (token) and a mode:
--      auto   - its slides, switching to the Live Group view while a
--               session is running (the one-TV setup)
--      slides - its slides only (e.g. leaderboards all day)
--      coach  - the session progress board only (for the coaches)
--    `config` holds that TV's slides: which sections, which community
--    group, and its leaderboard boards per squad.
--    gym_screens (0149) stays as the organisation's shared screen
--    settings: seconds per slide, PB days, first names, and the Live
--    Group session state.
--    Every existing screen becomes the first TV, with the SAME token, so
--    a TV already showing the old link keeps working.
--
-- 2. sessions.last_logged_at - set whenever a set is logged or changed
--    (any change to session_exercises.log, from the athlete app or Live
--    Group). The screen counts a session as running until 15 minutes
--    after the last set logged.
--
-- Safe to re-run.
-- ============================================================

create table if not exists gym_screen_displays (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references organisations(id) on delete cascade,
  name text not null default 'Gym TV',
  token text not null unique default (replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '')),
  mode text not null default 'auto' check (mode in ('auto', 'slides', 'coach')),
  config jsonb not null default '{}'::jsonb,
  sort_order integer not null default 0,
  created_at timestamptz not null default now()
);

create index if not exists gym_screen_displays_org_idx on gym_screen_displays(organisation_id);

alter table gym_screen_displays enable row level security;

drop policy if exists "Coaches manage their gym screen displays" on gym_screen_displays;
create policy "Coaches manage their gym screen displays" on gym_screen_displays
  for all using (organisation_id = my_organisation_id())
  with check (organisation_id = my_organisation_id());

-- The existing screen link becomes TV 1, keeping its token and slides.
insert into gym_screen_displays (organisation_id, name, token, mode, config)
select s.organisation_id, 'Gym TV', s.token, 'auto', s.settings
from gym_screens s
where not exists (select 1 from gym_screen_displays d where d.organisation_id = s.organisation_id);

-- ── Live Group activity ─────────────────────────────────────────────────
alter table sessions add column if not exists last_logged_at timestamptz;
create index if not exists sessions_date_last_logged_idx on sessions(date, last_logged_at);

create or replace function trg_session_log_activity()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.log is distinct from old.log then
    update sessions set last_logged_at = now() where id = new.session_id;
  end if;
  return new;
end;
$$;

revoke all on function trg_session_log_activity() from public, anon, authenticated;

drop trigger if exists session_log_activity on session_exercises;
create trigger session_log_activity
  after update of log on session_exercises
  for each row
  execute function trg_session_log_activity();
