-- ============================================================
-- 0150_side_plank_grip_left_right.sql
-- ============================================================
-- Side Plank and Grip Strength are recorded per side (left / right),
-- like Single Leg CMJ and 505 (Ash, 7 Dec 2026).
--
-- * Existing organisations: the two built-in metrics become bilateral.
--   Results already saved without a side are kept as they are - reports
--   rate on the best value from any side, so they still count.
-- * New organisations: the youth battery is seeded from the 0130
--   template (single-sided), so the seed trigger now marks the two
--   metrics bilateral straight after seeding.
--
-- A coach can still untick "Left/right" on a metric in Testing.
-- Safe to re-run.
-- ============================================================

update test_metrics
set is_bilateral = true
where name in ('Side Plank', 'Grip Strength')
  and is_bilateral = false;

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
    update test_metrics
    set is_bilateral = true
    where organisation_id = new.id
      and name in ('Side Plank', 'Grip Strength');
  exception when others then
    raise warning 'seed_youth_battery failed for org %: %', new.id, sqlerrm;
  end;
  return new;
end;
$$;

revoke all on function trg_seed_youth_battery() from public, anon, authenticated;
