-- Several measures in one challenge («многоборье»): steps + workouts + sleep at once.
-- [{"metric": "steps", "target": 70000 | null}, ...], two or more; `metric` keeps the first one,
-- so every older reader still sees a valid standard challenge. Written only by server actions
-- (admin client), which validate the list. Table grants already cover the new column.
alter table public.challenges
  add column if not exists metrics jsonb
  check (metrics is null or (jsonb_typeof(metrics) = 'array' and jsonb_array_length(metrics) between 2 and 6));

comment on column public.challenges.metrics is
  'Several measures at once: [{metric, target}]. Most mode: 100 points to the leader of each measure, the rest a share; target mode: every goal must be reached (challenges.target = 100).';
