-- Whether the day's plan was written with last night's sleep. A plan written before the
-- watch synced the night is replaced once when the sleep arrives (before 13:00 local).
alter table public.recommendations add column if not exists had_sleep boolean;
