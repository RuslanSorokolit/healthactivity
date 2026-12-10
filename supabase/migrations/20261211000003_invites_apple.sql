-- Stage 2: one group link that both registers a new person and adds them to the group,
-- and Apple Health data pushed from the Health Auto Export iOS app.

-- ---------------------------------------------------------------------------
-- Registration through a group link
-- ---------------------------------------------------------------------------
-- A personal invite (public.invites) still works as before. A group invite code also
-- lets a new person register, but only when an admin owns the group: every account
-- uses the owner's Claude budget, so only admins can bring in new people this way.

create or replace function app_private.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code text := new.raw_user_meta_data ->> 'invite_code';
  v_group_code text := new.raw_user_meta_data ->> 'group_code';
  v_invite public.invites%rowtype;
  v_group_id uuid;
  v_members int;
  v_admin boolean := false;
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
  else
    raise exception 'invite_required' using errcode = 'P0001';
  end if;

  insert into public.profiles (id, display_name, is_admin)
  values (
    new.id,
    coalesce(nullif(new.raw_user_meta_data ->> 'display_name', ''), split_part(new.email, '@', 1)),
    v_admin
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

-- ---------------------------------------------------------------------------
-- Apple Health push endpoint
-- ---------------------------------------------------------------------------
-- The personal upload link carries a random key. Its SHA-256 is stored here for lookup;
-- the key itself sits in Vault (set_source_secret) so the settings page can show it again.

alter table public.source_connections add column if not exists ingest_token_hash text unique;
