-- Kinley Homestay Billing: a harmless daily "ping" so the free Supabase project is not paused
-- for inactivity while the hotel PC is off. Returns the time; reads and exposes no data.
-- Called once a day by the website's Vercel cron job (api/keepalive.ts).
create or replace function public.keepalive()
returns timestamptz
language sql
stable
set search_path = ''
as $$
  select now()
$$;

revoke all on function public.keepalive() from public;
grant execute on function public.keepalive() to anon, authenticated;
