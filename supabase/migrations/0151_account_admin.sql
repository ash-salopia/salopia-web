-- ============================================================
-- 0151_account_admin.sql
-- ============================================================
-- VIS BUILD admin → Accounts (/admin/accounts): set an organisation's
-- plan, athlete / coach limits and "free" (billing_exempt) by hand -
-- e.g. a university lecturer on Performance, capped at 20 athletes, free
-- - plus a monthly AI allowance for the whole organisation.
--
-- 1. org_admin: admin-only notes per organisation (a label such as
--    "Education", a note on why, and an AI allowance override). RLS on
--    with no policies, so only the service role (the admin API) can read
--    or write it - coaches never see it.
-- 2. An index so the monthly AI count per organisation is quick.
-- 3. guard_org_billing_columns (0113) now also locks coach_seat_limit,
--    billing_exempt and the 0139 billing fields against changes from a
--    coach's browser. Only the service role (admin API, Stripe webhook,
--    crons) ever writes them.
-- Safe to re-run.
-- ============================================================

create table if not exists org_admin (
  organisation_id uuid primary key references organisations(id) on delete cascade,
  label text,                 -- e.g. "Education", "Partner"
  note text,                  -- why the account is set up this way
  ai_monthly_limit integer,   -- null = the plan's allowance
  updated_at timestamptz not null default now(),
  updated_by text             -- admin email
);

alter table org_admin enable row level security;
-- No policies on purpose: service role only.

create index if not exists ai_usage_org_created on ai_usage (organisation_id, created_at desc);

create or replace function guard_org_billing_columns()
returns trigger
language plpgsql
set search_path = public, auth, extensions
as $$
begin
  if is_browser_request() and (
       new.plan                   is distinct from old.plan
    or new.seat_limit             is distinct from old.seat_limit
    or new.coach_seat_limit       is distinct from old.coach_seat_limit
    or new.subscription_status    is distinct from old.subscription_status
    or new.stripe_customer_id     is distinct from old.stripe_customer_id
    or new.stripe_subscription_id is distinct from old.stripe_subscription_id
    or new.past_due_since         is distinct from old.past_due_since
    or new.billing_interval       is distinct from old.billing_interval
    or new.billing_exempt         is distinct from old.billing_exempt
    or new.student_verified_until is distinct from old.student_verified_until
    or new.founding_member        is distinct from old.founding_member
    or new.beta_reminder_stage    is distinct from old.beta_reminder_stage
  ) then
    raise exception 'BILLING_FIELDS_READ_ONLY: plan and billing fields can only be changed by the billing system';
  end if;
  return new;
end;
$$;

revoke execute on function guard_org_billing_columns() from public, anon, authenticated;

drop trigger if exists guard_org_billing_columns on organisations;
create trigger guard_org_billing_columns
  before update on organisations
  for each row
  execute function guard_org_billing_columns();
