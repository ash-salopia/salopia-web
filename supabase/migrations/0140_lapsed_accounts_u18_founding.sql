-- Three launch decisions (Ash, 2 Dec 2026).
--
-- 1. Unpaid accounts aren't kept. An account with no paid plan that has
--    gone read-only (free beta/trial over, or subscription cancelled) gets a
--    warning, is closed 30 days later, and deleted 14 days after that
--    (lib/account-closure.ts). An owner who closes their own account still
--    gets 90 days.
--      closed_reason   'owner' | 'unpaid'
--      canceled_at     when the Stripe subscription ended (webhook)
--      lapse_warned_at when the 30-day warning was sent
--
-- 2. Under-18s' PBs are hidden from the Community feed (and leaderboards)
--    by default. The athlete, or their coach, can turn it back on.
--
-- 3. Founding 20: founding_override lets you grant the offer to an account
--    by hand, even if it doesn't meet the usage rules or the 20 places
--    have gone (lib/billing/founding.ts).
--
-- Apply MANUALLY in the Supabase SQL editor.

alter table organisations add column if not exists closed_reason text;
alter table organisations add column if not exists canceled_at timestamptz;
alter table organisations add column if not exists lapse_warned_at timestamptz;
alter table organisations add column if not exists founding_override boolean not null default false;

alter table organisations drop constraint if exists organisations_closed_reason_check;
alter table organisations add constraint organisations_closed_reason_check
  check (closed_reason is null or closed_reason in ('owner', 'unpaid'));

-- Under-18 default: when an athlete is added with an under-18 date of birth,
-- or their date of birth is first filled in as under 18.
create or replace function hide_minor_pbs_by_default()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.date_of_birth is not null
     and new.date_of_birth > (current_date - interval '18 years')
     and (tg_op = 'INSERT' or old.date_of_birth is null) then
    new.hide_pbs_from_feed := true;
  end if;
  return new;
end;
$$;
revoke execute on function public.hide_minor_pbs_by_default() from public, anon, authenticated;

drop trigger if exists athletes_hide_minor_pbs on athletes;
create trigger athletes_hide_minor_pbs
  before insert or update of date_of_birth on athletes
  for each row execute function hide_minor_pbs_by_default();

-- Existing under-18 athletes: hide their PBs from the feed now too.
-- (Changes real clubs' athletes - Ash agreed 2 Dec 2026.)
update athletes set hide_pbs_from_feed = true
where archived = false
  and hide_pbs_from_feed = false
  and date_of_birth is not null
  and date_of_birth > (current_date - interval '18 years');

-- Check afterwards:
-- select count(*) from athletes where date_of_birth > current_date - interval '18 years' and not hide_pbs_from_feed;  -- expect 0
