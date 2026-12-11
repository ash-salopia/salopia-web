-- ============================================================
-- 0154_forum_moderation.sql
-- ============================================================
-- Coach Forum moderation. Every new or edited forum post (threads,
-- replies, feature requests and their comments) is checked as it's
-- saved - no AI, just an editable word list plus link / email / phone
-- spotting:
--   * rival apps, bad language, negative-sounding phrases, links,
--     contact details, possible athlete health details -> FLAGGED
--     (still visible, waits in the admin queue)
--   * offensive words (rules set to "hide"), lots of links, or reports
--     from enough coaches -> HIDDEN (only the author and VIS BUILD
--     admins see it until an admin decides)
-- Coaches can report a post. Admins (coaches.is_app_admin) keep, hide,
-- edit or delete from /forum/moderation and can mute a coach. A muted
-- coach can't post; posting very fast is refused.
--
-- Posts by admins are never checked. Service-role writes (demo seeding)
-- are never checked. Optional AI check (off by default) runs from the
-- app, not here - forum_mod_settings.ai_enabled.
--
-- Safe to re-run. The starter word list is only added the first time,
-- so words an admin has removed don't come back.
-- ============================================================

-- ------------------------------------------------------------
-- Moderation columns on the four kinds of post
-- ------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['forum_threads', 'forum_replies', 'feature_requests', 'feature_request_comments'] loop
    execute format('alter table %I add column if not exists mod_state text check (mod_state in (''flagged'', ''hidden'', ''cleared''))', t);
    execute format('alter table %I add column if not exists mod_reasons text[] not null default ''{}''', t);
    execute format('alter table %I add column if not exists mod_flagged_at timestamptz', t);
    execute format('alter table %I add column if not exists mod_by uuid references coaches(id) on delete set null', t);
    execute format('alter table %I add column if not exists mod_at timestamptz', t);
    execute format('alter table %I add column if not exists mod_notified boolean not null default false', t);
    execute format('alter table %I add column if not exists mod_ai_checked boolean not null default false', t);
    execute format('create index if not exists %I on %I (mod_state) where mod_state in (''flagged'', ''hidden'')', t || '_mod_idx', t);
  end loop;
end $$;

-- Everything already posted counts as checked, so switching the AI
-- check on later doesn't send the whole history through it.
update forum_threads set mod_ai_checked = true where not mod_ai_checked and created_at < now() - interval '2 days';
update forum_replies set mod_ai_checked = true where not mod_ai_checked and created_at < now() - interval '2 days';
update feature_requests set mod_ai_checked = true where not mod_ai_checked and created_at < now() - interval '2 days';
update feature_request_comments set mod_ai_checked = true where not mod_ai_checked and created_at < now() - interval '2 days';

-- ------------------------------------------------------------
-- Settings (one row), word list, mutes, reports, log
-- ------------------------------------------------------------
create table if not exists forum_mod_settings (
  id                int primary key default 1 check (id = 1),
  ai_enabled        boolean not null default false,
  report_hide_count int not null default 3 check (report_hide_count between 1 and 20),
  rate_posts        int not null default 8 check (rate_posts between 2 and 100),
  rate_minutes      int not null default 5 check (rate_minutes between 1 and 120),
  last_summary_on   date,
  updated_at        timestamptz not null default now()
);

create table if not exists forum_mod_rules (
  id         uuid primary key default gen_random_uuid(),
  category   text not null check (category in ('rival', 'negative', 'swear', 'severe', 'health')),
  term       text not null check (length(btrim(term)) between 2 and 80),
  action     text not null default 'flag' check (action in ('flag', 'hide')),
  created_at timestamptz not null default now()
);
create unique index if not exists forum_mod_rules_term_idx on forum_mod_rules (category, lower(term));

create table if not exists forum_mutes (
  coach_id   uuid primary key references coaches(id) on delete cascade,
  until      timestamptz,           -- null = until an admin lifts it
  note       text,
  muted_by   uuid references coaches(id) on delete set null,
  created_at timestamptz not null default now()
);

create table if not exists forum_reports (
  id         uuid primary key default gen_random_uuid(),
  kind       text not null check (kind in ('thread', 'reply', 'request', 'comment')),
  item_id    uuid not null,
  coach_id   uuid not null default auth.uid() references coaches(id) on delete cascade,
  reason     text check (reason is null or length(reason) <= 500),
  created_at timestamptz not null default now(),
  unique (kind, item_id, coach_id)
);
create index if not exists forum_reports_item_idx on forum_reports (kind, item_id);

create table if not exists forum_mod_log (
  id         uuid primary key default gen_random_uuid(),
  kind       text not null,
  item_id    uuid not null,
  author     uuid references coaches(id) on delete set null,
  action     text not null,          -- keep | hide | edit | delete
  note       text,
  excerpt    text,
  reasons    text[] not null default '{}',
  by_coach   uuid references coaches(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists forum_mod_log_created_idx on forum_mod_log (created_at desc);

-- Starter word list - first run only.
insert into forum_mod_rules (category, term, action)
select v.category, v.term, v.action
from (values
  -- Rival coaching apps
  ('rival', 'TrainHeroic', 'flag'), ('rival', 'TeamBuildr', 'flag'), ('rival', 'TrueCoach', 'flag'),
  ('rival', 'Trainerize', 'flag'), ('rival', 'Everfit', 'flag'), ('rival', 'Bridge Athletic', 'flag'),
  ('rival', 'BridgeAthletic', 'flag'), ('rival', 'CoachMePlus', 'flag'), ('rival', 'Smartabase', 'flag'),
  ('rival', 'Volt Athletics', 'flag'), ('rival', 'Exercise.com', 'flag'), ('rival', 'PT Distinction', 'flag'),
  ('rival', 'My PT Hub', 'flag'), ('rival', 'MyPTHub', 'flag'), ('rival', 'CoachRx', 'flag'),
  ('rival', 'Fitbod', 'flag'), ('rival', 'Sportlyzer', 'flag'), ('rival', 'AthleteMonitoring', 'flag'),
  ('rival', 'Kitman Labs', 'flag'), ('rival', 'Teamworks', 'flag'), ('rival', 'Hevy', 'flag'),
  ('rival', 'TrainingPeaks', 'flag'), ('rival', 'Harbiz', 'flag'), ('rival', 'Kahunas', 'flag'),
  -- Negative about the app
  ('negative', 'waste of money', 'flag'), ('negative', 'waste of time', 'flag'), ('negative', 'rip off', 'flag'),
  ('negative', 'ripoff', 'flag'), ('negative', 'scam', 'flag'), ('negative', 'cancel my subscription', 'flag'),
  ('negative', 'cancelling', 'flag'), ('negative', 'canceling', 'flag'), ('negative', 'cancelled my', 'flag'),
  ('negative', 'useless', 'flag'), ('negative', 'rubbish', 'flag'), ('negative', 'garbage', 'flag'),
  ('negative', 'doesn''t work', 'flag'), ('negative', 'does not work', 'flag'), ('negative', 'keeps crashing', 'flag'),
  ('negative', 'so buggy', 'flag'), ('negative', 'full of bugs', 'flag'), ('negative', 'not worth', 'flag'),
  ('negative', 'overpriced', 'flag'), ('negative', 'too expensive', 'flag'), ('negative', 'refund', 'flag'),
  ('negative', 'disappointed', 'flag'), ('negative', 'worst', 'flag'),
  -- Bad language (flag)
  ('swear', 'fuck', 'flag'), ('swear', 'fucking', 'flag'), ('swear', 'fucked', 'flag'), ('swear', 'shit', 'flag'),
  ('swear', 'shite', 'flag'), ('swear', 'shitty', 'flag'), ('swear', 'bollocks', 'flag'), ('swear', 'bastard', 'flag'),
  ('swear', 'wanker', 'flag'), ('swear', 'twat', 'flag'), ('swear', 'prick', 'flag'), ('swear', 'dickhead', 'flag'),
  ('swear', 'arsehole', 'flag'), ('swear', 'asshole', 'flag'), ('swear', 'bitch', 'flag'), ('swear', 'piss off', 'flag'),
  -- Offensive / abuse (hidden straight away)
  ('severe', 'cunt', 'hide'), ('severe', 'nigger', 'hide'), ('severe', 'nigga', 'hide'), ('severe', 'paki', 'hide'),
  ('severe', 'faggot', 'hide'), ('severe', 'fag', 'hide'), ('severe', 'retard', 'hide'), ('severe', 'retarded', 'hide'),
  ('severe', 'spastic', 'hide'), ('severe', 'spaz', 'hide'), ('severe', 'tranny', 'hide'), ('severe', 'kike', 'hide'),
  ('severe', 'chink', 'hide'), ('severe', 'wog', 'hide'), ('severe', 'kill yourself', 'hide'), ('severe', 'kys', 'hide'),
  -- Health words - only flag when the post also identifies someone
  -- (an age, a school, or "my athlete Jake")
  ('health', 'injury', 'flag'), ('health', 'injured', 'flag'), ('health', 'fracture', 'flag'), ('health', 'broken', 'flag'),
  ('health', 'torn', 'flag'), ('health', 'tear', 'flag'), ('health', 'ACL', 'flag'), ('health', 'MCL', 'flag'),
  ('health', 'concussion', 'flag'), ('health', 'concussed', 'flag'), ('health', 'diagnosed', 'flag'), ('health', 'diagnosis', 'flag'),
  ('health', 'surgery', 'flag'), ('health', 'operation', 'flag'), ('health', 'scan', 'flag'), ('health', 'MRI', 'flag'),
  ('health', 'x-ray', 'flag'), ('health', 'condition', 'flag'), ('health', 'asthma', 'flag'), ('health', 'diabetes', 'flag'),
  ('health', 'diabetic', 'flag'), ('health', 'epilepsy', 'flag'), ('health', 'ADHD', 'flag'), ('health', 'autism', 'flag'),
  ('health', 'autistic', 'flag'), ('health', 'eating disorder', 'flag'), ('health', 'anorexia', 'flag'), ('health', 'bulimia', 'flag'),
  ('health', 'depression', 'flag'), ('health', 'anxiety', 'flag'), ('health', 'self-harm', 'flag'), ('health', 'mental health', 'flag'),
  ('health', 'medication', 'flag'), ('health', 'Osgood', 'flag'), ('health', 'Sever''s', 'flag'), ('health', 'pregnant', 'flag'),
  ('health', 'safeguarding', 'flag')
) as v(category, term, action)
where not exists (select 1 from forum_mod_settings)
on conflict do nothing;

insert into forum_mod_settings (id) values (1) on conflict (id) do nothing;

-- ------------------------------------------------------------
-- Helpers
-- ------------------------------------------------------------
create or replace function forum_mod_table(p_kind text) returns text
language sql immutable set search_path = public as $$
  select case p_kind
    when 'thread'  then 'forum_threads'
    when 'reply'   then 'forum_replies'
    when 'request' then 'feature_requests'
    when 'comment' then 'feature_request_comments'
  end
$$;

-- The text that gets checked. Journal Club references (often a link to
-- a paper) aren't checked.
create or replace function forum_mod_text(p_table text, r jsonb) returns text
language sql immutable set search_path = public as $$
  select case p_table
    when 'forum_threads'    then concat_ws(E'\n', r->>'title', r->>'body', r->>'jc_takeaways')
    when 'feature_requests' then concat_ws(E'\n', r->>'title', r->>'description')
    else coalesce(r->>'body', '')
  end
$$;

create or replace function forum_regex_escape(p text) returns text
language sql immutable set search_path = public as $$
  select regexp_replace(p, '([.^$*+?()\[\]{}|\\/-])', '\\\1', 'g')
$$;

-- The check itself: plain-English reasons, and whether to hide.
create or replace function forum_screen(p_text text)
returns table (reasons text[], hide boolean)
language plpgsql stable security definer set search_path = public as $$
declare
  t text := lower(coalesce(p_text, ''));
  r record;
  v_reasons text[] := '{}';
  v_hide boolean := false;
  v_health boolean := false;
  v_links int;
begin
  if btrim(t) = '' then
    return query select v_reasons, false;
    return;
  end if;

  for r in select category, term, action from forum_mod_rules order by category, term loop
    if t ~ ('(^|[^[:alnum:]_])' || forum_regex_escape(lower(btrim(r.term))) || '($|[^[:alnum:]_])') then
      if r.category = 'health' then
        v_health := true;
        continue;
      end if;
      v_reasons := v_reasons || case r.category
        when 'rival'    then 'Mentions another app: ' || r.term
        when 'negative' then 'Sounds negative: "' || r.term || '"'
        when 'swear'    then 'Bad language'
        when 'severe'   then 'Offensive language'
        else r.term
      end;
      if r.action = 'hide' then v_hide := true; end if;
    end if;
  end loop;

  -- Links (research sites and our own are fine)
  select count(*) into v_links
  from regexp_matches(regexp_replace(t, '[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}', ' ', 'g'), '(https?://[^[:space:]<>"]+|www\.[^[:space:]<>"]+|[a-z0-9-]+\.(?:com|co\.uk|io|app|net|org|uk|me|ly|ai|fit|coach)(?:/[^[:space:]<>"]*)?)', 'g') as m(x)
  where m.x[1] !~ '(doi\.org|ncbi\.nlm\.nih\.gov|pubmed|sciencedirect|springer|wiley|tandfonline|lww\.com|bmj\.com|frontiersin|mdpi|researchgate|scholar\.google|nsca\.com|ukstrengthcoach|visbuild|vis-build|salopia)';
  if v_links >= 3 then
    v_reasons := v_reasons || 'Lots of links (looks like spam)'::text;
    v_hide := true;
  elsif v_links > 0 then
    v_reasons := v_reasons || 'Contains a link'::text;
  end if;

  if t ~ '[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}' then
    v_reasons := v_reasons || 'Contains an email address'::text;
  end if;
  if t ~ '(\+44[[:space:]]?(\(0\))?[[:space:]]?7[0-9]{3}|(^|[^0-9])07[0-9]{3})[[:space:]-]?[0-9]{3}[[:space:]-]?[0-9]{3}'
     or t ~ '\+[0-9]{1,3}[[:space:]-]?[0-9][0-9[:space:]-]{8,}[0-9]' then
    v_reasons := v_reasons || 'Contains a phone number'::text;
  end if;

  -- A health word AND something that identifies the person.
  if v_health and (
       t ~ '(^|[^0-9])[0-9]{1,2}[[:space:]]?(yo|y/o|yr old|yrs old|year old|years old|year-old)($|[^[:alnum:]])'
    or t ~ '(^|[^[:alnum:]])aged?[[:space:]][0-9]{1,2}($|[^0-9])'
    or t ~ '(^|[^[:alnum:]])year[[:space:]][0-9]{1,2}($|[^0-9])'
    or p_text ~ '[A-Z][a-z]+[[:space:]](High School|School|Grammar|Academy|College)($|[^[:alnum:]])'
    or p_text ~ '(^|[^[:alnum:]])([Aa]thlete|[Pp]layer|[Cc]lient|[Pp]upil|lad|girl|boy|son|daughter|kid)s?,?[[:space:]]((called|named)[[:space:]])?[A-Z][a-z]{2,}'
  ) then
    v_reasons := v_reasons || 'Might identify an athlete''s health details'::text;
  end if;

  return query select array(select distinct x from unnest(v_reasons) x order by x), v_hide;
end;
$$;

-- Muted coaches can't post or edit; posting very fast is refused.
create or replace function forum_mod_can_post(p_insert boolean) returns void
language plpgsql stable security definer set search_path = public as $$
declare
  v_mute forum_mutes;
  v_s forum_mod_settings;
  v_n int;
begin
  select * into v_mute from forum_mutes where coach_id = auth.uid() and (until is null or until > now());
  if found then
    if v_mute.until is null then
      raise exception 'You can''t post in the Coach Forum at the moment. Contact VIS BUILD if you think this is a mistake.';
    end if;
    raise exception 'You can''t post in the Coach Forum until %.', to_char(v_mute.until, 'FMDD Mon YYYY');
  end if;
  if not p_insert then return; end if;
  select * into v_s from forum_mod_settings where id = 1;
  select (select count(*) from forum_threads where coach_id = auth.uid() and created_at > now() - make_interval(mins => coalesce(v_s.rate_minutes, 5)))
       + (select count(*) from forum_replies where coach_id = auth.uid() and created_at > now() - make_interval(mins => coalesce(v_s.rate_minutes, 5)))
       + (select count(*) from feature_requests where coach_id = auth.uid() and created_at > now() - make_interval(mins => coalesce(v_s.rate_minutes, 5)))
       + (select count(*) from feature_request_comments where coach_id = auth.uid() and created_at > now() - make_interval(mins => coalesce(v_s.rate_minutes, 5)))
    into v_n;
  if v_n >= coalesce(v_s.rate_posts, 8) then
    raise exception 'You''re posting very quickly - wait a few minutes and try again.';
  end if;
end;
$$;

-- ------------------------------------------------------------
-- The trigger on each post table (runs as the coach; signed-in writes
-- only, so service-role and admin-RPC writes pass straight through).
-- ------------------------------------------------------------
create or replace function forum_mod_before() returns trigger
language plpgsql set search_path = public as $$
declare
  v_admin boolean;
  v_new text;
  v_res record;
  v_keep text[];
begin
  if current_user <> 'authenticated' then
    return new;
  end if;
  v_admin := is_platform_admin();

  -- Only admins (through forum_moderate) change the moderation columns.
  if not v_admin then
    if tg_op = 'UPDATE' then
      new.mod_state := old.mod_state; new.mod_reasons := old.mod_reasons; new.mod_flagged_at := old.mod_flagged_at;
      new.mod_by := old.mod_by; new.mod_at := old.mod_at; new.mod_notified := old.mod_notified;
      new.mod_ai_checked := old.mod_ai_checked;
    else
      new.mod_state := null; new.mod_reasons := '{}'; new.mod_flagged_at := null;
      new.mod_by := null; new.mod_at := null; new.mod_notified := false; new.mod_ai_checked := false;
    end if;
  end if;

  v_new := forum_mod_text(tg_table_name, to_jsonb(new));
  if tg_op = 'UPDATE' and v_new is not distinct from forum_mod_text(tg_table_name, to_jsonb(old)) then
    return new; -- votes, pins, status, activity - nothing to check
  end if;
  if v_admin then
    return new;
  end if;

  perform forum_mod_can_post(tg_op = 'INSERT');

  new.mod_ai_checked := false;
  select * into v_res from forum_screen(v_new);
  if coalesce(array_length(v_res.reasons, 1), 0) = 0 then
    return new;
  end if;

  -- Keep reasons that came from reports or the AI check.
  v_keep := array(select x from unnest(coalesce(new.mod_reasons, '{}')) x where x like 'Reported by%' or x like 'AI:%');
  new.mod_reasons := v_keep || v_res.reasons;
  if v_res.hide then
    if new.mod_state is distinct from 'hidden' then new.mod_notified := false; end if;
    new.mod_state := 'hidden';
  elsif new.mod_state is null or new.mod_state = 'cleared' then
    new.mod_state := 'flagged';
  end if;
  new.mod_flagged_at := now();
  return new;
end;
$$;

do $$
declare t text;
begin
  foreach t in array array['forum_threads', 'forum_replies', 'feature_requests', 'feature_request_comments'] loop
    execute format('drop trigger if exists %I on %I', t || '_mod', t);
    execute format('create trigger %I before insert or update on %I for each row execute function forum_mod_before()', t || '_mod', t);
  end loop;
end $$;

-- ------------------------------------------------------------
-- Reports: flag straight away; hide once enough coaches report it
-- (counting reports since an admin last decided).
-- ------------------------------------------------------------
create or replace function forum_report_after() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_table text := forum_mod_table(new.kind);
  v_row jsonb;
  v_author uuid;
  v_n int;
  v_lim int;
  v_reasons text[];
begin
  execute format('select to_jsonb(x) from %I x where id = $1', v_table) into v_row using new.item_id;
  v_author := (v_row->>'coach_id')::uuid;
  if v_author is null or v_author = new.coach_id then
    return null;
  end if;
  select count(*) into v_n from forum_reports
   where kind = new.kind and item_id = new.item_id and coach_id <> v_author
     and created_at > coalesce((v_row->>'mod_at')::timestamptz, '-infinity');
  select report_hide_count into v_lim from forum_mod_settings where id = 1;
  v_reasons := array(select x from jsonb_array_elements_text(coalesce(v_row->'mod_reasons', '[]')) x where x not like 'Reported by%')
    || case when v_n = 1 then 'Reported by 1 coach' else format('Reported by %s coaches', v_n) end;
  execute format(
    'update %I set mod_reasons = $2, mod_flagged_at = now(),
       mod_notified = case when $3 and mod_state is distinct from ''hidden'' then false else mod_notified end,
       mod_state = case when $3 or mod_state = ''hidden'' then ''hidden'' else ''flagged'' end
     where id = $1', v_table)
  using new.item_id, v_reasons, v_n >= coalesce(v_lim, 3);
  return null;
end;
$$;

drop trigger if exists forum_reports_after on forum_reports;
create trigger forum_reports_after after insert on forum_reports
  for each row execute function forum_report_after();

-- ------------------------------------------------------------
-- Admin actions: keep | hide | edit | delete. Returns the author so the
-- app can send them a note.
-- ------------------------------------------------------------
create or replace function forum_moderate(p_kind text, p_id uuid, p_action text, p_note text default null, p_text text default null)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_table text := forum_mod_table(p_kind);
  v_row jsonb;
  v_author uuid;
  v_col text;
begin
  if not is_platform_admin() then
    raise exception 'Only VIS BUILD admins can moderate the forum';
  end if;
  if v_table is null then raise exception 'Unknown post type'; end if;
  if p_action not in ('keep', 'hide', 'edit', 'delete') then raise exception 'Unknown action'; end if;

  execute format('select to_jsonb(x) from %I x where id = $1', v_table) into v_row using p_id;
  if v_row is null then raise exception 'That post has already been removed'; end if;
  v_author := (v_row->>'coach_id')::uuid;

  if p_action = 'delete' then
    execute format('delete from %I where id = $1', v_table) using p_id;
  elsif p_action = 'edit' then
    if p_text is null or btrim(p_text) = '' then raise exception 'The post can''t be empty'; end if;
    v_col := case v_table when 'feature_requests' then 'description' else 'body' end;
    execute format('update %I set %I = $2, mod_state = ''cleared'', mod_by = auth.uid(), mod_at = now(), mod_notified = true%s where id = $1',
      v_table, v_col, case when v_table in ('forum_threads', 'forum_replies') then ', edited_at = now()' else '' end)
      using p_id, btrim(p_text);
  else
    execute format('update %I set mod_state = $2, mod_by = auth.uid(), mod_at = now(), mod_notified = true where id = $1', v_table)
      using p_id, case p_action when 'keep' then 'cleared' else 'hidden' end;
  end if;

  insert into forum_mod_log (kind, item_id, author, action, note, excerpt, reasons, by_coach)
  values (p_kind, p_id, v_author, p_action, nullif(btrim(coalesce(p_note, '')), ''),
          left(forum_mod_text(v_table, v_row), 400),
          array(select jsonb_array_elements_text(coalesce(v_row->'mod_reasons', '[]'))), auth.uid());
  return v_author;
end;
$$;

-- Try a piece of text against the word list (admin page).
create or replace function forum_screen_preview(p_text text)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_res record;
begin
  if not is_platform_admin() then raise exception 'Only VIS BUILD admins'; end if;
  select * into v_res from forum_screen(p_text);
  return jsonb_build_object('reasons', to_jsonb(v_res.reasons), 'hide', v_res.hide);
end;
$$;

revoke all on function forum_screen(text) from public, anon;
grant execute on function forum_screen(text) to authenticated; -- the post trigger runs as the coach
revoke all on function forum_mod_can_post(boolean) from public, anon;
grant execute on function forum_mod_can_post(boolean) to authenticated;
revoke all on function forum_mod_before() from public, anon, authenticated;
revoke all on function forum_report_after() from public, anon, authenticated;
revoke all on function forum_moderate(text, uuid, text, text, text) from public, anon;
grant execute on function forum_moderate(text, uuid, text, text, text) to authenticated;
revoke all on function forum_screen_preview(text) from public, anon;
grant execute on function forum_screen_preview(text) to authenticated;

-- ------------------------------------------------------------
-- RLS
-- ------------------------------------------------------------
-- Hidden posts: only the author and admins see them.
drop policy if exists "Any active coach reads threads" on forum_threads;
create policy "Any active coach reads threads" on forum_threads
  for select using (is_active_coach() and (mod_state is distinct from 'hidden' or coach_id = auth.uid() or is_platform_admin()));
drop policy if exists "Any active coach reads replies" on forum_replies;
create policy "Any active coach reads replies" on forum_replies
  for select using (is_active_coach() and (mod_state is distinct from 'hidden' or coach_id = auth.uid() or is_platform_admin()));
drop policy if exists "Any active coach reads requests" on feature_requests;
create policy "Any active coach reads requests" on feature_requests
  for select using (is_active_coach() and (mod_state is distinct from 'hidden' or coach_id = auth.uid() or is_platform_admin()));
drop policy if exists "Any active coach reads comments" on feature_request_comments;
create policy "Any active coach reads comments" on feature_request_comments
  for select using (is_active_coach() and (mod_state is distinct from 'hidden' or coach_id = auth.uid() or is_platform_admin()));

alter table forum_mod_settings enable row level security;
alter table forum_mod_rules    enable row level security;
alter table forum_mutes        enable row level security;
alter table forum_reports      enable row level security;
alter table forum_mod_log      enable row level security;

drop policy if exists "Admin manages forum moderation settings" on forum_mod_settings;
create policy "Admin manages forum moderation settings" on forum_mod_settings
  for all using (is_platform_admin()) with check (is_platform_admin());

drop policy if exists "Admin manages forum word list" on forum_mod_rules;
create policy "Admin manages forum word list" on forum_mod_rules
  for all using (is_platform_admin()) with check (is_platform_admin());

drop policy if exists "Admin manages forum mutes" on forum_mutes;
create policy "Admin manages forum mutes" on forum_mutes
  for all using (is_platform_admin()) with check (is_platform_admin());
drop policy if exists "Coach sees own forum mute" on forum_mutes;
create policy "Coach sees own forum mute" on forum_mutes
  for select using (coach_id = auth.uid());

drop policy if exists "Coach reports as themselves" on forum_reports;
create policy "Coach reports as themselves" on forum_reports
  for insert with check (coach_id = auth.uid() and is_active_coach());
drop policy if exists "Coach sees own reports, admin sees all" on forum_reports;
create policy "Coach sees own reports, admin sees all" on forum_reports
  for select using (coach_id = auth.uid() or is_platform_admin());
drop policy if exists "Admin removes reports" on forum_reports;
create policy "Admin removes reports" on forum_reports
  for delete using (is_platform_admin());

drop policy if exists "Admin reads moderation log" on forum_mod_log;
create policy "Admin reads moderation log" on forum_mod_log
  for select using (is_platform_admin());

-- ------------------------------------------------------------
-- Check: expect 4 post tables with mod_state, 5 new tables, 1 settings row
-- ------------------------------------------------------------
select 'post tables with mod_state' as what, count(*)::text as value
  from information_schema.columns
 where table_schema = 'public' and column_name = 'mod_state'
   and table_name in ('forum_threads', 'forum_replies', 'feature_requests', 'feature_request_comments')
union all
select 'new tables', count(*)::text from information_schema.tables
 where table_schema = 'public' and table_name in ('forum_mod_settings', 'forum_mod_rules', 'forum_mutes', 'forum_reports', 'forum_mod_log')
union all
select 'words in list', count(*)::text from forum_mod_rules
union all
select 'settings row', count(*)::text from forum_mod_settings;
