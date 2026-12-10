-- Private alcohol log. Only the owner reads and writes it (never shared with groups);
-- the advice, the weekly patterns and the calorie totals use it on the server.
-- `date` is the evening the drink belongs to (drinks before 06:00 count for the day before).

create table public.alcohol_drinks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  date date not null,
  drank_at timestamptz not null default now(),
  kind text not null check (kind in ('beer', 'wine', 'sparkling', 'spirits', 'cocktail', 'cider', 'other')),
  volume_ml int not null check (volume_ml between 10 and 3000),
  abv numeric not null check (abv > 0 and abv <= 80),
  count int not null default 1 check (count between 1 and 30),
  std_drinks numeric not null check (std_drinks >= 0),
  kcal int not null check (kcal >= 0),
  note text check (note is null or char_length(note) <= 200),
  created_at timestamptz not null default now()
);
create index alcohol_drinks_user_date on public.alcohol_drinks (user_id, date);

alter table public.alcohol_drinks enable row level security;

create policy "alcohol: own read" on public.alcohol_drinks
  for select to authenticated using (user_id = (select auth.uid()));
create policy "alcohol: own insert" on public.alcohol_drinks
  for insert to authenticated with check (user_id = (select auth.uid()));
create policy "alcohol: own update" on public.alcohol_drinks
  for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "alcohol: own delete" on public.alcohol_drinks
  for delete to authenticated using (user_id = (select auth.uid()));

grant select, insert, update, delete on public.alcohol_drinks to authenticated, service_role;
