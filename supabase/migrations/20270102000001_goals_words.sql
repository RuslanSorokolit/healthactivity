-- Goals in the person's own words («хочу возраст тела 28»): more measures, the original wording
-- and a short title. Claude reads the text; the forecast lives in params (plan, last, log).
alter table public.goals drop constraint if exists goals_kind_check;
alter table public.goals add constraint goals_kind_check check (
  kind in (
    'weight', 'steps', 'protein', 'sleep', 'calories', 'training',
    'body_age', 'body_fat', 'vo2max', 'rhr', 'hrv', 'alcohol', 'water', 'custom'
  )
);

-- A custom goal («научиться жонглировать») may have no number.
alter table public.goals alter column target_value drop not null;

alter table public.goals add column if not exists wording text
  check (wording is null or (char_length(wording) <= 400 and wording !~ '[<>]'));
alter table public.goals add column if not exists title text
  check (title is null or (char_length(title) <= 120 and title !~ '[<>]'));

-- One active goal per measure, but several custom ones.
drop index if exists public.goals_one_active_per_kind;
create unique index goals_one_active_per_kind on public.goals (user_id, kind) where active and kind <> 'custom';
