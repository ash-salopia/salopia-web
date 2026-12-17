-- Power/Speed exercises inside a Strength session (contrast training,
-- quad sets mixing a box jump or sled sprint with lifts). A
-- power_speed session treats every exercise as Power/Speed already;
-- this flag marks a single exercise in any other session as Power/Speed,
-- so it logs box height / time / distance etc. instead of kg x reps.
alter table session_exercises
  add column if not exists is_power_speed boolean not null default false;
