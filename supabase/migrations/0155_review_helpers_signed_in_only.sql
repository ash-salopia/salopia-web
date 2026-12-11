-- ============================================================
-- 0155: Coach review helpers - signed-in coaches only
-- ============================================================
-- review_is_reviewer() and review_mode_for() (0153) were left with
-- Supabase's default "anyone can call" permission, so a logged-out
-- visitor holding a coach's id could ask whether that coach reviews
-- others and which review setting they're on. Nothing else leaked
-- (they return a yes/no and 'off'/'after'/'before'), but they're only
-- needed by signed-in coaches (the review triggers and RLS run as the
-- coach) and the server. Safe to run more than once.
-- ============================================================

revoke execute on function public.review_is_reviewer(uuid) from public, anon;
revoke execute on function public.review_mode_for(uuid, text) from public, anon;
grant execute on function public.review_is_reviewer(uuid) to authenticated, service_role;
grant execute on function public.review_mode_for(uuid, text) to authenticated, service_role;

-- Check: both should say false for anon and true for authenticated.
select p.proname,
       has_function_privilege('anon', p.oid, 'execute') as anon_can_call,
       has_function_privilege('authenticated', p.oid, 'execute') as coaches_can_call
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and p.proname in ('review_is_reviewer', 'review_mode_for');
