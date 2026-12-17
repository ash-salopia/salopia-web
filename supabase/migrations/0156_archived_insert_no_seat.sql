-- Testing-only people (group testing "+ New person") are created already
-- archived. Archived athletes don't use a seat, so the seat-limit check
-- on insert (0030) should let them through even when the plan is full.
create or replace function check_seat_limit()
returns trigger
language plpgsql
set search_path = public, auth, extensions -- keeps 0101's hardening (a replace resets it)
as $$
declare
  current_count integer;
  org_limit integer;
begin
  if new.archived then
    return new;
  end if;

  select seat_limit into org_limit
  from organisations where id = new.organisation_id;

  -- NULL limit = unlimited
  if org_limit is null then
    return new;
  end if;

  select count(*) into current_count
  from athletes
  where organisation_id = new.organisation_id
    and archived = false;

  if current_count >= org_limit then
    raise exception 'SEAT_LIMIT_REACHED: organisation has % of % seats used', current_count, org_limit;
  end if;

  return new;
end;
$$;
