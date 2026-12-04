-- Stage 5: Run once after Stages 1–4. Existing accounts remain intact.
-- The existing internal role key 'president' is displayed as Head of State.
begin;
create table public.national_treasury (
  singleton boolean primary key default true check(singleton),
  balance bigint not null default 0 check(balance between 0 and 1000000000000)
);
insert into public.national_treasury(singleton) values(true);
create table public.departments (
  id uuid primary key default gen_random_uuid(),
  name text not null check(name ~ '^[A-Za-z0-9][A-Za-z0-9 &-]{2,59}$'),
  balance bigint not null default 0 check(balance between 0 and 1000000000000),
  allocated bigint not null default 0 check(allocated>=0),
  spent bigint not null default 0 check(spent>=0),
  returned bigint not null default 0 check(returned>=0),
  check(balance=allocated-spent-returned)
);
create unique index department_name_unique on public.departments(lower(name));
create table public.treasury_actions (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid not null references public.profiles(id) on delete restrict,
  action text not null check(action in ('issue','remove','create_department','allocate','return','pay_treasury','pay_department')),
  department_id uuid references public.departments(id) on delete restrict,
  recipient_id uuid references public.profiles(id) on delete restrict,
  payload jsonb not null,
  request_id uuid not null,
  created_at timestamptz not null default now(),
  unique(actor_id,request_id)
);
alter table public.national_treasury enable row level security;
alter table public.departments enable row level security;
alter table public.treasury_actions enable row level security;
revoke all on public.national_treasury,public.departments,public.treasury_actions from public,anon,authenticated;

create function public.treasury_snapshot() returns jsonb
language plpgsql security definer set search_path='' as $$
begin
  if not exists(select 1 from public.profiles p where p.id=auth.uid() and p.status='approved'
    and p.role in ('head_of_finance','president')) then raise exception 'Not authorized' using errcode='42501'; end if;
  return jsonb_build_object(
    'balance',(select t.balance from public.national_treasury t where t.singleton),
    'departments',coalesce((select jsonb_agg(to_jsonb(d) order by d.name) from public.departments d),'[]'::jsonb),
    'history',coalesce((select jsonb_agg(to_jsonb(h) order by h.created_at desc,h.id desc) from (
       select a.id,a.action,a.created_at,a.payload,p.username as actor,d.name as department,r.username as recipient
       from public.treasury_actions a join public.profiles p on p.id=a.actor_id
       left join public.departments d on d.id=a.department_id left join public.profiles r on r.id=a.recipient_id
       order by a.created_at desc,a.id desc limit 100
    ) h),'[]'::jsonb));
end;
$$;

create function public.treasury_action(action_name text, table_amount bigint, department_key uuid,
  department_name text, recipient_name text, action_reason text, client_request_id uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare
  caller uuid := auth.uid();
  receiver uuid;
  official public.profiles%rowtype;
  recipient public.profiles%rowtype;
  department public.departments%rowtype;
  treasury bigint;
  old_action public.treasury_actions%rowtype;
  result_id uuid;
  actual_department uuid := department_key;
  clean_reason text := btrim(action_reason);
  clean_name text := btrim(department_name);
  request_payload jsonb;
begin
  if caller is null then raise exception 'Not authorized' using errcode='42501'; end if;
  if action_name is null or action_name not in ('issue','remove','create_department','allocate','return','pay_treasury','pay_department')
    or client_request_id is null or clean_reason is null or char_length(clean_reason) not between 3 and 200 then
    raise exception 'Invalid action';
  end if;
  if action_name='create_department' then
    if table_amount is not null or clean_name is null or clean_name !~ '^[A-Za-z0-9][A-Za-z0-9 &-]{2,59}$' then raise exception 'Invalid department name'; end if;
  elsif table_amount is null or table_amount not between 1 and 1000000000 or department_name is not null then
    raise exception 'Invalid amount';
  end if;
  if (action_name in ('allocate','return','pay_department')) <> (department_key is not null)
    or (action_name in ('pay_treasury','pay_department')) <> (recipient_name is not null) then raise exception 'Invalid action'; end if;
  if recipient_name is not null then
    if recipient_name !~ '^[a-z0-9_]{3,24}$' then raise exception 'Invalid recipient'; end if;
    select p.id into receiver from public.profiles p where p.username=recipient_name;
    if receiver is null then raise exception 'Invalid recipient'; end if;
  end if;
  request_payload:=jsonb_build_object('amount',table_amount,'department_id',department_key,
    'department_name',clean_name,'recipient',recipient_name,'reason',clean_reason);
  -- Profile locks in sorted order, then treasury, then department.
  perform p.id from public.profiles p where p.id=caller or p.id=receiver order by p.id for update;
  select * into official from public.profiles p where p.id=caller;
  if official.id is null or official.status<>'approved' or official.role not in ('head_of_finance','president') then
    raise exception 'Not authorized' using errcode='42501';
  end if;
  select * into old_action from public.treasury_actions a where a.actor_id=caller and a.request_id=client_request_id;
  if found then
    if old_action.action<>action_name or old_action.payload<>request_payload then raise exception 'Request already used'; end if;
    return old_action.id;
  end if;
  if receiver is not null then
    select * into recipient from public.profiles p where p.id=receiver;
    if recipient.id is null or recipient.status<>'approved' then raise exception 'Invalid recipient'; end if;
    if recipient.balance>9007199254740991-table_amount then raise exception 'Balance limit exceeded'; end if;
  end if;
  select t.balance into treasury from public.national_treasury t where t.singleton for update;
  if department_key is not null then
    select * into department from public.departments d where d.id=department_key for update;
    if not found then raise exception 'Department unavailable'; end if;
  end if;
  if action_name='create_department' then
    if (select count(*) from public.departments)>=100 then raise exception 'Department limit reached'; end if;
    if exists(select 1 from public.departments d where lower(d.name)=lower(clean_name)) then raise exception 'Department already exists'; end if;
    insert into public.departments(name) values(clean_name) returning id into actual_department;
  elsif action_name='issue' then
    if treasury>1000000000000-table_amount then raise exception 'Balance limit exceeded'; end if;
    update public.national_treasury set balance=balance+table_amount where singleton;
  elsif action_name='remove' or action_name='allocate' or action_name='pay_treasury' then
    if treasury<table_amount then raise exception 'Insufficient treasury funds'; end if;
    if action_name='allocate' then
      if department.balance>1000000000000-table_amount or department.allocated>9007199254740991-table_amount then raise exception 'Balance limit exceeded'; end if;
      update public.departments set balance=balance+table_amount,allocated=allocated+table_amount where id=department_key;
    elsif action_name='pay_treasury' then
      update public.profiles set balance=balance+table_amount where id=receiver;
    end if;
    update public.national_treasury set balance=balance-table_amount where singleton;
  elsif action_name='return' or action_name='pay_department' then
    if department.balance<table_amount then raise exception 'Insufficient department funds'; end if;
    if action_name='return' then
      if treasury>1000000000000-table_amount then raise exception 'Balance limit exceeded'; end if;
      update public.national_treasury set balance=balance+table_amount where singleton;
      update public.departments set balance=balance-table_amount,returned=returned+table_amount where id=department_key;
    else
      update public.profiles set balance=balance+table_amount where id=receiver;
      update public.departments set balance=balance-table_amount,spent=spent+table_amount where id=department_key;
    end if;
  end if;
  insert into public.treasury_actions(actor_id,action,department_id,recipient_id,payload,request_id)
    values(caller,action_name,actual_department,receiver,request_payload,client_request_id) returning id into result_id;
  return result_id;
end;
$$;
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
      union all
      select 'treasury-'||a.id::text,'received',coalesce(d.name,'National Treasury'),(a.payload->>'amount')::bigint,a.created_at
      from public.treasury_actions a left join public.departments d on d.id=a.department_id
      where a.recipient_id=auth.uid() and a.action in ('pay_treasury','pay_department')
    ) h order by h.occurred_at desc,h.event_id desc limit 100;
end;
$$;

revoke all on function public.treasury_snapshot() from public,anon,authenticated;
revoke all on function public.treasury_action(text,bigint,uuid,text,text,text,uuid) from public,anon,authenticated;
grant execute on function public.treasury_snapshot() to authenticated;
grant execute on function public.treasury_action(text,bigint,uuid,text,text,text,uuid) to authenticated;
commit;
