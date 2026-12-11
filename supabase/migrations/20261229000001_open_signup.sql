-- Open sign-up with a 6-digit email code, and the owner's controls for Claude
-- (default model and daily limit for new people, per-person model and limit).

-- ---------------------------------------------------------------------------
-- App-wide settings: one row, changed only by the owner through the server.
-- ---------------------------------------------------------------------------
create table public.app_settings (
  id boolean primary key default true check (id),
  -- Anyone can create an account with an email code (still needs SMTP set in Vercel).
  signup_open boolean not null default true,
  -- New accounts per 24 hours through open sign-up; a stop for bots and for the Claude bill.
  signup_daily_cap int not null default 20 check (signup_daily_cap between 0 and 1000),
  -- Claude for people without a personal setting ('off' = no Claude).
  default_model text not null default 'claude-sonnet-5-5' check (length(default_model) between 2 and 60),
  default_limit_usd numeric(6, 2) not null default 1 check (default_limit_usd > 0 and default_limit_usd <= 50),
  -- All people together in 24 hours; null = AI_APP_DAILY_LIMIT_USD or $20.
  app_daily_limit_usd numeric(7, 2) check (app_daily_limit_usd is null or (app_daily_limit_usd > 0 and app_daily_limit_usd <= 500)),
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users (id) on delete set null
);
insert into public.app_settings (id) values (true);
alter table public.app_settings enable row level security;
-- No policies: server only.
grant select, insert, update on public.app_settings to service_role;

-- ---------------------------------------------------------------------------
-- Per-person Claude settings set by the owner. People cannot change these
-- (profiles UPDATE is granted per column, and these columns are not in the list).
-- ---------------------------------------------------------------------------
alter table public.profiles
  add column ai_model text check (ai_model is null or length(ai_model) between 2 and 60),
  add column ai_limit_usd numeric(6, 2) check (ai_limit_usd is null or (ai_limit_usd > 0 and ai_limit_usd <= 50)),
  add column joined_via text check (joined_via is null or joined_via in ('invite', 'group', 'open'));

-- Everyone who is here before sign-up opens keeps Opus.
update public.profiles set ai_model = 'claude-opus-5-5', joined_via = 'invite';

-- ---------------------------------------------------------------------------
-- 6-digit email codes for sign-up and password reset. Server only.
-- ---------------------------------------------------------------------------
create table public.email_codes (
  id uuid primary key default gen_random_uuid(),
  -- Always stored trimmed and lower-case.
  email text not null check (length(email) between 3 and 320 and email = lower(email)),
  purpose text not null check (purpose in ('signup', 'reset')),
  code_hash text not null,
  ip_hash text,
  attempts int not null default 0,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  verified_at timestamptz,
  -- After the right code: a one-time ticket that lets the account be created (see handle_new_user).
  ticket_hash text,
  used_at timestamptz
);
create index email_codes_email_idx on public.email_codes (email, created_at desc);
create index email_codes_ip_idx on public.email_codes (ip_hash, created_at desc);
create index email_codes_created_idx on public.email_codes (created_at);
create index email_codes_ticket_idx on public.email_codes (ticket_hash) where ticket_hash is not null;
alter table public.email_codes enable row level security;
-- No policies: server only.
grant select, insert, update, delete on public.email_codes to service_role;

-- The account for an email, if there is one: sign-up does not send a code to an existing
-- person, and a password reset needs the account id.
create or replace function public.user_id_by_email(p_email text)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select id from auth.users where lower(email) = lower(trim(p_email)) limit 1;
$$;
revoke execute on function public.user_id_by_email(text) from public, anon, authenticated;
grant execute on function public.user_id_by_email(text) to service_role;

-- ---------------------------------------------------------------------------
-- Sign-up rules, enforced here so they hold even for direct API sign-ups:
-- a personal invite, an admin's group link, or a verified email ticket
-- (open sign-up; then a group link of any owner also works).
-- ---------------------------------------------------------------------------
create or replace function app_private.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code text := new.raw_user_meta_data ->> 'invite_code';
  v_group_code text := new.raw_user_meta_data ->> 'group_code';
  v_ticket text := new.raw_user_meta_data ->> 'signup_ticket';
  v_invite public.invites%rowtype;
  v_ticket_id uuid;
  v_group_id uuid;
  v_members int;
  v_admin boolean := false;
  v_via text;
begin
  if v_code is not null then
    select * into v_invite
    from public.invites
    where code = v_code
      and used_at is null
      and (expires_at is null or expires_at > now())
    for update;

    if not found then
      raise exception 'invite_required' using errcode = 'P0001';
    end if;
    if v_invite.email is not null and lower(v_invite.email) <> lower(new.email) then
      raise exception 'invite_email_mismatch' using errcode = 'P0001';
    end if;
    update public.invites set used_by = new.id, used_at = now() where code = v_code;
    v_admin := v_invite.make_admin;
    v_via := 'invite';
  elsif v_ticket is not null then
    if not coalesce((select signup_open from public.app_settings where id), false) then
      raise exception 'signup_closed' using errcode = 'P0001';
    end if;
    select id into v_ticket_id
    from public.email_codes
    where ticket_hash = encode(sha256(convert_to(v_ticket, 'UTF8')), 'hex')
      and purpose = 'signup'
      and lower(email) = lower(new.email)
      and verified_at > now() - interval '30 minutes'
      and used_at is null
    for update;

    if v_ticket_id is null then
      raise exception 'invite_required' using errcode = 'P0001';
    end if;
    update public.email_codes set used_at = now() where id = v_ticket_id;
    v_via := 'open';

    -- A group link from anyone works for people who confirmed their email.
    if v_group_code is not null then
      select g.id into v_group_id from public.groups g where g.invite_code = v_group_code for update of g;
      if v_group_id is not null then
        select count(*) into v_members from public.group_members where group_id = v_group_id;
        if v_members >= 20 then
          v_group_id := null;
        end if;
      end if;
    end if;
  elsif v_group_code is not null then
    select g.id into v_group_id
    from public.groups g
    where g.invite_code = v_group_code
      and exists (
        select 1 from public.group_members m
        join public.profiles p on p.id = m.user_id
        where m.group_id = g.id and m.role = 'owner' and p.is_admin
      )
    for update of g;

    if v_group_id is null then
      raise exception 'invite_required' using errcode = 'P0001';
    end if;
    select count(*) into v_members from public.group_members where group_id = v_group_id;
    if v_members >= 20 then
      raise exception 'group_full' using errcode = 'P0001';
    end if;
    v_via := 'group';
  else
    raise exception 'invite_required' using errcode = 'P0001';
  end if;

  insert into public.profiles (id, display_name, is_admin, joined_via)
  values (
    new.id,
    coalesce(nullif(new.raw_user_meta_data ->> 'display_name', ''), split_part(new.email, '@', 1)),
    v_admin,
    v_via
  );

  if v_group_id is not null then
    insert into public.group_members (group_id, user_id, role) values (v_group_id, new.id, 'member');
    insert into public.feed_events (user_id, kind, dedupe_key, visibility, occurred_on, payload)
    values (new.id, 'joined', 'joined:' || v_group_id::text, 'groups', current_date, jsonb_build_object('group', v_group_id))
    on conflict (user_id, dedupe_key) do nothing;
  end if;
  return new;
end;
$$;
