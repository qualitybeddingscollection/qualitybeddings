-- Run this once in the Supabase SQL Editor after supabase-schema.sql.
-- The first administrator must use the verified mailbox below. The database
-- allows only one administrator role, even if requests are sent concurrently.

create unique index if not exists user_roles_single_admin_idx
  on public.user_roles (role)
  where role = 'admin';

create table if not exists public.admin_setup_state (
  singleton boolean primary key default true check (singleton),
  claimed boolean not null default false
);

insert into public.admin_setup_state (singleton, claimed)
select true, exists (
  select 1 from public.user_roles where role = 'admin'
)
on conflict (singleton) do update
set claimed = public.admin_setup_state.claimed or excluded.claimed;

alter table public.admin_setup_state enable row level security;
revoke all on public.admin_setup_state from public, anon, authenticated;

create or replace function public.admin_setup_complete()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select claimed
    from public.admin_setup_state
    where singleton
  ), true) or exists (
    select 1 from public.user_roles where role = 'admin'
  );
$$;

revoke all on function public.admin_setup_complete() from public;
grant execute on function public.admin_setup_complete() to anon, authenticated;

create or replace function public.admin_claim_first_slot()
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text;
  v_confirmed_at timestamptz;
  v_claimed boolean;
begin
  if auth.uid() is null then
    raise exception 'Sign in with the store owner account first.';
  end if;

  perform pg_advisory_xact_lock(18924371, 240117);

  select claimed into v_claimed
  from public.admin_setup_state
  where singleton
  for update;

  if not found or v_claimed or exists (
    select 1 from public.user_roles where role = 'admin'
  ) then
    raise exception 'The one-time administrator account has already been created.';
  end if;

  select lower(email), email_confirmed_at
    into v_email, v_confirmed_at
  from auth.users
  where id = auth.uid();

  if not found
     or v_email is distinct from 'qualitybeddingscollection@gmail.com'
     or v_confirmed_at is null then
    raise exception 'Use the verified qualitybeddingscollection@gmail.com account to finish setup.';
  end if;

  insert into public.user_roles (user_id, role)
  values (auth.uid(), 'admin');

  update public.admin_setup_state
  set claimed = true
  where singleton;

  return true;
end;
$$;

revoke all on function public.admin_claim_first_slot() from public, anon;
grant execute on function public.admin_claim_first_slot() to authenticated;

do $$
declare
  v_table text;
begin
  if not exists (
    select 1 from pg_publication where pubname = 'supabase_realtime'
  ) then
    raise exception 'Supabase Realtime publication is unavailable.';
  end if;

  foreach v_table in array array['products', 'product_variants', 'orders', 'contact_messages']
  loop
    if not exists (
      select 1
      from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = v_table
    ) then
      execute format('alter publication supabase_realtime add table public.%I', v_table);
    end if;
  end loop;
end;
$$;
