-- Moto Nzuri Swap Agents v4.3.0
-- Adds: staff (admin / representative / driver) stock entry attribution, atomic "Add Swap Agent",
-- single-query balances (replaces one query per agent) and the admin dashboard metrics function.
-- Run AFTER supabase/v4.2.0_swap_agents_stock_migration.sql. Safe to re-run.

alter table public.swap_agent_stock_transactions add column if not exists recorded_by_role text;
alter table public.swap_agent_stock_transactions add column if not exists recorded_by_email text;
create index if not exists idx_swap_tx_created on public.swap_agent_stock_transactions(created_at desc);
create index if not exists idx_swap_tx_type_created on public.swap_agent_stock_transactions(transaction_type, created_at desc);

-- Replace the movement function with a version that also records who (role + email) posted the entry.
drop function if exists public.record_swap_agent_stock_movement(uuid,text,numeric,text,text,uuid);
create or replace function public.record_swap_agent_stock_movement(
  p_agent_id uuid,p_type text,p_quantity numeric,p_reference text default null,p_notes text default null,
  p_user_id uuid default null,p_role text default null,p_email text default null
) returns jsonb language plpgsql security definer set search_path=public as $$
declare v_balance numeric; v_id uuid;
begin
  if p_type not in ('allocation','stock_out','return','adjustment') then raise exception 'Invalid stock transaction type'; end if;
  if p_quantity is null or p_quantity<=0 then raise exception 'Quantity must be greater than zero'; end if;
  perform 1 from public.swap_agents where id=p_agent_id and active=true for update;
  if not found then raise exception 'Swap Agent is missing or inactive'; end if;
  select public.swap_agent_stock_balance(p_agent_id) into v_balance;
  if p_type='stock_out' and v_balance < p_quantity then raise exception 'Insufficient stock. Available balance: %',v_balance; end if;
  insert into public.swap_agent_stock_transactions(agent_id,transaction_type,quantity,reference,notes,created_by,recorded_by_role,recorded_by_email)
  values(p_agent_id,p_type,p_quantity,nullif(trim(p_reference),''),nullif(trim(p_notes),''),p_user_id,nullif(trim(p_role),''),nullif(lower(trim(p_email)),''))
  returning id into v_id;
  select public.swap_agent_stock_balance(p_agent_id) into v_balance;
  return jsonb_build_object('transaction_id',v_id,'balance',v_balance);
end $$;
revoke all on function public.record_swap_agent_stock_movement(uuid,text,numeric,text,text,uuid,text,text) from public,anon,authenticated;
grant execute on function public.record_swap_agent_stock_movement(uuid,text,numeric,text,text,uuid,text,text) to service_role;

-- All balances in one pass.
create or replace function public.swap_agent_balances()
returns table(agent_id uuid,balance numeric,stock_in numeric,stock_out numeric,last_movement timestamptz)
language sql stable security definer set search_path=public as $$
  select a.id,
    coalesce(sum(case when t.transaction_type='stock_out' then -t.quantity else t.quantity end),0),
    coalesce(sum(case when t.transaction_type<>'stock_out' then t.quantity else 0 end),0),
    coalesce(sum(case when t.transaction_type='stock_out' then t.quantity else 0 end),0),
    max(t.created_at)
  from public.swap_agents a left join public.swap_agent_stock_transactions t on t.agent_id=a.id
  group by a.id
$$;
revoke all on function public.swap_agent_balances() from public,anon,authenticated;
grant execute on function public.swap_agent_balances() to service_role;

-- Atomic "Add Swap Agent": next free SA-### code, agent row and opening ledger entry in one transaction.
create or replace function public.create_swap_agent(
  p_agent_name text,p_shop_name text,p_location text,p_phone text,p_opening numeric,p_user_id uuid default null,p_email text default null
) returns jsonb language plpgsql security definer set search_path=public as $$
declare v_n int; v_code text; v_id uuid; v_open numeric:=coalesce(p_opening,0);
begin
  if nullif(trim(p_agent_name),'') is null or nullif(trim(p_shop_name),'') is null then raise exception 'Agent name and shop name are required'; end if;
  if v_open<0 then raise exception 'Opening stock cannot be negative'; end if;
  perform pg_advisory_xact_lock(hashtext('moto_nzuri_swap_agent_code'));
  select coalesce(max((substring(agent_code from '^SA-([0-9]+)$'))::int),0)+1 into v_n from public.swap_agents;
  v_code:='SA-'||lpad(v_n::text,3,'0');
  insert into public.swap_agents(agent_code,agent_name,shop_name,location,phone,initial_stock)
  values(v_code,trim(p_agent_name),trim(p_shop_name),nullif(trim(p_location),''),nullif(trim(p_phone),''),v_open)
  returning id into v_id;
  if v_open>0 then
    insert into public.swap_agent_stock_transactions(agent_id,transaction_type,quantity,reference,notes,created_by,recorded_by_role,recorded_by_email)
    values(v_id,'opening',v_open,'OPENING-'||v_code,'Opening canister stock entered when the agent was registered',p_user_id,'admin',nullif(lower(trim(p_email)),''));
  end if;
  return jsonb_build_object('id',v_id,'agent_code',v_code,'balance',v_open);
end $$;
revoke all on function public.create_swap_agent(text,text,text,text,numeric,uuid,text) from public,anon,authenticated;
grant execute on function public.create_swap_agent(text,text,text,text,numeric,uuid,text) to service_role;

-- Admin dashboard: every metric in one call. Days are Nairobi calendar days.
create or replace function public.swap_dashboard(p_low numeric default 3,p_days int default 14)
returns jsonb language plpgsql stable security definer set search_path=public as $$
declare
  tz constant text:='Africa/Nairobi';
  v_today date:=(now() at time zone tz)::date;
  v_days int:=greatest(1,least(coalesce(p_days,14),90));
  r jsonb;
begin
  with bal as (select * from public.swap_agent_balances()),
  ag as (select a.*, b.balance, b.last_movement from public.swap_agents a join bal b on b.agent_id=a.id),
  tx as (select t.*, (t.created_at at time zone tz)::date as d from public.swap_agent_stock_transactions t),
  period as (
    select p.name,
      coalesce(sum(case when tx.transaction_type='allocation' then quantity end),0) as allocated,
      coalesce(sum(case when tx.transaction_type='stock_out' then quantity end),0) as stock_out,
      coalesce(sum(case when tx.transaction_type='return' then quantity end),0) as returned,
      count(tx.id) filter(where tx.transaction_type<>'opening') as movements
    from (values ('today',0),('last_7_days',6),('last_30_days',29)) as p(name,back)
    left join tx on tx.d between v_today-p.back and v_today
    group by p.name
  ),
  series as (
    select g.d::date as day,
      coalesce(sum(case when tx.transaction_type='allocation' then quantity end),0) as allocation,
      coalesce(sum(case when tx.transaction_type='stock_out' then quantity end),0) as stock_out,
      coalesce(sum(case when tx.transaction_type='return' then quantity end),0) as returned
    from generate_series(v_today-(v_days-1),v_today,interval '1 day') g(d)
    left join tx on tx.d=g.d::date
    group by g.d order by g.d
  ),
  out30 as (select agent_id,sum(quantity) q from tx where transaction_type='stock_out' and d>=v_today-29 group by agent_id)
  select jsonb_build_object(
    'generated_at',now(),
    'low_threshold',p_low,
    'totals',(select jsonb_build_object(
        'agents',count(*),'active_agents',count(*) filter(where active),
        'agents_with_accounts',(select count(distinct s.agent_id) from public.swap_agent_accounts s join public.swap_agents x on x.id=s.agent_id where s.active and x.active),
        'canisters_in_stock',coalesce(sum(balance) filter(where active),0),
        'opening_stock',(select coalesce(sum(quantity),0) from tx where transaction_type='opening'),
        'allocated_total',(select coalesce(sum(quantity),0) from tx where transaction_type='allocation'),
        'stock_out_total',(select coalesce(sum(quantity),0) from tx where transaction_type='stock_out'),
        'returned_total',(select coalesce(sum(quantity),0) from tx where transaction_type='return'),
        'low_stock_agents',count(*) filter(where active and balance<=p_low and balance>0),
        'out_of_stock_agents',count(*) filter(where active and balance<=0),
        'no_movement_14_days',count(*) filter(where active and (last_movement is null or last_movement<now()-interval '14 days'))
      ) from ag),
    'periods',(select jsonb_object_agg(name,jsonb_build_object('allocated',allocated,'stock_out',stock_out,'returned',returned,'movements',movements)) from period),
    'daily',(select coalesce(jsonb_agg(jsonb_build_object('day',day,'allocation',allocation,'stock_out',stock_out,'returned',returned) order by day),'[]'::jsonb) from series),
    'low_stock',(select coalesce(jsonb_agg(x order by (x->>'balance')::numeric,x->>'shop_name'),'[]'::jsonb) from (
        select jsonb_build_object('id',a.id,'agent_code',a.agent_code,'shop_name',a.shop_name,'agent_name',a.agent_name,'location',a.location,'phone',a.phone,'balance',a.balance,'stock_out_30d',coalesce(o.q,0)) x
        from ag a left join out30 o on o.agent_id=a.id where a.active and a.balance<=p_low order by a.balance,a.shop_name limit 40) q),
    'top_movers',(select coalesce(jsonb_agg(x),'[]'::jsonb) from (
        select jsonb_build_object('id',a.id,'agent_code',a.agent_code,'shop_name',a.shop_name,'stock_out_30d',o.q,'balance',a.balance) x
        from out30 o join ag a on a.id=o.agent_id order by o.q desc,a.shop_name limit 10) q),
    'by_recorder',(select coalesce(jsonb_agg(x),'[]'::jsonb) from (
        select jsonb_build_object('role',coalesce(recorded_by_role,'unknown'),'email',coalesce(recorded_by_email,'—'),'entries',count(*),'canisters',sum(quantity),'last_entry',max(created_at)) x
        from tx where d>=v_today-29 and transaction_type<>'opening' group by recorded_by_role,recorded_by_email order by count(*) desc limit 15) q),
    'recent',(select coalesce(jsonb_agg(x),'[]'::jsonb) from (
        select jsonb_build_object('id',t.id,'created_at',t.created_at,'transaction_type',t.transaction_type,'quantity',t.quantity,'reference',t.reference,
               'shop_name',a.shop_name,'agent_code',a.agent_code,'role',t.recorded_by_role,'email',t.recorded_by_email) x
        from public.swap_agent_stock_transactions t join public.swap_agents a on a.id=t.agent_id order by t.created_at desc limit 25) q)
  ) into r;
  return r;
end $$;
revoke all on function public.swap_dashboard(numeric,int) from public,anon,authenticated;
grant execute on function public.swap_dashboard(numeric,int) to service_role;
