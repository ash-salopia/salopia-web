-- ============================================================
-- 0142_reinstate_rsi_10_5.sql
-- ============================================================
-- Puts "Reactive Strength Index (10-5)" back into Salopia H&P. 0141
-- renamed it to the 30cm drop jump test (moving its drop jump results
-- with it), which took the 10-5 test out of the account - it is a
-- genuine alternative test and must stay available.
--
-- Re-added from the youth battery template (0130): the same wording,
-- Elite commentary and all 24 norms it had, back in its old place in
-- the Salopia Youth Testing Battery (3rd), with the 30cm drop jump
-- test straight after it. The 4 drop jump results stay on the 30cm
-- test. Nothing else changes. Safe to re-run.
-- ============================================================

do $$
declare
  v_org uuid := 'd28888ff-f000-4ce8-b850-2bce2b4c5d02';
  v_battery uuid;
  v_rsi uuid;
  v_dj uuid;
  v_pos int;
  m jsonb;
begin
  select id into v_battery from test_batteries
   where organisation_id = v_org and name = 'Salopia Youth Testing Battery' limit 1;
  if exists (select 1 from test_metrics where organisation_id = v_org and name = 'Reactive Strength Index (10-5)') then
    return;
  end if;

  select x into m from jsonb_array_elements(youth_battery_template()->'metrics') x
   where x->>'name' = 'Reactive Strength Index (10-5)';
  -- Adds the test (wording, commentary, norms) - not into the battery yet.
  v_rsi := seed_youth_metric(v_org, null, m);

  if v_battery is not null then
    select id into v_dj from test_metrics where organisation_id = v_org and name = 'Reactive Strength Index (Drop Jump 30cm)' limit 1;
    select sort_order into v_pos from test_battery_metrics where test_battery_id = v_battery and test_metric_id = v_dj;
    if v_pos is null then
      select coalesce(max(sort_order) + 1, 0) into v_pos from test_battery_metrics where test_battery_id = v_battery;
      insert into test_battery_metrics (test_battery_id, test_metric_id, sort_order) values (v_battery, v_rsi, v_pos);
    else
      -- 10-5 back in its old slot, the 30cm test and everything after move down one.
      update test_battery_metrics set sort_order = sort_order + 1
       where test_battery_id = v_battery and sort_order >= v_pos;
      insert into test_battery_metrics (test_battery_id, test_metric_id, sort_order) values (v_battery, v_rsi, v_pos);
    end if;
  end if;
end $$;

-- Check: the battery in order, and the 10-5 test's norms (expect 24).
select bm.sort_order, tm.name,
  (select count(*) from test_benchmarks b where b.test_metric_id = tm.id) as norms,
  (select count(*) from test_results r where r.test_metric_id = tm.id) as results
from test_battery_metrics bm
join test_batteries tb on tb.id = bm.test_battery_id
join test_metrics tm on tm.id = bm.test_metric_id
where tb.organisation_id = 'd28888ff-f000-4ce8-b850-2bce2b4c5d02' and tb.name = 'Salopia Youth Testing Battery'
order by bm.sort_order;
