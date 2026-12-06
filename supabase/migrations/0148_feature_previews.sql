-- ============================================================
-- 0148_feature_previews.sql
-- ============================================================
-- organisations.feature_previews - features switched on for one
-- organisation ahead of release, as a preview. First use: the VIS BUILD
-- Demo account gets load monitoring / return to play ('load_monitoring'),
-- which is otherwise forced off for every organisation while the
-- health-data hosting question is settled (lib/data/settings.ts). The
-- demo's athletes are fictional, so no real health data is involved.
--
-- Server-only: an owner can edit their own organisation row, so this
-- column is guarded the same way as the billing columns (0113) - a
-- browser request can't set or change it. Set it from the SQL editor or
-- with the service role.
-- Safe to re-run.
-- ============================================================

alter table organisations add column if not exists feature_previews text[] not null default '{}';

create or replace function guard_org_feature_previews()
returns trigger
language plpgsql
set search_path = public, auth, extensions
as $$
begin
  if is_browser_request() and (
       (tg_op = 'INSERT' and coalesce(array_length(new.feature_previews, 1), 0) > 0)
    or (tg_op = 'UPDATE' and new.feature_previews is distinct from old.feature_previews)
  ) then
    raise exception 'FEATURE_PREVIEWS_READ_ONLY: feature previews can only be changed by VIS BUILD';
  end if;
  return new;
end;
$$;

revoke execute on function guard_org_feature_previews() from public, anon, authenticated;

drop trigger if exists guard_org_feature_previews on organisations;
create trigger guard_org_feature_previews
  before insert or update on organisations
  for each row
  execute function guard_org_feature_previews();

-- Check: expect 2 rows, both true.
select 'organisations.feature_previews' as item, exists (select 1 from information_schema.columns where table_name = 'organisations' and column_name = 'feature_previews') as ok
union all select 'guard_org_feature_previews trigger', exists (select 1 from pg_trigger where tgname = 'guard_org_feature_previews');
