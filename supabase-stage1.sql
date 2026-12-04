-- Stage 1. Run on a new dedicated Supabase project, before accepting registrations.
begin;
create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  username text not null unique check (username ~ '^[a-z0-9_]{3,24}$'),
  role text not null default 'citizen' check (role in ('citizen','head_of_finance','president','finance_official')),
  status text not null default 'pending' check (status in ('pending','approved','frozen','rejected')),
  created_at timestamptz not null default now()
);
alter table public.profiles enable row level security;
revoke all on table public.profiles from public, anon, authenticated;
grant select on table public.profiles to authenticated;
create policy "Users read own profile" on public.profiles
for select to authenticated using ((select auth.uid()) = id);

-- Derive the nickname from the login identifier, not client-controlled role or metadata.
create function public.handle_vatican_signup() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.email is null or new.email !~ '^[a-z0-9_]{3,24}@accounts[.]vatican-table[.]example$' then
    raise exception 'Invalid account identifier';
  end if;
  insert into public.profiles (id, username)
  values (new.id, split_part(new.email,'@',1));
  return new;
end;
$$;
revoke all on function public.handle_vatican_signup() from public, anon, authenticated;
create trigger on_vatican_auth_user_created
after insert on auth.users
for each row execute function public.handle_vatican_signup();
commit;

-- Bootstrap only once, manually in the trusted SQL editor, after your own registration.
-- Replace YOUR_NICKNAME with the nickname you registered. Never expose this operation in the browser.
-- update public.profiles set role='head_of_finance',status='approved'
-- where username='YOUR_NICKNAME' and role='citizen' and status='pending';
-- The 100 Tables grant is intentionally not implemented in this stage.
