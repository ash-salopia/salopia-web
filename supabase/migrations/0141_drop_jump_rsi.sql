-- ============================================================
-- 0141_drop_jump_rsi.sql
-- ============================================================
-- Drop jump RSI as its own tests, one per box height:
--   Reactive Strength Index (Drop Jump 30cm)
--   Reactive Strength Index (Drop Jump 45cm)
-- with elite youth + general population norms (both box heights share
-- them - agreed with Ash 3 Dec 2026). Elite norms are the P20/P40/P60/
-- P80 percentiles of Lesinski et al. (2020, PLoS ONE 15(8): e0237423,
-- 703 German elite young athletes, 40 cm box) as the Average / Good /
-- Excellent / Elite thresholds; under-11 and 17+ are extrapolated and
-- flagged sparse. Population norms sit one band below (the convention
-- of the other tests' population norms), flagged sparse.
--
-- 1. Salopia H&P: its "Reactive Strength Index (10-5)" has only ever
--    held 30 cm drop jumps, so it's renamed to the 30cm test (results
--    kept) with the new norms and wording, and the 45cm test is added.
-- 2. VIS BUILD Demo: both tests added (its 10-5 test is left as is).
-- 3. New organisations get both tests (30cm in the youth battery).
-- Other organisations are not changed. Safe to re-run.
-- ============================================================

create or replace function dj_rsi_template()
returns jsonb
language sql
immutable
as $fn$
  select $tmpl${"metrics": [{"name": "Reactive Strength Index (Drop Jump 30cm)", "unit": "m/s", "better_direction": "higher", "requires_bodyweight": false, "is_bilateral": false, "screening_only": false, "what_it_measures": "Reactive Strength Index (RSI) from a drop jump off a 30 cm box: the athlete steps off, lands on both feet and rebounds as high as possible with the shortest possible ground contact. Calculated as jump height (m) divided by ground contact time (s), in m/s.", "why_it_matters": "RSI reflects how well the athlete uses the fast stretch-shortening cycle - tendon stiffness, neuromuscular timing and plyometric ability. It is linked to sprint speed, change of direction and resilience to lower-limb injury.", "notes": "Only compare results from the same box height (30 cm). Not the same as the 10-5 repeated-hop RSI or CMJ RSI-modified. Norms are shared by the 30 cm and 45 cm tests (source data used a 40 cm box).", "commentary": {"elite": "Elite reactive strength - exceptional stiffness and fast rebound ability for their age. Maintain with low-volume, high-quality reactive work and manage landing load carefully.", "excellent": "Excellent drop jump RSI for elite youth athletes. Outstanding fast stretch-shortening ability - continue with advanced reactive work (drop jumps, hurdle hops) cued for minimal ground contact.", "good": "Good drop jump RSI for their age. The reactive system is developing well. Continue progressive plyometric loading, emphasising a quick, stiff ground contact.", "average": "Average drop jump RSI for their age. Focus on ankle stiffness drills, pogo jumps and low drop jumps cued for quick ground contact before raising the box.", "needs_work": "Below average drop jump RSI for their age. Build landing mechanics, ankle stiffness and pogo work first, and use a lower box until contacts are quick and controlled."}}, {"name": "Reactive Strength Index (Drop Jump 45cm)", "unit": "m/s", "better_direction": "higher", "requires_bodyweight": false, "is_bilateral": false, "screening_only": false, "what_it_measures": "Reactive Strength Index (RSI) from a drop jump off a 45 cm box: the athlete steps off, lands on both feet and rebounds as high as possible with the shortest possible ground contact. Calculated as jump height (m) divided by ground contact time (s), in m/s.", "why_it_matters": "RSI reflects how well the athlete uses the fast stretch-shortening cycle - tendon stiffness, neuromuscular timing and plyometric ability. It is linked to sprint speed, change of direction and resilience to lower-limb injury.", "notes": "Only compare results from the same box height (45 cm). Not the same as the 10-5 repeated-hop RSI or CMJ RSI-modified. Norms are shared by the 30 cm and 45 cm tests (source data used a 40 cm box).", "commentary": {"elite": "Elite reactive strength - exceptional stiffness and fast rebound ability for their age. Maintain with low-volume, high-quality reactive work and manage landing load carefully.", "excellent": "Excellent drop jump RSI for elite youth athletes. Outstanding fast stretch-shortening ability - continue with advanced reactive work (drop jumps, hurdle hops) cued for minimal ground contact.", "good": "Good drop jump RSI for their age. The reactive system is developing well. Continue progressive plyometric loading, emphasising a quick, stiff ground contact.", "average": "Average drop jump RSI for their age. Focus on ankle stiffness drills, pogo jumps and low drop jumps cued for quick ground contact before raising the box.", "needs_work": "Below average drop jump RSI for their age. Build landing mechanics, ankle stiffness and pogo work first, and use a lower box until contacts are quick and controlled."}}], "benchmarks": [{"type": "elite_youth", "sex": "male", "min": null, "max": 10, "avg": 0.55, "good": 0.75, "exc": 0.9, "elite": 1.08, "quality": "sparse", "sources": "Extrapolated below Lesinski et al. (2020) PLoS ONE age-12 and pre-pubertal boys; shared by the 30 cm and 45 cm tests (RSI changes little between 20-40 cm drops in youth)"}, {"type": "general_population", "sex": "male", "min": null, "max": 10, "avg": 0.35, "good": 0.55, "exc": 0.75, "elite": 0.9, "quality": "sparse", "sources": "One band below the elite youth norms (the convention used for the other tests' population norms); no large general-population drop jump RSI dataset. Elite source: Lesinski et al. (2020) PLoS ONE; shared by the 30 cm and 45 cm tests (RSI changes little between 20-40 cm drops in youth)"}, {"type": "elite_youth", "sex": "male", "min": 11, "max": 12, "avg": 0.61, "good": 0.83, "exc": 0.99, "elite": 1.2, "quality": "moderate", "sources": "Lesinski et al. (2020) PLoS ONE, German elite young athletes, drop jump from a 40 cm box (performance index = jump height / contact time), P20/P40/P60/P80, age 12 boys n=42; shared by the 30 cm and 45 cm tests (RSI changes little between 20-40 cm drops in youth)"}, {"type": "general_population", "sex": "male", "min": 11, "max": 12, "avg": 0.39, "good": 0.61, "exc": 0.83, "elite": 0.99, "quality": "sparse", "sources": "One band below the elite youth norms (the convention used for the other tests' population norms); no large general-population drop jump RSI dataset. Elite source: Lesinski et al. (2020) PLoS ONE; shared by the 30 cm and 45 cm tests (RSI changes little between 20-40 cm drops in youth)"}, {"type": "elite_youth", "sex": "male", "min": 13, "max": 14, "avg": 0.86, "good": 1.08, "exc": 1.24, "elite": 1.42, "quality": "moderate", "sources": "Lesinski et al. (2020) PLoS ONE, German elite young athletes, drop jump from a 40 cm box (performance index = jump height / contact time), P20/P40/P60/P80, ages 13-14 boys n=134; shared by the 30 cm and 45 cm tests (RSI changes little between 20-40 cm drops in youth)"}, {"type": "general_population", "sex": "male", "min": 13, "max": 14, "avg": 0.64, "good": 0.86, "exc": 1.08, "elite": 1.24, "quality": "sparse", "sources": "One band below the elite youth norms (the convention used for the other tests' population norms); no large general-population drop jump RSI dataset. Elite source: Lesinski et al. (2020) PLoS ONE; shared by the 30 cm and 45 cm tests (RSI changes little between 20-40 cm drops in youth)"}, {"type": "elite_youth", "sex": "male", "min": 15, "max": 16, "avg": 1.18, "good": 1.4, "exc": 1.64, "elite": 2.0, "quality": "moderate", "sources": "Lesinski et al. (2020) PLoS ONE, German elite young athletes, drop jump from a 40 cm box (performance index = jump height / contact time), P20/P40/P60/P80, age 15 boys n=58 + post-pubertal boys n=130; shared by the 30 cm and 45 cm tests (RSI changes little between 20-40 cm drops in youth)"}, {"type": "general_population", "sex": "male", "min": 15, "max": 16, "avg": 0.96, "good": 1.18, "exc": 1.4, "elite": 1.64, "quality": "sparse", "sources": "One band below the elite youth norms (the convention used for the other tests' population norms); no large general-population drop jump RSI dataset. Elite source: Lesinski et al. (2020) PLoS ONE; shared by the 30 cm and 45 cm tests (RSI changes little between 20-40 cm drops in youth)"}, {"type": "elite_youth", "sex": "male", "min": 17, "max": 18, "avg": 1.25, "good": 1.48, "exc": 1.75, "elite": 2.1, "quality": "sparse", "sources": "Extrapolated above Lesinski et al. (2020) PLoS ONE post-pubertal boys; shared by the 30 cm and 45 cm tests (RSI changes little between 20-40 cm drops in youth)"}, {"type": "general_population", "sex": "male", "min": 17, "max": 18, "avg": 1.02, "good": 1.25, "exc": 1.48, "elite": 1.75, "quality": "sparse", "sources": "One band below the elite youth norms (the convention used for the other tests' population norms); no large general-population drop jump RSI dataset. Elite source: Lesinski et al. (2020) PLoS ONE; shared by the 30 cm and 45 cm tests (RSI changes little between 20-40 cm drops in youth)"}, {"type": "elite_youth", "sex": "male", "min": 19, "max": null, "avg": 1.3, "good": 1.55, "exc": 1.85, "elite": 2.2, "quality": "sparse", "sources": "Extrapolated above Lesinski et al. (2020) PLoS ONE post-pubertal boys; adult data limited; shared by the 30 cm and 45 cm tests (RSI changes little between 20-40 cm drops in youth)"}, {"type": "general_population", "sex": "male", "min": 19, "max": null, "avg": 1.05, "good": 1.3, "exc": 1.55, "elite": 1.85, "quality": "sparse", "sources": "One band below the elite youth norms (the convention used for the other tests' population norms); no large general-population drop jump RSI dataset. Elite source: Lesinski et al. (2020) PLoS ONE; shared by the 30 cm and 45 cm tests (RSI changes little between 20-40 cm drops in youth)"}, {"type": "elite_youth", "sex": "female", "min": null, "max": 10, "avg": 0.55, "good": 0.72, "exc": 0.85, "elite": 1.02, "quality": "sparse", "sources": "Extrapolated below Lesinski et al. (2020) PLoS ONE age-12 girls (no pre-pubertal girls in the sample); shared by the 30 cm and 45 cm tests (RSI changes little between 20-40 cm drops in youth)"}, {"type": "general_population", "sex": "female", "min": null, "max": 10, "avg": 0.38, "good": 0.55, "exc": 0.72, "elite": 0.85, "quality": "sparse", "sources": "One band below the elite youth norms (the convention used for the other tests' population norms); no large general-population drop jump RSI dataset. Elite source: Lesinski et al. (2020) PLoS ONE; shared by the 30 cm and 45 cm tests (RSI changes little between 20-40 cm drops in youth)"}, {"type": "elite_youth", "sex": "female", "min": 11, "max": 12, "avg": 0.78, "good": 0.87, "exc": 0.95, "elite": 1.17, "quality": "moderate", "sources": "Lesinski et al. (2020) PLoS ONE, German elite young athletes, drop jump from a 40 cm box (performance index = jump height / contact time), P20/P40/P60/P80, age 12 girls n=43; shared by the 30 cm and 45 cm tests (RSI changes little between 20-40 cm drops in youth)"}, {"type": "general_population", "sex": "female", "min": 11, "max": 12, "avg": 0.69, "good": 0.78, "exc": 0.87, "elite": 0.95, "quality": "sparse", "sources": "One band below the elite youth norms (the convention used for the other tests' population norms); no large general-population drop jump RSI dataset. Elite source: Lesinski et al. (2020) PLoS ONE; shared by the 30 cm and 45 cm tests (RSI changes little between 20-40 cm drops in youth)"}, {"type": "elite_youth", "sex": "female", "min": 13, "max": 14, "avg": 0.9, "good": 1.03, "exc": 1.15, "elite": 1.35, "quality": "moderate", "sources": "Lesinski et al. (2020) PLoS ONE, German elite young athletes, drop jump from a 40 cm box (performance index = jump height / contact time), P20/P40/P60/P80, ages 13-14 girls n=105; shared by the 30 cm and 45 cm tests (RSI changes little between 20-40 cm drops in youth)"}, {"type": "general_population", "sex": "female", "min": 13, "max": 14, "avg": 0.77, "good": 0.9, "exc": 1.03, "elite": 1.15, "quality": "sparse", "sources": "One band below the elite youth norms (the convention used for the other tests' population norms); no large general-population drop jump RSI dataset. Elite source: Lesinski et al. (2020) PLoS ONE; shared by the 30 cm and 45 cm tests (RSI changes little between 20-40 cm drops in youth)"}, {"type": "elite_youth", "sex": "female", "min": 15, "max": 16, "avg": 0.9, "good": 1.05, "exc": 1.24, "elite": 1.43, "quality": "moderate", "sources": "Lesinski et al. (2020) PLoS ONE, German elite young athletes, drop jump from a 40 cm box (performance index = jump height / contact time), P20/P40/P60/P80, age 15 girls n=49 + post-pubertal girls n=209; shared by the 30 cm and 45 cm tests (RSI changes little between 20-40 cm drops in youth)"}, {"type": "general_population", "sex": "female", "min": 15, "max": 16, "avg": 0.75, "good": 0.9, "exc": 1.05, "elite": 1.24, "quality": "sparse", "sources": "One band below the elite youth norms (the convention used for the other tests' population norms); no large general-population drop jump RSI dataset. Elite source: Lesinski et al. (2020) PLoS ONE; shared by the 30 cm and 45 cm tests (RSI changes little between 20-40 cm drops in youth)"}, {"type": "elite_youth", "sex": "female", "min": 17, "max": 18, "avg": 0.93, "good": 1.08, "exc": 1.28, "elite": 1.48, "quality": "sparse", "sources": "Extrapolated above Lesinski et al. (2020) PLoS ONE post-pubertal girls; shared by the 30 cm and 45 cm tests (RSI changes little between 20-40 cm drops in youth)"}, {"type": "general_population", "sex": "female", "min": 17, "max": 18, "avg": 0.78, "good": 0.93, "exc": 1.08, "elite": 1.28, "quality": "sparse", "sources": "One band below the elite youth norms (the convention used for the other tests' population norms); no large general-population drop jump RSI dataset. Elite source: Lesinski et al. (2020) PLoS ONE; shared by the 30 cm and 45 cm tests (RSI changes little between 20-40 cm drops in youth)"}, {"type": "elite_youth", "sex": "female", "min": 19, "max": null, "avg": 0.95, "good": 1.1, "exc": 1.3, "elite": 1.52, "quality": "sparse", "sources": "Extrapolated above Lesinski et al. (2020) PLoS ONE post-pubertal girls; adult data limited; shared by the 30 cm and 45 cm tests (RSI changes little between 20-40 cm drops in youth)"}, {"type": "general_population", "sex": "female", "min": 19, "max": null, "avg": 0.8, "good": 0.95, "exc": 1.1, "elite": 1.3, "quality": "sparse", "sources": "One band below the elite youth norms (the convention used for the other tests' population norms); no large general-population drop jump RSI dataset. Elite source: Lesinski et al. (2020) PLoS ONE; shared by the 30 cm and 45 cm tests (RSI changes little between 20-40 cm drops in youth)"}]}$tmpl$::jsonb;
$fn$;

-- Replaces a drop jump RSI test's norms with the template's.
create or replace function seed_dj_rsi_benchmarks(p_metric_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  b jsonb;
begin
  delete from test_benchmarks where test_metric_id = p_metric_id;
  for b in select * from jsonb_array_elements(dj_rsi_template()->'benchmarks') loop
    insert into test_benchmarks (test_metric_id, benchmark_type, sex, age_min, age_max,
      average_threshold, good_threshold, excellent_threshold, elite_threshold, quality, sources)
    values (p_metric_id, b->>'type', b->>'sex', (b->>'min')::numeric, (b->>'max')::numeric,
      (b->>'avg')::numeric, (b->>'good')::numeric, (b->>'exc')::numeric, (b->>'elite')::numeric,
      b->>'quality', b->>'sources');
  end loop;
end;
$$;

-- Sets a test's wording from the template (by its name).
create or replace function apply_dj_rsi_wording(p_metric_id uuid, p_name text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  m jsonb;
begin
  select x into m from jsonb_array_elements(dj_rsi_template()->'metrics') x where x->>'name' = p_name;
  update test_metrics set
    name = p_name, unit = m->>'unit', better_direction = m->>'better_direction',
    requires_bodyweight = false, is_bilateral = false, screening_only = false,
    what_it_measures = m->>'what_it_measures', why_it_matters = m->>'why_it_matters', notes = m->>'notes',
    commentary_elite = m->'commentary'->>'elite', commentary_excellent = m->'commentary'->>'excellent',
    commentary_good = m->'commentary'->>'good', commentary_average = m->'commentary'->>'average',
    commentary_needs_work = m->'commentary'->>'needs_work'
  where id = p_metric_id;
end;
$$;

-- Adds both drop jump RSI tests to an org (skipping any it has), the
-- 30cm one into the given battery.
create or replace function seed_dj_rsi(p_org_id uuid, p_battery_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  m jsonb;
  v_id uuid;
begin
  for m in select * from jsonb_array_elements(dj_rsi_template()->'metrics') loop
    select id into v_id from test_metrics where organisation_id = p_org_id and name = m->>'name' limit 1;
    if v_id is null then
      insert into test_metrics (organisation_id, name, unit) values (p_org_id, m->>'name', m->>'unit')
      returning id into v_id;
      perform apply_dj_rsi_wording(v_id, m->>'name');
      perform seed_dj_rsi_benchmarks(v_id);
    end if;
    if p_battery_id is not null and m->>'name' like '%30cm%' and not exists (
      select 1 from test_battery_metrics where test_battery_id = p_battery_id and test_metric_id = v_id
    ) then
      insert into test_battery_metrics (test_battery_id, test_metric_id, sort_order)
      values (p_battery_id, v_id,
        coalesce((select max(sort_order) + 1 from test_battery_metrics where test_battery_id = p_battery_id), 0));
    end if;
  end loop;
end;
$$;

-- New organisations: youth battery, then the drop jump tests.
create or replace function trg_seed_youth_battery()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  -- Never let a default-battery seed failure block signup.
  begin
    perform seed_youth_battery(new.id);
    perform seed_dj_rsi(new.id, (select id from test_batteries
      where organisation_id = new.id and name = youth_battery_template()->'battery'->>'name' limit 1));
  exception when others then
    raise warning 'seed_youth_battery failed for org %: %', new.id, sqlerrm;
  end;
  return new;
end;
$$;

revoke all on function dj_rsi_template() from public, anon, authenticated;
revoke all on function seed_dj_rsi_benchmarks(uuid) from public, anon, authenticated;
revoke all on function apply_dj_rsi_wording(uuid, text) from public, anon, authenticated;
revoke all on function seed_dj_rsi(uuid, uuid) from public, anon, authenticated;
revoke all on function trg_seed_youth_battery() from public, anon, authenticated;

do $$
declare
  v_id uuid;
begin
  -- 1. Salopia H&P: the 10-5 test becomes the 30cm drop jump test.
  select id into v_id from test_metrics
   where organisation_id = 'd28888ff-f000-4ce8-b850-2bce2b4c5d02' and name = 'Reactive Strength Index (10-5)' limit 1;
  if v_id is not null and not exists (
    select 1 from test_metrics where organisation_id = 'd28888ff-f000-4ce8-b850-2bce2b4c5d02' and name = 'Reactive Strength Index (Drop Jump 30cm)'
  ) then
    perform apply_dj_rsi_wording(v_id, 'Reactive Strength Index (Drop Jump 30cm)');
    perform seed_dj_rsi_benchmarks(v_id);
  end if;
  perform seed_dj_rsi('d28888ff-f000-4ce8-b850-2bce2b4c5d02', null);

  -- 2. Demo account.
  perform seed_dj_rsi('2ddc19e3-c1cb-4d41-8f3a-731e803c4f3f', null);
end $$;

-- Check: both tests per org, 24 norms each.
select o.name as organisation, tm.name as test, count(b.id) as norms,
  (select count(*) from test_results r where r.test_metric_id = tm.id) as results
from test_metrics tm
join organisations o on o.id = tm.organisation_id
left join test_benchmarks b on b.test_metric_id = tm.id
where tm.name like 'Reactive Strength Index%'
group by o.name, tm.id, tm.name
order by o.name, tm.name;
