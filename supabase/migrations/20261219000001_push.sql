-- Web push notifications (free, standard Web Push with VAPID keys).
-- Subscriptions: one row per browser/phone. People read and remove their own; the server
-- saves them (an endpoint that moves to another account is taken over).
-- VAPID keys: one pair for the app, created by the server on first use; the private key
-- lives in Vault, so nobody has to copy keys into settings.

create table public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  endpoint text not null unique check (char_length(endpoint) <= 1000),
  p256dh text not null check (char_length(p256dh) <= 200),
  auth text not null check (char_length(auth) <= 100),
  device text check (device is null or char_length(device) <= 100),
  created_at timestamptz not null default now(),
  last_ok_at timestamptz,
  failures int not null default 0
);
create index push_subscriptions_user on public.push_subscriptions (user_id);

alter table public.push_subscriptions enable row level security;
create policy "push: own read" on public.push_subscriptions
  for select to authenticated using (user_id = (select auth.uid()));
create policy "push: own delete" on public.push_subscriptions
  for delete to authenticated using (user_id = (select auth.uid()));
grant select, delete on public.push_subscriptions to authenticated;
grant select, insert, update, delete on public.push_subscriptions to service_role;

-- What a person wants to be told about: {"challenges": bool, "morning": bool, "evening": bool}.
alter table public.profiles add column if not exists notify jsonb not null default '{}'::jsonb;
grant update (notify) on public.profiles to authenticated;

create table app_private.push_keys (
  id int primary key default 1 check (id = 1),
  public_key text not null,
  secret_id uuid not null,
  created_at timestamptz not null default now()
);

-- Stores the first key pair offered and returns the stored public key (a later call keeps it).
create or replace function public.init_push_keys(p_public text, p_private text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  perform pg_advisory_xact_lock(hashtext('push_keys'));
  if not exists (select 1 from app_private.push_keys where id = 1) then
    delete from vault.secrets where name = 'push_vapid_private';
    v_id := vault.create_secret(p_private, 'push_vapid_private', 'Web push VAPID private key');
    insert into app_private.push_keys (id, public_key, secret_id) values (1, p_public, v_id);
  end if;
  return (select public_key from app_private.push_keys where id = 1);
end;
$$;

create or replace function public.get_push_keys()
returns table (public_key text, private_key text)
language sql
stable
security definer
set search_path = ''
as $$
  select k.public_key, ds.decrypted_secret
  from app_private.push_keys k
  join vault.decrypted_secrets ds on ds.id = k.secret_id
  where k.id = 1;
$$;

revoke execute on function public.init_push_keys(text, text) from public, anon, authenticated;
revoke execute on function public.get_push_keys() from public, anon, authenticated;
grant execute on function public.init_push_keys(text, text) to service_role;
grant execute on function public.get_push_keys() to service_role;
