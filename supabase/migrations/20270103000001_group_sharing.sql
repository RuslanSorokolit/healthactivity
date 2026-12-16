-- Groups (family, friends) live in «Люди» now, and members see each other's health numbers.
--
-- 1. What each member shows to each group: group_members.share, keys
--    activity (steps, active minutes, workouts), sleep, recovery (readiness, resting pulse,
--    HRV, Body Battery), body (weight), food (food and water), alcohol, cycle.
--    A missing key means the default: activity, sleep and recovery on; the rest off.
--    Alcohol and the menstrual cycle are never shown unless the person turns them on.
--    Points, level, streak and awards stay visible to group mates as before.
-- 2. Invitations by name for people who already have an account. Joining needs the
--    invited person's yes, because members then see their numbers. Writes go through
--    the server (admin client); RLS only lets the invited person and members read.
--
-- The numbers themselves are read on the server with the service role, only for the
-- categories each member shows to that group (src/lib/groups/server.ts).

alter table public.group_members add column if not exists share jsonb not null default '{}'::jsonb;

create or replace function public.group_share_on(p_share jsonb, p_key text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce((p_share ->> p_key)::boolean, p_key in ('activity', 'sleep', 'recovery'));
$$;
grant execute on function public.group_share_on(jsonb, text) to authenticated, service_role;

create table public.group_invites (
  group_id uuid not null references public.groups (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  invited_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (group_id, user_id)
);
create index group_invites_user on public.group_invites (user_id);
create index group_invites_invited_by on public.group_invites (invited_by);

alter table public.group_invites enable row level security;
create policy "group_invites: invited person and members read" on public.group_invites
  for select to authenticated
  using (user_id = (select auth.uid()) or group_id in (select public.my_group_ids()));

grant select on public.group_invites to authenticated;
grant select, insert, update, delete on public.group_invites to service_role;

-- Leaderboard: steps, active minutes and workouts follow the member's «activity» choice for
-- this group, sleep their «sleep» choice (was: the profile-wide settings).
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
    case when public.group_share_on(m.share, 'activity')
      then sum((dp.facts ->> 'steps')::numeric)::bigint end,
    case when public.group_share_on(m.share, 'activity')
      then sum((dp.facts ->> 'active_min')::numeric)::int end,
    case when public.group_share_on(m.share, 'activity')
      then sum((dp.facts ->> 'workouts')::numeric)::int end,
    case when public.group_share_on(m.share, 'sleep')
      then avg((dp.facts ->> 'sleep_min')::numeric)::int end
  from public.group_members m
  join public.profiles p on p.id = m.user_id
  left join public.player_stats ps on ps.user_id = m.user_id
  left join public.daily_points dp on dp.user_id = m.user_id and dp.date between p_from and p_to
  where m.group_id = p_group
  group by m.user_id, m.share, p.display_name, p.avatar, ps.xp, ps.level, ps.streak_current, ps.streak_today
  order by 5 desc, 9 desc;
end;
$$;

-- «Люди» list: a person's week steps and workouts are seen by those who share a group where
-- that person shows activity (was: the profile-wide settings).
create or replace function public.people_directory(p_from date, p_to date)
returns table (
  user_id uuid,
  display_name text,
  avatar text,
  is_me boolean,
  is_mate boolean,
  points int,
  level int,
  streak int,
  streak_today boolean,
  steps bigint,
  workouts int,
  joined_on date
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  me uuid := (select auth.uid());
begin
  if me is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  if p_to < p_from or p_to - p_from > 62 then
    raise exception 'bad_range' using errcode = '22023';
  end if;

  return query
  with mates as (
    select b.user_id, bool_or(public.group_share_on(b.share, 'activity')) as activity
    from public.group_members a
    join public.group_members b on b.group_id = a.group_id
    where a.user_id = me and b.user_id <> me
    group by b.user_id
  ),
  people as (
    select p.id, p.display_name, p.avatar, p.created_at,
           (m.user_id is not null) as mate,
           (p.id = me or coalesce(m.activity, false)) as sees_activity
    from public.profiles p
    left join mates m on m.user_id = p.id
    where p.id = me
       or m.user_id is not null
       or coalesce((p.share ->> 'listed')::boolean, true)
  )
  select
    pp.id,
    pp.display_name,
    pp.avatar,
    pp.id = me,
    pp.mate,
    coalesce(sum(dp.points), 0)::int,
    coalesce(ps.level, 1),
    coalesce(ps.streak_current, 0),
    coalesce(ps.streak_today, false),
    case when pp.sees_activity then sum((dp.facts ->> 'steps')::numeric)::bigint end,
    case when pp.sees_activity then sum((dp.facts ->> 'workouts')::numeric)::int end,
    (pp.created_at at time zone 'UTC')::date
  from people pp
  left join public.player_stats ps on ps.user_id = pp.id
  left join public.daily_points dp on dp.user_id = pp.id and dp.date between p_from and p_to
  group by pp.id, pp.display_name, pp.avatar, pp.created_at, pp.mate, pp.sees_activity, ps.level, ps.streak_current, ps.streak_today
  order by 6 desc, 7 desc, 2;
end;
$$;
