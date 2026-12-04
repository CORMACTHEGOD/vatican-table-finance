-- Run after supabase-stage1.sql, once, on the dedicated project.
begin;
alter table public.profiles
  add column balance bigint not null default 0 check (balance >= 0),
  add column starter_granted_at timestamptz;

create table public.finance_events (
  id bigint generated always as identity primary key,
  event_type text not null check (event_type in ('starter_grant','approve','reject')),
  subject_id uuid not null references public.profiles(id) on delete restrict,
  actor_id uuid,
  amount bigint check (amount >= 0),
  created_at timestamptz not null default now()
);
create unique index one_starter_grant on public.finance_events(subject_id) where event_type='starter_grant';
alter table public.finance_events enable row level security;
revoke all on public.finance_events from public, anon, authenticated;
grant select on public.finance_events to authenticated;
create policy "Read own finance events" on public.finance_events for select to authenticated using ((select auth.uid())=subject_id);

-- Trigger makes the initial credit atomic with approval, including trusted SQL bootstrap.
create function public.grant_vatican_starter() returns trigger
language plpgsql security definer set search_path=''
as $$
begin
  if new.status='approved' and old.starter_granted_at is null then
    insert into public.finance_events(event_type,subject_id,actor_id,amount)
      values ('starter_grant',new.id,auth.uid(),100);
    new.balance := old.balance+100;
    new.starter_granted_at := now();
  end if;
  return new;
end;
$$;
revoke all on function public.grant_vatican_starter() from public, anon, authenticated;
create trigger vatican_starter before update of status on public.profiles
for each row execute function public.grant_vatican_starter();
-- Existing approved test accounts (if any) get the same one-time grant.
update public.profiles set status='approved' where status='approved';

create function public.list_vatican_pending() returns table(id uuid,username text,created_at timestamptz)
language plpgsql security definer set search_path=''
as $$
begin
  if not exists(select 1 from public.profiles p where p.id=auth.uid()
      and p.status='approved' and p.role in ('head_of_finance','president')) then
    raise exception 'Not authorized' using errcode='42501';
  end if;
  return query select p.id,p.username,p.created_at from public.profiles p
    where p.status='pending' and p.role='citizen' order by p.created_at,p.id limit 200;
end;
$$;
create function public.decide_vatican_application(target_id uuid, decision text) returns void
language plpgsql security definer set search_path=''
as $$
declare official uuid := auth.uid();
begin
  -- Lock the official's profile so permission changes cannot race the decision.
  perform 1 from public.profiles p where p.id=official and p.status='approved'
    and p.role in ('head_of_finance','president') for update;
  if not found then raise exception 'Not authorized' using errcode='42501'; end if;
  if target_id is null or target_id=official or decision is null or decision not in ('approve','reject') then
    raise exception 'Invalid decision';
  end if;
  update public.profiles p set status=case when decision='approve' then 'approved' else 'rejected' end
    where p.id=target_id and p.status='pending' and p.role='citizen';
  if not found then raise exception 'Application no longer pending'; end if;
  insert into public.finance_events(event_type,subject_id,actor_id)
    values(decision,target_id,official);
end;
$$;
revoke all on function public.list_vatican_pending() from public, anon, authenticated;
revoke all on function public.decide_vatican_application(uuid,text) from public, anon, authenticated;
grant execute on function public.list_vatican_pending() to authenticated;
grant execute on function public.decide_vatican_application(uuid,text) to authenticated;
commit;
