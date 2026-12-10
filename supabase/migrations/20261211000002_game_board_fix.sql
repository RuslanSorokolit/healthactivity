-- group_board: sum() over bigint returns numeric; cast the totals back to the declared types.

create or replace function public.group_board(p_group uuid, p_from date, p_to date)
returns table (
  user_id uuid,
  display_name text,
  avatar text,
  is_me boolean,
  points int,
  days_active int,
  days_at_norm int,
  daily int[],
  xp int,
  level int,
  streak int,
  streak_today boolean,
  steps bigint,
  active_min int,
  workouts int,
  sleep_avg_min int
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from public.group_members gm where gm.group_id = p_group and gm.user_id = (select auth.uid())) then
    raise exception 'not_a_member' using errcode = '42501';
  end if;
  if p_to < p_from or p_to - p_from > 62 then
    raise exception 'bad_range' using errcode = '22023';
  end if;

  return query
  select
    m.user_id,
    p.display_name,
    p.avatar,
    m.user_id = (select auth.uid()),
    coalesce(sum(dp.points), 0)::int,
    (count(dp.date) filter (where dp.points > 0))::int,
    (count(dp.date) filter (where dp.points >= dp.goal))::int,
    array(
      select coalesce(d2.points, 0)
      from generate_series(p_from, p_to, interval '1 day') g(d)
      left join public.daily_points d2 on d2.user_id = m.user_id and d2.date = g.d::date
      order by g.d
    ),
    coalesce(ps.xp, 0),
    coalesce(ps.level, 1),
    coalesce(ps.streak_current, 0),
    coalesce(ps.streak_today, false),
    case when coalesce((p.share ->> 'steps')::boolean, true)
      then sum((dp.facts ->> 'steps')::numeric)::bigint end,
    case when coalesce((p.share ->> 'steps')::boolean, true)
      then sum((dp.facts ->> 'active_min')::numeric)::int end,
    case when coalesce((p.share ->> 'workouts')::boolean, true)
      then sum((dp.facts ->> 'workouts')::numeric)::int end,
    case when coalesce((p.share ->> 'sleep')::boolean, false)
      then avg((dp.facts ->> 'sleep_min')::numeric)::int end
  from public.group_members m
  join public.profiles p on p.id = m.user_id
  left join public.player_stats ps on ps.user_id = m.user_id
  left join public.daily_points dp on dp.user_id = m.user_id and dp.date between p_from and p_to
  where m.group_id = p_group
  group by m.user_id, p.display_name, p.avatar, p.share, ps.xp, ps.level, ps.streak_current, ps.streak_today
  order by 5 desc, 9 desc;
end;
$$;

