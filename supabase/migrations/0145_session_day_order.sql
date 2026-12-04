-- ============================================================
-- 0145_session_day_order.sql
-- ============================================================
-- Same-day sessions keep a fixed order.
--
-- sessions.sort_order (0049) orders sessions on the same day, but most
-- ways of creating a session (copy to dates / repeat pattern, copy a
-- week, templates, programmes, store purchases, recovery sessions) never
-- set it, so every copy sat at 0. Two sessions on one day then had no
-- defined order and could swap from week to week (reported: Power/Speed
-- copied for 12 weeks, then Strength, showed in a random order).
--
-- 1. A trigger places every new session on its day when it arrives
--    without a position (sort_order 0): after the sessions already
--    there - except an AM session, which goes after any AM sessions and
--    before unlabelled/PM ones. A position the app sets itself (e.g.
--    dragging) is left alone.
-- 2. A one-off tidy-up of days that already have tied sessions: those
--    days are numbered 0, 1, 2... keeping any order the coach set, and
--    breaking ties AM first, then unlabelled, then PM, then oldest first.
--    Days whose sessions already have distinct positions aren't touched.
-- Safe to re-run.
-- ============================================================

create or replace function place_session_on_day() returns trigger
language plpgsql as $$
declare
  v_pos int;
begin
  if new.sort_order is distinct from 0 then
    return new;
  end if;
  if not exists (select 1 from sessions where athlete_id = new.athlete_id and date = new.date) then
    return new;
  end if;
  if new.time_of_day = 'am' then
    select coalesce(max(sort_order), -1) + 1 into v_pos
      from sessions where athlete_id = new.athlete_id and date = new.date and time_of_day = 'am';
    update sessions set sort_order = sort_order + 1
     where athlete_id = new.athlete_id and date = new.date
       and time_of_day is distinct from 'am' and sort_order >= v_pos;
    new.sort_order := v_pos;
  else
    select coalesce(max(sort_order), -1) + 1 into new.sort_order
      from sessions where athlete_id = new.athlete_id and date = new.date;
  end if;
  return new;
end $$;

drop trigger if exists trg_place_session_on_day on sessions;
create trigger trg_place_session_on_day
  before insert on sessions
  for each row execute function place_session_on_day();

-- One-off: renumber days that have tied positions.
with tied_days as (
  select athlete_id, date
    from sessions
   group by athlete_id, date
  having count(*) > 1 and count(distinct sort_order) < count(*)
),
numbered as (
  select s.id,
         row_number() over (
           partition by s.athlete_id, s.date
           order by s.sort_order,
                    case s.time_of_day when 'am' then 0 when 'pm' then 2 else 1 end,
                    s.created_at, s.id
         ) - 1 as pos
    from sessions s
    join tied_days d on d.athlete_id = s.athlete_id and d.date = s.date
)
update sessions s set sort_order = n.pos
  from numbered n
 where n.id = s.id and s.sort_order is distinct from n.pos;

-- Check: days still holding tied sessions (expect 0).
select count(*) as days_with_ties
  from (select athlete_id, date from sessions group by athlete_id, date
        having count(*) > 1 and count(distinct sort_order) < count(*)) t;
