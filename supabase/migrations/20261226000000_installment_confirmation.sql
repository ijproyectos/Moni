-- Future installments (cuotas) must be confirmed before they are applied.
--
-- Until now create_installment_purchase booked EVERY installment as a posted expense, so the whole purchase hit the card debt,
-- the month/period totals, budgets and health at once. Now only the current installment is posted; every later one is
-- 'scheduled' and stays out of all money computations (they all filter status = 'posted') until the person confirms it:
--
--   * transactions.status gains 'scheduled' (posted | scheduled | voided). A scheduled row exists only on plan rows.
--   * transactions.planned_amount (nullable, > 0, plan rows only): the originally registered amount, kept when the person
--     corrects the amount while confirming.
--   * private.transactions_guard_status() replaces the shared public.guard_status_transition() ONLY for the transactions trigger
--     (same trigger name). Rules: voided is terminal (voided_row_is_immutable); posted -> scheduled is forbidden;
--     scheduled -> posted, scheduled -> voided and posted -> voided are allowed; voided sets voided_at = now().
--     The shared function is untouched (transfers, shared_expenses and settlements keep using it).
--   * create_installment_purchase: current installment posted, later ones scheduled (everything else unchanged).
--   * void_installment_plan / rename_installment_plan also operate on scheduled rows.
--   * DATING RULE: a scheduled row is created with occurred_on = its statement closing date. When it is confirmed, occurred_on
--     becomes the confirmation day (Argentina date) and statement_closing_on is KEPT: the expense counts in the month in which
--     it is applied (closed months are never rewritten) while the charge stays in its original card statement bucket (statement_closing_on); debt_total and balances rise by the amount on confirmation, as for any posted charge.
--   * public.confirm_installment(p_transaction_id, p_amount) and public.confirm_due_installments(p_plan_id): the only way
--     to turn scheduled into posted. A scheduled row is "due" once its statement_closing_on is today or earlier
--     (today = Argentina date, like the rest of the card functions).
--   * view public.card_scheduled_commitments: per credit card, what is scheduled and what is already due.
--   * get_card_overview gains scheduled_* fields; debt_total stays the CONFIRMED debt; available also subtracts the
--     scheduled total (the credit limit is consumed by the whole purchase).
--
-- Account balances, month/period summaries, budgets, digest and ants are NOT changed: they filter status = 'posted', so
-- scheduled rows are excluded by default.
-- Additive and idempotent, one transaction. Apply AFTER 20261225000000_default_account.sql.
-- Production has no installment plans, so no data is converted.
--
-- Rollback (only valid while no row is scheduled; confirm or void them first):
--   update public.transactions set status = 'posted' where status = 'scheduled';   -- only if you accept them as debt
--   drop view public.card_scheduled_commitments;
--   drop function public.confirm_due_installments(uuid), public.confirm_installment(uuid, numeric);
--   drop trigger transactions_guard_status on public.transactions;
--   create trigger transactions_guard_status before update on public.transactions
--     for each row execute function public.guard_status_transition();
--   drop function private.transactions_guard_status();
--   alter table public.transactions drop constraint transactions_scheduled_plan_check,
--     drop constraint transactions_planned_amount_check, drop constraint transactions_status_check,
--     drop column planned_amount,
--     add constraint transactions_status_check check (status in ('posted', 'voided'));
--   -- then re-create create_installment_purchase / void_installment_plan / rename_installment_plan /
--   -- get_card_overview from 20261033000000 / 20261224000000.

begin;

-- 1. Status ------------------------------------------------------------------------------------------------------

-- The status IN-list check was created inline and auto-named: locate it by definition instead of by name.
do $$
declare
  c record;
begin
  for c in
    select con.conname
    from pg_constraint con
    where con.conrelid = 'public.transactions'::regclass
      and con.contype = 'c'
      and pg_get_constraintdef(con.oid) ilike '%status%'
      and pg_get_constraintdef(con.oid) like '%''posted''%'
      and pg_get_constraintdef(con.oid) not ilike '%voided_at%'
      and pg_get_constraintdef(con.oid) not like '%''scheduled''%'
  loop
    execute format('alter table public.transactions drop constraint %I', c.conname);
  end loop;

  if not exists (
    select 1 from pg_constraint con
    where con.conrelid = 'public.transactions'::regclass and con.conname = 'transactions_status_check'
  ) then
    alter table public.transactions
      add constraint transactions_status_check check (status in ('posted', 'scheduled', 'voided'));
  end if;
end;
$$;

alter table public.transactions add column if not exists planned_amount numeric(14,2);

do $$
begin
  if not exists (select 1 from pg_constraint where conrelid = 'public.transactions'::regclass
                 and conname = 'transactions_planned_amount_check') then
    alter table public.transactions add constraint transactions_planned_amount_check
      check (planned_amount is null or (planned_amount > 0 and installment_plan_id is not null));
  end if;
  if not exists (select 1 from pg_constraint where conrelid = 'public.transactions'::regclass
                 and conname = 'transactions_scheduled_plan_check') then
    alter table public.transactions add constraint transactions_scheduled_plan_check
      check (status <> 'scheduled' or installment_plan_id is not null);
  end if;
end;
$$;

-- 2. Guard (transactions only) -------------------------------------------------------------------------------------

create or replace function private.transactions_guard_status()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.status = 'voided' then
    raise exception 'voided_row_is_immutable' using errcode = '23514';
  end if;
  if old.status = 'posted' and new.status = 'scheduled' then
    raise exception 'invalid_status_transition' using errcode = '23514';
  end if;
  if new.status = 'voided' then
    new.voided_at := now();
  end if;
  return new;
end;
$$;
revoke all on function private.transactions_guard_status() from public, anon, authenticated;

-- Same trigger name (other code disables/enables triggers by name); BEFORE UPDATE order stays alphabetical.
drop trigger if exists transactions_guard_status on public.transactions;
create trigger transactions_guard_status
before update on public.transactions
for each row execute function private.transactions_guard_status();

-- 3. create_installment_purchase: current installment posted, later ones scheduled -----------------------------------------

create or replace function public.create_installment_purchase(
  p_account uuid,
  p_description text,
  p_category uuid,
  p_total numeric,
  p_count int,
  p_current_number int default 1,
  p_purchase_on date default null,
  p_first_closing date default null,
  p_request_key text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_today date := (now() at time zone 'America/Argentina/Buenos_Aires')::date;
  v_card record;
  v_cat record;
  v_plan uuid;
  v_purchase date;
  v_default_first date;
  v_first date;
  v_total_cents bigint;
  v_base bigint;
  v_extra bigint;
  v_cents bigint;
  v_closing date;
  k int;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;
  if p_description is null or char_length(btrim(p_description)) not between 1 and 80 then
    raise exception 'invalid_description' using errcode = '22023';
  end if;
  if p_total is null or p_total <= 0 or p_total >= 1000000000000 or round(p_total, 2) <> p_total then
    raise exception 'invalid_amount' using errcode = '22023';
  end if;
  if p_count is null or p_count not between 2 and 60 then
    raise exception 'invalid_installments' using errcode = '22023';
  end if;
  if p_current_number is null or p_current_number not between 1 and p_count then
    raise exception 'invalid_installment_number' using errcode = '22023';
  end if;

  select a.id, a.kind, a.closing_day, a.due_day, a.archived_at into v_card
  from public.accounts a where a.id = p_account and a.owner_id = v_uid;
  if not found then
    raise exception 'account_not_found' using errcode = '23503';
  end if;
  if v_card.archived_at is not null then
    raise exception 'account_archived' using errcode = '23514';
  end if;
  if v_card.kind <> 'credit_card' then
    raise exception 'not_a_credit_card' using errcode = '23514';
  end if;
  if v_card.closing_day is null or v_card.due_day is null then
    raise exception 'card_not_configured' using errcode = '23514';
  end if;

  select c.kind, c.archived_at into v_cat
  from public.categories c where c.id = p_category and c.owner_id = v_uid;
  if not found then
    raise exception 'category_not_found' using errcode = '23503';
  end if;
  if v_cat.archived_at is not null then
    raise exception 'category_archived' using errcode = '23514';
  end if;
  if v_cat.kind <> 'expense' then
    raise exception 'category_kind_mismatch' using errcode = '23514';
  end if;

  v_purchase := coalesce(p_purchase_on, v_today);
  if v_purchase > v_today or v_purchase < v_today - 1830 then
    raise exception 'invalid_date' using errcode = '22023';
  end if;
  v_default_first := public.card_statement_closing_for(v_purchase, v_card.closing_day);
  v_first := coalesce(p_first_closing, v_default_first);
  if v_first <> public.card_day_in_month(v_first, v_card.closing_day)
     or v_first < public.card_closing_after(v_default_first, v_card.closing_day, -1)
     or v_first > public.card_closing_after(v_default_first, v_card.closing_day, 2) then
    raise exception 'invalid_statement' using errcode = '22023';
  end if;

  insert into public.installment_plans
    (owner_id, account_id, category_id, description, total_amount, installments_count, first_number,
     purchase_on, first_statement_closing_on, request_key)
  values
    (v_uid, p_account, p_category, btrim(p_description), p_total, p_count, p_current_number,
     v_purchase, v_first, nullif(btrim(p_request_key), ''))
  on conflict (owner_id, request_key) where request_key is not null do nothing
  returning id into v_plan;

  if v_plan is null then
    select ip.id into v_plan from public.installment_plans ip
    where ip.owner_id = v_uid and ip.request_key = nullif(btrim(p_request_key), '');
    return v_plan; -- already created by an earlier identical request
  end if;

  v_total_cents := round(p_total * 100)::bigint;
  v_base := v_total_cents / p_count;
  v_extra := v_total_cents - v_base * p_count;

  for k in p_current_number..p_count loop
    v_closing := public.card_closing_after(v_first, v_card.closing_day, k - p_current_number);
    v_cents := v_base + case when k <= v_extra then 1 else 0 end;
    -- Only the current installment is applied now; the later ones wait for the person's confirmation.
    insert into public.transactions
      (owner_id, account_id, category_id, kind, amount, occurred_on, note, statement_closing_on,
       installment_plan_id, installment_number, installments_total, status)
    values
      (v_uid, p_account, p_category, 'expense', v_cents / 100.0, v_closing, btrim(p_description), v_closing,
       v_plan, k, p_count, case when k = p_current_number then 'posted' else 'scheduled' end);
  end loop;

  return v_plan;
end;
$$;

-- 4. void / rename also reach scheduled rows ------------------------------------------------------------------------------

create or replace function public.void_installment_plan(p_plan uuid)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_count int;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;
  update public.installment_plans
  set status = 'voided', voided_at = now()
  where id = p_plan and owner_id = v_uid and status = 'posted';
  if not found then
    raise exception 'plan_not_found' using errcode = '23503';
  end if;
  update public.transactions
  set status = 'voided'
  where installment_plan_id = p_plan and owner_id = v_uid and status in ('posted', 'scheduled');
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

create or replace function public.rename_installment_plan(p_plan_id uuid, p_description text)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_status text;
  v_name text;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;
  if p_description is null or char_length(btrim(p_description)) not between 1 and 80 then
    raise exception 'invalid_description' using errcode = '22023';
  end if;
  v_name := btrim(p_description);

  -- Lock the plan so a rename cannot interleave with a void of the same plan.
  select ip.status into v_status
  from public.installment_plans ip
  where ip.id = p_plan_id and ip.owner_id = v_uid
  for update;
  if not found then
    raise exception 'plan_not_found' using errcode = '23503';
  end if;
  if v_status = 'voided' then
    raise exception 'plan_voided' using errcode = '23514';
  end if;

  update public.installment_plans set description = v_name where id = p_plan_id;
  update public.transactions
  set note = v_name
  where installment_plan_id = p_plan_id and owner_id = v_uid and status in ('posted', 'scheduled');

  return v_name;
end;
$$;

-- 5. confirm_installment -----------------------------------------------------------------------------------------------------
-- Turns one scheduled installment into a posted expense. Optional p_amount corrects the amount (the registered one is kept
-- in planned_amount). Already posted: returned unchanged. Not yet due (closing date in the future): installment_not_due.

create or replace function public.confirm_installment(p_transaction_id uuid, p_amount numeric default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_today date := (now() at time zone 'America/Argentina/Buenos_Aires')::date;
  t record;
  v_plan_status text;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;
  if p_amount is not null and (p_amount <= 0 or p_amount >= 1000000000000 or round(p_amount, 2) <> p_amount) then
    raise exception 'invalid_amount' using errcode = '22023';
  end if;

  select x.id, x.amount, x.status, x.planned_amount, x.statement_closing_on, x.installment_plan_id into t
  from public.transactions x
  where x.id = p_transaction_id and x.owner_id = v_uid and x.installment_plan_id is not null
  for update;
  if not found then
    raise exception 'installment_not_found' using errcode = '23503';
  end if;

  if t.status = 'posted' then
    return jsonb_build_object('id', t.id, 'amount', t.amount, 'status', t.status, 'planned_amount', t.planned_amount);
  end if;

  select ip.status into v_plan_status from public.installment_plans ip where ip.id = t.installment_plan_id;
  if t.status = 'voided' or v_plan_status = 'voided' then
    raise exception 'plan_voided' using errcode = '23514';
  end if;
  if t.statement_closing_on > v_today then
    raise exception 'installment_not_due' using errcode = '23514';
  end if;

  -- The installment is applied the day it is confirmed: occurred_on moves to today so the expense counts in the
  -- current month (a closed month is never edited retroactively). statement_closing_on stays as is, so the card
  -- statement, debt_total and account_balances do not change.
  update public.transactions
  set status = 'posted',
      occurred_on = v_today,
      planned_amount = case when p_amount is not null and p_amount <> t.amount
                            then coalesce(t.planned_amount, t.amount) else t.planned_amount end,
      amount = coalesce(p_amount, t.amount)
  where id = t.id
  returning id, amount, status, planned_amount into t;

  return jsonb_build_object('id', t.id, 'amount', t.amount, 'status', t.status, 'planned_amount', t.planned_amount);
end;
$$;

revoke all on function public.confirm_installment(uuid, numeric) from public, anon, authenticated;
grant execute on function public.confirm_installment(uuid, numeric) to authenticated;

-- 6. confirm_due_installments ----------------------------------------------------------------------------------------------------
-- Confirms, with their registered amounts, every due scheduled installment of the caller (optionally of one plan).
-- Voided plans are skipped. Returns how many rows were confirmed; running it again confirms nothing.

create or replace function public.confirm_due_installments(p_plan_id uuid default null)
returns int
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_today date := (now() at time zone 'America/Argentina/Buenos_Aires')::date;
  v_count int;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;
  if p_plan_id is not null and not exists (
    select 1 from public.installment_plans ip where ip.id = p_plan_id and ip.owner_id = v_uid
  ) then
    raise exception 'plan_not_found' using errcode = '23503';
  end if;

  update public.transactions t
  set status = 'posted', occurred_on = v_today -- applied the day it is confirmed; statement_closing_on is kept
  where t.owner_id = v_uid
    and t.status = 'scheduled'
    and t.installment_plan_id is not null
    and t.statement_closing_on <= v_today
    and (p_plan_id is null or t.installment_plan_id = p_plan_id)
    and exists (select 1 from public.installment_plans ip where ip.id = t.installment_plan_id and ip.status = 'posted');
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function public.confirm_due_installments(uuid) from public, anon, authenticated;
grant execute on function public.confirm_due_installments(uuid) to authenticated;

-- 7. View: scheduled commitments per credit card ---------------------------------------------------------------------------------
-- security_invoker: accounts and transactions RLS apply, so a person only sees their own cards. Every card gets a row (zeros
-- when nothing is scheduled).

create or replace view public.card_scheduled_commitments
with (security_invoker = true) as
select
  a.id as account_id,
  coalesce(sum(t.amount), 0)::numeric(14,2) as scheduled_total,
  count(t.id)::int as scheduled_count,
  coalesce(sum(t.amount) filter (where t.statement_closing_on <= (now() at time zone 'America/Argentina/Buenos_Aires')::date), 0)::numeric(14,2) as due_total,
  (count(t.id) filter (where t.statement_closing_on <= (now() at time zone 'America/Argentina/Buenos_Aires')::date))::int as due_count
from public.accounts a
left join public.transactions t
  on t.account_id = a.id and t.status = 'scheduled' and t.installment_plan_id is not null
where a.kind = 'credit_card'
group by a.id;

revoke all on public.card_scheduled_commitments from public, anon, authenticated;
grant select on public.card_scheduled_commitments to authenticated;

-- 8. get_card_overview ---------------------------------------------------------------------------------------------------------------
-- Same output as 20261033000000 plus, additively:
--   scheduled_total      = installments still waiting for confirmation (not part of any statement bucket nor of debt_total)
--   scheduled_due_total / scheduled_due_count = the part whose statement closing date is <= p_today (ready to confirm)
--   scheduled_by_statement = [{ closing_on, amount, count, due }] by closing date, ascending
-- debt_total stays the CONFIRMED debt. available = credit_limit - debt_total - scheduled_total: the credit limit is
-- consumed by the whole purchase, not only by the installments already confirmed (null without a limit, negative when over).

create or replace function public.get_card_overview(p_account uuid, p_today date default null)
returns json
language sql
stable
security invoker
set search_path = ''
as $$
  with
  today as (
    select coalesce(p_today, (now() at time zone 'America/Argentina/Buenos_Aires')::date) as d
  ),
  card as (
    select a.id, a.name, a.credit_limit, a.closing_day, a.due_day, a.opening_balance
    from public.accounts a
    where a.id = p_account and a.kind = 'credit_card' and a.owner_id = (select auth.uid())
  ),
  charges as (
    select date '1900-01-01' as closing_on, (-c.opening_balance) as amount, false as is_statement
    from card c where c.opening_balance < 0
    union all
    select coalesce(t.statement_closing_on, t.occurred_on), t.amount, t.statement_closing_on is not null
    from public.transactions t join card c on c.id = t.account_id
    where t.status = 'posted' and t.kind in ('expense', 'shared_payment', 'settlement_out', 'adjustment_out')
    union all
    select tr.occurred_on, tr.amount, false
    from public.transfers tr join card c on c.id = tr.from_account_id
    where tr.status = 'posted'
  ),
  credits as (
    select coalesce(sum(x.amount), 0) as total
    from (
      select t.amount
      from public.transactions t join card c on c.id = t.account_id
      where t.status = 'posted' and t.kind in ('income', 'settlement_in', 'adjustment_in')
      union all
      select tr.amount
      from public.transfers tr join card c on c.id = tr.to_account_id
      where tr.status = 'posted'
    ) x
  ),
  buckets as (
    select closing_on, sum(amount) as charged, bool_or(is_statement) as is_statement
    from charges group by closing_on
  ),
  cumulative as (
    select b.*, sum(b.charged) over (order by b.closing_on) as cum from buckets b
  ),
  applied as (
    select cu.closing_on, cu.charged, cu.is_statement,
           greatest(0, least(cu.charged, (select total from credits) - (cu.cum - cu.charged))) as paid
    from cumulative cu
  ),
  cfg as (
    select c.*,
           case when c.closing_day is not null
                then public.card_statement_closing_for((select d from today), c.closing_day) end as open_closing
    from card c
  ),
  phased as (
    select ap.closing_on, ap.charged, ap.paid, ap.charged - ap.paid as remaining, ap.is_statement,
           case
             when ap.closing_on < (select d from today) then 'closed'
             when (select open_closing from cfg) is not null and ap.closing_on > (select open_closing from cfg) then 'future'
             else 'open'
           end as phase
    from applied ap
  ),
  totals as (
    select coalesce(sum(remaining) filter (where phase = 'closed'), 0) as billed,
           coalesce(sum(remaining) filter (where phase = 'open'), 0) as open,
           coalesce(sum(remaining) filter (where phase = 'future'), 0) as future,
           coalesce(sum(charged), 0) as charged
    from phased
  ),
  sched as (
    select t.statement_closing_on as closing_on, sum(t.amount) as amount, count(*)::int as n
    from public.transactions t join card c on c.id = t.account_id
    where t.status = 'scheduled' and t.installment_plan_id is not null
    group by t.statement_closing_on
  ),
  sched_totals as (
    select coalesce(sum(amount), 0) as total,
           coalesce(sum(amount) filter (where closing_on <= (select d from today)), 0) as due_total,
           coalesce(sum(n) filter (where closing_on <= (select d from today)), 0)::int as due_count
    from sched
  )
  select json_build_object(
    'account_id', cfg.id,
    'configured', cfg.closing_day is not null and cfg.due_day is not null,
    'credit_limit', cfg.credit_limit,
    'closing_day', cfg.closing_day,
    'due_day', cfg.due_day,
    'billed', (select billed from totals),
    'open', (select open from totals),
    'future', (select future from totals),
    'debt_total', (select billed + open + future from totals),
    'in_favor', greatest(0, (select total from credits) - (select charged from totals)),
    'available', case when cfg.credit_limit is null then null
                      else cfg.credit_limit - (select billed + open + future from totals) - (select total from sched_totals) end,
    'next_closing_on', cfg.open_closing,
    'next_due_on', case when cfg.open_closing is not null and cfg.due_day is not null
                        then public.card_due_for(cfg.open_closing, cfg.due_day) end,
    'statements', coalesce((
      select json_agg(json_build_object(
        'closing_on', case when ph.closing_on = date '1900-01-01' then null else ph.closing_on end,
        'due_on', case when ph.is_statement and cfg.due_day is not null
                       then public.card_due_for(ph.closing_on, cfg.due_day) end,
        'charged', ph.charged, 'paid', ph.paid, 'remaining', ph.remaining,
        'phase', ph.phase,
        'status', case when ph.phase = 'closed' and ph.remaining = 0 then 'paid'
                       when ph.phase = 'closed' then 'billed'
                       else ph.phase end
      ) order by ph.closing_on)
      from phased ph
    ), '[]'::json),
    'scheduled_total', (select total from sched_totals),
    'scheduled_due_total', (select due_total from sched_totals),
    'scheduled_due_count', (select due_count from sched_totals),
    'scheduled_by_statement', coalesce((
      select json_agg(json_build_object(
        'closing_on', s.closing_on, 'amount', s.amount, 'count', s.n,
        'due', s.closing_on <= (select d from today)
      ) order by s.closing_on)
      from sched s
    ), '[]'::json)
  )
  from cfg;
$$;

commit;
