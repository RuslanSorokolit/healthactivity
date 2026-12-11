-- Garmin: keep the 24-hour access token between syncs, and retry within the hour when Garmin
-- failed on its side.
--
-- Why (2026-12-11): Garmin's token endpoint often answers 500/504 to cloud servers since early
-- December 2026, while data calls with a valid token work. Exchanging the key on every sync
-- (and again in every section of a failing sync) made each sync depend on that endpoint.
-- Now the token is saved in Vault (name 'token:<source>:<user>') and reused until it expires.

create or replace function public.set_source_token(p_user uuid, p_source text, p_token text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name text := 'token:' || p_source || ':' || p_user::text;
  v_id uuid;
begin
  select id into v_id from vault.secrets where name = v_name;
  if p_token is null or p_token = '' then
    if v_id is not null then
      delete from vault.secrets where id = v_id;
    end if;
    return;
  end if;
  if v_id is not null then
    perform vault.update_secret(v_id, p_token);
  else
    perform vault.create_secret(p_token, v_name, 'Access token cache for ' || p_source);
  end if;
end;
$$;

-- saved_at lets the app tell a token's age when it carries no expiry of its own.
create or replace function public.get_source_token(p_user uuid, p_source text)
returns table (token text, saved_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select ds.decrypted_secret, coalesce(ds.updated_at, ds.created_at)
  from vault.decrypted_secrets ds
  where ds.name = 'token:' || p_source || ':' || p_user::text
  limit 1;
$$;

revoke execute on function public.set_source_token(uuid, text, text) from public, anon, authenticated;
revoke execute on function public.get_source_token(uuid, text) from public, anon, authenticated;
grant execute on function public.set_source_token(uuid, text, text) to service_role;
grant execute on function public.get_source_token(uuid, text) to service_role;

-- Hourly dispatcher: same schedule as before, plus one extra run in the next hour after a Garmin
-- sync that failed on Garmin's side (sync_runs.stats.garmin_retry), from 6:00 to 23:00 local time,
-- at most 8 such failed runs in 12 hours so a long Garmin outage is not hammered.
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
           p.sync_hour,
           coalesce((
             select (lr.stats ->> 'garmin_retry') = 'true' and lr.started_at > now() - interval '75 minutes'
             from public.sync_runs lr
             where lr.user_id = p.id and lr.source = 'garmin' and lr.status <> 'running'
             order by lr.started_at desc
             limit 1
           ), false)
           and (
             select count(*) from public.sync_runs x
             where x.user_id = p.id and x.source = 'garmin'
               and x.started_at > now() - interval '12 hours'
               and (x.stats ->> 'garmin_retry') = 'true'
           ) < 8 as garmin_retry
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
      when r.garmin_retry and r.local_hour between 6 and 23 then 'cron_retry'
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
