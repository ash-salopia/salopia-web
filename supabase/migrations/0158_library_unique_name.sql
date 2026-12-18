-- One library exercise per name per organisation. Saving the same new
-- exercise twice in quick succession (e.g. a double-tap on Save) could
-- insert two identical rows, because the "does it exist yet?" check and
-- the insert weren't atomic - that's how Drop Jump and IMTP got doubled.
--
-- Library entries are only presets: sessions, logs and PBs link to an
-- exercise by its name, never to a library row's id, so removing an exact
-- copy loses no training data. Keeps the oldest row of each name.
delete from library_entries l
using library_entries keep
where keep.organisation_id = l.organisation_id
  and lower(btrim(keep.name)) = lower(btrim(l.name))
  and (keep.created_at, keep.id) < (l.created_at, l.id);

create unique index if not exists library_entries_org_name_unique
  on library_entries (organisation_id, lower(btrim(name)));
