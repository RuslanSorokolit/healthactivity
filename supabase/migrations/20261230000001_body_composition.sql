-- Body composition from smart scales (first: Xiaomi scales through the Xiaomi Home cloud).
-- body_measurements gets the scale's analysis next to weight / fat / muscle; values a scale
-- does not measure stay null. Odd vendor fields (fat mass, lean mass, impedance…) go to extras.
-- source_connections gets 'xiaomi' (a Xiaomi account read by QR login, token in Vault) and a
-- config column for non-secret settings (server region, scale model, whose weighings).

alter table public.body_measurements
  add column if not exists bmi numeric(4, 1) check (bmi between 8 and 80),
  add column if not exists body_water_pct numeric(4, 1) check (body_water_pct between 20 and 85),
  add column if not exists visceral_fat numeric(4, 1) check (visceral_fat between 1 and 60),
  add column if not exists bmr_kcal int check (bmr_kcal between 500 and 5000),
  add column if not exists bone_mass_kg numeric(4, 2) check (bone_mass_kg between 0.5 and 10),
  add column if not exists protein_pct numeric(4, 1) check (protein_pct between 3 and 40),
  add column if not exists skeletal_muscle_kg numeric(5, 2) check (skeletal_muscle_kg between 5 and 100),
  add column if not exists metabolic_age int check (metabolic_age between 10 and 100),
  add column if not exists body_score int check (body_score between 0 and 100),
  add column if not exists heart_rate int check (heart_rate between 25 and 220),
  add column if not exists extras jsonb not null default '{}'::jsonb;

alter table public.source_connections drop constraint source_connections_source_check;
alter table public.source_connections
  add constraint source_connections_source_check check (source in ('garmin', 'apple_health', 'health_connect', 'xiaomi'));

alter table public.source_connections
  add column if not exists config jsonb not null default '{}'::jsonb;
