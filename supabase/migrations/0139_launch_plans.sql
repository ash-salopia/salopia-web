-- Launch plans (lib/billing/plans.ts, pricing PDF 2 Dec 2026).
--
-- billing_exempt         never asked to pay / never goes read-only when the
--                        beta ends: your own organisations, the demo, and
--                        Performance/Organisation/Network beta partnerships
--                        "agreed separately". Set by hand.
-- student_verified_until the Student plan can only be bought while this is
--                        in the future (checked yearly). Set by hand after
--                        seeing proof of study.
-- founding_member        set by the Stripe webhook when the Founding 20
--                        coupon was used, for display only.
-- beta_reminder_stage    which end-of-beta email the owner last got
--                        (lib/billing/beta-reminders.ts), so none is sent twice.
--
-- Apply MANUALLY in the Supabase SQL editor.

alter table organisations add column if not exists billing_exempt boolean not null default false;
alter table organisations add column if not exists student_verified_until date;
alter table organisations add column if not exists founding_member boolean not null default false;
alter table organisations add column if not exists beta_reminder_stage smallint not null default 0;

-- Never billed, locked or closed: your own organisation, the demo, and any
-- account on the hand-set 'founder' plan (Salopia, Boxing Science on
-- 2 Dec 2026). Untick billing_exempt later for anyone who should start paying.
update organisations set billing_exempt = true
where id in ('d28888ff-f000-4ce8-b850-2bce2b4c5d02', '2ddc19e3-c1cb-4d41-8f3a-731e803c4f3f')
   or plan = 'founder';

-- Check afterwards:
-- select name, billing_exempt from organisations where billing_exempt;
