-- Competition comments and reactions were readable by ANY signed-in coach,
-- from any organisation (found by scripts/security/cross-org-check.js,
-- 2026-12-02). The policies in 0064 are correct, so the live database has
-- an extra permissive policy on these tables that isn't in the migrations
-- (same family as the "Service role insert ..." policies 0102 removed -
-- policies are OR'ed, so one "using (true)" opens the whole table).
--
-- Fix: drop EVERY policy on the two tables, whatever it's called, then
-- recreate only the intended one. The athlete app reaches these tables
-- through the service role, which bypasses RLS, so it isn't affected.

begin;

do $$
declare p record;
begin
  for p in
    select policyname, tablename from pg_policies
    where schemaname = 'public' and tablename in ('competition_comments', 'competition_reactions')
  loop
    execute format('drop policy %I on public.%I', p.policyname, p.tablename);
  end loop;
end $$;

alter table public.competition_comments enable row level security;
alter table public.competition_reactions enable row level security;

create policy "Org members manage competition reactions" on public.competition_reactions
  for all using (
    exists (select 1 from public.competitions c where c.id = competition_reactions.competition_id and coach_can_access_athlete(c.athlete_id))
  ) with check (
    exists (select 1 from public.competitions c where c.id = competition_reactions.competition_id and coach_can_access_athlete(c.athlete_id))
  );

create policy "Org members manage competition comments" on public.competition_comments
  for all using (
    exists (select 1 from public.competitions c where c.id = competition_comments.competition_id and coach_can_access_athlete(c.athlete_id))
  ) with check (
    exists (select 1 from public.competitions c where c.id = competition_comments.competition_id and coach_can_access_athlete(c.athlete_id))
  );

commit;

-- Check afterwards (should list exactly one policy per table):
-- select tablename, policyname, cmd, qual from pg_policies
-- where tablename in ('competition_comments', 'competition_reactions');
