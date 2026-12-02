-- Athlete consent before the daily check-in (energy, sleep, soreness) -
-- health data, so UK GDPR Article 9 needs explicit consent. The athlete is
-- asked once in the app before their first check-in and can withdraw any
-- time in Menu -> Settings (app/api/athlete-link/health-consent).
--
-- null = not asked yet, 'agreed', 'declined' (also used for withdrawn).
-- /api/athlete-link/checkin refuses to save unless 'agreed'.
--
-- Apply MANUALLY in the Supabase SQL editor.

alter table athletes add column if not exists health_consent text;
alter table athletes add column if not exists health_consent_at timestamptz;

alter table athletes drop constraint if exists athletes_health_consent_check;
alter table athletes add constraint athletes_health_consent_check
  check (health_consent is null or health_consent in ('agreed', 'declined'));

-- Check afterwards (should return both columns):
-- select column_name from information_schema.columns
-- where table_name = 'athletes' and column_name like 'health_consent%';
