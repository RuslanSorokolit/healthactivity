-- A person's name is plain text that other people see in ratings, challenges and
-- the feed. Angle brackets are what turns text into page code, so the database
-- refuses them too: people can update their own display_name through the API,
-- not only through the app's forms (which check the same rule in lib/profile/name.ts).
alter table public.profiles
  add constraint profiles_display_name_plain check (display_name !~ '[<>]');
