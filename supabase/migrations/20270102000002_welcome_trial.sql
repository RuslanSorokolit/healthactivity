-- Welcome week: the owner gives a person a better Claude model and a higher daily limit
-- until a date; after it the person's usual model and limit (or the defaults) come back by themselves.
-- The app reads the date on every call, so nothing has to run when the week ends.

alter table public.profiles
  add column ai_trial_model text check (ai_trial_model is null or length(ai_trial_model) between 2 and 60),
  add column ai_trial_limit_usd numeric(6, 2) check (ai_trial_limit_usd is null or (ai_trial_limit_usd > 0 and ai_trial_limit_usd <= 50)),
  add column ai_trial_until timestamptz;

comment on column public.profiles.ai_trial_until is
  'Welcome week: until this moment Claude runs ai_trial_model with ai_trial_limit_usd a day (unless ai_model = off). Set by the owner only.';

-- People can read their own row (table-wide SELECT) but never change these: profiles UPDATE is
-- granted per column and these columns are not in that list.

-- What the next people who join by the owner's links get, and how many places are left.
alter table public.app_settings
  add column trial_model text check (trial_model is null or length(trial_model) between 2 and 60),
  add column trial_limit_usd numeric(6, 2) check (trial_limit_usd is null or (trial_limit_usd > 0 and trial_limit_usd <= 50)),
  add column trial_days int not null default 7 check (trial_days between 1 and 90),
  add column trial_slots int not null default 0 check (trial_slots between 0 and 1000);

-- Gives the welcome week to a new person who joins by an invite or a group link, while places are left.
-- Never blocks a sign-up: any error here just means no welcome week.
create or replace function app_private.grant_welcome_trial()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_model text;
  v_limit numeric;
  v_days int;
begin
  if new.is_admin or coalesce(new.joined_via, '') not in ('invite', 'group') then
    return new;
  end if;
  begin
    update public.app_settings
       set trial_slots = trial_slots - 1
     where id and trial_slots > 0 and trial_model is not null
    returning trial_model, trial_limit_usd, trial_days into v_model, v_limit, v_days;
    if found then
      new.ai_trial_model := v_model;
      new.ai_trial_limit_usd := v_limit;
      new.ai_trial_until := now() + make_interval(days => v_days);
    end if;
  exception when others then
    null;
  end;
  return new;
end;
$$;

revoke all on function app_private.grant_welcome_trial() from public;

create trigger profiles_welcome_trial
  before insert on public.profiles
  for each row execute function app_private.grant_welcome_trial();
