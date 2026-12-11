-- The short questionnaire at sign-up («Анкета»): main goal, everyday activity, workouts per
-- week and which watch the person has. All of it stays editable in Settings.
-- health: the person's own notes for advice (injuries and limitations, conditions, regular
-- medications, food allergies, food restrictions). Private like the rest of the profile:
-- only the owner reads it (RLS) and the server uses it for that person's advice.
-- onboarded_at: when the person finished (or dismissed) the questionnaire; until then
-- «Сегодня» asks once to fill the gaps.

alter table public.profiles
  add column if not exists goal text
    check (goal is null or goal in ('lose_weight', 'gain_muscle', 'endurance', 'health', 'maintain')),
  add column if not exists activity_level text
    check (activity_level is null or activity_level in ('sedentary', 'light', 'moderate', 'active', 'very_active')),
  add column if not exists training_freq text
    check (training_freq is null or training_freq in ('none', '1-2', '3-4', '5+')),
  add column if not exists device text
    check (device is null or device in ('apple', 'garmin', 'android', 'other', 'none')),
  add column if not exists health jsonb not null default '{}'::jsonb,
  add column if not exists onboarded_at timestamptz;

-- Table-level select already covers new columns; updates are granted column by column.
grant update (goal, activity_level, training_freq, device, health, onboarded_at) on public.profiles to authenticated;
