-- Stage 4: run once after stages 1–3. All currency is fictional.
begin;
create table public.government_actions (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid not null references public.profiles(id) on delete restrict,
  subject_id uuid not null references public.profiles(id) on delete restrict,
  action text not null check (action in ('issue','remove','freeze','unfreeze','set_role')),
  amount bigint check (amount between 1 and 1000000000),
  new_role text check (new_role in ('citizen','finance_official','president')),
  reason text not null check (char_length(reason) between 3 and 200),
  request_id uuid not null,
  created_at timestamptz not null default now(),
  unique(actor_id,request_id),
  check ((action in ('issue','remove')) = (amount is not null)),
  check ((action='set_role') = (new_role is not null))
);
create index government_actions_subject on public.government_actions(subject_id,created_at desc);
alter table public.government_actions enable row level security;
revoke all on public.government_actions from public, anon, authenticated;

create function public.finance_admin_accounts(search_term text default '')
returns table(id uuid,username text,role text,status text,balance bigint)
language plpgsql security definer set search_path='' as $$
begin
  if not exists(select 1 from public.profiles p where p.id=auth.uid()
    and p.status='approved' and p.role in ('head_of_finance','president')) then
    raise exception 'Not authorized' using errcode='42501';
  end if;
  return query select p.id,p.username,p.role,p.status,p.balance from public.profiles p
    where strpos(p.username,lower(left(coalesce(search_term,''),24)))>0 or coalesce(search_term,'')=''
    order by p.username limit 200;
end;
$$;

create function public.finance_admin_action(target_id uuid, action_name text, table_amount bigint,
  requested_role text, action_reason text, client_request_id uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare
  caller uuid := auth.uid();
  official public.profiles%rowtype;
  target public.profiles%rowtype;
  previous public.government_actions%rowtype;
  result_id uuid;
  clean_reason text := btrim(action_reason);
begin
  if caller is null then raise exception 'Not authorized' using errcode='42501'; end if;
  if target_id is null or client_request_id is null or action_name is null
    or action_name not in ('issue','remove','freeze','unfreeze','set_role')
    or clean_reason is null or char_length(clean_reason) not between 3 and 200 then
    raise exception 'Invalid action';
  end if;
  if action_name in ('issue','remove') then
    if table_amount is null or table_amount not between 1 and 1000000000 or requested_role is not null then
      raise exception 'Invalid amount';
    end if;
  elsif table_amount is not null then raise exception 'Invalid amount';
  end if;
  if action_name='set_role' then
    if requested_role is null or requested_role not in ('citizen','finance_official','president') then
      raise exception 'Invalid role';
    end if;
  elsif requested_role is not null then raise exception 'Invalid role';
  end if;
  -- Serialize currency and permission changes with other financial operations.
  perform p.id from public.profiles p where p.id in (caller,target_id) order by p.id for update;
  select * into official from public.profiles p where p.id=caller;
  select * into target from public.profiles p where p.id=target_id;
  if official.id is null or official.status<>'approved' or official.role not in ('head_of_finance','president') then
    raise exception 'Not authorized' using errcode='42501';
  end if;
  if target.id is null then raise exception 'Account unavailable'; end if;
  select * into previous from public.government_actions a where a.actor_id=caller and a.request_id=client_request_id;
  if found then
    if previous.subject_id<>target_id or previous.action<>action_name
      or previous.amount is distinct from table_amount or previous.new_role is distinct from requested_role
      or previous.reason<>clean_reason then raise exception 'Request already used'; end if;
    return previous.id;
  end if;
  if target.status not in ('approved','frozen') then raise exception 'Account unavailable'; end if;
  if action_name='issue' then
    -- Cap balances at the largest exactly representable JavaScript integer.
    if target.balance>9007199254740991-table_amount then raise exception 'Balance limit exceeded'; end if;
    update public.profiles p set balance=p.balance+table_amount where p.id=target_id;
  elsif action_name='remove' then
    if target.balance<table_amount then raise exception 'Insufficient Tables'; end if;
    update public.profiles p set balance=p.balance-table_amount where p.id=target_id;
  elsif action_name in ('freeze','unfreeze') then
    if target_id=caller or target.role in ('head_of_finance','president') then raise exception 'Protected account'; end if;
    if (action_name='freeze' and target.status<>'approved') or (action_name='unfreeze' and target.status<>'frozen') then
      raise exception 'Account status changed';
    end if;
    update public.profiles p set status=case when action_name='freeze' then 'frozen' else 'approved' end where p.id=target_id;
  elsif action_name='set_role' then
    if target_id=caller or target.role='head_of_finance' or target.status<>'approved' then raise exception 'Protected account'; end if;
    if official.role='president' and (target.role='president' or requested_role='president') then raise exception 'Protected account'; end if;
    if target.role=requested_role then raise exception 'Role unchanged'; end if;
    update public.profiles p set role=requested_role where p.id=target_id;
  end if;
  insert into public.government_actions(actor_id,subject_id,action,amount,new_role,reason,request_id)
    values(caller,target_id,action_name,table_amount,requested_role,clean_reason,client_request_id)
    returning id into result_id;
  return result_id;
end;
$$;

create function public.finance_admin_audit()
returns table(event_id uuid,actor text,subject text,action text,amount bigint,new_role text,reason text,occurred_at timestamptz)
language plpgsql security definer set search_path='' as $$
begin
  if not exists(select 1 from public.profiles p where p.id=auth.uid()
    and p.status='approved' and p.role in ('head_of_finance','president')) then
    raise exception 'Not authorized' using errcode='42501';
  end if;
  return query select a.id,p.username,s.username,a.action,a.amount,a.new_role,a.reason,a.created_at
    from public.government_actions a join public.profiles p on p.id=a.actor_id
    join public.profiles s on s.id=a.subject_id order by a.created_at desc,a.id desc limit 100;
end;
$$;

-- Add administrative credits/debits to each citizen's own history.
create or replace function public.my_table_history()
returns table(event_id text, direction text, counterparty text, amount bigint, occurred_at timestamptz)
language plpgsql security definer set search_path='' as $$
begin
  if auth.uid() is null or not exists(select 1 from public.profiles p where p.id=auth.uid() and p.status in ('approved','frozen')) then
    raise exception 'Not authorized' using errcode='42501';
  end if;
  return query
    select h.event_id,h.direction,h.counterparty,h.amount,h.occurred_at from (
      select t.id::text as event_id, case when t.sender_id=auth.uid() then 'sent' else 'received' end as direction,
        p.username as counterparty,t.amount,t.created_at as occurred_at
      from public.table_transfers t join public.profiles p on p.id=case when t.sender_id=auth.uid() then t.recipient_id else t.sender_id end
      where t.sender_id=auth.uid() or t.recipient_id=auth.uid()
      union all
      select 'grant-'||e.id::text,'grant','Ministry of Finance',e.amount,e.created_at
      from public.finance_events e where e.subject_id=auth.uid() and e.event_type='starter_grant'
      union all
      select 'admin-'||a.id::text,case when a.action='issue' then 'issued' else 'removed' end,
        'Ministry of Finance',a.amount,a.created_at
      from public.government_actions a where a.subject_id=auth.uid() and a.action in ('issue','remove')
    ) h order by h.occurred_at desc,h.event_id desc limit 100;
end;
$$;
revoke all on function public.finance_admin_accounts(text) from public, anon, authenticated;
revoke all on function public.finance_admin_action(uuid,text,bigint,text,text,uuid) from public, anon, authenticated;
revoke all on function public.finance_admin_audit() from public, anon, authenticated;
grant execute on function public.finance_admin_accounts(text) to authenticated;
grant execute on function public.finance_admin_action(uuid,text,bigint,text,text,uuid) to authenticated;
grant execute on function public.finance_admin_audit() to authenticated;
commit;
