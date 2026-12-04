-- Kinley Homestay Billing: online copy of bills.
-- Run once in the Supabase SQL editor (Dashboard → SQL Editor → New query → paste → Run).
-- The hotel PC's Excel file stays the master copy; this table is a one-way mirror of it.

-- Who may use the online copy. Add a row per account after creating it under Authentication → Users.
--   'sync'   = the front-desk account the Windows app signs in with (uploads bills)
--   'viewer' = the owner's account for the website (read only)
create table if not exists public.app_users (
  user_id uuid primary key references auth.users (id) on delete cascade,
  role text not null check (role in ('viewer', 'sync')),
  created_at timestamptz not null default now()
);

alter table public.app_users enable row level security;

drop policy if exists "Users see their own role" on public.app_users;
create policy "Users see their own role" on public.app_users
  for select to authenticated
  using (user_id = (select auth.uid()));

-- The caller's role, or null. security definer so the bills policies can read app_users.
create or replace function public.kinley_role()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select role from public.app_users where user_id = (select auth.uid())
$$;

revoke all on function public.kinley_role() from public;
grant execute on function public.kinley_role() to authenticated;

create table if not exists public.bills (
  bill_no text primary key,
  seq integer not null,
  kind text not null check (kind in ('room', 'walk-in')),
  status text not null check (status in ('issued', 'cancelled')),
  -- Hotel local time (IST) as printed on the bill, e.g. '2026-12-05 11:30'.
  issued_at text not null,
  issued_date date not null,
  guest_name text not null default '',
  room_number text not null default '',
  -- Money in integer paise, as in the app. ₹1 = 100.
  total_paise bigint not null,
  paid_now_paise bigint not null,
  advance_paise bigint not null,
  balance_paise bigint not null,
  payment_mode text not null default '',
  bill jsonb not null,
  hotel jsonb not null,
  advances jsonb not null default '[]'::jsonb,
  synced_at timestamptz not null default now(),
  -- Privacy guard: guest phone numbers stay on the hotel PC.
  constraint bills_no_phone check (coalesce(bill ->> 'phone', '') = '')
);

create index if not exists bills_issued_date_idx on public.bills (issued_date desc, seq desc);

create or replace function public.bills_touch()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.synced_at := now();
  return new;
end;
$$;

drop trigger if exists bills_touch on public.bills;
create trigger bills_touch before insert or update on public.bills
  for each row execute function public.bills_touch();

alter table public.bills enable row level security;

drop policy if exists "Members read bills" on public.bills;
create policy "Members read bills" on public.bills
  for select to authenticated
  using ((select public.kinley_role()) is not null);

drop policy if exists "Front desk adds bills" on public.bills;
create policy "Front desk adds bills" on public.bills
  for insert to authenticated
  with check ((select public.kinley_role()) = 'sync');

drop policy if exists "Front desk updates bills" on public.bills;
create policy "Front desk updates bills" on public.bills
  for update to authenticated
  using ((select public.kinley_role()) = 'sync')
  with check ((select public.kinley_role()) = 'sync');

-- No delete policy: nobody can delete a bill through the API.
