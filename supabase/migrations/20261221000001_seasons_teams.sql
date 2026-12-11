-- Seasons and team challenges.
--
-- A season is a calendar month. Everyone collects effort points as usual (they are measured
-- against personal goals, so it is fair across people and trackers); the season ranks everyone
-- in «Люди» and gives each person a tier for the month (bronze → diamond). When a month is over,
-- the server writes the results once (season_results) and they stay as trophies.
--
-- Team challenges: two teams (e.g. family against friends) compete on a tracked measure;
-- a team's score is the average per member who accepted, so team size does not matter.

create table public.seasons (
  id text primary key check (id ~ '^\d{4}-\d{2}$'),
  starts_on date not null,
  ends_on date not null,
  players int not null default 0,
  settled_at timestamptz,
  created_at timestamptz not null default now()
);

create table public.season_results (
  season text not null references public.seasons (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  points int not null default 0,
  tier smallint not null default 0 check (tier between 0 and 4),
  rank int,
  players int not null default 0,
  created_at timestamptz not null default now(),
  primary key (season, user_id)
);
create index season_results_user on public.season_results (user_id);

alter table public.seasons enable row level security;
alter table public.season_results enable row level security;

create policy "seasons: read" on public.seasons
  for select to authenticated using (true);
-- Results of people I may see in «Люди» (and my own).
create policy "season_results: read visible" on public.season_results
  for select to authenticated using (public.can_see_person(user_id));

grant select on public.seasons, public.season_results to authenticated;
grant select, insert, update, delete on public.seasons, public.season_results to service_role;

-- Team challenges.
alter table public.challenges
  add column if not exists teams jsonb check (teams is null or (jsonb_typeof(teams) = 'array' and jsonb_array_length(teams) = 2));
alter table public.challenges
  add constraint challenges_teams_metric check (teams is null or (kind = 'metric' and mode = 'most'));
alter table public.challenge_participants
  add column if not exists team smallint check (team is null or team in (1, 2));
