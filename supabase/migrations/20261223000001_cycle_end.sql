-- «Закончились»: the person marks the last day of a period, so the app stops assuming it goes on.
alter table public.cycle_days add column ended boolean not null default false;
