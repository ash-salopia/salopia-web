-- ============================================================
-- 0149_gym_screen.sql
-- ============================================================
-- Gym Screen: a TV display that rotates community content
-- (leaderboards, PBs, the current challenge, competitions,
-- announcements) plus the coach's own notices and countdowns.
--
-- gym_screens       - one row per organisation: the private screen
--                     link token and the screen's settings.
-- gym_screen_slides - the coach's own slides: notices (fuelling
--                     reminders, workshops...) and countdowns to an
--                     event (cup final, Olympics...).
--
-- The TV opens /screen/<token> with no login; the token is checked
-- server-side (app/api/screen/[token]) with the service role, so
-- there is no anonymous policy here. Coaches manage both tables
-- through RLS. Safe to re-run.
-- ============================================================

create table if not exists gym_screens (
  organisation_id uuid primary key references organisations(id) on delete cascade,
  -- 64 hex characters; resetting the link replaces it.
  token text not null unique default (replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '')),
  settings jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

create table if not exists gym_screen_slides (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references organisations(id) on delete cascade,
  kind text not null check (kind in ('notice', 'countdown')),
  title text not null default '',
  body text not null default '',
  icon text,                 -- line icon name for notices
  event_at timestamptz,      -- countdown target
  show_from date,            -- notice shows from this day (null = now)
  show_until date,           -- ...until this day (null = no end)
  active boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now()
);

create index if not exists gym_screen_slides_org_idx on gym_screen_slides(organisation_id);

alter table gym_screens enable row level security;
alter table gym_screen_slides enable row level security;

drop policy if exists "Coaches manage their gym screen" on gym_screens;
create policy "Coaches manage their gym screen" on gym_screens
  for all using (organisation_id = my_organisation_id())
  with check (organisation_id = my_organisation_id());

drop policy if exists "Coaches manage their gym screen slides" on gym_screen_slides;
create policy "Coaches manage their gym screen slides" on gym_screen_slides
  for all using (organisation_id = my_organisation_id())
  with check (organisation_id = my_organisation_id());
