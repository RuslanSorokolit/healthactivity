-- Android watches (Pixel Watch / Fitbit, Xiaomi, Whoop, Samsung, Zepp…) through Android
-- Health Connect. The "HC Webhook" Android app POSTs Health Connect records to
-- /api/ingest/health-connect with the person's personal key (same scheme as Apple Health).
-- Records are kept in raw_records (source 'health_connect', one row per record or bucket),
-- so a day's totals can be rebuilt when records arrive late, are edited or are deleted.

alter table public.source_connections drop constraint source_connections_source_check;
alter table public.source_connections
  add constraint source_connections_source_check check (source in ('garmin', 'apple_health', 'health_connect'));

create or replace function app_private.source_rank(p_source text)
returns int
language sql
immutable
set search_path = ''
as $$
  select case p_source
    when 'garmin' then 1
    when 'apple_health' then 2
    when 'health_connect' then 2
    when 'manual' then 3
    else 9
  end;
$$;

-- Rebuilding a day reads its stored records by date.
create index if not exists raw_records_user_source_date on public.raw_records (user_id, source, record_date);
