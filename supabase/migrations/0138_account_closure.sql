-- Closing an organisation account (Settings -> Close account) and deleting
-- it 90 days later, as promised in the Privacy policy and the Data
-- processing agreement (clause 9.2). lib/account-closure.ts does the work;
-- /api/cron/account-cleanup runs it daily.
--
-- closed_at set  = closed: coaches can't sign in (auth ban), athlete links,
--                  home programme links, shared reports and store products
--                  are switched off. Reopen with scripts/reopen-account.js
--                  any time before deletion.
-- 90 days later  = the organisation row is deleted (everything cascades),
--                  plus its files and its coaches' log-ins.
--
-- Apply MANUALLY in the Supabase SQL editor.

alter table organisations add column if not exists closed_at timestamptz;
alter table organisations add column if not exists closed_by uuid;
alter table organisations add column if not exists deletion_warned_at timestamptz;

create index if not exists idx_organisations_closed_at
  on organisations(closed_at) where closed_at is not null;

-- A record that an account was deleted, kept after everything else is gone
-- (no personal data: the organisation name and counts only). Service role
-- only - RLS on with no policies.
create table if not exists account_deletions (
  id               uuid primary key default gen_random_uuid(),
  organisation_id  uuid not null,
  organisation_name text not null default '',
  closed_at        timestamptz,
  deleted_at       timestamptz not null default now(),
  athletes_deleted integer not null default 0,
  coaches_deleted  integer not null default 0,
  files_deleted    integer not null default 0,
  problems         text
);
alter table account_deletions enable row level security;

-- Check afterwards (should return 3 rows):
-- select column_name from information_schema.columns
-- where table_name = 'organisations' and column_name in ('closed_at', 'closed_by', 'deletion_warned_at');
