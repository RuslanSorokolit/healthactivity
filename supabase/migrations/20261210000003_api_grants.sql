-- This Supabase project does not grant table privileges to the Data API roles by default,
-- so every table needs explicit grants. RLS policies still decide which rows a user sees.
-- Any new table must add its own grants in its migration.

-- Server code (secret key) bypasses RLS and needs full row access.
grant select, insert, update, delete on
  public.profiles,
  public.invites,
  public.source_connections,
  public.raw_records,
  public.daily_metrics,
  public.sleep_sessions,
  public.activities,
  public.body_measurements,
  public.daily_scores,
  public.recommendations,
  public.ai_usage,
  public.sync_runs,
  public.goals,
  public.checkins,
  public.meals,
  public.meal_items
to service_role;
grant select on public.v_daily, public.v_sleep to service_role;

-- Signed-in users read their own rows wherever a read policy exists.
-- invites and raw_records stay server-only.
grant select on
  public.profiles,
  public.source_connections,
  public.daily_metrics,
  public.sleep_sessions,
  public.activities,
  public.body_measurements,
  public.daily_scores,
  public.recommendations,
  public.ai_usage,
  public.sync_runs,
  public.goals,
  public.checkins,
  public.meals,
  public.meal_items
to authenticated;

-- Writes only where a write policy exists. Column-level updates on profiles and
-- recommendations.task_state are granted in the core migration.
grant insert, update, delete on
  public.body_measurements,
  public.goals,
  public.checkins,
  public.meals,
  public.meal_items
to authenticated;
