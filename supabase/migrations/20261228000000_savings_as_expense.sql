-- Money saved from an account is an EXPENSE (owner decision).
--
-- Until now a savings deposit "from an account" (Mis ahorros or a goal) only RESERVED that money: the account balance did not change,
-- the month totals did not change and the free money was balance - reserved. Now real money moves:
--
--   * Two new transaction kinds, written ONLY by the savings functions below (clients can neither insert nor edit them):
--       savings_out  a deposit funded from an account: lowers that account's balance and counts as an egreso of its month
--                    (get_month_summary / get_period_summary: totals.expense, daily.expense and a virtual category bucket
--                    'savings:out' "Ahorro"), never in budgets, ant expenses or personal_movements.
--       savings_in   a withdrawal from savings back to an account: raises that account's balance and is NOT income.
--   * ahorro_entries.transaction_id / savings_movements.transaction_id (unique, nullable) link a "transfer mode" row to its movement.
--     A row with an account and transaction_id NULL is a LEGACY reservation and keeps working exactly as before. No backfill.
--   * Reservations count ONLY legacy rows (ahorro_account_reserved, new savings_goal_legacy_reserved, savings_account_reserved), so
--     money is never both "left the account" and "reserved in it". savings_goal_reserved stays the goal balance shown in the UI.
--   * A withdrawal back to an account releases the legacy reservation first (a row without movement) and credits only the remainder
--     (a second row, split_of = first row, with a savings_in movement). Voiding either row voids the whole pair.
--   * ARS deposits must come from an account (account_required); money that was already saved is recorded as 'opening'.
--     USD and withdrawals without an account are unchanged (no movement).
--   * Voiding a transfer-mode row voids its movement in the same transaction (AFTER UPDATE OF status triggers), so every existing
--     void path (void_ahorro_entry, void_goal_movement, sync_savings_funded, void_trip_side_expense) stays atomic.
--   * private.transactions_guard_savings: inserting or updating a savings_out / savings_in row raises savings_movement_locked unless
--     the private helpers set moni.savings_sync for that one statement.
--   * The part of a withdrawal credited to an account (Mis ahorros, fund_shared_payment_from_savings) is capped by the pesos savings
--     NOT reserved in any account (private.ahorro_unreserved: ahorro_balance - every account's legacy reservation); a legacy
--     reservation in another account cannot be credited here. A goal credits at most goal balance - its legacy reservation.
--   * Cancelling a goal withdrawal checks the free money of each account involved: the legacy part on the goal's account, the
--     savings_in part on the account it was credited to (it may differ after update_savings_goal changed the account).
--   * create_savings_goal: the initial amount is a savings_out on the goal's account (no new legacy reservation is ever written).
--
-- ACCEPTED CONSEQUENCE (owner decision): money is counted as an egreso when it is SAVED (savings_out). Spending savings later
-- (add_trip_expense with funding 'savings', fund_shared_payment_from_savings) still records that spend as an expense/share, so the
-- same money can appear as egreso twice (once when saved, once when spent). Not compensated on purpose.
--
-- Client-visible contract changes:
--   * create_ahorro_entry: an ARS 'deposit' without account raises account_required (22023). A withdrawal to an account whose
--     credited part exceeds the unreserved savings raises not_enough_saved_in_account (23514, detail = the most it can take).
--     The returned id of a split withdrawal is the FIRST row (the legacy release); a request_key replay returns that same row.
--   * fund_shared_payment_from_savings: raises not_enough_saved_in_account (23514) when the legacy reservation of the payment's
--     account plus the unreserved savings do not cover it (before: only the reservation of that account counted).
--   * withdraw_goal_reserve / set_savings_goal_status(..., p_release = true) when they must credit money back to an archived goal account
--     raise account_archived (23514, detail 'goal_account_archived', hint «Cambiá la cuenta de la meta antes de retirar o
--     archivarla.»). Legacy-only releases and update_savings_goal (changing the account) keep working with an archived account.
--   * void_ahorro_entry / void_goal_movement: not_enough_free_money (23514) also for cancelling a transfer-mode withdrawal; voiding
--     either half of a split withdrawal voids both.
--   * void_ahorro_entry: voiding an ARS opening, a transfer-mode deposit or an old deposit without account raises would_go_negative
--     (23514) when it would take the unreserved savings below zero (that money may already have been credited to an account).
--   * void_goal_movement: goal_account_changed (40001, retryable) if the goal's account changed concurrently while locking.
--   * Writing or editing a savings_out / savings_in row outside these functions raises savings_movement_locked (23514).
--   * get_month_summary / get_period_summary: new keys savings_out and savings_in; expense (and therefore balance) INCLUDE savings_out;
--     by_category may contain category_id 'savings:out'; daily.expense includes savings_out; income never includes savings_in.
--     get_ant_expenses / get_budget_status / personal_movements do NOT include savings_out, so their totals no longer reconcile
--     with the dashboard expense (the difference is exactly savings_out).
--
-- personal_movements, budgets, suggest_budgets and ant expenses are NOT changed. Additive and idempotent, one transaction.
-- Apply AFTER 20261227000000_budget_and_installment_push.sql, with a backup first.
--
-- Rollback (only valid while no savings_out / savings_in movement exists; otherwise void them first and accept that the
-- balances return to the reservation model):
--   drop trigger if exists transactions_guard_savings on public.transactions;
--   drop trigger if exists ahorro_entries_void_sync on public.ahorro_entries;
--   drop trigger if exists savings_movements_void_sync on public.savings_movements;
--   drop function private.transactions_guard_savings(), private.ahorro_entries_void_sync(), private.savings_movements_void_sync(),
--     private.goal_withdraw(uuid, uuid, uuid, numeric, date, text, uuid, text), private.post_savings_tx(uuid, uuid, text, numeric, date, text),
--     private.void_savings_tx(uuid), private.ahorro_unreserved(uuid), public.savings_goal_legacy_reserved(uuid);
--   alter table public.ahorro_entries drop column split_of, drop column transaction_id;
--   alter table public.savings_movements drop column split_of, drop column transaction_id;
--   restore transactions_kind_check and account_balances from 20261034000000; savings_account_reserved, ahorro_account_reserved,
--   create_ahorro_entry and void_ahorro_entry from 20261203000000; add_goal_deposit, withdraw_goal_reserve, void_goal_movement,
--   set_savings_goal_status, update_savings_goal and create_savings_goal from 20261103000000; fund_shared_payment_from_savings and get_month_summary
--   from 20261214000000; get_period_summary from 20261028000000.

begin;

-- Kinds -------------------------------------------------------------------------------------------------------------------------------
alter table public.transactions drop constraint if exists transactions_kind_check;
alter table public.transactions add constraint transactions_kind_check
  check (kind in ('expense', 'income', 'shared_payment', 'settlement_out', 'settlement_in',
                  'adjustment_in', 'adjustment_out', 'opening_in', 'savings_out', 'savings_in'));
-- transactions_link_kind_check needs no change (savings rows have no shared/settlement/report link) and the client policies
-- transactions_insert_own / transactions_update_own still accept only expense, income and adjustments.

-- Balance: savings_in raises it (savings_out lowers it like any other outgoing kind).
create or replace view public.account_balances
with (security_invoker = true)
as
select
  a.id as account_id,
  a.owner_id,
  a.currency,
  a.archived_at,
  a.opening_balance
    + coalesce((
        select sum(case when t.kind in ('income', 'settlement_in', 'adjustment_in', 'opening_in', 'savings_in') then t.amount else -t.amount end)
        from public.transactions t
        where t.account_id = a.id and t.status = 'posted'
      ), 0)
    + coalesce((select sum(tr.amount) from public.transfers tr
                where tr.to_account_id = a.id and tr.status = 'posted'), 0)
    - coalesce((select sum(tr.amount) from public.transfers tr
                where tr.from_account_id = a.id and tr.status = 'posted'), 0)
    as balance
from public.accounts a;

-- Links ------------------------------------------------------------------------------------------------------------------------------
alter table public.ahorro_entries
  add column if not exists transaction_id uuid unique references public.transactions (id) on delete no action,
  add column if not exists split_of uuid references public.ahorro_entries (id) on delete no action;
alter table public.ahorro_entries drop constraint if exists ahorro_entries_transaction_check;
alter table public.ahorro_entries add constraint ahorro_entries_transaction_check
  check (transaction_id is null or (account_id is not null and kind in ('deposit', 'withdrawal')));
alter table public.ahorro_entries drop constraint if exists ahorro_entries_split_check;
alter table public.ahorro_entries add constraint ahorro_entries_split_check
  check (split_of is null or (transaction_id is not null and kind = 'withdrawal'));
create index if not exists ahorro_entries_split_idx on public.ahorro_entries (split_of) where split_of is not null;

alter table public.savings_movements
  add column if not exists transaction_id uuid unique references public.transactions (id) on delete no action,
  add column if not exists split_of uuid references public.savings_movements (id) on delete no action;
alter table public.savings_movements drop constraint if exists savings_movements_split_check;
alter table public.savings_movements add constraint savings_movements_split_check
  check (split_of is null or (transaction_id is not null and kind = 'withdrawal'));
create index if not exists savings_movements_split_idx on public.savings_movements (split_of) where split_of is not null;

-- Guard: only the savings helpers write savings movements --------------------------------------------------------------------------
create or replace function private.transactions_guard_savings()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (new.kind in ('savings_out', 'savings_in') or (tg_op = 'UPDATE' and old.kind in ('savings_out', 'savings_in')))
     and coalesce(current_setting('moni.savings_sync', true), '') <> 'on' then
    raise exception 'savings_movement_locked' using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke execute on function private.transactions_guard_savings() from public, anon, authenticated;

drop trigger if exists transactions_guard_savings on public.transactions;
create trigger transactions_guard_savings
before insert or update on public.transactions
for each row execute function private.transactions_guard_savings();

create or replace function private.post_savings_tx(p_owner uuid, p_account uuid, p_kind text, p_amount numeric, p_on date, p_note text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_prev text := current_setting('moni.savings_sync', true);
  v_id uuid;
begin
  if p_kind is null or p_kind not in ('savings_out', 'savings_in') then
    raise exception 'invalid_kind' using errcode = '22023';
  end if;
  perform set_config('moni.savings_sync', 'on', true);
  insert into public.transactions (owner_id, account_id, category_id, kind, amount, occurred_on, note)
  values (p_owner, p_account, null, p_kind, p_amount, p_on, left(nullif(btrim(p_note), ''), 200))
  returning id into v_id;
  perform set_config('moni.savings_sync', coalesce(v_prev, ''), true);
  return v_id;
end;
$$;
revoke execute on function private.post_savings_tx(uuid, uuid, text, numeric, date, text) from public, anon, authenticated;

create or replace function private.void_savings_tx(p_tx uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_prev text := current_setting('moni.savings_sync', true);
begin
  perform set_config('moni.savings_sync', 'on', true);
  update public.transactions set status = 'voided', voided_at = now()
  where id = p_tx and status = 'posted' and kind in ('savings_out', 'savings_in');
  perform set_config('moni.savings_sync', coalesce(v_prev, ''), true);
end;
$$;
revoke execute on function private.void_savings_tx(uuid) from public, anon, authenticated;

-- Voiding a row voids its movement and the other half of a split withdrawal.
create or replace function private.ahorro_entries_void_sync()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.status = 'posted' and new.status = 'voided' then
    if new.transaction_id is not null then
      perform private.void_savings_tx(new.transaction_id);
    end if;
    update public.ahorro_entries set status = 'voided', voided_at = now() where split_of = new.id and status = 'posted';
  end if;
  return null;
end;
$$;
revoke execute on function private.ahorro_entries_void_sync() from public, anon, authenticated;

drop trigger if exists ahorro_entries_void_sync on public.ahorro_entries;
create trigger ahorro_entries_void_sync
after update of status on public.ahorro_entries
for each row execute function private.ahorro_entries_void_sync();

create or replace function private.savings_movements_void_sync()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.status = 'posted' and new.status = 'voided' then
    if new.transaction_id is not null then
      perform private.void_savings_tx(new.transaction_id);
    end if;
    update public.savings_movements set status = 'voided', voided_at = now() where split_of = new.id and status = 'posted';
  end if;
  return null;
end;
$$;
revoke execute on function private.savings_movements_void_sync() from public, anon, authenticated;

drop trigger if exists savings_movements_void_sync on public.savings_movements;
create trigger savings_movements_void_sync
after update of status on public.savings_movements
for each row execute function private.savings_movements_void_sync();

-- Reservations: legacy rows only -----------------------------------------------------------------------------------------------------
create or replace function public.ahorro_account_reserved(p_account uuid)
returns numeric
language sql
stable
set search_path = ''
as $$
  select coalesce(sum(case e.kind when 'withdrawal' then -e.amount else e.amount end), 0)
  from public.ahorro_entries e
  where e.account_id = p_account and e.status = 'posted' and e.transaction_id is null
$$;

-- What a goal still keeps reserved in its account (legacy deposits minus legacy withdrawals). The goal balance stays
-- savings_goal_reserved.
create or replace function public.savings_goal_legacy_reserved(p_goal uuid)
returns numeric
language sql
stable
set search_path = ''
as $$
  select coalesce(sum(case m.kind when 'deposit' then m.amount else -m.amount end), 0)
  from public.savings_movements m
  where m.goal_id = p_goal and m.status = 'posted' and m.transaction_id is null
$$;
revoke execute on function public.savings_goal_legacy_reserved(uuid) from public, anon;
grant execute on function public.savings_goal_legacy_reserved(uuid) to authenticated;

create or replace function public.savings_account_reserved(p_account uuid)
returns numeric
language sql
stable
set search_path = ''
as $$
  select coalesce(sum(public.savings_goal_legacy_reserved(g.id)), 0) + public.ahorro_account_reserved(p_account)
  from public.savings_goals g
  where g.account_id = p_account and g.status in ('active', 'paused', 'completed')
$$;

-- Pesos savings NOT sitting as a legacy reservation in any account: ahorro_balance(owner, 'ARS') minus every account's
-- ahorro_account_reserved. Only this money can be credited to an account as savings_in.
create or replace function private.ahorro_unreserved(p_owner uuid)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select public.ahorro_balance(p_owner, 'ARS')
         - coalesce((select sum(case e.kind when 'withdrawal' then -e.amount else e.amount end)
                     from public.ahorro_entries e
                     where e.owner_id = p_owner and e.currency = 'ARS' and e.status = 'posted'
                       and e.account_id is not null and e.transaction_id is null), 0)
$$;
revoke execute on function private.ahorro_unreserved(uuid) from public, anon, authenticated;

-- Mis ahorros ------------------------------------------------------------------------------------------------------------------------
create or replace function public.create_ahorro_entry(
  p_currency text,
  p_kind text,
  p_amount numeric,
  p_on date default null,
  p_note text default null,
  p_account uuid default null,
  p_request_key uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner uuid := (select auth.uid());
  v_today date := public.subscription_today();
  v_free numeric;
  v_amount numeric;
  v_on date;
  v_note text;
  v_legacy numeric;
  v_rest numeric;
  v_tx uuid;
  v_id uuid;
  v_second uuid;
begin
  if v_owner is null then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if p_request_key is not null then
    select id into v_id from public.ahorro_entries where owner_id = v_owner and request_key = p_request_key;
    if found then
      return v_id;
    end if;
  end if;
  if p_currency is null or p_currency not in ('ARS', 'USD') then
    raise exception 'invalid_currency' using errcode = '22023';
  end if;
  if p_kind is null or p_kind not in ('opening', 'deposit', 'withdrawal') then
    raise exception 'invalid_kind' using errcode = '22023';
  end if;
  if p_amount is null or p_amount <= 0 or p_amount >= 1000000000000 then
    raise exception 'invalid_amount' using errcode = '22023';
  end if;
  if p_on is not null and (p_on > v_today or p_on < v_today - 3650) then
    raise exception 'invalid_date' using errcode = '22023';
  end if;
  if p_account is not null and (p_currency <> 'ARS' or p_kind = 'opening') then
    raise exception 'invalid_account' using errcode = '22023';
  end if;
  -- Pesos saved now come out of an account (an expense); what was already saved is an 'opening'.
  if p_currency = 'ARS' and p_kind = 'deposit' and p_account is null then
    raise exception 'account_required' using errcode = '22023';
  end if;

  v_amount := round(p_amount, 2);
  v_on := coalesce(p_on, v_today);
  v_note := nullif(btrim(p_note), '');

  -- One writer at a time per person and currency: two simultaneous withdrawals cannot both take the same money.
  perform pg_advisory_xact_lock(hashtext('ahorro:' || v_owner::text || ':' || p_currency));

  if p_account is not null then
    perform public.check_savings_account(v_owner, p_account);
    v_free := public.lock_savings_account_free(p_account);
    if p_kind = 'deposit' and v_amount > v_free then
      raise exception 'not_enough_free_money' using errcode = '23514', detail = v_free::text;
    end if;
  end if;

  if p_kind = 'withdrawal' and v_amount > public.ahorro_balance(v_owner, p_currency) then
    raise exception 'not_enough_savings' using errcode = '23514', detail = public.ahorro_balance(v_owner, p_currency)::text;
  end if;

  if p_kind = 'deposit' and p_account is not null then
    v_tx := private.post_savings_tx(v_owner, p_account, 'savings_out', v_amount, v_on, coalesce(v_note, 'Ahorro'));
    insert into public.ahorro_entries (owner_id, currency, kind, amount, occurred_on, note, account_id, request_key, transaction_id)
    values (v_owner, 'ARS', 'deposit', v_amount, v_on, v_note, p_account, p_request_key, v_tx)
    returning id into v_id;
    return v_id;
  end if;

  if p_kind = 'withdrawal' and p_account is not null then
    -- The legacy reservation in that account is released first (the money never left it); only the rest comes back as a movement.
    v_legacy := least(v_amount, greatest(public.ahorro_account_reserved(p_account), 0));
    v_rest := v_amount - v_legacy;
    -- The rest can only come from savings that are not reserved in ANY account (a legacy reservation in another account stays
    -- there: crediting it here would create money and leave that reservation impossible to release).
    if v_rest > 0 and v_rest > private.ahorro_unreserved(v_owner) then
      raise exception 'not_enough_saved_in_account' using errcode = '23514',
        detail = (v_legacy + greatest(private.ahorro_unreserved(v_owner), 0))::text;
    end if;
    if v_legacy > 0 then
      insert into public.ahorro_entries (owner_id, currency, kind, amount, occurred_on, note, account_id, request_key)
      values (v_owner, 'ARS', 'withdrawal', v_legacy, v_on, v_note, p_account, p_request_key)
      returning id into v_id;
    end if;
    if v_rest > 0 then
      v_tx := private.post_savings_tx(v_owner, p_account, 'savings_in', v_rest, v_on, coalesce(v_note, 'Retiro de ahorro'));
      insert into public.ahorro_entries (owner_id, currency, kind, amount, occurred_on, note, account_id, request_key, transaction_id, split_of)
      values (v_owner, 'ARS', 'withdrawal', v_rest, v_on, v_note, p_account,
              case when v_id is null then p_request_key end, v_tx, v_id)
      returning id into v_second;
    end if;
    return coalesce(v_id, v_second);
  end if;

  insert into public.ahorro_entries (owner_id, currency, kind, amount, occurred_on, note, account_id, request_key)
  values (v_owner, p_currency, p_kind, v_amount, v_on, v_note, p_account, p_request_key)
  returning id into v_id;
  return v_id;
end;
$$;

create or replace function public.void_ahorro_entry(p_entry uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner uuid := (select auth.uid());
  e public.ahorro_entries%rowtype;
  v_total numeric;
begin
  if v_owner is null then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  select * into e from public.ahorro_entries where id = p_entry and owner_id = v_owner;
  if not found then
    raise exception 'entry_not_found' using errcode = '23503';
  end if;
  if e.status <> 'posted' then
    raise exception 'entry_voided' using errcode = '23514';
  end if;
  perform pg_advisory_xact_lock(hashtext('ahorro:' || v_owner::text || ':' || e.currency));
  -- Both halves of a split withdrawal are one operation: work on the first one (the trigger voids the other).
  select * into e from public.ahorro_entries where id = coalesce(e.split_of, e.id) for update;
  if e.status <> 'posted' then
    raise exception 'entry_voided' using errcode = '23514';
  end if;
  select coalesce(sum(x.amount), 0) into v_total
  from public.ahorro_entries x
  where (x.id = e.id or x.split_of = e.id) and x.status = 'posted';

  if e.kind in ('opening', 'deposit') then
    if public.ahorro_balance(v_owner, e.currency) - e.amount < 0 then
      raise exception 'would_go_negative' using errcode = '23514';
    end if;
    -- Pesos that are not a legacy reservation (an opening, a transfer-mode deposit, an old deposit without account) belong to the
    -- unreserved pool, which may already have been credited to an account: voiding them cannot take that pool below zero
    -- (otherwise the deposit's account gets its money back while the credited account keeps it).
    if e.currency = 'ARS' and (e.transaction_id is not null or e.account_id is null)
       and private.ahorro_unreserved(v_owner) - e.amount < 0 then
      raise exception 'would_go_negative' using errcode = '23514';
    end if;
    if e.account_id is not null then
      perform 1 from public.accounts where id = e.account_id for update;
      -- A legacy reservation cannot go below zero; a transfer-mode deposit returns its money to the account.
      if e.transaction_id is null and public.ahorro_account_reserved(e.account_id) - e.amount < 0 then
        raise exception 'would_go_negative' using errcode = '23514';
      end if;
    end if;
  elsif e.account_id is not null then
    -- Cancelling a withdrawal back to an account takes that money out of it again (reserved or moved): it has to be free.
    if v_total > public.lock_savings_account_free(e.account_id) then
      raise exception 'not_enough_free_money' using errcode = '23514';
    end if;
  end if;

  update public.ahorro_entries set status = 'voided', voided_at = now() where id = e.id;
end;
$$;

-- Goals -------------------------------------------------------------------------------------------------------------------------------
-- A withdrawal from a goal: the legacy reservation first, the rest back to the goal's account as savings_in. The caller has locked
-- the account and the goal and checked the amount against the goal balance. Returns the first row.
create or replace function private.goal_withdraw(
  p_owner uuid, p_goal uuid, p_account uuid, p_amount numeric, p_on date, p_note text, p_request_key uuid, p_tx_note text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_legacy numeric := least(p_amount, greatest(public.savings_goal_legacy_reserved(p_goal), 0));
  v_rest numeric := p_amount - least(p_amount, greatest(public.savings_goal_legacy_reserved(p_goal), 0));
  v_id uuid;
  v_second uuid;
  v_tx uuid;
begin
  -- v_rest <= goal balance - legacy reservation (the caller checked p_amount <= goal balance): it never credits more than the goal
  -- really moved out of accounts.
  if v_rest > 0 then
    -- Money that comes back needs a usable account: an archived one is refused explicitly (the client asks to change the goal's
    -- account first) instead of failing deep inside validate_transaction.
    if exists (select 1 from public.accounts a where a.id = p_account and a.owner_id = p_owner and a.archived_at is not null) then
      raise exception 'account_archived' using errcode = '23514', detail = 'goal_account_archived',
        hint = 'Cambiá la cuenta de la meta antes de retirar o archivarla.';
    end if;
    perform public.check_savings_account(p_owner, p_account);
  end if;
  if v_legacy > 0 then
    insert into public.savings_movements (owner_id, goal_id, kind, amount, occurred_on, note, request_key)
    values (p_owner, p_goal, 'withdrawal', v_legacy, p_on, p_note, p_request_key)
    returning id into v_id;
  end if;
  if v_rest > 0 then
    v_tx := private.post_savings_tx(p_owner, p_account, 'savings_in', v_rest, p_on, coalesce(p_note, p_tx_note));
    insert into public.savings_movements (owner_id, goal_id, kind, amount, occurred_on, note, request_key, transaction_id, split_of)
    values (p_owner, p_goal, 'withdrawal', v_rest, p_on, p_note, case when v_id is null then p_request_key end, v_tx, v_id)
    returning id into v_second;
  end if;
  return coalesce(v_id, v_second);
end;
$$;
revoke execute on function private.goal_withdraw(uuid, uuid, uuid, numeric, date, text, uuid, text) from public, anon, authenticated;

create or replace function public.add_goal_deposit(
  p_goal uuid,
  p_amount numeric,
  p_on date default null,
  p_note text default null,
  p_request_key uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner uuid := (select auth.uid());
  g public.savings_goals%rowtype;
  v_today date := public.subscription_today();
  v_free numeric;
  v_id uuid;
  v_tx uuid;
begin
  if v_owner is null then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if p_request_key is not null then
    select id into v_id from public.savings_movements where owner_id = v_owner and request_key = p_request_key;
    if found then
      return v_id;
    end if;
  end if;
  select * into g from public.savings_goals where id = p_goal and owner_id = v_owner;
  if not found then
    raise exception 'goal_not_found' using errcode = '23503';
  end if;
  if p_amount is null or p_amount <= 0 or p_amount >= 1000000000000 then
    raise exception 'invalid_amount' using errcode = '22023';
  end if;
  if p_on is not null and (p_on > v_today or p_on < v_today - 400) then
    raise exception 'invalid_date' using errcode = '22023';
  end if;

  -- Account first (it serializes every reservation on it), then the goal.
  v_free := public.lock_savings_account_free(g.account_id);
  select * into g from public.savings_goals where id = p_goal for update;
  if g.status <> 'active' then
    raise exception 'goal_not_active' using errcode = '23514';
  end if;
  perform public.check_savings_account(v_owner, g.account_id);
  if round(p_amount, 2) > v_free then
    raise exception 'not_enough_free_money' using errcode = '23514', detail = v_free::text;
  end if;

  -- The money leaves the account: a savings_out movement (an egreso of its month).
  v_tx := private.post_savings_tx(v_owner, g.account_id, 'savings_out', round(p_amount, 2), coalesce(p_on, v_today),
                                  coalesce(nullif(btrim(p_note), ''), 'Meta: ' || g.name));
  insert into public.savings_movements (owner_id, goal_id, kind, amount, occurred_on, note, request_key, transaction_id)
  values (v_owner, g.id, 'deposit', round(p_amount, 2), coalesce(p_on, v_today),
          nullif(btrim(p_note), ''), p_request_key, v_tx)
  returning id into v_id;

  -- A contribution answers a reminder that is due: it moves on to the next date.
  if g.remind and coalesce(g.snoozed_until, g.next_reminder_on) <= v_today then
    perform public.advance_goal_reminder(g.id);
  end if;
  return v_id;
end;
$$;

create or replace function public.withdraw_goal_reserve(
  p_goal uuid,
  p_amount numeric,
  p_on date default null,
  p_note text default null,
  p_request_key uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner uuid := (select auth.uid());
  g public.savings_goals%rowtype;
  v_today date := public.subscription_today();
  v_id uuid;
begin
  if v_owner is null then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if p_request_key is not null then
    select id into v_id from public.savings_movements where owner_id = v_owner and request_key = p_request_key;
    if found then
      return v_id;
    end if;
  end if;
  select * into g from public.savings_goals where id = p_goal and owner_id = v_owner;
  if not found then
    raise exception 'goal_not_found' using errcode = '23503';
  end if;
  -- Account first, then the goal (same order as every other goal write).
  perform 1 from public.accounts where id = g.account_id for update;
  select * into g from public.savings_goals where id = p_goal for update;
  if g.status = 'archived' then
    raise exception 'goal_archived' using errcode = '23514';
  end if;
  if p_amount is null or p_amount <= 0 or p_amount >= 1000000000000 then
    raise exception 'invalid_amount' using errcode = '22023';
  end if;
  if p_on is not null and (p_on > v_today or p_on < v_today - 400) then
    raise exception 'invalid_date' using errcode = '22023';
  end if;
  if round(p_amount, 2) > public.savings_goal_reserved(g.id) then
    raise exception 'withdraw_exceeds_reserve' using errcode = '23514', detail = public.savings_goal_reserved(g.id)::text;
  end if;
  return private.goal_withdraw(v_owner, g.id, g.account_id, round(p_amount, 2), coalesce(p_on, v_today),
                               nullif(btrim(p_note), ''), p_request_key, 'Retiro de meta: ' || g.name);
end;
$$;

create or replace function public.void_goal_movement(p_movement uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner uuid := (select auth.uid());
  m public.savings_movements%rowtype;
  g public.savings_goals%rowtype;
  v_root uuid;
  v_tx_account uuid;
  v_locked_account uuid;
  v_legacy_part numeric;
  v_transfer_part numeric;
  v_free numeric;
begin
  if v_owner is null then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  select * into m from public.savings_movements where id = p_movement and owner_id = v_owner;
  if not found then
    raise exception 'movement_not_found' using errcode = '23503';
  end if;
  if m.status <> 'posted' then
    raise exception 'already_resolved' using errcode = '23514';
  end if;
  -- Both halves of a split withdrawal are one operation: work on the first one (the trigger voids the other).
  v_root := coalesce(m.split_of, m.id);
  select * into g from public.savings_goals where id = m.goal_id;
  -- The money credited back as savings_in sits on the account it was credited to, which may no longer be the goal's account.
  select t.account_id into v_tx_account
  from public.savings_movements x
  join public.transactions t on t.id = x.transaction_id
  where (x.id = v_root or x.split_of = v_root) and x.kind = 'withdrawal'
  limit 1;
  -- Every account involved, in a stable order, then the goal and the movement.
  perform 1 from public.accounts where id in (g.account_id, v_tx_account) order by id for update;
  v_locked_account := g.account_id;
  select * into g from public.savings_goals where id = m.goal_id for update;
  -- A concurrent update_savings_goal moved the goal between the read and the lock: its new account is not locked, and locking
  -- it now (after the goal) would reverse the account -> goal order. Nothing was written: the caller retries.
  if g.account_id is distinct from v_locked_account then
    raise exception 'goal_account_changed' using errcode = '40001';
  end if;
  select * into m from public.savings_movements where id = v_root for update;
  if m.status <> 'posted' then
    raise exception 'already_resolved' using errcode = '23514';
  end if;
  if g.status = 'archived' then
    raise exception 'goal_archived' using errcode = '23514';
  end if;

  if m.kind = 'deposit' then
    if m.amount > public.savings_goal_reserved(g.id) then
      raise exception 'reserve_would_be_negative' using errcode = '23514';
    end if;
    -- A legacy deposit cannot take the legacy reservation below zero; a transfer-mode one cannot eat into it.
    if m.transaction_id is null and m.amount > public.savings_goal_legacy_reserved(g.id) then
      raise exception 'reserve_would_be_negative' using errcode = '23514';
    end if;
    if m.transaction_id is not null
       and m.amount > public.savings_goal_reserved(g.id) - public.savings_goal_legacy_reserved(g.id) then
      raise exception 'reserve_would_be_negative' using errcode = '23514';
    end if;
  else
    -- Cancelling a withdrawal: the legacy part is reserved again in the goal's account, the transfer part is taken back out of
    -- the account its savings_in credited. Each has to be free money there (checked together when it is the same account).
    select coalesce(sum(x.amount) filter (where x.transaction_id is null), 0),
           coalesce(sum(x.amount) filter (where x.transaction_id is not null), 0)
      into v_legacy_part, v_transfer_part
    from public.savings_movements x
    where (x.id = v_root or x.split_of = v_root) and x.status = 'posted';
    if v_tx_account is null or v_tx_account = g.account_id then
      v_free := public.lock_savings_account_free(g.account_id);
      if v_legacy_part + v_transfer_part > v_free then
        raise exception 'not_enough_free_money' using errcode = '23514', detail = v_free::text;
      end if;
    else
      v_free := public.lock_savings_account_free(g.account_id);
      if v_legacy_part > v_free then
        raise exception 'not_enough_free_money' using errcode = '23514', detail = v_free::text;
      end if;
      v_free := public.lock_savings_account_free(v_tx_account);
      if v_transfer_part > v_free then
        raise exception 'not_enough_free_money' using errcode = '23514', detail = v_free::text;
      end if;
    end if;
  end if;
  update public.savings_movements set status = 'voided', voided_at = now() where id = m.id;
end;
$$;

create or replace function public.set_savings_goal_status(p_goal uuid, p_status text, p_release boolean default false)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner uuid := (select auth.uid());
  g public.savings_goals%rowtype;
  v_reserved numeric;
  v_free numeric;
begin
  if v_owner is null then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if p_status is null or p_status not in ('active', 'paused', 'completed', 'archived') then
    raise exception 'invalid_status' using errcode = '22023';
  end if;
  select * into g from public.savings_goals where id = p_goal and owner_id = v_owner;
  if not found then
    raise exception 'goal_not_found' using errcode = '23503';
  end if;
  v_free := public.lock_savings_account_free(g.account_id);
  select * into g from public.savings_goals where id = p_goal for update;
  if g.status = p_status then
    return;
  end if;
  v_reserved := public.savings_goal_reserved(g.id);

  if p_status = 'active' then
    -- Coming back from completed / archived: the account must still be usable.
    perform public.check_savings_account(v_owner, g.account_id);
    update public.savings_goals
    set status = 'active', paused_at = null, completed_at = null, archived_at = null,
        cycle = case when remind then public.savings_next_reminder_cycle(anchor_on, frequency, cycle, public.subscription_today() - 1) else cycle end,
        next_reminder_on = case when remind then public.savings_reminder_due_on(anchor_on, frequency,
                                  public.savings_next_reminder_cycle(anchor_on, frequency, cycle, public.subscription_today() - 1)) end,
        snoozed_until = null
    where id = g.id;
  elsif p_status = 'paused' then
    if g.status <> 'active' then
      raise exception 'invalid_transition' using errcode = '23514';
    end if;
    update public.savings_goals set status = 'paused', paused_at = now() where id = g.id;
  elsif p_status = 'completed' then
    if g.status = 'archived' then
      raise exception 'invalid_transition' using errcode = '23514';
    end if;
    if p_release and v_reserved > 0 then
      perform private.goal_withdraw(v_owner, g.id, g.account_id, v_reserved, public.subscription_today(),
                                    'Meta completada: reserva liberada', null, 'Meta completada: ' || g.name);
    end if;
    update public.savings_goals set status = 'completed', completed_at = now(), snoozed_until = null where id = g.id;
  else
    if v_reserved > 0 then
      if not coalesce(p_release, false) then
        raise exception 'release_required' using errcode = '23514', detail = v_reserved::text;
      end if;
      perform private.goal_withdraw(v_owner, g.id, g.account_id, v_reserved, public.subscription_today(),
                                    'Meta archivada: reserva liberada', null, 'Meta archivada: ' || g.name);
    end if;
    update public.savings_goals set status = 'archived', archived_at = now(), snoozed_until = null where id = g.id;
  end if;
end;
$$;

create or replace function public.update_savings_goal(
  p_goal uuid,
  p_name text,
  p_icon text,
  p_target numeric,
  p_account uuid,
  p_target_date date,
  p_frequency text,
  p_suggested numeric,
  p_remind boolean,
  p_first_reminder_on date
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner uuid := (select auth.uid());
  g public.savings_goals%rowtype;
  v_today date := public.subscription_today();
  v_remind boolean := coalesce(p_remind, false) and coalesce(p_frequency, 'free') <> 'free';
  v_reserved numeric;
  v_free numeric;
  v_schedule_changed boolean;
  v_new_cycle int;
begin
  if v_owner is null then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  select * into g from public.savings_goals where id = p_goal and owner_id = v_owner;
  if not found then
    raise exception 'goal_not_found' using errcode = '23503';
  end if;
  if g.status = 'archived' then
    raise exception 'goal_archived' using errcode = '23514';
  end if;
  if p_target is null or p_target <= 0 or p_target >= 1000000000000 then
    raise exception 'invalid_amount' using errcode = '22023';
  end if;
  if p_frequency is null or p_frequency not in ('weekly', 'biweekly', 'monthly', 'free') then
    raise exception 'invalid_frequency' using errcode = '22023';
  end if;
  if p_suggested is not null and (p_suggested <= 0 or p_suggested >= 1000000000000) then
    raise exception 'invalid_amount' using errcode = '22023';
  end if;
  if p_target_date is not null and p_target_date < v_today - 3650 then
    raise exception 'invalid_date' using errcode = '22023';
  end if;

  -- Lock the accounts involved in a stable order (no deadlock between two moves), then the goal.
  perform 1 from public.accounts where id in (g.account_id, p_account) order by id for update;
  select * into g from public.savings_goals where id = p_goal for update;

  if p_account <> g.account_id then
    perform public.check_savings_account(v_owner, p_account);
    -- Only a legacy reservation moves with the goal (money already moved out of an account is not in any account).
    v_reserved := public.savings_goal_legacy_reserved(g.id);
    if g.status in ('active', 'paused', 'completed') and v_reserved > 0 then
      v_free := public.lock_savings_account_free(p_account);
      if v_reserved > v_free then
        raise exception 'not_enough_free_money' using errcode = '23514', detail = v_free::text;
      end if;
    end if;
  end if;

  -- A new first date (or turning reminders on, or a new frequency) restarts the schedule; saving the form with the
  -- same date keeps the one in progress (and its snooze).
  v_schedule_changed := (v_remind <> g.remind) or (p_frequency <> g.frequency)
                        or (v_remind and p_first_reminder_on is not null
                            and p_first_reminder_on is distinct from g.next_reminder_on);
  if v_remind and v_schedule_changed and (p_first_reminder_on is null or p_first_reminder_on < v_today or p_first_reminder_on > v_today + 400) then
    raise exception 'invalid_date' using errcode = '22023';
  end if;

  update public.savings_goals
  set name = btrim(p_name), icon = p_icon, target_amount = round(p_target, 2), account_id = p_account,
      target_date = p_target_date, frequency = p_frequency, suggested_amount = round(p_suggested, 2),
      remind = v_remind,
      anchor_on = case when not v_remind then null when v_schedule_changed then p_first_reminder_on else anchor_on end,
      cycle = case when not v_remind or v_schedule_changed then 0 else cycle end,
      next_reminder_on = case when not v_remind then null
                              when v_schedule_changed then p_first_reminder_on
                              else next_reminder_on end,
      snoozed_until = case when not v_remind or v_schedule_changed then null else snoozed_until end
  where id = g.id;
end;
$$;

-- The initial amount of a new goal leaves its account like any other goal deposit (savings_out), capped by the free money.
create or replace function public.create_savings_goal(
  p_name text,
  p_icon text,
  p_target numeric,
  p_account uuid,
  p_target_date date default null,
  p_initial numeric default null,
  p_frequency text default 'free',
  p_suggested numeric default null,
  p_remind boolean default false,
  p_first_reminder_on date default null,
  p_request_key uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner uuid := (select auth.uid());
  v_id uuid;
  v_today date := public.subscription_today();
  v_remind boolean := coalesce(p_remind, false) and coalesce(p_frequency, 'free') <> 'free';
  v_free numeric;
  v_tx uuid;
begin
  if v_owner is null then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if p_request_key is not null then
    select id into v_id from public.savings_goals where owner_id = v_owner and request_key = p_request_key;
    if found then
      return v_id;
    end if;
  end if;
  if p_target is null or p_target <= 0 or p_target >= 1000000000000 then
    raise exception 'invalid_amount' using errcode = '22023';
  end if;
  if p_frequency is null or p_frequency not in ('weekly', 'biweekly', 'monthly', 'free') then
    raise exception 'invalid_frequency' using errcode = '22023';
  end if;
  if p_suggested is not null and (p_suggested <= 0 or p_suggested >= 1000000000000) then
    raise exception 'invalid_amount' using errcode = '22023';
  end if;
  if p_initial is not null and (p_initial < 0 or p_initial >= 1000000000000) then
    raise exception 'invalid_amount' using errcode = '22023';
  end if;
  if p_target_date is not null and (p_target_date < v_today or p_target_date > v_today + 3650) then
    raise exception 'invalid_date' using errcode = '22023';
  end if;
  if v_remind and (p_first_reminder_on is null or p_first_reminder_on < v_today or p_first_reminder_on > v_today + 400) then
    raise exception 'invalid_date' using errcode = '22023';
  end if;
  perform public.check_savings_account(v_owner, p_account);

  insert into public.savings_goals (owner_id, name, icon, target_amount, account_id, target_date, frequency,
                                    suggested_amount, remind, anchor_on, cycle, next_reminder_on, request_key)
  values (v_owner, btrim(p_name), p_icon, round(p_target, 2), p_account, p_target_date, p_frequency,
          round(p_suggested, 2), v_remind, case when v_remind then p_first_reminder_on end, 0,
          case when v_remind then p_first_reminder_on end, p_request_key)
  returning id into v_id;

  if coalesce(p_initial, 0) > 0 then
    v_free := public.lock_savings_account_free(p_account);
    if round(p_initial, 2) > v_free then
      raise exception 'not_enough_free_money' using errcode = '23514', detail = v_free::text;
    end if;
    v_tx := private.post_savings_tx(v_owner, p_account, 'savings_out', round(p_initial, 2), v_today, 'Meta: ' || btrim(p_name));
    insert into public.savings_movements (owner_id, goal_id, kind, amount, occurred_on, note, transaction_id)
    values (v_owner, v_id, 'deposit', round(p_initial, 2), v_today, 'Monto inicial', v_tx);
  end if;
  return v_id;
end;
$$;

-- Trips: a shared payment funded from the pesos savings ----------------------------------------------------------------------------
-- The legacy reservation in the payment's account is released first; any remainder (capped by the savings not reserved in any
-- account, else not_enough_saved_in_account) comes back to that account as savings_in, so the
-- account is not charged twice. Voiding the payment voids the withdrawal (both halves) and its movement (sync_savings_funded).
create or replace function public.fund_shared_payment_from_savings(p_expense uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  t public.transactions%rowtype;
  v_entry uuid;
begin
  select * into t from public.transactions
  where owner_id = v_user and shared_expense_id = p_expense and status = 'posted' for update;
  if not found then
    raise exception 'payment_not_found' using errcode = '23503';
  end if;
  if t.ahorro_entry_id is not null then
    return;
  end if;
  -- What can fund it: the legacy reservation in the payment's account plus the savings not reserved in any account.
  if t.account_id is null
     or greatest(public.ahorro_account_reserved(t.account_id), 0) + greatest(private.ahorro_unreserved(v_user), 0) < t.amount then
    raise exception 'not_enough_saved_in_account' using errcode = '23514';
  end if;
  v_entry := public.create_ahorro_entry('ARS', 'withdrawal', t.amount, least(t.occurred_on, public.subscription_today()), 'Gasto compartido de viaje', t.account_id, null);
  update public.transactions set funding = 'savings', ahorro_entry_id = v_entry where id = t.id;
end;
$$;

-- Summaries ---------------------------------------------------------------------------------------------------------------------------
create or replace function public.get_month_summary(p_month date)
returns json
language sql
stable
set search_path = ''
as $$
  with bounds as (
    select date_trunc('month', p_month)::date as from_day,
           (date_trunc('month', p_month) + interval '1 month')::date as to_day
  ),
  month_tx as (
    select t.*
    from public.transactions t, bounds b
    where t.owner_id = (select auth.uid())
      and t.status = 'posted'
      and t.kind in ('expense', 'income', 'savings_out', 'savings_in')
      and t.occurred_on >= b.from_day and t.occurred_on < b.to_day
  ),
  share_cat as (
    select coalesce(c.id::text, 'template:' || coalesce(ms.template_slug, 'none')) as category_id,
           coalesce(c.name, t.name, 'Gastos compartidos') as name,
           coalesce(c.color, t.color, '#6B7280') as color,
           coalesce(c.icon, t.icon, 'Sparkles') as icon,
           ms.amount,
           ms.occurred_on
    from bounds b
    cross join lateral public.my_shared_shares(b.from_day, b.to_day) ms
    left join public.category_templates t on t.slug = ms.template_slug
    left join public.categories c
      on c.owner_id = (select auth.uid())
     and c.kind = 'expense'
     and c.archived_at is null
     and lower(c.name) = lower(t.name)
  ),
  totals as (
    select coalesce(sum(amount) filter (where kind = 'income'), 0) as income,
           coalesce(sum(amount) filter (where kind in ('expense', 'savings_out')), 0)
             + (select coalesce(sum(sc.amount), 0) from share_cat sc) as expense,
           coalesce(sum(amount) filter (where kind = 'savings_out'), 0) as savings_out,
           coalesce(sum(amount) filter (where kind = 'savings_in'), 0) as savings_in
    from month_tx
  ),
  by_cat as (
    select x.category_id, x.name, x.color, x.icon, sum(x.amount) as amount
    from (
      select c.id::text as category_id, c.name, c.color, c.icon, m.amount
      from month_tx m
      join public.categories c on c.id = m.category_id
      where m.kind = 'expense'
      union all
      select sc.category_id, sc.name, sc.color, sc.icon, sc.amount
      from share_cat sc
      union all
      select 'savings:out', 'Ahorro', '#0EA5E9', 'PiggyBank', m.amount
      from month_tx m
      where m.kind = 'savings_out'
    ) x
    group by x.category_id, x.name, x.color, x.icon
  ),
  daily as (
    select d.day, sum(d.expense) as expense, sum(d.income) as income
    from (
      select m.occurred_on as day,
             case when m.kind in ('expense', 'savings_out') then m.amount else 0 end as expense,
             case when m.kind = 'income' then m.amount else 0 end as income
      from month_tx m
      where m.kind <> 'savings_in'
      union all
      select sc.occurred_on, sc.amount, 0
      from share_cat sc
    ) d
    group by d.day
  ),
  recent as (
    select t.id, t.kind, t.amount, t.occurred_on, t.note, t.account_id, t.created_at,
           c.name as category_name, c.color as category_color, c.icon as category_icon,
           coalesce(a.name, case when t.funding = 'savings' then 'Ahorros' end) as account_name, t.installment_number, t.installments_total
    from public.transactions t
    cross join bounds b
    left join public.accounts a on a.id = t.account_id
    left join public.categories c on c.id = t.category_id
    where t.owner_id = (select auth.uid()) and t.status = 'posted'
      and t.occurred_on >= b.from_day and t.occurred_on < b.to_day
      -- Scheduled installments are not executed yet: they stay out of "Últimos movimientos".
      and not (t.installment_plan_id is not null
               and t.occurred_on > (now() at time zone 'America/Argentina/Buenos_Aires')::date)
    order by t.occurred_on desc, t.created_at desc
    limit 5
  )
  select json_build_object(
    'income', (select income from totals),
    'expense', (select expense from totals),
    'balance', (select income - expense from totals),
    'savings_out', (select savings_out from totals),
    'savings_in', (select savings_in from totals),
    'available_balance', coalesce((
      select sum(ab.balance)
      from public.account_balances ab
      join public.accounts a on a.id = ab.account_id
      where ab.owner_id = (select auth.uid()) and ab.archived_at is null and ab.currency = 'ARS'
        and a.kind <> 'credit_card'
    ), 0),
    'by_category', coalesce((
      select json_agg(json_build_object(
        'category_id', bc.category_id, 'name', bc.name, 'color', bc.color, 'icon', bc.icon,
        'amount', bc.amount,
        'percent', round(bc.amount * 100 / nullif((select expense from totals), 0), 1)
      ) order by bc.amount desc, bc.name)
      from by_cat bc
    ), '[]'::json),
    'daily', coalesce((
      select json_agg(json_build_object('day', d.day, 'expense', d.expense, 'income', d.income) order by d.day)
      from daily d
    ), '[]'::json),
    'recent', coalesce((
      select json_agg(to_json(r) order by r.occurred_on desc, r.created_at desc)
      from recent r
    ), '[]'::json)
  );
$$;

create or replace function public.get_period_summary(p_from date, p_to date)
returns json
language plpgsql
stable
set search_path = ''
as $$
declare
  v_result json;
begin
  if p_from is null or p_to is null or p_from >= p_to or p_to - p_from > 400 then
    raise exception 'invalid_period' using errcode = '22023';
  end if;

  with mv as (
    select pm.kind, pm.category_id, pm.name, pm.color, pm.icon, pm.amount, pm.occurred_on
    from public.personal_movements(p_from, p_to) pm
    union all
    -- Savings movements: savings_out is an egreso (bucket 'savings:out'), savings_in is never income.
    select t.kind, case when t.kind = 'savings_out' then 'savings:out' end, 'Ahorro', '#0EA5E9', 'PiggyBank', t.amount, t.occurred_on
    from public.transactions t
    where t.owner_id = (select auth.uid())
      and t.status = 'posted'
      and t.kind in ('savings_out', 'savings_in')
      and t.occurred_on >= p_from
      and t.occurred_on < p_to
  ),
  totals as (
    select coalesce(sum(m.amount) filter (where m.kind = 'income'), 0) as income,
           coalesce(sum(m.amount) filter (where m.kind in ('expense', 'savings_out')), 0) as expense,
           coalesce(sum(m.amount) filter (where m.kind = 'savings_out'), 0) as savings_out,
           coalesce(sum(m.amount) filter (where m.kind = 'savings_in'), 0) as savings_in
    from mv m
  ),
  by_cat as (
    select m.category_id, m.name, m.color, m.icon, sum(m.amount) as amount
    from mv m
    where m.kind in ('expense', 'savings_out')
    group by m.category_id, m.name, m.color, m.icon
  ),
  daily as (
    select m.occurred_on as day,
           coalesce(sum(m.amount) filter (where m.kind in ('expense', 'savings_out')), 0) as expense,
           coalesce(sum(m.amount) filter (where m.kind = 'income'), 0) as income
    from mv m
    where m.kind <> 'savings_in'
    group by m.occurred_on
  )
  select json_build_object(
    'income', (select income from totals),
    'expense', (select expense from totals),
    'balance', (select income - expense from totals),
    'savings_out', (select savings_out from totals),
    'savings_in', (select savings_in from totals),
    'by_category', coalesce((
      select json_agg(json_build_object(
        'category_id', bc.category_id, 'name', bc.name, 'color', bc.color, 'icon', bc.icon,
        'amount', bc.amount,
        'percent', round(bc.amount * 100 / nullif((select expense from totals), 0), 1)
      ) order by bc.amount desc, bc.name)
      from by_cat bc
    ), '[]'::json),
    'daily', coalesce((
      select json_agg(json_build_object('day', d.day, 'expense', d.expense, 'income', d.income) order by d.day)
      from daily d
    ), '[]'::json)
  ) into v_result;

  return v_result;
end;
$$;

commit;
