-- Group names are seen by every member, so they follow the same plain-text rule as
-- people's names (no angle brackets). NOT VALID: checks every new or renamed group
-- without failing on a test group that may still exist.
alter table public.groups
  add constraint groups_name_plain check (name !~ '[<>]') not valid;
