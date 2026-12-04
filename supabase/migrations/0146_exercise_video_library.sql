-- ============================================================
-- 0146_exercise_video_library.sql
-- ============================================================
-- A shared exercise library with demo videos from an outside provider
-- (MuscleWiki), for NEW organisations only, plus coaches' own uploaded
-- exercise videos.
--
--  * organisations.exercise_video_provider - 'musclewiki' turns the
--    shared library on for that organisation. New organisations get it
--    when they sign up (lib/auth/ensure-coach-provisioned.ts). Existing
--    organisations are NOT changed - it stays null for them. To switch
--    one on later:
--      update organisations set exercise_video_provider = 'musclewiki' where id = '...';
--  * exercise_catalogue - exercise names, muscles, equipment and steps
--    copied from the provider so coaches can browse and search without
--    using API calls. MuscleWiki's terms allow text to be kept for up
--    to 30 days, so the daily job refreshes rows and deletes any not
--    refreshed for 30 days. No video addresses are stored.
--  * library_entries.catalogue_ref - which provider exercise a library
--    entry came from (e.g. 'musclewiki:123'), kept when the coach swaps
--    in their own video so they can switch back. The video itself is
--    referenced the same way in video_url ('musclewiki:123'), so every
--    existing copy path (sessions, programmes, templates) carries it.
--  * exercise_provider_settings / _usage / _alerts - the monthly API
--    allowance, calls used per organisation, and which 70/85/95%
--    warnings have been sent. Server-only (no policies).
--  * replace_programmed_video() - when a coach swaps in their own
--    video, optionally update sessions from today onwards too.
--  * storage bucket 'exercise-videos' - coaches' uploaded videos.
-- Safe to re-run.
-- ============================================================

alter table organisations add column if not exists exercise_video_provider text
  check (exercise_video_provider is null or exercise_video_provider in ('musclewiki'));

alter table library_entries add column if not exists catalogue_ref text;

create table if not exists exercise_catalogue (
  provider text not null,
  provider_id text not null,
  name text not null,
  category text,
  primary_muscles text[] not null default '{}',
  secondary_muscles text[] not null default '{}',
  difficulty text,
  force text,
  mechanic text,
  steps text[] not null default '{}',
  video_count int,
  listed_at timestamptz not null default now(),   -- last seen in the provider's list
  detail_synced_at timestamptz,                    -- last full refresh (steps, muscles)
  primary key (provider, provider_id)
);
create index if not exists exercise_catalogue_name_idx on exercise_catalogue (provider, lower(name));

alter table exercise_catalogue enable row level security;
drop policy if exists "Coaches read their provider's catalogue" on exercise_catalogue;
create policy "Coaches read their provider's catalogue" on exercise_catalogue
  for select to authenticated
  using (exists (
    select 1 from organisations o
     where o.id = my_organisation_id() and o.exercise_video_provider = exercise_catalogue.provider
  ));

create table if not exists exercise_provider_settings (
  provider text primary key,
  monthly_quota int not null default 30000,   -- the plan's API calls per month
  reset_day int not null default 1 check (reset_day between 1 and 28), -- day the provider's allowance resets
  alert_email text,
  last_list_sync_at timestamptz,
  updated_at timestamptz not null default now()
);
insert into exercise_provider_settings (provider) values ('musclewiki') on conflict (provider) do nothing;

-- organisation_id is the all-zero id for platform calls (catalogue sync).
create table if not exists exercise_provider_usage (
  provider text not null,
  period_start date not null,
  organisation_id uuid not null,
  calls int not null default 0,
  plays int not null default 0,
  updated_at timestamptz not null default now(),
  primary key (provider, period_start, organisation_id)
);

create table if not exists exercise_provider_alerts (
  provider text not null,
  period_start date not null,
  threshold int not null,
  sent_at timestamptz not null default now(),
  primary key (provider, period_start, threshold)
);

alter table exercise_provider_settings enable row level security;
alter table exercise_provider_usage enable row level security;
alter table exercise_provider_alerts enable row level security;

-- Start of the current allowance period for a provider.
create or replace function exercise_provider_period_start(p_provider text) returns date
language sql stable as $$
  select case
           when extract(day from current_date)::int >= s.reset_day
             then (date_trunc('month', current_date) + (s.reset_day - 1) * interval '1 day')::date
           else (date_trunc('month', current_date) - interval '1 month' + (s.reset_day - 1) * interval '1 day')::date
         end
    from exercise_provider_settings s where s.provider = p_provider
$$;

-- Adds calls/plays and returns the period's total against the allowance.
create or replace function bump_exercise_provider_usage(p_provider text, p_org uuid, p_calls int, p_plays int)
returns table (period_start date, used bigint, quota int)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare
  v_start date := coalesce(exercise_provider_period_start(p_provider), date_trunc('month', current_date)::date);
begin
  if p_calls > 0 or p_plays > 0 then
    insert into exercise_provider_usage (provider, period_start, organisation_id, calls, plays)
    values (p_provider, v_start, coalesce(p_org, '00000000-0000-0000-0000-000000000000'), greatest(p_calls, 0), greatest(p_plays, 0))
    on conflict (provider, period_start, organisation_id) do update
      set calls = exercise_provider_usage.calls + excluded.calls,
          plays = exercise_provider_usage.plays + excluded.plays,
          updated_at = now();
  end if;
  return query
    select v_start,
           coalesce((select sum(u.calls) from exercise_provider_usage u where u.provider = p_provider and u.period_start = v_start), 0)::bigint,
           coalesce((select s.monthly_quota from exercise_provider_settings s where s.provider = p_provider), 0);
end $$;
revoke all on function bump_exercise_provider_usage(text, uuid, int, int) from public, anon, authenticated;
grant execute on function bump_exercise_provider_usage(text, uuid, int, int) to service_role;

-- Swap a coach's own video into sessions from today onwards: exercises
-- with this name that still show the old video (or none). Runs as the
-- coach, so RLS keeps it to their own organisation's athletes.
create or replace function replace_programmed_video(p_name text, p_old_url text, p_new_url text)
returns int
language plpgsql security invoker set search_path = public as $$
declare
  v_count int;
begin
  update session_exercises se
     set video_url = p_new_url
    from sessions s
    join athletes a on a.id = s.athlete_id
   where se.session_id = s.id
     and a.organisation_id = my_organisation_id()
     and s.date >= current_date
     and lower(trim(se.name)) = lower(trim(p_name))
     and (coalesce(se.video_url, '') = '' or se.video_url = coalesce(p_old_url, ''))
     and se.video_url is distinct from p_new_url;
  get diagnostics v_count = row_count;
  return v_count;
end $$;
grant execute on function replace_programmed_video(text, text, text) to authenticated;

-- Coaches' own exercise videos. Public, like logos and avatars, so
-- athletes' players can load them without a signed link; paths start
-- with the organisation id and uploads go through a signed upload URL
-- from /api/exercise-videos/upload-url (which checks the coach).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('exercise-videos', 'exercise-videos', true, 104857600,
        array['video/mp4', 'video/quicktime', 'video/webm', 'video/x-m4v'])
on conflict (id) do nothing;

-- Check: expect 7 rows, all true.
select 'organisations.exercise_video_provider' as item, exists (select 1 from information_schema.columns where table_name = 'organisations' and column_name = 'exercise_video_provider') as ok
union all select 'library_entries.catalogue_ref', exists (select 1 from information_schema.columns where table_name = 'library_entries' and column_name = 'catalogue_ref')
union all select 'exercise_catalogue', exists (select 1 from information_schema.tables where table_name = 'exercise_catalogue')
union all select 'exercise_provider_usage', exists (select 1 from information_schema.tables where table_name = 'exercise_provider_usage')
union all select 'bump_exercise_provider_usage()', exists (select 1 from pg_proc where proname = 'bump_exercise_provider_usage')
union all select 'replace_programmed_video()', exists (select 1 from pg_proc where proname = 'replace_programmed_video')
union all select 'bucket exercise-videos', exists (select 1 from storage.buckets where id = 'exercise-videos');
