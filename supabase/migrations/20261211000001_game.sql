-- Game layer: daily effort points, levels, streaks, awards, groups with a leaderboard,
-- and a feed with reactions.
--
-- Privacy: nobody reads another person's health tables. Group mates see only points,
-- level, streak and the metrics that person chose to share, through security-definer
-- functions below, plus feed events the author's settings allow.

-- ---------------------------------------------------------------------------
-- Profile: avatar and sharing settings
-- ---------------------------------------------------------------------------

alter table public.profiles
  add column if not exists avatar text check (avatar is null or char_length(avatar) <= 16),
  add column if not exists share jsonb not null default '{"steps": true, "workouts": true, "sleep": false}'::jsonb;
grant update (avatar, share) on public.profiles to authenticated;

-- ---------------------------------------------------------------------------
-- Points, stats, awards (written by the server, read by the owner)
-- ---------------------------------------------------------------------------

create table public.daily_points (
  user_id uuid not null references auth.users (id) on delete cascade,
  date date not null,
  points int not null default 0,
  goal int not null default 100,
  parts jsonb not null default '[]'::jsonb,
  facts jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  primary key (user_id, date)
);

create table public.player_stats (
  user_id uuid primary key references auth.users (id) on delete cascade,
  xp int not null default 0,
  level int not null default 1,
  level_seen int not null default 1,
  streak_current int not null default 0,
  streak_best int not null default 0,
  streak_today boolean not null default false,
  records jsonb not null default '[]'::jsonb,
  updated_at timestamptz not null default now()
);

create table public.achievements (
  user_id uuid not null references auth.users (id) on delete cascade,
  code text not null,
  tier smallint not null check (tier between 1 and 3),
  earned_on date not null,
  seen_at timestamptz,
  created_at timestamptz not null default now(),
  primary key (user_id, code, tier)
);
create index achievements_unseen on public.achievements (user_id) where seen_at is null;

alter table public.daily_points enable row level security;
alter table public.player_stats enable row level security;
alter table public.achievements enable row level security;

create policy "daily_points: read own" on public.daily_points
  for select to authenticated using (user_id = (select auth.uid()));
create policy "player_stats: read own" on public.player_stats
  for select to authenticated using (user_id = (select auth.uid()));
create policy "player_stats: mark level seen" on public.player_stats
  for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "achievements: read own" on public.achievements
  for select to authenticated using (user_id = (select auth.uid()));
create policy "achievements: mark seen" on public.achievements
  for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- ---------------------------------------------------------------------------
-- Groups (family, friends) and the feed
-- ---------------------------------------------------------------------------

create table public.groups (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 40),
  emoji text not null default '🏆' check (char_length(emoji) <= 16),
  invite_code text not null unique check (char_length(invite_code) >= 10),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);

create table public.group_members (
  group_id uuid not null references public.groups (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role text not null default 'member' check (role in ('owner', 'member')),
  joined_at timestamptz not null default now(),
  primary key (group_id, user_id)
);
create index group_members_user on public.group_members (user_id);

create table public.feed_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  kind text not null,
  dedupe_key text not null,
  visibility text not null default 'groups' check (visibility in ('private', 'groups')),
  occurred_on date not null,
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  unique (user_id, dedupe_key)
);
create index feed_events_created on public.feed_events (created_at desc);

create table public.reactions (
  event_id uuid not null references public.feed_events (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  emoji text not null check (emoji in ('👏', '🔥', '💪', '❤️', '😮')),
  created_at timestamptz not null default now(),
  primary key (event_id, user_id, emoji)
);
create index reactions_user on public.reactions (user_id);

-- Membership helpers for RLS. Security definer, so policies don't recurse into group_members' own RLS.
create or replace function public.my_group_ids()
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select group_id from public.group_members where user_id = (select auth.uid());
$$;

create or replace function public.is_group_mate(p_user uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_user = (select auth.uid()) or exists (
    select 1
    from public.group_members a
    join public.group_members b on b.group_id = a.group_id
    where a.user_id = (select auth.uid()) and b.user_id = p_user
  );
$$;

revoke execute on function public.my_group_ids() from public, anon;
revoke execute on function public.is_group_mate(uuid) from public, anon;
grant execute on function public.my_group_ids() to authenticated, service_role;
grant execute on function public.is_group_mate(uuid) to authenticated, service_role;

alter table public.groups enable row level security;
alter table public.group_members enable row level security;
alter table public.feed_events enable row level security;
alter table public.reactions enable row level security;

-- Creating, joining and leaving go through the server, which checks invite codes.
create policy "groups: members read" on public.groups
  for select to authenticated using (id in (select public.my_group_ids()));
create policy "group_members: members read" on public.group_members
  for select to authenticated using (group_id in (select public.my_group_ids()));

create policy "feed: own and shared by group mates" on public.feed_events
  for select to authenticated
  using (user_id = (select auth.uid()) or (visibility = 'groups' and public.is_group_mate(user_id)));

create policy "reactions: read on visible events" on public.reactions
  for select to authenticated
  using (exists (select 1 from public.feed_events e where e.id = event_id));
create policy "reactions: add own on visible events" on public.reactions
  for insert to authenticated
  with check (user_id = (select auth.uid()) and exists (select 1 from public.feed_events e where e.id = event_id));
create policy "reactions: remove own" on public.reactions
  for delete to authenticated using (user_id = (select auth.uid()));

-- ---------------------------------------------------------------------------
-- What group mates may see about each other
-- ---------------------------------------------------------------------------

-- Names and avatars of everyone who shares a group with me (and me).
create or replace function public.group_people()
returns table (user_id uuid, display_name text, avatar text)
language sql
stable
security definer
set search_path = ''
as $$
  select p.id, p.display_name, p.avatar
  from public.profiles p
  where p.id = (select auth.uid())
     or p.id in (
       select b.user_id
       from public.group_members a
       join public.group_members b on b.group_id = a.group_id
       where a.user_id = (select auth.uid())
     );
$$;

-- Leaderboard of one group for a date range (at most ~2 months).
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
      then sum((dp.facts ->> 'steps')::bigint) end,
    case when coalesce((p.share ->> 'steps')::boolean, true)
      then sum((dp.facts ->> 'active_min')::numeric)::int end,
    case when coalesce((p.share ->> 'workouts')::boolean, true)
      then sum((dp.facts ->> 'workouts')::int)::int end,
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

revoke execute on function public.group_people() from public, anon;
revoke execute on function public.group_board(uuid, date, date) from public, anon;
grant execute on function public.group_people() to authenticated;
grant execute on function public.group_board(uuid, date, date) to authenticated;

-- ---------------------------------------------------------------------------
-- Grants (this project does not grant table privileges by default)
-- ---------------------------------------------------------------------------

grant select, insert, update, delete on
  public.daily_points,
  public.player_stats,
  public.achievements,
  public.groups,
  public.group_members,
  public.feed_events,
  public.reactions
to service_role;

grant select on
  public.daily_points,
  public.player_stats,
  public.achievements,
  public.groups,
  public.group_members,
  public.feed_events,
  public.reactions
to authenticated;

grant update (level_seen) on public.player_stats to authenticated;
grant update (seen_at) on public.achievements to authenticated;
grant insert, delete on public.reactions to authenticated;

-- ---------------------------------------------------------------------------
-- Two light refreshes a day (14:00 and 21:00 local), so points and the
-- leaderboard move during the day, not only after the morning sync.
-- ---------------------------------------------------------------------------

create or replace function app_private.dispatch_syncs()
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_url text;
  v_secret text;
  v_count int := 0;
  v_trigger text;
  r record;
begin
  select value into v_url from app_private.config where key = 'app_url';
  if v_url is null then
    return 0;
  end if;
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'cron_secret';

  for r in
    select p.id as user_id,
           extract(hour from (now() at time zone p.timezone))::int as local_hour,
           p.sync_hour
    from public.profiles p
    where exists (
      select 1 from public.source_connections c
      where c.user_id = p.id and c.status in ('active', 'error')
    )
  loop
    v_trigger := case
      when r.local_hour = r.sync_hour then 'cron'
      when r.local_hour = r.sync_hour + 2 then 'cron_retry'
      when r.local_hour in (14, 21) then 'cron_refresh'
    end;
    if v_trigger is not null then
      perform net.http_post(
        url := v_url || '/api/sync/run',
        headers := jsonb_build_object(
          'Content-Type', 'application/json',
          'Authorization', 'Bearer ' || v_secret
        ),
        body := jsonb_build_object('userId', r.user_id, 'trigger', v_trigger),
        timeout_milliseconds := 15000
      );
      v_count := v_count + 1;
    end if;
  end loop;
  return v_count;
end;
$$;
revoke execute on function app_private.dispatch_syncs() from public, anon, authenticated;
