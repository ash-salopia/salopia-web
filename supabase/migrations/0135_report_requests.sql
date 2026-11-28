-- ============================================================
-- 0135_report_requests.sql
-- ============================================================
-- Athletes can ask their coach for a Training Report from the athlete
-- app (Reports tab), when the org turns it on (org settings
-- report_requests_enabled). Each request:
--   - shows on the coach Dashboard as a "Report requested" task, which
--     opens the report already built for the requested period, and
--   - in "auto" mode (report_request_mode = 'auto') is built and sent
--     without review by the next coach app that's open (claimed via
--     status 'processing' so two coaches can't both send it).
-- Sending any report to the athlete's app closes their open request
-- (app/api/reports/share).
--
-- Athletes have no login: requests are created/cancelled only through
-- /api/athlete-link/report-request (service role, token-resolved).
-- ============================================================

create table if not exists report_requests (
  id               uuid primary key default gen_random_uuid(),
  organisation_id  uuid not null references organisations(id) on delete cascade,
  athlete_id       uuid not null references athletes(id) on delete cascade,
  range_start      date not null,
  range_end        date not null,
  range_label      text not null default '',
  note             text not null default '' check (char_length(note) <= 500),
  status           text not null default 'open'
                   check (status in ('open', 'processing', 'sent', 'cancelled', 'dismissed', 'failed')),
  claimed_by       uuid references coaches(id) on delete set null,
  claimed_at       timestamptz,
  attempts         int not null default 0,
  last_error       text,
  shared_report_id uuid references shared_reports(id) on delete set null,
  handled_by       uuid references coaches(id) on delete set null,
  handled_at       timestamptz,
  created_at       timestamptz not null default now()
);

-- One open request per athlete at a time.
create unique index if not exists report_requests_one_open
  on report_requests(athlete_id) where status in ('open', 'processing');
create index if not exists report_requests_org_open_idx
  on report_requests(organisation_id, created_at) where status in ('open', 'processing');

alter table report_requests enable row level security;

drop policy if exists "Coaches see report requests for their athletes" on report_requests;
create policy "Coaches see report requests for their athletes" on report_requests
  for select using (coach_can_access_athlete(athlete_id));

drop policy if exists "Coaches handle report requests for their athletes" on report_requests;
create policy "Coaches handle report requests for their athletes" on report_requests
  for update using (coach_can_access_athlete(athlete_id))
  with check (coach_can_access_athlete(athlete_id) and organisation_id = my_organisation_id());
-- No insert/delete policy for coaches: requests come from athletes only.
