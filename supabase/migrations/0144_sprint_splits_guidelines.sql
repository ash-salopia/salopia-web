-- ============================================================
-- 0144_sprint_splits_guidelines.sql
-- ============================================================
-- Follow-ups to resisted sprints (0143):
--  * sprint_attempts.rep_group - links the split times of one sprint
--    (e.g. 5m, 10m and 20m gates in the same rep). Each distance stays
--    its own row, so PBs, baselines and reports work per distance.
--  * sprint_attempts.baseline_source - where the stored unresisted
--    baseline came from: 'sprint' (a logged unresisted sprint) or
--    'testing' (a Testing result such as "10m Sprint").
--  * sprint_prescriptions.guideline - 'youth' or 'adult': which default
--    target zone and caution level the coach applied for this athlete.
-- Existing rows are left as they are. Safe to re-run.
-- ============================================================

alter table sprint_attempts add column if not exists rep_group uuid;
alter table sprint_attempts add column if not exists baseline_source text
  check (baseline_source is null or baseline_source in ('sprint', 'testing'));
create index if not exists sprint_attempts_rep_group_idx on sprint_attempts(rep_group) where rep_group is not null;

alter table sprint_prescriptions add column if not exists guideline text
  check (guideline is null or guideline in ('youth', 'adult'));

-- Check: expect 3 rows, all true.
select 'sprint_attempts.rep_group' as item, exists (select 1 from information_schema.columns where table_name = 'sprint_attempts' and column_name = 'rep_group') as ok
union all select 'sprint_attempts.baseline_source', exists (select 1 from information_schema.columns where table_name = 'sprint_attempts' and column_name = 'baseline_source')
union all select 'sprint_prescriptions.guideline', exists (select 1 from information_schema.columns where table_name = 'sprint_prescriptions' and column_name = 'guideline');
