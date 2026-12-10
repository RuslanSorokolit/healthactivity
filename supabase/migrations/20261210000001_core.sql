-- Health Activities: core schema.
-- Every user-owned table carries user_id and is protected by RLS.
-- Tables filled by the sync (daily metrics, sleep, activities, scores, recommendations)
-- are readable by their owner and written only by the server with the secret key.

create extension if not exists pg_net with schema extensions;
create extension if not exists pg_cron;

create schema if not exists app_private;
revoke all on schema app_private from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

create or replace function app_private.touch_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- Source priority when two trackers report the same metric for one day.
create or replace function app_private.source_rank(p_source text)
returns int
language sql
immutable
set search_path = ''
as $$
  select case p_source
    when 'garmin' then 1
    when 'apple_health' then 2
    when 'manual' then 3
    else 9
  end;
$$;

-- ---------------------------------------------------------------------------
-- Profiles and invites
-- ---------------------------------------------------------------------------

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text not null default '',
  timezone text not null default 'Asia/Kuala_Lumpur',
  sex text check (sex in ('male', 'female')),
  birth_year int check (birth_year between 1900 and 2100),
  height_cm numeric(5, 1) check (height_cm between 50 and 260),
  sync_hour smallint not null default 7 check (sync_hour between 0 and 21),
  ai_settings jsonb not null default '{}'::jsonb,
  is_admin boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create or replace function app_private.validate_profile()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  -- Raises "time zone ... not recognized" for an invalid zone name.
  perform now() at time zone new.timezone;
  return new;
end;
$$;

create trigger profiles_validate before insert or update of timezone on public.profiles
  for each row execute function app_private.validate_profile();
create trigger profiles_touch before update on public.profiles
  for each row execute function app_private.touch_updated_at();

alter table public.profiles enable row level security;
create policy "profiles: read own" on public.profiles
  for select to authenticated using (id = (select auth.uid()));
create policy "profiles: update own" on public.profiles
  for update to authenticated using (id = (select auth.uid())) with check (id = (select auth.uid()));
-- Users may change only these columns; is_admin and ids stay server-controlled.
revoke insert, update, delete on public.profiles from anon, authenticated;
grant update (display_name, timezone, sex, birth_year, height_cm, sync_hour, ai_settings)
  on public.profiles to authenticated;

create table public.invites (
  code text primary key check (length(code) >= 16),
  email text,
  make_admin boolean not null default false,
  note text,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  expires_at timestamptz default (now() + interval '14 days'),
  used_by uuid references auth.users (id) on delete set null,
  used_at timestamptz
);
alter table public.invites enable row level security;
-- No policies: invites are managed by the server only.

-- Registration is invite-only and enforced here, so it holds even for direct API sign-ups.
create or replace function app_private.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code text := new.raw_user_meta_data ->> 'invite_code';
  v_invite public.invites%rowtype;
begin
  select * into v_invite
  from public.invites
  where code = v_code
    and used_at is null
    and (expires_at is null or expires_at > now())
  for update;

  if not found then
    raise exception 'invite_required' using errcode = 'P0001';
  end if;
  if v_invite.email is not null and lower(v_invite.email) <> lower(new.email) then
    raise exception 'invite_email_mismatch' using errcode = 'P0001';
  end if;

  update public.invites set used_by = new.id, used_at = now() where code = v_code;

  insert into public.profiles (id, display_name, is_admin)
  values (
    new.id,
    coalesce(nullif(new.raw_user_meta_data ->> 'display_name', ''), split_part(new.email, '@', 1)),
    v_invite.make_admin
  );
  return new;
end;
$$;

create trigger on_auth_user_created after insert on auth.users
  for each row execute function app_private.handle_new_user();

-- ---------------------------------------------------------------------------
-- Tracker connections (Garmin now, Apple Health later)
-- ---------------------------------------------------------------------------

create table public.source_connections (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  source text not null check (source in ('garmin', 'apple_health')),
  status text not null default 'active' check (status in ('active', 'error', 'expired', 'disconnected')),
  secret_id uuid,
  key_expires_on date,
  last_sync_at timestamptz,
  last_success_at timestamptz,
  last_error text,
  backfilled_from date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, source)
);
create trigger source_connections_touch before update on public.source_connections
  for each row execute function app_private.touch_updated_at();
alter table public.source_connections enable row level security;
create policy "connections: read own" on public.source_connections
  for select to authenticated using (user_id = (select auth.uid()));
revoke insert, update, delete on public.source_connections from anon, authenticated;

-- Secrets (Garmin personal API keys) live encrypted in Supabase Vault.
create or replace function public.set_source_secret(p_user uuid, p_source text, p_secret text, p_expires_on date)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_secret_id uuid;
  v_name text := 'source:' || p_source || ':' || p_user::text;
begin
  select secret_id into v_secret_id
  from public.source_connections
  where user_id = p_user and source = p_source;

  if v_secret_id is not null and exists (select 1 from vault.secrets where id = v_secret_id) then
    perform vault.update_secret(v_secret_id, p_secret);
  else
    delete from vault.secrets where name = v_name;
    v_secret_id := vault.create_secret(p_secret, v_name, 'Tracker key for ' || p_source);
  end if;

  insert into public.source_connections (user_id, source, status, secret_id, key_expires_on, last_error)
  values (p_user, p_source, 'active', v_secret_id, p_expires_on, null)
  on conflict (user_id, source) do update
    set status = 'active', secret_id = excluded.secret_id,
        key_expires_on = excluded.key_expires_on, last_error = null;
  return v_secret_id;
end;
$$;

create or replace function public.get_source_secret(p_user uuid, p_source text)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select ds.decrypted_secret
  from public.source_connections c
  join vault.decrypted_secrets ds on ds.id = c.secret_id
  where c.user_id = p_user and c.source = p_source;
$$;

create or replace function public.delete_source_secret(p_user uuid, p_source text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_secret_id uuid;
begin
  select secret_id into v_secret_id from public.source_connections
  where user_id = p_user and source = p_source;
  if v_secret_id is not null then
    delete from vault.secrets where id = v_secret_id;
  end if;
  update public.source_connections
    set status = 'disconnected', secret_id = null, last_error = null
  where user_id = p_user and source = p_source;
end;
$$;

revoke execute on function public.set_source_secret(uuid, text, text, date) from public, anon, authenticated;
revoke execute on function public.get_source_secret(uuid, text) from public, anon, authenticated;
revoke execute on function public.delete_source_secret(uuid, text) from public, anon, authenticated;
grant execute on function public.set_source_secret(uuid, text, text, date) to service_role;
grant execute on function public.get_source_secret(uuid, text) to service_role;
grant execute on function public.delete_source_secret(uuid, text) to service_role;

-- Raw tracker responses, one row per record (day or activity), so mapping can be re-run later.
create table public.raw_records (
  user_id uuid not null references auth.users (id) on delete cascade,
  source text not null,
  kind text not null,
  record_key text not null,
  record_date date,
  payload jsonb not null,
  fetched_at timestamptz not null default now(),
  primary key (user_id, source, kind, record_key)
);
alter table public.raw_records enable row level security;
-- No policies: server only.

-- ---------------------------------------------------------------------------
-- Unified health data model
-- ---------------------------------------------------------------------------

create table public.daily_metrics (
  user_id uuid not null references auth.users (id) on delete cascade,
  date date not null,
  source text not null,
  steps int,
  step_goal int,
  distance_m numeric,
  active_kcal int,
  total_kcal int,
  intensity_moderate_min int,
  intensity_vigorous_min int,
  floors int,
  resting_hr int,
  min_hr int,
  max_hr int,
  hrv_ms numeric(6, 1),
  hrv_method text check (hrv_method in ('rmssd', 'sdnn')),
  hrv_status text,
  hrv_weekly_avg numeric(6, 1),
  hrv_baseline_low numeric(6, 1),
  hrv_baseline_high numeric(6, 1),
  stress_avg int,
  body_battery_high int,
  body_battery_low int,
  body_battery_charged int,
  body_battery_drained int,
  spo2_avg numeric(4, 1),
  respiration_avg numeric(4, 1),
  extras jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  primary key (user_id, date, source)
);
create index daily_metrics_user_date on public.daily_metrics (user_id, date desc);

create table public.sleep_sessions (
  user_id uuid not null references auth.users (id) on delete cascade,
  date date not null, -- the morning the sleep ended
  source text not null,
  start_at timestamptz,
  end_at timestamptz,
  bedtime_local time,
  wake_local time,
  total_min int,
  deep_min int,
  light_min int,
  rem_min int,
  awake_min int,
  score int,
  need_min int,
  avg_hr numeric(5, 1),
  avg_spo2 numeric(4, 1),
  lowest_spo2 numeric(4, 1),
  avg_respiration numeric(4, 1),
  avg_stress numeric(5, 1),
  awake_count int,
  extras jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  primary key (user_id, date, source)
);
create index sleep_sessions_user_date on public.sleep_sessions (user_id, date desc);

create table public.activities (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  source text not null,
  source_record_id text not null,
  type text not null, -- run, ride, walk, hike, swim, strength, hiit, mobility, other
  source_type text,
  name text,
  start_at timestamptz,
  local_date date not null,
  duration_s int,
  moving_s int,
  distance_m numeric,
  kcal int,
  avg_hr int,
  max_hr int,
  hr_zones_s int[],
  training_load numeric(7, 1),
  aerobic_te numeric(3, 1),
  anaerobic_te numeric(3, 1),
  elevation_gain_m numeric,
  extras jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  unique (user_id, source, source_record_id)
);
create index activities_user_date on public.activities (user_id, local_date desc);

create table public.body_measurements (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  source text not null default 'manual',
  source_record_id text not null default gen_random_uuid()::text,
  measured_at timestamptz not null default now(),
  date date not null,
  weight_kg numeric(5, 2) check (weight_kg between 20 and 400),
  body_fat_pct numeric(4, 1) check (body_fat_pct between 2 and 75),
  muscle_mass_kg numeric(5, 2),
  waist_cm numeric(5, 1) check (waist_cm between 30 and 250),
  note text,
  created_at timestamptz not null default now(),
  unique (user_id, source, source_record_id)
);
create index body_measurements_user_date on public.body_measurements (user_id, date desc);

alter table public.daily_metrics enable row level security;
alter table public.sleep_sessions enable row level security;
alter table public.activities enable row level security;
alter table public.body_measurements enable row level security;

create policy "daily_metrics: read own" on public.daily_metrics
  for select to authenticated using (user_id = (select auth.uid()));
create policy "sleep: read own" on public.sleep_sessions
  for select to authenticated using (user_id = (select auth.uid()));
create policy "activities: read own" on public.activities
  for select to authenticated using (user_id = (select auth.uid()));
revoke insert, update, delete on public.daily_metrics, public.sleep_sessions, public.activities
  from anon, authenticated;

-- Body measurements: users manage their own manual entries.
create policy "body: read own" on public.body_measurements
  for select to authenticated using (user_id = (select auth.uid()));
create policy "body: insert own manual" on public.body_measurements
  for insert to authenticated with check (user_id = (select auth.uid()) and source = 'manual');
create policy "body: update own manual" on public.body_measurements
  for update to authenticated using (user_id = (select auth.uid()) and source = 'manual')
  with check (user_id = (select auth.uid()) and source = 'manual');
create policy "body: delete own manual" on public.body_measurements
  for delete to authenticated using (user_id = (select auth.uid()) and source = 'manual');

-- One row per user and day, each metric taken from the highest-priority source that has it.
create or replace view public.v_daily
with (security_invoker = true)
as
select
  user_id,
  date,
  (array_agg(steps order by app_private.source_rank(source)) filter (where steps is not null))[1] as steps,
  (array_agg(step_goal order by app_private.source_rank(source)) filter (where step_goal is not null))[1] as step_goal,
  (array_agg(active_kcal order by app_private.source_rank(source)) filter (where active_kcal is not null))[1] as active_kcal,
  (array_agg(total_kcal order by app_private.source_rank(source)) filter (where total_kcal is not null))[1] as total_kcal,
  (array_agg(intensity_moderate_min order by app_private.source_rank(source)) filter (where intensity_moderate_min is not null))[1] as intensity_moderate_min,
  (array_agg(intensity_vigorous_min order by app_private.source_rank(source)) filter (where intensity_vigorous_min is not null))[1] as intensity_vigorous_min,
  (array_agg(floors order by app_private.source_rank(source)) filter (where floors is not null))[1] as floors,
  (array_agg(resting_hr order by app_private.source_rank(source)) filter (where resting_hr is not null))[1] as resting_hr,
  (array_agg(hrv_ms order by app_private.source_rank(source)) filter (where hrv_ms is not null))[1] as hrv_ms,
  (array_agg(hrv_method order by app_private.source_rank(source)) filter (where hrv_ms is not null))[1] as hrv_method,
  (array_agg(hrv_status order by app_private.source_rank(source)) filter (where hrv_status is not null))[1] as hrv_status,
  (array_agg(hrv_baseline_low order by app_private.source_rank(source)) filter (where hrv_baseline_low is not null))[1] as hrv_baseline_low,
  (array_agg(hrv_baseline_high order by app_private.source_rank(source)) filter (where hrv_baseline_high is not null))[1] as hrv_baseline_high,
  (array_agg(stress_avg order by app_private.source_rank(source)) filter (where stress_avg is not null))[1] as stress_avg,
  (array_agg(body_battery_high order by app_private.source_rank(source)) filter (where body_battery_high is not null))[1] as body_battery_high,
  (array_agg(body_battery_low order by app_private.source_rank(source)) filter (where body_battery_low is not null))[1] as body_battery_low,
  (array_agg(body_battery_charged order by app_private.source_rank(source)) filter (where body_battery_charged is not null))[1] as body_battery_charged,
  (array_agg(body_battery_drained order by app_private.source_rank(source)) filter (where body_battery_drained is not null))[1] as body_battery_drained,
  (array_agg(spo2_avg order by app_private.source_rank(source)) filter (where spo2_avg is not null))[1] as spo2_avg,
  (array_agg(respiration_avg order by app_private.source_rank(source)) filter (where respiration_avg is not null))[1] as respiration_avg
from public.daily_metrics
group by user_id, date;

create or replace view public.v_sleep
with (security_invoker = true)
as
select distinct on (user_id, date) *
from public.sleep_sessions
order by user_id, date, app_private.source_rank(source);

grant select on public.v_daily, public.v_sleep to authenticated;

-- ---------------------------------------------------------------------------
-- Scores, recommendations, AI usage
-- ---------------------------------------------------------------------------

create table public.daily_scores (
  user_id uuid not null references auth.users (id) on delete cascade,
  date date not null,
  readiness int check (readiness between 0 and 100),
  calibrating boolean not null default false,
  components jsonb not null default '{}'::jsonb,
  baseline jsonb not null default '{}'::jsonb,
  load jsonb not null default '{}'::jsonb,
  computed_at timestamptz not null default now(),
  primary key (user_id, date)
);
alter table public.daily_scores enable row level security;
create policy "scores: read own" on public.daily_scores
  for select to authenticated using (user_id = (select auth.uid()));
revoke insert, update, delete on public.daily_scores from anon, authenticated;

create table public.recommendations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  date date not null,
  kind text not null default 'daily' check (kind in ('daily', 'weekly')),
  model text,
  content jsonb not null,
  task_state jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  unique (user_id, date, kind)
);
alter table public.recommendations enable row level security;
create policy "recommendations: read own" on public.recommendations
  for select to authenticated using (user_id = (select auth.uid()));
create policy "recommendations: tick own tasks" on public.recommendations
  for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
revoke insert, update, delete on public.recommendations from anon, authenticated;
grant update (task_state) on public.recommendations to authenticated;

create table public.ai_usage (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  task text not null,
  model text not null,
  input_tokens int not null default 0,
  output_tokens int not null default 0,
  cache_read_tokens int not null default 0,
  cache_write_tokens int not null default 0,
  cost_usd numeric(10, 5) not null default 0,
  created_at timestamptz not null default now()
);
create index ai_usage_user_time on public.ai_usage (user_id, created_at desc);
alter table public.ai_usage enable row level security;
create policy "ai_usage: read own" on public.ai_usage
  for select to authenticated using (user_id = (select auth.uid()));
revoke insert, update, delete on public.ai_usage from anon, authenticated;

create table public.sync_runs (
  id bigint generated always as identity primary key,
  user_id uuid references auth.users (id) on delete cascade,
  source text not null,
  trigger text not null,
  status text not null default 'running' check (status in ('running', 'ok', 'partial', 'error', 'skipped')),
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  stats jsonb not null default '{}'::jsonb,
  error text
);
create index sync_runs_user_time on public.sync_runs (user_id, started_at desc);
alter table public.sync_runs enable row level security;
create policy "sync_runs: read own" on public.sync_runs
  for select to authenticated using (user_id = (select auth.uid()));
revoke insert, update, delete on public.sync_runs from anon, authenticated;

-- ---------------------------------------------------------------------------
-- Goals and check-ins
-- ---------------------------------------------------------------------------

create table public.goals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  kind text not null check (kind in ('weight', 'steps', 'protein', 'sleep', 'calories', 'training')),
  target_value numeric not null,
  start_value numeric,
  start_date date not null default current_date,
  target_date date,
  rate_per_week numeric,
  params jsonb not null default '{}'::jsonb,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index goals_one_active_per_kind on public.goals (user_id, kind) where active;
create trigger goals_touch before update on public.goals
  for each row execute function app_private.touch_updated_at();
alter table public.goals enable row level security;
create policy "goals: own" on public.goals
  for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

create table public.checkins (
  user_id uuid not null references auth.users (id) on delete cascade,
  date date not null,
  energy smallint check (energy between 1 and 5),
  mood smallint check (mood between 1 and 5),
  focus smallint check (focus between 1 and 5),
  habits jsonb not null default '{}'::jsonb,
  note text,
  updated_at timestamptz not null default now(),
  primary key (user_id, date)
);
create trigger checkins_touch before update on public.checkins
  for each row execute function app_private.touch_updated_at();
alter table public.checkins enable row level security;
create policy "checkins: own" on public.checkins
  for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- ---------------------------------------------------------------------------
-- Food diary
-- ---------------------------------------------------------------------------

create table public.meals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  eaten_at timestamptz not null default now(),
  local_date date not null,
  meal_type text check (meal_type in ('breakfast', 'lunch', 'dinner', 'snack')),
  title text,
  photo_path text,
  note text,
  status text not null default 'draft' check (status in ('draft', 'analyzing', 'ready', 'failed')),
  ai_model text,
  ai_confidence numeric(3, 2),
  ai_comment text,
  error text,
  kcal numeric(7, 1) not null default 0,
  protein_g numeric(6, 1) not null default 0,
  fat_g numeric(6, 1) not null default 0,
  carbs_g numeric(6, 1) not null default 0,
  fiber_g numeric(6, 1) not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index meals_user_date on public.meals (user_id, local_date desc, eaten_at);
create trigger meals_touch before update on public.meals
  for each row execute function app_private.touch_updated_at();

create table public.meal_items (
  id uuid primary key default gen_random_uuid(),
  meal_id uuid not null references public.meals (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  position int not null default 0,
  name text not null,
  grams numeric(7, 1) not null check (grams >= 0),
  kcal_per_100g numeric(7, 2) not null default 0,
  protein_per_100g numeric(6, 2) not null default 0,
  fat_per_100g numeric(6, 2) not null default 0,
  carbs_per_100g numeric(6, 2) not null default 0,
  fiber_per_100g numeric(6, 2) not null default 0,
  ai_grams numeric(7, 1),
  confidence numeric(3, 2),
  edited boolean not null default false,
  created_at timestamptz not null default now()
);
create index meal_items_meal on public.meal_items (meal_id, position);
create index meal_items_user_edited on public.meal_items (user_id, created_at desc) where edited;

-- Meal totals always equal the sum of the items.
create or replace function app_private.recalc_meal_totals()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_meal uuid := coalesce(new.meal_id, old.meal_id);
begin
  update public.meals m set
    kcal = coalesce(t.kcal, 0),
    protein_g = coalesce(t.protein, 0),
    fat_g = coalesce(t.fat, 0),
    carbs_g = coalesce(t.carbs, 0),
    fiber_g = coalesce(t.fiber, 0)
  from (
    select
      sum(grams * kcal_per_100g / 100) as kcal,
      sum(grams * protein_per_100g / 100) as protein,
      sum(grams * fat_per_100g / 100) as fat,
      sum(grams * carbs_per_100g / 100) as carbs,
      sum(grams * fiber_per_100g / 100) as fiber
    from public.meal_items where meal_id = v_meal
  ) t
  where m.id = v_meal;
  return null;
end;
$$;
create trigger meal_items_totals after insert or update or delete on public.meal_items
  for each row execute function app_private.recalc_meal_totals();

alter table public.meals enable row level security;
alter table public.meal_items enable row level security;
create policy "meals: own" on public.meals
  for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "meal_items: own" on public.meal_items
  for all to authenticated using (user_id = (select auth.uid()))
  with check (
    user_id = (select auth.uid())
    and exists (select 1 from public.meals m where m.id = meal_id and m.user_id = (select auth.uid()))
  );

-- Private bucket for food photos: <user_id>/<meal_id>.jpg
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('meal-photos', 'meal-photos', false, 6291456, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

create policy "meal photos: read own" on storage.objects
  for select to authenticated
  using (bucket_id = 'meal-photos' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "meal photos: upload own" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'meal-photos' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "meal photos: update own" on storage.objects
  for update to authenticated
  using (bucket_id = 'meal-photos' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "meal photos: delete own" on storage.objects
  for delete to authenticated
  using (bucket_id = 'meal-photos' and (storage.foldername(name))[1] = (select auth.uid())::text);
