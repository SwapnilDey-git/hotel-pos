-- Kinley Homestay Billing: billing on the website as well as on the hotel PC.
-- Run once in the Supabase SQL editor, after the two earlier files. Safe to run again.
--
-- Both sides write every change (check-in, food, payment, bill…) to one log, public.ops. The log
-- number (id) is the order everyone applies the changes in, so the PC and the website always end
-- up with the same data. Ops are never changed or deleted.

-- Roles: 'sync'   = the hotel PC's account
--        'staff'  = people who bill on the website (the owner, front desk on a phone)
--        'viewer' = may look at bills on the website, cannot change anything
alter table public.app_users drop constraint if exists app_users_role_check;
alter table public.app_users
  add constraint app_users_role_check check (role in ('viewer', 'staff', 'sync'));

-- The owner asked to bill on the website: existing viewers become staff.
update public.app_users set role = 'staff' where role = 'viewer';

create table if not exists public.ops (
  id bigint generated always as identity primary key,
  op_id uuid not null unique,
  device text not null check (device in ('pc', 'web')),
  op jsonb not null,
  created_by uuid not null default auth.uid() references auth.users (id),
  created_at timestamptz not null default now(),
  -- Privacy guard: ID-proof numbers stay on the hotel PC.
  constraint ops_no_id_proof check (
    not jsonb_path_exists(op, '$.**.idProof ? (@ != "")')
  )
);

alter table public.ops enable row level security;

drop policy if exists "Listed users read ops" on public.ops;
create policy "Listed users read ops" on public.ops
  for select to authenticated
  using ((select public.kinley_role()) is not null);

-- No insert, update or delete policies: ops are added only through append_op below, which keeps
-- their order exact, and are never changed.
revoke insert, update, delete, truncate on public.ops from anon, authenticated;

-- Add one op. Returns its log number (the existing one if this op was sent before).
-- The lock makes ops commit one at a time, so a reader that has seen op N has seen every op < N.
create or replace function public.append_op(p_op_id uuid, p_device text, p_op jsonb)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id bigint;
  v_role text := public.kinley_role();
begin
  if v_role is null or v_role not in ('sync', 'staff') then
    raise exception 'This account may not make changes' using errcode = '42501';
  end if;
  if p_device not in ('pc', 'web') then
    raise exception 'Unknown device' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(735201);
  select id into v_id from public.ops where op_id = p_op_id;
  if v_id is not null then
    return v_id;
  end if;
  -- The starting data can be set only once.
  if p_op ->> 'type' = 'snapshot' and exists (select 1 from public.ops) then
    raise exception 'The shared data has already been started' using errcode = '23505';
  end if;
  insert into public.ops (op_id, device, op) values (p_op_id, p_device, p_op)
  returning id into v_id;
  return v_id;
end
$$;

revoke all on function public.append_op(uuid, text, jsonb) from public;
grant execute on function public.append_op(uuid, text, jsonb) to authenticated;
