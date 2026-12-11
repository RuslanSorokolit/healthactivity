-- Energy and work («Энергия и дела» in «Фокус»): the daily check-in gets drive (desire to act,
-- morning), productivity (how the day went, evening or the next morning) and one main task of
-- the day with whether it got done. Plus one main goal per week. Not a task tracker: one line
-- per day and one per week, to learn how sleep, training, alcohol and the rest affect work.
-- Strictly private: owner-only like the rest of the check-in; never in feeds, groups or push.

alter table public.checkins
  add column if not exists drive smallint check (drive between 1 and 5),
  add column if not exists productivity smallint check (productivity between 1 and 5),
  add column if not exists goal text check (goal is null or char_length(goal) between 1 and 140),
  add column if not exists goal_status text check (goal_status in ('done', 'partly', 'not'));

comment on column public.checkins.drive is 'Drive: desire to act and achieve, 1–5 (morning).';
comment on column public.checkins.productivity is 'How productive the day was, 1–5 (evening or next morning).';
comment on column public.checkins.goal is 'The one main task of the day, set the evening before or in the morning.';
comment on column public.checkins.goal_status is 'Whether the main task got done: done / partly / not.';

create table public.week_goals (
  user_id uuid not null references auth.users (id) on delete cascade,
  -- Monday of the ISO week.
  week_of date not null check (extract(isodow from week_of) = 1),
  text text not null check (char_length(text) between 1 and 140),
  status text check (status in ('done', 'partly', 'not')),
  updated_at timestamptz not null default now(),
  primary key (user_id, week_of)
);
create trigger week_goals_touch before update on public.week_goals
  for each row execute function app_private.touch_updated_at();

alter table public.week_goals enable row level security;
create policy "week_goals: own" on public.week_goals
  for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- This project does not grant table privileges by default (see migration api_grants).
grant select, insert, update, delete on public.week_goals to authenticated, service_role;
