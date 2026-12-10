-- Stage 4: focus and brain.
-- Reaction tests (a short psychomotor vigilance test, compared only with the person's own
-- results on the same kind of screen) and focus sessions (a deep-work timer with a rating).
-- Brain habits (morning light, late caffeine, breathing) live in checkins.habits.

create table public.brain_tests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  date date not null,
  taken_at timestamptz not null default now(),
  -- Local clock time of the test as a decimal hour (9:30 → 9.5).
  local_hour numeric(4, 2) not null check (local_hour >= 0 and local_hour < 24),
  -- Touch screens add latency, so results are compared within one kind of screen.
  device text not null check (device in ('touch', 'mouse')),
  duration_s smallint not null check (duration_s between 30 and 600),
  trials smallint not null check (trials between 5 and 400),
  median_ms smallint not null check (median_ms between 100 and 3000),
  -- Mean response speed, 1000 / reaction time (the most sleep-sensitive PVT metric).
  mean_speed numeric(5, 3) not null,
  -- Mean of the slowest 10% of responses.
  slow10_ms smallint not null,
  -- Responses slower than 500 ms.
  lapses smallint not null default 0,
  false_starts smallint not null default 0,
  rts smallint[] not null default '{}',
  created_at timestamptz not null default now()
);
create index brain_tests_user_date on public.brain_tests (user_id, date desc);
alter table public.brain_tests enable row level security;
create policy "brain_tests: read own" on public.brain_tests
  for select to authenticated using (user_id = (select auth.uid()));
create policy "brain_tests: add own" on public.brain_tests
  for insert to authenticated with check (user_id = (select auth.uid()));
create policy "brain_tests: delete own" on public.brain_tests
  for delete to authenticated using (user_id = (select auth.uid()));

create table public.focus_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  date date not null,
  started_at timestamptz not null default now(),
  local_hour numeric(4, 2) not null check (local_hour >= 0 and local_hour < 24),
  planned_min smallint not null check (planned_min between 5 and 180),
  label text check (char_length(label) <= 80),
  status text not null default 'running' check (status in ('running', 'done', 'cancelled')),
  ended_at timestamptz,
  actual_min smallint check (actual_min between 0 and 180),
  -- How well the person could concentrate, 1–5.
  rating smallint check (rating between 1 and 5),
  interruptions smallint check (interruptions between 0 and 20),
  created_at timestamptz not null default now()
);
create unique index focus_sessions_one_running on public.focus_sessions (user_id) where status = 'running';
create index focus_sessions_user_date on public.focus_sessions (user_id, date desc);
alter table public.focus_sessions enable row level security;
create policy "focus_sessions: own" on public.focus_sessions
  for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- ---------------------------------------------------------------------------
-- Grants (this project does not grant table privileges by default)
-- ---------------------------------------------------------------------------

grant select, insert, update, delete on public.brain_tests, public.focus_sessions to service_role;
grant select, insert, delete on public.brain_tests to authenticated;
grant select, insert, delete on public.focus_sessions to authenticated;
grant update (status, ended_at, actual_min, rating, interruptions, label) on public.focus_sessions to authenticated;
