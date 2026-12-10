-- Challenges between people who share a group ("Люди" section).
-- Standard challenges compare tracked numbers (steps, active minutes, workouts, effort
-- points, days at the daily norm, nights of 7+ hours) over a period, as "who does more"
-- or "everyone who reaches the target". Custom challenges ("научиться жонглировать") are
-- proven with a photo or a video that the other participants accept.
-- Reads go through RLS (participants only); every write goes through the server.

create table public.challenges (
  id uuid primary key default gen_random_uuid(),
  created_by uuid not null references auth.users (id) on delete cascade,
  group_id uuid references public.groups (id) on delete set null,
  kind text not null check (kind in ('metric', 'custom')),
  metric text check (metric in ('steps', 'active_min', 'workouts', 'points', 'norm_days', 'sleep7')),
  mode text not null default 'most' check (mode in ('most', 'target')),
  target numeric check (target is null or target > 0),
  title text not null check (char_length(title) between 1 and 80),
  details text check (details is null or char_length(details) <= 500),
  proof text check (proof is null or proof in ('photo', 'video', 'any')),
  start_date date not null,
  end_date date not null,
  timezone text not null,
  status text not null default 'pending' check (status in ('pending', 'active', 'finished', 'cancelled')),
  result jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  finished_at timestamptz,
  check (end_date >= start_date and end_date - start_date <= 62),
  check ((kind = 'metric' and metric is not null) or (kind = 'custom' and proof is not null)),
  check (mode = 'most' or target is not null)
);
create index challenges_status on public.challenges (status, end_date);

create table public.challenge_participants (
  challenge_id uuid not null references public.challenges (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  status text not null default 'invited' check (status in ('invited', 'accepted', 'declined', 'left')),
  responded_at timestamptz,
  proof_path text check (proof_path is null or char_length(proof_path) <= 200),
  proof_type text check (proof_type is null or proof_type in ('photo', 'video')),
  proof_note text check (proof_note is null or char_length(proof_note) <= 300),
  proof_at timestamptz,
  proof_status text not null default 'none' check (proof_status in ('none', 'pending', 'approved', 'rejected')),
  final_value numeric,
  place int,
  won boolean,
  primary key (challenge_id, user_id)
);
create index challenge_participants_user on public.challenge_participants (user_id);

-- Votes on a participant's proof (custom challenges).
create table public.challenge_votes (
  challenge_id uuid not null,
  subject_id uuid not null,
  voter_id uuid not null references auth.users (id) on delete cascade,
  approve boolean not null,
  comment text check (comment is null or char_length(comment) <= 200),
  created_at timestamptz not null default now(),
  primary key (challenge_id, subject_id, voter_id),
  foreign key (challenge_id, subject_id) references public.challenge_participants (challenge_id, user_id) on delete cascade
);

-- Is the signed-in person in this challenge (invited, playing, or its author)?
create or replace function public.is_challenge_member(p_challenge uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.challenge_participants cp
    where cp.challenge_id = p_challenge and cp.user_id = (select auth.uid())
  );
$$;
revoke execute on function public.is_challenge_member(uuid) from public, anon;
grant execute on function public.is_challenge_member(uuid) to authenticated, service_role;

alter table public.challenges enable row level security;
alter table public.challenge_participants enable row level security;
alter table public.challenge_votes enable row level security;

create policy "challenges: members read" on public.challenges
  for select to authenticated using (public.is_challenge_member(id));
create policy "challenge_participants: members read" on public.challenge_participants
  for select to authenticated using (public.is_challenge_member(challenge_id));
create policy "challenge_votes: members read" on public.challenge_votes
  for select to authenticated using (public.is_challenge_member(challenge_id));

grant select, insert, update, delete on public.challenges, public.challenge_participants, public.challenge_votes to service_role;
grant select on public.challenges, public.challenge_participants, public.challenge_votes to authenticated;

-- ---------------------------------------------------------------------------
-- Proof photos and videos: private bucket "proofs", <challenge_id>/<user_id>/<file>.
-- Participants who accepted see each other's proofs; each uploads only into their own folder.
-- ---------------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('proofs', 'proofs', false, 52428800, array['image/jpeg', 'video/mp4', 'video/quicktime', 'video/webm'])
on conflict (id) do nothing;

create or replace function public.can_see_proof(p_name text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  parts text[] := string_to_array(p_name, '/');
begin
  if coalesce(array_length(parts, 1), 0) <> 3
     or parts[1] !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return false;
  end if;
  return exists (
    select 1 from public.challenge_participants cp
    where cp.challenge_id = parts[1]::uuid and cp.user_id = (select auth.uid()) and cp.status = 'accepted'
  );
end;
$$;

create or replace function public.can_upload_proof(p_name text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  parts text[] := string_to_array(p_name, '/');
begin
  if coalesce(array_length(parts, 1), 0) <> 3
     or parts[1] !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     or parts[2] <> (select auth.uid())::text then
    return false;
  end if;
  return exists (
    select 1
    from public.challenge_participants cp
    join public.challenges c on c.id = cp.challenge_id
    where cp.challenge_id = parts[1]::uuid and cp.user_id = (select auth.uid())
      and cp.status = 'accepted' and c.kind = 'custom' and c.status in ('pending', 'active')
  );
end;
$$;
revoke execute on function public.can_see_proof(text) from public, anon;
revoke execute on function public.can_upload_proof(text) from public, anon;
grant execute on function public.can_see_proof(text) to authenticated, service_role;
grant execute on function public.can_upload_proof(text) to authenticated, service_role;

create policy "proofs: participants read" on storage.objects
  for select to authenticated
  using (bucket_id = 'proofs' and public.can_see_proof(name));
create policy "proofs: upload own" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'proofs' and public.can_upload_proof(name));
create policy "proofs: delete own" on storage.objects
  for delete to authenticated
  using (bucket_id = 'proofs' and (storage.foldername(name))[2] = (select auth.uid())::text);
