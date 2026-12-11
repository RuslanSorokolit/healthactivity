-- Food by photo, second version: a short tip for the day under each analysed meal.
alter table public.meals add column if not exists tip text check (tip is null or char_length(tip) <= 400);

-- Menstrual cycle (strictly private). Only the owner reads and writes these rows; the
-- server uses them for the person's own advice. Never shown to groups, feeds, «Люди»
-- or in notifications.

-- One row per day with a period (flow) and/or symptoms.
create table public.cycle_days (
  user_id uuid not null references auth.users (id) on delete cascade,
  date date not null,
  flow text check (flow in ('spotting', 'light', 'medium', 'heavy')),
  symptoms text[] not null default '{}',
  source text not null default 'manual' check (source in ('manual', 'apple', 'health_connect')),
  updated_at timestamptz not null default now(),
  primary key (user_id, date),
  check (cardinality(symptoms) <= 16)
);
create trigger cycle_days_touch before update on public.cycle_days
  for each row execute function app_private.touch_updated_at();

-- Whether to take the cycle into account, and the person's own typical lengths.
create table public.cycle_settings (
  user_id uuid primary key references auth.users (id) on delete cascade,
  enabled boolean not null default true,
  cycle_len smallint check (cycle_len is null or cycle_len between 15 and 60),
  period_len smallint check (period_len is null or period_len between 1 and 12),
  hormonal boolean not null default false,
  updated_at timestamptz not null default now()
);
create trigger cycle_settings_touch before update on public.cycle_settings
  for each row execute function app_private.touch_updated_at();

alter table public.cycle_days enable row level security;
alter table public.cycle_settings enable row level security;

create policy "cycle_days: own read" on public.cycle_days
  for select to authenticated using (user_id = (select auth.uid()));
create policy "cycle_days: own insert" on public.cycle_days
  for insert to authenticated with check (user_id = (select auth.uid()));
create policy "cycle_days: own update" on public.cycle_days
  for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "cycle_days: own delete" on public.cycle_days
  for delete to authenticated using (user_id = (select auth.uid()));

create policy "cycle_settings: own read" on public.cycle_settings
  for select to authenticated using (user_id = (select auth.uid()));
create policy "cycle_settings: own insert" on public.cycle_settings
  for insert to authenticated with check (user_id = (select auth.uid()));
create policy "cycle_settings: own update" on public.cycle_settings
  for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "cycle_settings: own delete" on public.cycle_settings
  for delete to authenticated using (user_id = (select auth.uid()));

grant select, insert, update, delete on public.cycle_days, public.cycle_settings to authenticated, service_role;
