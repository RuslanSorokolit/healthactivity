-- Stage 3: personal training and nutrition plans built around a goal, and the learning loop:
-- feedback on the daily advice, weekly personal patterns and targets that adapt to the person.

-- ---------------------------------------------------------------------------
-- Plans
-- ---------------------------------------------------------------------------

create table public.plans (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  status text not null default 'generating' check (status in ('generating', 'active', 'failed', 'archived')),
  goal text not null check (goal in ('lose_weight', 'gain_muscle', 'endurance', 'health', 'maintain')),
  -- Answers from the plan form (days per week, equipment, food preferences…).
  params jsonb not null default '{}'::jsonb,
  -- Numbers the app computed: calories, macros, energy estimate, step target.
  targets jsonb not null default '{}'::jsonb,
  -- Claude's plan: summary, principles, weekly focus, nutrition guide.
  content jsonb,
  starts_on date not null,
  weeks smallint not null default 4 check (weeks between 1 and 52),
  model text,
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index plans_one_active on public.plans (user_id) where status = 'active';
create unique index plans_one_generating on public.plans (user_id) where status = 'generating';
create index plans_user_time on public.plans (user_id, created_at desc);
create trigger plans_touch before update on public.plans
  for each row execute function app_private.touch_updated_at();
alter table public.plans enable row level security;
create policy "plans: read own" on public.plans
  for select to authenticated using (user_id = (select auth.uid()));

-- One planned session (or rest day) per plan and date.
create table public.plan_sessions (
  id uuid primary key default gen_random_uuid(),
  plan_id uuid not null references public.plans (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  date date not null,
  week smallint not null,
  kind text not null check (kind in ('run', 'ride', 'walk', 'swim', 'strength', 'hiit', 'mobility', 'rest', 'other')),
  title text not null check (char_length(title) <= 120),
  duration_min smallint not null default 0 check (duration_min between 0 and 600),
  intensity text not null default 'easy' check (intensity in ('rest', 'easy', 'moderate', 'hard')),
  hr_low smallint,
  hr_high smallint,
  details text not null default '',
  exercises jsonb not null default '[]'::jsonb,
  -- The person's own mark, for workouts the watch did not record (or to skip one).
  mark text check (mark in ('done', 'skipped')),
  marked_at timestamptz,
  -- Changed by a weekly review.
  revised boolean not null default false,
  updated_at timestamptz not null default now(),
  unique (plan_id, date)
);
create index plan_sessions_user_date on public.plan_sessions (user_id, date);
create trigger plan_sessions_touch before update on public.plan_sessions
  for each row execute function app_private.touch_updated_at();
alter table public.plan_sessions enable row level security;
create policy "plan_sessions: read own" on public.plan_sessions
  for select to authenticated using (user_id = (select auth.uid()));
create policy "plan_sessions: mark own" on public.plan_sessions
  for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- ---------------------------------------------------------------------------
-- Learning loop
-- ---------------------------------------------------------------------------

-- Thumbs up / down on parts of the daily advice, the weekly review and the plan.
create table public.advice_feedback (
  user_id uuid not null references auth.users (id) on delete cascade,
  date date not null,
  section text not null check (section in ('overall', 'training', 'nutrition', 'sleep', 'focus', 'plan', 'weekly')),
  vote smallint not null check (vote in (-1, 1)),
  reason text check (reason in ('too_hard', 'too_easy', 'no_time', 'not_relevant', 'dislike', 'inaccurate', 'other')),
  comment text check (char_length(comment) <= 300),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, date, section)
);
create trigger advice_feedback_touch before update on public.advice_feedback
  for each row execute function app_private.touch_updated_at();
alter table public.advice_feedback enable row level security;
create policy "advice_feedback: own" on public.advice_feedback
  for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- What the app has learned about a person: weekly stats and targets that adapt.
create table public.learning (
  user_id uuid primary key references auth.users (id) on delete cascade,
  week_of date,
  stats jsonb not null default '{}'::jsonb,
  targets jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);
create trigger learning_touch before update on public.learning
  for each row execute function app_private.touch_updated_at();
alter table public.learning enable row level security;
create policy "learning: read own" on public.learning
  for select to authenticated using (user_id = (select auth.uid()));

-- Personal patterns found in the person's own data ("after 9 000+ steps readiness is higher").
create table public.insights (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  key text not null,
  kind text not null default 'pattern' check (kind in ('pattern', 'target', 'plan')),
  title text not null,
  body text not null,
  data jsonb not null default '{}'::jsonb,
  strength numeric(5, 2) not null default 0,
  status text not null default 'active' check (status in ('active', 'stale', 'hidden')),
  vote smallint check (vote in (-1, 1)),
  first_seen date not null default current_date,
  last_seen date not null default current_date,
  updated_at timestamptz not null default now(),
  unique (user_id, key)
);
create index insights_user_status on public.insights (user_id, status, strength desc);
create trigger insights_touch before update on public.insights
  for each row execute function app_private.touch_updated_at();
alter table public.insights enable row level security;
create policy "insights: read own" on public.insights
  for select to authenticated using (user_id = (select auth.uid()));
create policy "insights: rate own" on public.insights
  for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- ---------------------------------------------------------------------------
-- Grants (this project does not grant table privileges by default)
-- ---------------------------------------------------------------------------

grant select, insert, update, delete on
  public.plans,
  public.plan_sessions,
  public.advice_feedback,
  public.learning,
  public.insights
to service_role;

grant select on
  public.plans,
  public.plan_sessions,
  public.advice_feedback,
  public.learning,
  public.insights
to authenticated;

grant insert, update, delete on public.advice_feedback to authenticated;
grant update (mark, marked_at) on public.plan_sessions to authenticated;
grant update (vote, status) on public.insights to authenticated;
