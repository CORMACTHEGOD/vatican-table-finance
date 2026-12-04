-- Stage 3: Run once after stages 1 and 2.
begin;
create table public.table_transfers (
  id uuid primary key default gen_random_uuid(),
  sender_id uuid not null references public.profiles(id) on delete restrict,
  recipient_id uuid not null references public.profiles(id) on delete restrict,
  amount bigint not null check (amount between 1 and 1000000000),
  request_id uuid not null,
  created_at timestamptz not null default now(),
  check (sender_id <> recipient_id),
  unique(sender_id,request_id)
);
create index table_transfers_sender on public.table_transfers(sender_id,created_at desc);
create index table_transfers_recipient on public.table_transfers(recipient_id,created_at desc);
alter table public.table_transfers enable row level security;
revoke all on public.table_transfers from public, anon, authenticated;
-- No direct access: use the narrowly scoped functions below.

create function public.send_tables(recipient_name text, transfer_amount bigint, client_request_id uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare
  caller uuid := auth.uid();
  receiver uuid;
  sender_row public.profiles%rowtype;
  receiver_row public.profiles%rowtype;
  prior public.table_transfers%rowtype;
  transfer_id uuid;
begin
  if caller is null then raise exception 'Not authorized' using errcode='42501'; end if;
  if recipient_name is null or recipient_name !~ '^[a-z0-9_]{3,24}$'
     or transfer_amount is null or transfer_amount not between 1 and 1000000000
     or client_request_id is null then raise exception 'Invalid transfer'; end if;
  select p.id into receiver from public.profiles p where p.username=recipient_name;
  if receiver is null or receiver=caller then raise exception 'Invalid recipient'; end if;
  -- Consistent lock order across transfers prevents concurrent overspending.
  perform p.id from public.profiles p where p.id in (caller,receiver) order by p.id for update;
  select * into sender_row from public.profiles p where p.id=caller;
  select * into receiver_row from public.profiles p where p.id=receiver;
  if sender_row.id is null then raise exception 'Not authorized' using errcode='42501'; end if;
  select * into prior from public.table_transfers t where t.sender_id=caller and t.request_id=client_request_id;
  if found then
    if prior.recipient_id<>receiver or prior.amount<>transfer_amount then raise exception 'Request already used'; end if;
    return prior.id;
  end if;
  if sender_row.status<>'approved' or receiver_row.status<>'approved' then raise exception 'Both accounts must be approved'; end if;
  if sender_row.balance<transfer_amount then raise exception 'Insufficient Tables'; end if;
  update public.profiles p set balance=p.balance-transfer_amount where p.id=caller;
  update public.profiles p set balance=p.balance+transfer_amount where p.id=receiver;
  insert into public.table_transfers(sender_id,recipient_id,amount,request_id)
    values(caller,receiver,transfer_amount,client_request_id) returning id into transfer_id;
  return transfer_id;
end;
$$;

create function public.my_table_history()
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
    ) h order by h.occurred_at desc,h.event_id desc limit 100;
end;
$$;
revoke all on function public.send_tables(text,bigint,uuid) from public, anon, authenticated;
revoke all on function public.my_table_history() from public, anon, authenticated;
grant execute on function public.send_tables(text,bigint,uuid) to authenticated;
grant execute on function public.my_table_history() to authenticated;
commit;
