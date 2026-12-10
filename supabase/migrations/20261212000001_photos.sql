-- Personal photos: photo avatars, private progress ("before / after") photos and workout photos in the feed.
-- Files live in the private bucket "photos" at <owner_id>/<kind>/<file>.jpg, kind = avatar | body | workout.
-- The app resizes every photo in the browser (which also drops EXIF, so no GPS) and serves it through
-- /api/photo with the viewer's own session, so these storage policies decide who sees what.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('photos', 'photos', false, 3145728, array['image/jpeg'])
on conflict (id) do nothing;

-- A workout in the feed can carry one photo (its storage path).
alter table public.feed_events
  add column if not exists photo text check (photo is null or char_length(photo) <= 160);

-- Who may see a stored photo: the owner always; group mates see avatars and photos attached to
-- workouts shared with the groups. Progress photos are never shown to anyone else.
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
    return public.is_group_mate(owner_id);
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
revoke execute on function public.can_see_photo(text) from public, anon;
grant execute on function public.can_see_photo(text) to authenticated, service_role;

create policy "photos: read own and shared" on storage.objects
  for select to authenticated
  using (bucket_id = 'photos' and public.can_see_photo(name));
create policy "photos: upload own" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'photos' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "photos: update own" on storage.objects
  for update to authenticated
  using (bucket_id = 'photos' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "photos: delete own" on storage.objects
  for delete to authenticated
  using (bucket_id = 'photos' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- Owners attach or remove a photo on their own feed events (only that column).
create policy "feed: own photo" on public.feed_events
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));
grant update (photo) on public.feed_events to authenticated;

-- Progress photos, visible only to their owner.
create table public.body_photos (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  taken_on date not null,
  path text not null check (char_length(path) <= 160),
  weight_kg numeric(5, 2),
  created_at timestamptz not null default now()
);
create index body_photos_user_date on public.body_photos (user_id, taken_on);
alter table public.body_photos enable row level security;
create policy "body photos: own" on public.body_photos
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));
grant select, insert, update, delete on public.body_photos to authenticated, service_role;

-- Photos prepared for a user outside the app (for example a cut-out portrait). The server moves
-- them into storage on that user's next sync. Only the server role can touch this table.
create table public.staged_photos (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  kind text not null check (kind in ('avatar')),
  image_b64 text not null check (char_length(image_b64) <= 4000000),
  created_at timestamptz not null default now()
);
create index staged_photos_user on public.staged_photos (user_id);
alter table public.staged_photos enable row level security;
grant select, insert, delete on public.staged_photos to service_role;

-- Names, avatars and levels of everyone who shares a group with me (and me).
drop function if exists public.group_people();
create function public.group_people()
returns table (user_id uuid, display_name text, avatar text, level int)
language sql
stable
security definer
set search_path = ''
as $$
  select p.id, p.display_name, p.avatar, coalesce(ps.level, 1)
  from public.profiles p
  left join public.player_stats ps on ps.user_id = p.id
  where p.id = (select auth.uid())
     or p.id in (
       select b.user_id
       from public.group_members a
       join public.group_members b on b.group_id = a.group_id
       where a.user_id = (select auth.uid())
     );
$$;
revoke execute on function public.group_people() from public, anon;
grant execute on function public.group_people() to authenticated;
