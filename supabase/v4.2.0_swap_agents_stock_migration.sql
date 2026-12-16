-- Moto Nzuri Swap Agents stock system (uses the existing Supabase project/auth).
create table if not exists public.swap_agents (
  id uuid primary key default gen_random_uuid(),
  agent_code text not null unique,
  agent_name text not null,
  shop_name text not null,
  location text,
  phone text,
  initial_stock numeric(12,2) not null default 0 check(initial_stock >= 0),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table if not exists public.swap_agent_accounts (
  id uuid primary key default gen_random_uuid(),
  agent_id uuid not null unique references public.swap_agents(id) on delete cascade,
  user_id uuid not null unique references auth.users(id) on delete cascade,
  email text not null unique,
  full_name text not null,
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create table if not exists public.swap_agent_stock_transactions (
  id uuid primary key default gen_random_uuid(),
  agent_id uuid not null references public.swap_agents(id) on delete restrict,
  transaction_type text not null check(transaction_type in ('opening','allocation','stock_out','return','adjustment')),
  quantity numeric(12,2) not null check(quantity > 0),
  reference text,
  notes text,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now()
);
create index if not exists idx_swap_tx_agent_created on public.swap_agent_stock_transactions(agent_id,created_at desc);
create index if not exists idx_swap_accounts_user on public.swap_agent_accounts(user_id);
alter table public.swap_agents enable row level security;
alter table public.swap_agent_accounts enable row level security;
alter table public.swap_agent_stock_transactions enable row level security;
drop policy if exists swap_agents_admin_read on public.swap_agents;
create policy swap_agents_admin_read on public.swap_agents for select to authenticated using(public.is_admin());
drop policy if exists swap_account_self_read on public.swap_agent_accounts;
create policy swap_account_self_read on public.swap_agent_accounts for select to authenticated using(user_id=auth.uid() or public.is_admin());
drop policy if exists swap_tx_self_read on public.swap_agent_stock_transactions;
create policy swap_tx_self_read on public.swap_agent_stock_transactions for select to authenticated using(exists(select 1 from public.swap_agent_accounts a where a.id=agent_id and a.user_id=auth.uid() and a.active) or public.is_admin());

create or replace function public.swap_agent_stock_balance(p_agent_id uuid)
returns numeric language sql stable security definer set search_path=public as $$
  select coalesce(sum(case when transaction_type='stock_out' then -quantity else quantity end),0)
  from public.swap_agent_stock_transactions where agent_id=p_agent_id
$$;

create or replace function public.record_swap_agent_stock_movement(
  p_agent_id uuid,p_type text,p_quantity numeric,p_reference text default null,p_notes text default null,p_user_id uuid default null
) returns jsonb language plpgsql security definer set search_path=public as $$
declare v_balance numeric; v_id uuid;
begin
  if p_type not in ('allocation','stock_out','return','adjustment') then raise exception 'Invalid stock transaction type'; end if;
  if p_quantity is null or p_quantity<=0 then raise exception 'Quantity must be greater than zero'; end if;
  perform 1 from public.swap_agents where id=p_agent_id and active=true for update;
  if not found then raise exception 'Swap Agent is missing or inactive'; end if;
  select public.swap_agent_stock_balance(p_agent_id) into v_balance;
  if p_type='stock_out' and v_balance < p_quantity then raise exception 'Insufficient stock. Available balance: %',v_balance; end if;
  insert into public.swap_agent_stock_transactions(agent_id,transaction_type,quantity,reference,notes,created_by)
  values(p_agent_id,p_type,p_quantity,nullif(trim(p_reference),''),nullif(trim(p_notes),''),p_user_id)
  returning id into v_id;
  select public.swap_agent_stock_balance(p_agent_id) into v_balance;
  return jsonb_build_object('transaction_id',v_id,'balance',v_balance);
end $$;
revoke all on function public.record_swap_agent_stock_movement(uuid,text,numeric,text,text,uuid) from public,anon,authenticated;
grant execute on function public.record_swap_agent_stock_movement(uuid,text,numeric,text,text,uuid) to service_role;
revoke all on function public.swap_agent_stock_balance(uuid) from public,anon,authenticated;
grant execute on function public.swap_agent_stock_balance(uuid) to service_role;

-- Initial roster. The repeated Corner Shop entries are intentionally separate records.
insert into public.swap_agents(agent_code,agent_name,shop_name,initial_stock) values
('SA-001','Corner shop','Corner shop',10),
('SA-002','Mtumba bags','Mtumba bags',10),
('SA-003','Ayany gas','Ayany gas',10),
('SA-004','Komoros shop','Komoros shop',10),
('SA-005','Mama Joy shop','Mama Joy shop',10),
('SA-006','Corner shop','Corner shop',10),
('SA-007','Asanita shop','Asanita shop',10),
('SA-008','Uncle Sam shop','Uncle Sam shop',10),
('SA-009','Mama Kelly shop','Mama Kelly shop',10),
('SA-010','Neema Chemist','Neema Chemist',5),
('SA-011','Jokemu shop','Jokemu shop',5),
('SA-012','Makina chemist','Makina chemist',5),
('SA-013','Arus Empire','Arus Empire',5),
('SA-014','Fleek shop','Fleek shop',5),
('SA-015','Walynn shop','Walynn shop',5),
('SA-016','Wa Ben shop','Wa Ben shop',5),
('SA-017','Obuja shop','Obuja shop',5),
('SA-018','Lilian Salon','Lilian Salon',5),
('SA-019','Uchumi Ndogo 42','Uchumi Ndogo 42',5),
('SA-020','Godastan mini mart','Godastan mini mart',5),
('SA-021','Great hope cyber','Great hope cyber',5),
('SA-022','Leish beauty','Leish beauty',10),
('SA-023','Benja shop','Benja shop',5),
('SA-024','Newmatic shop','Newmatic shop',5),
('SA-025','Vicky shop','Vicky shop',5),
('SA-026','Mama Ann Tailoring','Mama Ann Tailoring',5),
('SA-027','Ngumo shop','Ngumo shop',5)
on conflict(agent_code) do update set agent_name=excluded.agent_name,shop_name=excluded.shop_name,initial_stock=excluded.initial_stock,updated_at=now();

-- Opening stock is posted once to the immutable ledger.
insert into public.swap_agent_stock_transactions(agent_id,transaction_type,quantity,reference,notes)
select a.id,'opening',a.initial_stock,'INITIAL-ROSTER-2026-12-15','Initial canister quantity supplied in Moto Nzuri roster'
from public.swap_agents a
where a.initial_stock>0 and not exists(
  select 1 from public.swap_agent_stock_transactions t where t.agent_id=a.id and t.transaction_type='opening'
);
