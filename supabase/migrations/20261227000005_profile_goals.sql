-- Several goals at once (up to 3), e.g. «Сбросить вес» + «Выносливость». profile.goal stays
-- the main one (it sets the calories); goals is the full list in the order chosen.
alter table public.profiles
  add column if not exists goals text[] not null default '{}'
    check (
      cardinality(goals) <= 3
      and goals <@ array['lose_weight', 'gain_muscle', 'endurance', 'health', 'maintain']::text[]
    );

update public.profiles set goals = array[goal] where goal is not null and cardinality(goals) = 0;

grant update (goals) on public.profiles to authenticated;
