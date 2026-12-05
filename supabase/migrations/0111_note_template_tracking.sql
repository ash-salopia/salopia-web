-- ============================================================
-- 0111_note_template_tracking.sql
-- ============================================================
-- Note templates (session_note_templates) previously had no link kept
-- between an applied template and the text it produced - once loaded
-- into a session's Session Notes/Warm-up/Cool-down (or a saved
-- Template/Programme's notes), the text was indistinguishable from
-- anything hand-typed, so editing the template afterward had no way
-- to reach any of the places it had already been used (reported live:
-- "if the template is updated, can we update future templates in
-- existing athletes programmes and any saved programmes?").
--
-- Adds a *_template_id column alongside every notes-shaped column that
-- SessionNotesBlock can apply a template into, stamped at apply-time
-- (only when the field was empty before applying, so the field's
-- entire content is unambiguously "this template, verbatim") and
-- carried forward through every snapshot/copy path (Save as Template,
-- Save as Programme, Load template/programme-session onto an athlete)
-- so the chain survives from a note template all the way down to a
-- real athlete session, however many copies away.
--
-- `on delete set null`: deleting the source template should never
-- block/cascade-delete the sessions/defs that used it - it just means
-- there's nothing left to auto-update them from.
-- ============================================================

alter table sessions
  add column if not exists session_notes_template_id uuid references session_note_templates(id) on delete set null;
alter table sessions
  add column if not exists warmup_notes_template_id uuid references session_note_templates(id) on delete set null;
alter table sessions
  add column if not exists cooldown_notes_template_id uuid references session_note_templates(id) on delete set null;

alter table template_defs
  add column if not exists notes_template_id uuid references session_note_templates(id) on delete set null;

alter table programme_sessions
  add column if not exists notes_template_id uuid references session_note_templates(id) on delete set null;

comment on column sessions.session_notes_template_id is 'Which session_note_templates row session_notes was last applied from verbatim, if any - null once hand-edited since, or if it was never a clean single-template application. Lets "update everywhere" (0111) find this row. Mirrored by warmup_notes_template_id/cooldown_notes_template_id for those two fields.';
comment on column template_defs.notes_template_id is 'Same tracking as sessions.session_notes_template_id (0111), for a saved Template''s single notes field. template_defs has no warm-up/cool-down split (0103/0105 only ever touched sessions), so only the general notes field is tracked here.';
comment on column programme_sessions.notes_template_id is 'Same tracking as template_defs.notes_template_id (0111), for a saved Programme session''s single notes field.';
