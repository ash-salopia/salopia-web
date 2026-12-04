-- ============================================================
-- 0147_exercise_video_usage_detail.sql
-- ============================================================
-- Follow-up to 0146 (shared exercise library, MuscleWiki), after
-- reviewing API usage:
--  * exercise_provider_usage.kind - calls are split by type so the
--    admin page can show where the allowance goes: 'catalogue' (the
--    names/equipment/muscle lists), 'detail' (one exercise's steps and
--    video links, fetched the first time it's played), 'search',
--    'auth' (media tokens), 'image' and 'video' (streaming).
--  * exercise_catalogue.videos / videos_fetched_at - an exercise's video
--    links and steps are fetched only when someone first presses play,
--    then shared by every organisation for up to 25 days (MuscleWiki
--    allows exercise text and metadata to be kept for 30). No video
--    itself is ever stored.
--  * exercise_video_plays - one row per press of play: device type,
--    playback mode and how many streaming calls it used, so the real
--    cost per play on iPhone, Android, Safari and Chrome can be measured.
--  * exercise_provider_settings.playback_mode - 'stream' (normal
--    streaming, the default) or 'single_fetch' (the browser fetches the
--    clip once into memory for the time the player is open - only to be
--    switched on if MuscleWiki confirms it's within their terms).
--  * exercise_provider_settings.video_reserve - calls kept back from
--    videos so the monthly catalogue refresh always has room.
--  * The allowance default becomes 1,000 (MuscleWiki's Testing plan)
--    unless it has already been changed from 0146's 30,000.
-- Safe to re-run.
-- ============================================================

alter table exercise_provider_usage add column if not exists kind text not null default 'other';
alter table exercise_provider_usage drop constraint if exists exercise_provider_usage_pkey;
alter table exercise_provider_usage add constraint exercise_provider_usage_pkey
  primary key (provider, period_start, organisation_id, kind);

alter table exercise_catalogue add column if not exists videos jsonb;
alter table exercise_catalogue add column if not exists videos_fetched_at timestamptz;

alter table exercise_provider_settings add column if not exists playback_mode text not null default 'stream'
  check (playback_mode in ('stream', 'single_fetch'));
alter table exercise_provider_settings add column if not exists video_reserve int not null default 150
  check (video_reserve >= 0);
update exercise_provider_settings set monthly_quota = 1000 where provider = 'musclewiki' and monthly_quota = 30000;

create table if not exists exercise_video_plays (
  id uuid primary key,
  provider text not null,
  organisation_id uuid not null,
  exercise_id text not null,
  platform text not null,
  mode text not null,
  stream_calls int not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists exercise_video_plays_created_idx on exercise_video_plays (provider, created_at);
alter table exercise_video_plays enable row level security;

drop function if exists bump_exercise_provider_usage(text, uuid, int, int);
create or replace function bump_exercise_provider_usage(p_provider text, p_org uuid, p_calls int, p_plays int, p_kind text default 'other')
returns table (period_start date, used bigint, quota int, reserve int)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare
  v_start date := coalesce(exercise_provider_period_start(p_provider), date_trunc('month', current_date)::date);
begin
  if p_calls > 0 or p_plays > 0 then
    insert into exercise_provider_usage (provider, period_start, organisation_id, kind, calls, plays)
    values (p_provider, v_start, coalesce(p_org, '00000000-0000-0000-0000-000000000000'), coalesce(p_kind, 'other'), greatest(p_calls, 0), greatest(p_plays, 0))
    on conflict (provider, period_start, organisation_id, kind) do update
      set calls = exercise_provider_usage.calls + excluded.calls,
          plays = exercise_provider_usage.plays + excluded.plays,
          updated_at = now();
  end if;
  return query
    select v_start,
           coalesce((select sum(u.calls) from exercise_provider_usage u where u.provider = p_provider and u.period_start = v_start), 0)::bigint,
           coalesce((select s.monthly_quota from exercise_provider_settings s where s.provider = p_provider), 0),
           coalesce((select s.video_reserve from exercise_provider_settings s where s.provider = p_provider), 0);
end $$;
revoke all on function bump_exercise_provider_usage(text, uuid, int, int, text) from public, anon, authenticated;
grant execute on function bump_exercise_provider_usage(text, uuid, int, int, text) to service_role;

create or replace function bump_exercise_video_play(p_id uuid, p_calls int)
returns void
language sql security definer set search_path = public as $$
  update exercise_video_plays set stream_calls = stream_calls + greatest(p_calls, 0) where id = p_id;
$$;
revoke all on function bump_exercise_video_play(uuid, int) from public, anon, authenticated;
grant execute on function bump_exercise_video_play(uuid, int) to service_role;

-- Check: expect 6 rows, all true.
select 'exercise_provider_usage.kind' as item, exists (select 1 from information_schema.columns where table_name = 'exercise_provider_usage' and column_name = 'kind') as ok
union all select 'exercise_catalogue.videos', exists (select 1 from information_schema.columns where table_name = 'exercise_catalogue' and column_name = 'videos')
union all select 'exercise_provider_settings.playback_mode', exists (select 1 from information_schema.columns where table_name = 'exercise_provider_settings' and column_name = 'playback_mode')
union all select 'exercise_video_plays', exists (select 1 from information_schema.tables where table_name = 'exercise_video_plays')
union all select 'bump_exercise_provider_usage(kind)', exists (select 1 from pg_proc where proname = 'bump_exercise_provider_usage' and pronargs = 5)
union all select 'bump_exercise_video_play()', exists (select 1 from pg_proc where proname = 'bump_exercise_video_play');
