-- «Люди» shows everyone registered in the app (a private, invite-only app for family and friends),
-- not only people who share a group. Anyone can hide from the list in Settings
-- (profiles.share.listed = false); then only their group mates see them.
-- Outside a group people see only the game side: name, avatar, level, weekly points and streak.
-- Steps and workouts stay visible to group mates only, as each person chose in Settings.

create or replace function public.can_see_person(p_user uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select (select auth.uid()) is not null and (
    p_user = (select auth.uid())
    or public.is_group_mate(p_user)
    or exists (
      select 1 from public.profiles p
      where p.id = p_user and coalesce((p.share ->> 'listed')::boolean, true)
    )
  );
$$;
revoke execute on function public.can_see_person(uuid) from public, anon;
grant execute on function public.can_see_person(uuid) to authenticated, service_role;

-- Names, avatars and levels of everyone I may see (me, my group mates, everyone listed).
create or replace function public.visible_people()
returns table (user_id uuid, display_name text, avatar text, level int)
language sql
stable
security definer
set search_path = ''
as $$
  select p.id, p.display_name, p.avatar, coalesce(ps.level, 1)
  from public.profiles p
  left join public.player_stats ps on ps.user_id = p.id
  where public.can_see_person(p.id);
$$;
revoke execute on function public.visible_people() from public, anon;
grant execute on function public.visible_people() to authenticated;

-- The «Люди» list: everyone I may see, with the week's points (at most ~2 months).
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
    select distinct b.user_id
    from public.group_members a
    join public.group_members b on b.group_id = a.group_id
    where a.user_id = me and b.user_id <> me
  ),
  people as (
    select p.id, p.display_name, p.avatar, p.share, p.created_at, (p.id in (select m.user_id from mates m)) as mate
    from public.profiles p
    where p.id = me
       or p.id in (select m.user_id from mates m)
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
    case when (pp.id = me or pp.mate) and coalesce((pp.share ->> 'steps')::boolean, true)
      then sum((dp.facts ->> 'steps')::numeric)::bigint end,
    case when (pp.id = me or pp.mate) and coalesce((pp.share ->> 'workouts')::boolean, true)
      then sum((dp.facts ->> 'workouts')::numeric)::int end,
    (pp.created_at at time zone 'UTC')::date
  from people pp
  left join public.player_stats ps on ps.user_id = pp.id
  left join public.daily_points dp on dp.user_id = pp.id and dp.date between p_from and p_to
  group by pp.id, pp.display_name, pp.avatar, pp.share, pp.created_at, pp.mate, ps.level, ps.streak_current, ps.streak_today
  order by 6 desc, 7 desc, 2;
end;
$$;
revoke execute on function public.people_directory(date, date) from public, anon;
grant execute on function public.people_directory(date, date) to authenticated;

-- Avatars follow the same rule as the list: whoever may see the person sees their photo.
-- (Progress photos stay owner-only; workout photos stay with group mates.)
create or replace function public.can_see_photo(p_name text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  parts text[] := string_to_array(p_name, '/');
  owner_id uuid;
begin
  if coalesce(array_length(parts, 1), 0) <> 3
     or parts[1] !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return false;
  end if;
  owner_id := parts[1]::uuid;
  if owner_id = (select auth.uid()) then
    return true;
  end if;
  if parts[2] = 'avatar' then
    return public.can_see_person(owner_id);
  end if;
  if parts[2] = 'workout' then
    return public.is_group_mate(owner_id) and exists (
      select 1 from public.feed_events e
      where e.user_id = owner_id and e.photo = p_name and e.visibility = 'groups'
    );
  end if;
  return false;
end;
$$;

-- ---------------------------------------------------------------------------
-- Database advisor fixes
-- ---------------------------------------------------------------------------

-- Indexes for foreign keys that had none (faster deletes and joins).
create index if not exists challenge_votes_voter on public.challenge_votes (voter_id);
create index if not exists challenges_created_by on public.challenges (created_by);
create index if not exists challenges_group on public.challenges (group_id);
create index if not exists groups_created_by on public.groups (created_by);
create index if not exists invites_created_by on public.invites (created_by);
create index if not exists invites_used_by on public.invites (used_by);

-- An event-trigger helper the dashboard created; nobody needs to call it through the API.
do $$
begin
  if exists (select 1 from pg_proc where proname = 'rls_auto_enable' and pronamespace = 'public'::regnamespace) then
    execute 'revoke execute on function public.rls_auto_enable() from public, anon, authenticated';
  end if;
end;
$$;
