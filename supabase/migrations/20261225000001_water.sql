-- Water and other drinks. Logged by hand, or imported from iPhone «Здоровье» (Health Auto
-- Export, one row per day) and Android Health Connect (one row per record).
-- `date` is the person's local day. Alcohol stays in alcohol_drinks.
-- Only the owner reads and writes their rows; the server (advice, imports) uses the service role.

create table public.water_log (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  date date not null,
  logged_at timestamptz not null default now(),
  kind text not null check (kind in ('water', 'sparkling', 'tea', 'tea_milk', 'coffee', 'coffee_milk', 'cocoa', 'juice', 'soda', 'energy', 'sports', 'milk', 'coconut', 'other')),
  volume_ml int not null check (volume_ml between 1 and 10000),
  caffeine_mg int not null default 0 check (caffeine_mg between 0 and 2000),
  kcal int not null default 0 check (kcal between 0 and 5000),
  sugar_g numeric not null default 0 check (sugar_g >= 0 and sugar_g <= 1000),
  source text not null default 'manual' check (source in ('manual', 'apple', 'health_connect')),
  -- Imported rows: the record id (Health Connect) or 'day:<date>' (iPhone daily total).
  ext_key text,
  created_at timestamptz not null default now(),
  constraint water_log_ext unique (user_id, source, ext_key)
);
create index water_log_user_date on public.water_log (user_id, date);

alter table public.water_log enable row level security;

create policy "water: own read" on public.water_log
  for select to authenticated using (user_id = (select auth.uid()));
create policy "water: own insert" on public.water_log
  for insert to authenticated with check (user_id = (select auth.uid()) and source = 'manual');
create policy "water: own update" on public.water_log
  for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "water: own delete" on public.water_log
  for delete to authenticated using (user_id = (select auth.uid()));

grant select, insert, update, delete on public.water_log to authenticated, service_role;
