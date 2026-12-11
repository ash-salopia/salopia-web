-- ============================================================
-- 0153_coach_review.sql
-- ============================================================
-- Coach review (Ash, 10 Dec 2026): a reviewer checks sessions,
-- programmes and templates written by other coaches - confirm them,
-- edit them, or send them back with a note.
--
-- The account owner decides:
--   organisations.settings.review = { sessions, programmes, templates }
--     which kinds of work go through review at all (all off by default)
--   coaches.review_mode   'off' (default) | 'after' | 'before'
--     off    - this coach's work is never reviewed
--     after  - reviewed after: athletes see it straight away, it sits
--              in the review queue
--     before - held until approved: a held session is hidden from the
--              athlete app; a held programme/template can't be loaded,
--              assigned, shared or sold
--   coaches.can_review    true = this coach can review (the owner always can)
--
-- Review state lives on the reviewed row (sessions, programmes, templates).
-- Triggers set it, so every way of writing (builder, copy, load from a
-- programme, import) is covered:
--   * a coach with review_mode after/before who changes the content
--     (not logs, RPE or the date) -> pending, with them as author
--   * a reviewer editing a pending item -> stays pending; the content
--     before their first edit is kept (review_snapshot) so the author
--     can see what changed
--   * the decision itself goes through review_decide() only - coaches
--     can't set the review columns directly
-- Athlete-entered changes (service role) never touch review state.
--
-- ORDER: run this, then deploy (the code works either way).
-- Safe to re-run.
-- ============================================================

begin;

-- ── Coaches ─────────────────────────────────────────────────────────────
alter table coaches
  add column if not exists review_mode text not null default 'off',
  add column if not exists can_review boolean not null default false;

do $$ begin
  alter table coaches add constraint coaches_review_mode_check check (review_mode in ('off', 'after', 'before'));
exception when duplicate_object then null; end $$;

-- Owner-only, like the other per-coach switches (0126 / 0134).
create or replace function coaches_guard_protected_columns()
returns trigger
language plpgsql
as $$
begin
  if current_user = 'authenticated' and (
       new.role is distinct from old.role
    or new.organisation_id is distinct from old.organisation_id
    or new.archived is distinct from old.archived
    or new.athlete_access is distinct from old.athlete_access
    or new.is_app_admin is distinct from old.is_app_admin
    or new.can_manage_store is distinct from old.can_manage_store
    or new.can_export is distinct from old.can_export
    or new.can_message is distinct from old.can_message
    or new.review_mode is distinct from old.review_mode
    or new.can_review is distinct from old.can_review
  ) then
    raise exception 'Only the account owner can change this' using errcode = '42501';
  end if;
  return new;
end;
$$;

-- ── Review columns ─────────────────────────────────────────────────────
do $$
declare t text;
begin
  foreach t in array array['sessions', 'programmes', 'templates'] loop
    execute format($f$
      alter table %I
        add column if not exists review_status       text,
        add column if not exists review_hold         boolean not null default false,
        add column if not exists review_author       uuid references coaches(id) on delete set null,
        add column if not exists review_submitted_at timestamptz,
        add column if not exists review_edited_by    uuid references coaches(id) on delete set null,
        add column if not exists review_snapshot     jsonb,
        add column if not exists reviewed_by         uuid references coaches(id) on delete set null,
        add column if not exists reviewed_at         timestamptz,
        add column if not exists review_note         text,
        add column if not exists review_seen         boolean not null default true
    $f$, t);
    begin
      execute format('alter table %I add constraint %I check (review_status is null or review_status in (''pending'', ''approved'', ''changes''))', t, t || '_review_status_check');
    exception when duplicate_object then null;
    end;
    execute format('create index if not exists %I on %I(review_status) where review_status is not null', t || '_review_status_idx', t);
  end loop;
end $$;

-- ── Helpers ─────────────────────────────────────────────────────────────

-- Owner, or a coach the owner lets review.
create or replace function review_is_reviewer(p_coach uuid)
returns boolean
language sql
security definer
stable
set search_path = public
as $$
  select exists (select 1 from coaches where id = p_coach and archived = false and (role = 'owner' or can_review))
$$;

-- 'off' | 'after' | 'before' for this coach and this kind of work
-- ('sessions' | 'programmes' | 'templates').
create or replace function review_mode_for(p_coach uuid, p_kind text)
returns text
language sql
security definer
stable
set search_path = public
as $$
  select case
    when c.role = 'owner' then 'off'
    when coalesce((o.settings->'review'->>p_kind)::boolean, false) then c.review_mode
    else 'off'
  end
  from coaches c join organisations o on o.id = c.organisation_id
  where c.id = p_coach
$$;

-- The reviewable content of one item, for "what changed".
create or replace function review_content(p_kind text, p_id uuid)
returns jsonb
language plpgsql
stable
set search_path = public
as $$
declare out jsonb;
begin
  if p_kind = 'sessions' then
    select jsonb_build_object(
      'item', to_jsonb(s) - array['id','athlete_id','created_at','updated_at','rpe','rpe_logged_at','athlete_notes','athlete_notes_acknowledged','duration_min','athlete_notes_reaction','athlete_notes_reaction_by','athlete_notes_reacted_at','last_logged_at','sort_order','source_session_id','review_status','review_hold','review_author','review_submitted_at','review_edited_by','review_snapshot','reviewed_by','reviewed_at','review_note','review_seen'],
      'parts', coalesce((select jsonb_agg(to_jsonb(e) - array['id','session_id','created_at','log','opted_out','athlete_exercise_notes','swapped_from'] order by e.sort_order, e.created_at) from session_exercises e where e.session_id = s.id), '[]'::jsonb)
    ) into out from sessions s where s.id = p_id;
  elsif p_kind = 'programmes' then
    select jsonb_build_object(
      'item', jsonb_build_object('name', p.name, 'description', p.description, 'weeks', p.weeks),
      'parts', coalesce((select jsonb_agg(to_jsonb(x) - array['id','programme_id'] order by x.sort_order) from programme_sessions x where x.programme_id = p.id), '[]'::jsonb)
    ) into out from programmes p where p.id = p_id;
  elsif p_kind = 'templates' then
    select jsonb_build_object(
      'item', jsonb_build_object('name', t.name),
      'parts', coalesce((select jsonb_agg(to_jsonb(x) - array['id','template_id','created_at'] order by x.sort_order) from template_defs x where x.template_id = t.id), '[]'::jsonb)
    ) into out from templates t where t.id = p_id;
  end if;
  return out;
end;
$$;

-- Applies the rules to one item after its content changed. Called by the
-- triggers below as the signed-in coach; only acts on their own
-- organisation's work.
create or replace function review_touch(p_kind text, p_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  mode text;
  my_org uuid;
  item_org uuid;
  st text;
  auth_id uuid;
  has_snap boolean;
begin
  if me is null or p_kind not in ('sessions', 'programmes', 'templates') then return; end if;
  select organisation_id into my_org from coaches where id = me;
  if p_kind = 'sessions' then
    select a.organisation_id, s.review_status, s.review_author, s.review_snapshot is not null
      into item_org, st, auth_id, has_snap
    from sessions s join athletes a on a.id = s.athlete_id where s.id = p_id;
  else
    execute format('select organisation_id, review_status, review_author, review_snapshot is not null from %I where id = $1', p_kind)
      into item_org, st, auth_id, has_snap using p_id;
  end if;
  if item_org is null or item_org is distinct from my_org then return; end if;

  perform set_config('vis.review_bypass', 'on', true);
  if st = 'pending' and auth_id is distinct from me and review_is_reviewer(me) then
    -- A reviewer editing someone else's work in the queue: stays pending
    -- (the snapshot was taken by the BEFORE triggers).
    execute format('update %I set review_edited_by = $2 where id = $1', p_kind) using p_id, me;
  else
    mode := review_mode_for(me, p_kind);
    if mode in ('after', 'before') then
      if st = 'pending' and auth_id = me then
        -- Still waiting: keep any reviewer edits and their snapshot.
        execute format('update %I set review_hold = $2, review_submitted_at = now() where id = $1', p_kind)
          using p_id, mode = 'before';
      else
        execute format('update %I set review_status = ''pending'', review_author = $2, review_hold = $3, review_submitted_at = now(),
                        review_snapshot = null, review_edited_by = null, review_seen = true where id = $1', p_kind)
          using p_id, me, mode = 'before';
      end if;
    end if;
  end if;
  perform set_config('vis.review_bypass', 'off', true);
end;
$$;

revoke all on function review_touch(text, uuid) from public, anon;
grant execute on function review_touch(text, uuid) to authenticated;

-- ── Triggers on the reviewed rows ──────────────────────────────────────
-- Content columns that don't count as a change to review.
create or replace function review_ignored_columns(p_table text)
returns text[]
language sql
immutable
as $$
  select case p_table
    when 'sessions' then array['updated_at','rpe','rpe_logged_at','athlete_notes','athlete_notes_acknowledged','duration_min','athlete_notes_reaction','athlete_notes_reaction_by','athlete_notes_reacted_at','last_logged_at','date','sort_order','time_of_day','source_session_id','review_status','review_hold','review_author','review_submitted_at','review_edited_by','review_snapshot','reviewed_by','reviewed_at','review_note','review_seen']
    when 'session_exercises' then array['log','opted_out','athlete_exercise_notes','swapped_from','sort_order']
    when 'templates' then array['share_code','share_expires_at','review_status','review_hold','review_author','review_submitted_at','review_edited_by','review_snapshot','reviewed_by','reviewed_at','review_note','review_seen']
    when 'programmes' then array['review_status','review_hold','review_author','review_submitted_at','review_edited_by','review_snapshot','reviewed_by','reviewed_at','review_note','review_seen']
    else array[]::text[]
  end
$$;

-- BEFORE on the parent:
--  * a coach can't set the review columns themselves (copying a session
--    copies its row, so a copy starts with no review state)
--  * a reviewer's first edit to pending work keeps the content before it
--    (the row still holds the old values here)
create or replace function review_parent_before()
returns trigger
language plpgsql
as $$
begin
  if current_user <> 'authenticated' or current_setting('vis.review_bypass', true) = 'on' then
    return new;
  end if;
  if tg_op = 'INSERT' then
    new.review_status := null; new.review_hold := false; new.review_author := null; new.review_submitted_at := null;
    new.review_edited_by := null; new.review_snapshot := null; new.reviewed_by := null; new.reviewed_at := null;
    new.review_note := null; new.review_seen := true;
    return new;
  end if;
  new.review_status := old.review_status; new.review_hold := old.review_hold; new.review_author := old.review_author;
  new.review_submitted_at := old.review_submitted_at; new.review_edited_by := old.review_edited_by;
  new.review_snapshot := old.review_snapshot; new.reviewed_by := old.reviewed_by; new.reviewed_at := old.reviewed_at;
  new.review_note := old.review_note; new.review_seen := old.review_seen;
  if auth.uid() is not null
     and old.review_status = 'pending' and old.review_snapshot is null
     and old.review_author is distinct from auth.uid() and review_is_reviewer(auth.uid())
     and (to_jsonb(new) - review_ignored_columns(tg_table_name)) is distinct from (to_jsonb(old) - review_ignored_columns(tg_table_name)) then
    new.review_snapshot := review_content(tg_table_name, old.id);
  end if;
  return new;
end;
$$;

-- AFTER on the parent: new or changed content goes for review.
create or replace function review_parent_after()
returns trigger
language plpgsql
as $$
begin
  if current_user <> 'authenticated' or current_setting('vis.review_bypass', true) = 'on' or auth.uid() is null then
    return null;
  end if;
  if tg_op = 'INSERT'
     or (to_jsonb(new) - review_ignored_columns(tg_table_name)) is distinct from (to_jsonb(old) - review_ignored_columns(tg_table_name)) then
    perform review_touch(tg_table_name, new.id);
  end if;
  return null;
end;
$$;

-- BEFORE on the parts (exercises / programme sessions / template days):
-- the parent's snapshot has to be taken before the part changes.
create or replace function review_part_before()
returns trigger
language plpgsql
as $$
declare
  kind text;
  pid uuid;
  st text;
  auth_id uuid;
  has_snap boolean;
begin
  if current_user <> 'authenticated' or current_setting('vis.review_bypass', true) = 'on' or auth.uid() is null then
    return coalesce(new, old);
  end if;
  if tg_op = 'UPDATE' and (to_jsonb(new) - review_ignored_columns(tg_table_name)) is not distinct from (to_jsonb(old) - review_ignored_columns(tg_table_name)) then
    return new;
  end if;
  if tg_table_name = 'session_exercises' then kind := 'sessions'; pid := coalesce(new.session_id, old.session_id);
  elsif tg_table_name = 'programme_sessions' then kind := 'programmes'; pid := coalesce(new.programme_id, old.programme_id);
  else kind := 'templates'; pid := coalesce(new.template_id, old.template_id);
  end if;
  execute format('select review_status, review_author, review_snapshot is not null from %I where id = $1', kind) into st, auth_id, has_snap using pid;
  if st = 'pending' and not has_snap and auth_id is distinct from auth.uid() and review_is_reviewer(auth.uid()) then
    perform set_config('vis.review_bypass', 'on', true);
    execute format('update %I set review_snapshot = $2, review_edited_by = $3 where id = $1', kind) using pid, review_content(kind, pid), auth.uid();
    perform set_config('vis.review_bypass', 'off', true);
  end if;
  return coalesce(new, old);
end;
$$;

-- AFTER on the parts: the parent goes for review.
create or replace function review_part_after()
returns trigger
language plpgsql
as $$
declare
  kind text;
  pid uuid;
begin
  if current_user <> 'authenticated' or current_setting('vis.review_bypass', true) = 'on' or auth.uid() is null then
    return null;
  end if;
  if tg_op = 'UPDATE' and (to_jsonb(new) - review_ignored_columns(tg_table_name)) is not distinct from (to_jsonb(old) - review_ignored_columns(tg_table_name)) then
    return null;
  end if;
  if tg_table_name = 'session_exercises' then kind := 'sessions'; pid := coalesce(new.session_id, old.session_id);
  elsif tg_table_name = 'programme_sessions' then kind := 'programmes'; pid := coalesce(new.programme_id, old.programme_id);
  else kind := 'templates'; pid := coalesce(new.template_id, old.template_id);
  end if;
  perform review_touch(kind, pid);
  return null;
end;
$$;

do $$
declare t text;
begin
  foreach t in array array['sessions', 'programmes', 'templates'] loop
    execute format('drop trigger if exists review_before on %I', t);
    execute format('create trigger review_before before insert or update on %I for each row execute function review_parent_before()', t);
    execute format('drop trigger if exists review_after on %I', t);
    execute format('create trigger review_after after insert or update on %I for each row execute function review_parent_after()', t);
  end loop;
  foreach t in array array['session_exercises', 'programme_sessions', 'template_defs'] loop
    execute format('drop trigger if exists review_part_before on %I', t);
    execute format('create trigger review_part_before before insert or update or delete on %I for each row execute function review_part_before()', t);
    execute format('drop trigger if exists review_part_after on %I', t);
    execute format('create trigger review_part_after after insert or update or delete on %I for each row execute function review_part_after()', t);
  end loop;
end $$;

-- ── Decisions ───────────────────────────────────────────────────────────
-- p_decision: 'approve' | 'changes' (send back with a note).
create or replace function review_decide(p_kind text, p_id uuid, p_decision text, p_note text default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  my_org uuid;
  item_org uuid;
  author uuid;
  status text;
begin
  if p_kind not in ('sessions', 'programmes', 'templates') or p_decision not in ('approve', 'changes') then
    raise exception 'Bad request' using errcode = '22023';
  end if;
  if not review_is_reviewer(me) then
    raise exception 'Only a reviewer can do this' using errcode = '42501';
  end if;
  select organisation_id into my_org from coaches where id = me;
  if p_kind = 'sessions' then
    select a.organisation_id, s.review_author, s.review_status into item_org, author, status
    from sessions s join athletes a on a.id = s.athlete_id where s.id = p_id;
  else
    execute format('select organisation_id, review_author, review_status from %I where id = $1', p_kind) into item_org, author, status using p_id;
  end if;
  if item_org is null or item_org <> my_org then
    raise exception 'Not found' using errcode = 'P0002';
  end if;
  if author = me then
    raise exception 'Another reviewer needs to check your own work' using errcode = '42501';
  end if;
  if status is null then
    raise exception 'This isn''t waiting for review' using errcode = '22023';
  end if;
  perform set_config('vis.review_bypass', 'on', true);
  execute format('update %I set review_status = $2, review_hold = case when $2 = ''approved'' then false else review_hold end,
                  reviewed_by = $3, reviewed_at = now(), review_note = nullif(btrim(coalesce($4, '''')), ''''), review_seen = false where id = $1', p_kind)
    using p_id, case when p_decision = 'approve' then 'approved' else 'changes' end, me, p_note;
  perform set_config('vis.review_bypass', 'off', true);
  return jsonb_build_object('ok', true, 'author', author);
end;
$$;

-- The author has read the outcome.
create or replace function review_mark_seen(p_kind text, p_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_kind not in ('sessions', 'programmes', 'templates') then return; end if;
  perform set_config('vis.review_bypass', 'on', true);
  execute format('update %I set review_seen = true where id = $1 and review_author = $2', p_kind) using p_id, auth.uid();
  perform set_config('vis.review_bypass', 'off', true);
end;
$$;

revoke all on function review_decide(text, uuid, text, text) from public, anon;
revoke all on function review_mark_seen(text, uuid) from public, anon;
grant execute on function review_decide(text, uuid, text, text) to authenticated;
grant execute on function review_mark_seen(text, uuid) to authenticated;

commit;

-- Check: every row should say true.
select 'coaches.review_mode' as item, exists (select 1 from information_schema.columns where table_name = 'coaches' and column_name = 'review_mode') as ok
union all select 'sessions.review_status', exists (select 1 from information_schema.columns where table_name = 'sessions' and column_name = 'review_status')
union all select 'programmes.review_status', exists (select 1 from information_schema.columns where table_name = 'programmes' and column_name = 'review_status')
union all select 'templates.review_status', exists (select 1 from information_schema.columns where table_name = 'templates' and column_name = 'review_status')
union all select 'review_decide()', exists (select 1 from pg_proc where proname = 'review_decide');
