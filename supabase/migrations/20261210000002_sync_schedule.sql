-- Daily sync schedule.
-- pg_cron runs every hour at :00 and, for each user whose local hour equals their sync hour
-- (default 7:00) or two hours later (retry, 9:00), asks the Vercel app to sync that user.
-- Each user gets a separate HTTP call, so one slow sync never blocks another.

create table if not exists app_private.config (
  key text primary key,
  value text not null
);
revoke all on app_private.config from public, anon, authenticated;

-- Shared secret between pg_cron and the app. Generated here, so nobody has to copy it by hand.
do $$
begin
  if not exists (select 1 from vault.secrets where name = 'cron_secret') then
    perform vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'cron_secret',
      'Bearer token pg_cron sends to /api/sync/run');
  end if;
end;
$$;

create or replace function public.verify_cron_secret(p_secret text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select decrypted_secret = p_secret from vault.decrypted_secrets where name = 'cron_secret'),
    false
  );
$$;
revoke execute on function public.verify_cron_secret(text) from public, anon, authenticated;
grant execute on function public.verify_cron_secret(text) to service_role;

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
    if r.local_hour = r.sync_hour or r.local_hour = r.sync_hour + 2 then
      perform net.http_post(
        url := v_url || '/api/sync/run',
        headers := jsonb_build_object(
          'Content-Type', 'application/json',
          'Authorization', 'Bearer ' || v_secret
        ),
        body := jsonb_build_object(
          'userId', r.user_id,
          'trigger', case when r.local_hour = r.sync_hour then 'cron' else 'cron_retry' end
        ),
        timeout_milliseconds := 15000
      );
      v_count := v_count + 1;
    end if;
  end loop;
  return v_count;
end;
$$;
revoke execute on function app_private.dispatch_syncs() from public, anon, authenticated;

select cron.unschedule(jobid) from cron.job where jobname = 'health-dispatch-syncs';
select cron.schedule('health-dispatch-syncs', '0 * * * *', 'select app_private.dispatch_syncs()');

-- Keep the pg_net response log small.
select cron.unschedule(jobid) from cron.job where jobname = 'health-trim-net-responses';
select cron.schedule('health-trim-net-responses', '30 3 * * *',
  $$delete from net._http_response where created < now() - interval '3 days'$$);
