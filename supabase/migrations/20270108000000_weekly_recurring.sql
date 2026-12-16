-- Weekly frequency for personal fixed expenses and subscriptions.
--
-- Design
--   * No new column and no new RPC parameter. create/update_fixed_expense and create/update_subscription already take the
--     FIRST due date (p_next_on). For a weekly item that date is the anchor: its weekday is the weekday of the series
--     (a Monday start charges every Monday). The date is validated exactly like the other frequencies.
--   * public.recurring_step_days(period): days between two due dates of a fixed-step frequency (weekly = 7), null for the
--     calendar-month ones. It is the ONLY place that knows the step, so a later 'biweekly' (14) is one extra `when` line
--     here, plus the same word in fixed_expense_period_ok / subscription_period_ok (they accept any step frequency
--     automatically; only the app lists need the new value).
--   * fixed_expense_due_on / subscription_due_on: a step frequency returns anchor + step * n days (n = whole periods
--     elapsed, always computed from the anchor, so it never drifts and crosses month, year and leap days naturally). The
--     monthly / bimonthly / yearly branches are untouched, so every existing row keeps its next date and the table CHECKs
--     (next date = helper(anchor, period, cycle)) keep holding.
--   * Period CHECKs and every `invalid_period` guard of fixed_expenses and subscriptions go through
--     fixed_expense_period_ok / subscription_period_ok. GROUP recurring expenses are NOT widened: their table CHECK and
--     private.check_group_recurring still accept monthly / bimonthly / yearly only (they share fixed_expense_due_on,
--     whose output for those periods is unchanged).
--   * Keys: occurrences are unique per (expense, due_on) and charges per (subscription, due_on) already, so two weekly
--     due dates in the same month never collide; the monthly keys do not change.
--   * Notes of the movements: subscription_month_label(date, 'weekly') = 'sem. del 12/01' (never "anual"), and the fixed
--     expense payment note uses it for weekly ones, so every weekly movement note is distinct (the "hormigas" report groups
--     by note and must not see them as repeats). Monthly labels are byte-for-byte the same.
--   * Catch-up: process_fixed_expenses_core / process_subscriptions_core handle at most 8 due dates per item per run for a
--     step frequency (36 for the others, as before). The rest stays due and the next run continues, oldest first, each
--     with its own date. Nothing after p_today is ever created. Reactivating a paused item still jumps to the next future
--     date.
--
-- Backfill-free: no existing row is touched. Apply with a backup first. NOT applied in production.
-- Rollback (only valid while no weekly fixed expense / subscription exists):
--   alter table public.fixed_expenses drop constraint fixed_expenses_period_check,
--     add constraint fixed_expenses_period_check check (period in ('monthly', 'bimonthly', 'yearly'));
--   alter table public.subscriptions drop constraint subscriptions_period_check,
--     add constraint subscriptions_period_check check (period in ('monthly', 'yearly'));
--   and re-run the previous definitions of fixed_expense_due_on, process_fixed_expenses_core, create_fixed_expense,
--   update_fixed_expense, register_fixed_expense_payment (20261102000000), subscription_due_on, subscription_month_label
--   (20261101000000), process_subscriptions_core, create_subscription, update_subscription (20270105000000); then
--   drop function public.fixed_expense_period_ok(text), public.subscription_period_ok(text), public.recurring_step_days(text);

begin;

-- 1. Step frequencies ------------------------------------------------------------------------------------------------
create or replace function public.recurring_step_days(p_period text)
returns int
language sql
immutable
set search_path = ''
as $$ select case p_period when 'weekly' then 7 end $$;

create or replace function public.fixed_expense_period_ok(p_period text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(p_period in ('monthly', 'bimonthly', 'yearly') or public.recurring_step_days(p_period) is not null, false)
$$;

create or replace function public.subscription_period_ok(p_period text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(p_period in ('monthly', 'yearly') or public.recurring_step_days(p_period) is not null, false)
$$;

revoke execute on function public.recurring_step_days(text), public.fixed_expense_period_ok(text),
  public.subscription_period_ok(text) from public, anon;
grant execute on function public.recurring_step_days(text), public.fixed_expense_period_ok(text),
  public.subscription_period_ok(text) to authenticated;

-- 2. Calendar helpers ------------------------------------------------------------------------------------------------
create or replace function public.fixed_expense_due_on(p_anchor date, p_period text, p_n int)
returns date
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_step int := public.recurring_step_days(p_period);
  v_month_start date;
  v_last date;
begin
  if v_step is not null then
    return p_anchor + v_step * p_n;
  end if;
  v_month_start := ((p_anchor - (extract(day from p_anchor)::int - 1))
                    + make_interval(months => p_n * case p_period when 'yearly' then 12 when 'bimonthly' then 2 else 1 end))::date;
  v_last := (v_month_start + interval '1 month' - interval '1 day')::date;
  return least(v_month_start + (extract(day from p_anchor)::int - 1), v_last);
end;
$$;

create or replace function public.subscription_due_on(p_anchor date, p_period text, p_n int)
returns date
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_step int := public.recurring_step_days(p_period);
  v_month_start date;
  v_last date;
begin
  if v_step is not null then
    return p_anchor + v_step * p_n;
  end if;
  v_month_start := ((p_anchor - (extract(day from p_anchor)::int - 1))
                    + make_interval(months => p_n * case p_period when 'yearly' then 12 else 1 end))::date;
  v_last := (v_month_start + interval '1 month' - interval '1 day')::date;
  return least(v_month_start + (extract(day from p_anchor)::int - 1), v_last);
end;
$$;

create or replace function public.subscription_month_label(p_on date, p_period text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case when public.recurring_step_days(p_period) is not null
                then 'sem. del ' || lpad(extract(day from p_on)::int::text, 2, '0') || '/' || lpad(extract(month from p_on)::int::text, 2, '0')
              when p_period = 'yearly' then 'anual ' || extract(year from p_on)::int
              else (array['ene','feb','mar','abr','may','jun','jul','ago','sep','oct','nov','dic'])[extract(month from p_on)::int]
                   || ' ' || extract(year from p_on)::int end
$$;

-- 3. Period CHECKs --------------------------------------------------------------------------------------------------
alter table public.fixed_expenses drop constraint if exists fixed_expenses_period_check;
alter table public.fixed_expenses add constraint fixed_expenses_period_check check (public.fixed_expense_period_ok(period));
alter table public.subscriptions drop constraint if exists subscriptions_period_check;
alter table public.subscriptions add constraint subscriptions_period_check check (public.subscription_period_ok(period));

-- 4. Fixed expenses ---------------------------------------------------------------------------------------------------
-- Definitions of 20261102000000 with the period guard widened and the weekly catch-up cap / payment note label.

create or replace function public.process_fixed_expenses_core(p_owner uuid, p_today date)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  f public.fixed_expenses%rowtype;
  v_id uuid;
  v_count int := 0;
  v_guard int;
  v_max int;
begin
  for f in
    select * from public.fixed_expenses
    where status = 'active' and next_due_on <= p_today and (p_owner is null or owner_id = p_owner)
    order by owner_id, next_due_on
    for update skip locked
  loop
    v_guard := 0;
    v_max := case when public.recurring_step_days(f.period) is not null then 8 else 36 end;
    while f.next_due_on <= p_today and v_guard < v_max loop
      v_guard := v_guard + 1;
      insert into public.fixed_expense_occurrences (owner_id, fixed_expense_id, due_on, expected_amount)
      values (f.owner_id, f.id, f.next_due_on, f.amount)
      on conflict (fixed_expense_id, due_on) do nothing
      returning id into v_id;
      if v_id is not null then
        v_count := v_count + 1;
      end if;
      f.cycle := f.cycle + 1;
      f.next_due_on := public.fixed_expense_due_on(f.anchor_on, f.period, f.cycle);
    end loop;
    update public.fixed_expenses set cycle = f.cycle, next_due_on = f.next_due_on where id = f.id;
  end loop;
  return v_count;
end;
$$;

revoke execute on function public.process_fixed_expenses_core(uuid, date) from public, anon, authenticated;

create or replace function public.create_fixed_expense(
  p_kind text,
  p_name text,
  p_amount numeric,
  p_period text,
  p_next_on date,
  p_account uuid,
  p_category uuid,
  p_remind boolean default true,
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
begin
  if v_owner is null then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if p_request_key is not null then
    select id into v_id from public.fixed_expenses where owner_id = v_owner and request_key = p_request_key;
    if found then
      return v_id;
    end if;
  end if;
  if p_amount is null or p_amount <= 0 or p_amount >= 1000000000000 then
    raise exception 'invalid_amount' using errcode = '22023';
  end if;
  if p_period is null or not public.fixed_expense_period_ok(p_period) then
    raise exception 'invalid_period' using errcode = '22023';
  end if;
  -- A bill that is already due (up to 45 days ago) is welcome: it starts pending and overdue.
  if p_next_on is null or p_next_on < v_today - 45 or p_next_on > v_today + 800 then
    raise exception 'invalid_date' using errcode = '22023';
  end if;
  perform public.check_subscription_refs(v_owner, p_account, p_category);

  insert into public.fixed_expenses (owner_id, kind_id, name, amount, period, anchor_on, cycle, next_due_on,
                                     account_id, category_id, remind, request_key)
  values (v_owner, p_kind, btrim(p_name), round(p_amount, 2), p_period, p_next_on, 0, p_next_on,
          p_account, p_category, coalesce(p_remind, true), p_request_key)
  returning id into v_id;
  return v_id;
end;
$$;

revoke execute on function public.create_fixed_expense(text, text, numeric, text, date, uuid, uuid, boolean, uuid) from public, anon;
grant execute on function public.create_fixed_expense(text, text, numeric, text, date, uuid, uuid, boolean, uuid) to authenticated;

create or replace function public.update_fixed_expense(
  p_id uuid,
  p_name text,
  p_amount numeric,
  p_period text,
  p_next_on date,
  p_account uuid,
  p_category uuid,
  p_remind boolean
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner uuid := (select auth.uid());
  f public.fixed_expenses%rowtype;
  v_today date := public.subscription_today();
begin
  if v_owner is null then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  select * into f from public.fixed_expenses where id = p_id and owner_id = v_owner for update;
  if not found then
    raise exception 'fixed_expense_not_found' using errcode = '23503';
  end if;
  if f.status = 'removed' then
    raise exception 'fixed_expense_removed' using errcode = '23514';
  end if;
  if p_amount is null or p_amount <= 0 or p_amount >= 1000000000000 then
    raise exception 'invalid_amount' using errcode = '22023';
  end if;
  if p_period is null or not public.fixed_expense_period_ok(p_period) then
    raise exception 'invalid_period' using errcode = '22023';
  end if;
  perform public.check_subscription_refs(v_owner, p_account, p_category);

  if p_next_on is distinct from f.next_due_on or p_period <> f.period then
    if p_next_on is null or p_next_on < v_today - 45 or p_next_on > v_today + 800 then
      raise exception 'invalid_date' using errcode = '22023';
    end if;
    update public.fixed_expenses
    set anchor_on = p_next_on, cycle = 0, next_due_on = p_next_on, period = p_period
    where id = p_id;
  end if;

  update public.fixed_expenses
  set name = btrim(p_name), amount = round(p_amount, 2), account_id = p_account, category_id = p_category,
      remind = coalesce(p_remind, true)
  where id = p_id;
  update public.fixed_expense_occurrences set expected_amount = round(p_amount, 2)
  where fixed_expense_id = p_id and status = 'pending';
end;
$$;

revoke execute on function public.update_fixed_expense(uuid, text, numeric, text, date, uuid, uuid, boolean) from public, anon;
grant execute on function public.update_fixed_expense(uuid, text, numeric, text, date, uuid, uuid, boolean) to authenticated;

create or replace function public.register_fixed_expense_payment(
  p_occurrence uuid,
  p_amount numeric,
  p_paid_on date,
  p_account uuid default null,
  p_update_estimate boolean default false,
  p_request_key uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner uuid := (select auth.uid());
  o public.fixed_expense_occurrences%rowtype;
  f public.fixed_expenses%rowtype;
  v_today date := public.subscription_today();
  v_account uuid;
  v_tx uuid;
  v_payment uuid;
begin
  if v_owner is null then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if p_request_key is not null then
    select id into v_payment from public.fixed_expense_payments where owner_id = v_owner and request_key = p_request_key;
    if found then
      return v_payment;
    end if;
  end if;

  select * into o from public.fixed_expense_occurrences where id = p_occurrence and owner_id = v_owner for update;
  if not found then
    raise exception 'occurrence_not_found' using errcode = '23503';
  end if;
  if o.status <> 'pending' then
    raise exception 'already_resolved' using errcode = '23514';
  end if;
  select * into f from public.fixed_expenses where id = o.fixed_expense_id for update;

  if p_amount is null or p_amount <= 0 or p_amount >= 1000000000000 then
    raise exception 'invalid_amount' using errcode = '22023';
  end if;
  if p_paid_on is null or p_paid_on > v_today or p_paid_on < o.due_on - 90 or p_paid_on < date '2000-01-01' then
    raise exception 'invalid_date' using errcode = '22023';
  end if;
  v_account := coalesce(p_account, f.account_id);
  perform public.check_subscription_refs(v_owner, v_account, f.category_id);

  insert into public.transactions (owner_id, account_id, category_id, kind, amount, occurred_on, note)
  values (v_owner, v_account, f.category_id, 'expense', round(p_amount, 2), p_paid_on,
          f.name || ' · ' || public.subscription_month_label(o.due_on, case when f.period = 'yearly' then 'yearly'
                                                                   when public.recurring_step_days(f.period) is not null then 'weekly'
                                                                   else 'monthly' end))
  returning id into v_tx;

  insert into public.fixed_expense_payments (owner_id, occurrence_id, fixed_expense_id, amount, paid_on, account_id,
                                             transaction_id, source, request_key)
  values (v_owner, o.id, f.id, round(p_amount, 2), p_paid_on, v_account, v_tx, 'registered', p_request_key)
  returning id into v_payment;

  update public.fixed_expense_occurrences set status = 'paid' where id = o.id;
  if coalesce(p_update_estimate, false) then
    update public.fixed_expenses set amount = round(p_amount, 2) where id = f.id;
    update public.fixed_expense_occurrences set expected_amount = round(p_amount, 2)
    where fixed_expense_id = f.id and status = 'pending';
  end if;
  return v_payment;
end;
$$;

revoke execute on function public.register_fixed_expense_payment(uuid, numeric, date, uuid, boolean, uuid) from public, anon;
grant execute on function public.register_fixed_expense_payment(uuid, numeric, date, uuid, boolean, uuid) to authenticated;

-- 5. Subscriptions ---------------------------------------------------------------------------------------------------
-- Definitions of 20270105000000 with the period guard widened and the weekly catch-up cap.

create or replace function public.process_subscriptions_core(p_owner uuid, p_today date)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  s public.subscriptions%rowtype;
  v_account public.accounts%rowtype;
  v_account_ok boolean;
  v_category_ok boolean;
  v_charge uuid;
  v_tx uuid;
  v_balance numeric;
  v_due date;
  v_count int := 0;
  v_guard int;
  v_rate numeric;
  v_rate_day date;
  v_ars numeric;
  v_estimated boolean;
  v_usd numeric;
  v_cur text;
  v_fx numeric;
  v_fx_day date;
  v_max int;
begin
  for s in
    select * from public.subscriptions
    where status = 'active' and next_charge_on <= p_today and (p_owner is null or owner_id = p_owner)
    order by owner_id, next_charge_on
    for update skip locked
  loop
    begin
      v_guard := 0;
      -- Catch up every missed date, oldest first (bounded: three years of monthly charges, 8 weeks of weekly ones per run;
      -- what is left stays due and the next run continues with it, still oldest first and never past today).
      v_max := case when public.recurring_step_days(s.period) is not null then 8 else 36 end;
      while s.next_charge_on <= p_today and v_guard < v_max loop
        v_guard := v_guard + 1;
        v_due := s.next_charge_on;

        v_ars := s.amount;
        v_estimated := false;
        v_usd := null;
        v_cur := null;
        v_fx := null;
        v_fx_day := null;

        if s.currency = 'USD' then
          select r.rate, r.rate_day into v_rate, v_rate_day from private.dollar_card_rate_on(v_due) r;
          if v_rate is null then
            -- No rate at all. Today's charge waits (nothing written) until the morning rate arrives; otherwise the
            -- charge is kept as failed 'fx_unavailable' and retried by the next run. The series never advances.
            if not (v_due >= public.subscription_today()
                    and extract(hour from (now() at time zone 'America/Argentina/Buenos_Aires')) < 12) then
              insert into public.subscription_charges (owner_id, subscription_id, due_on, amount, status, failure_reason)
              values (s.owner_id, s.id, v_due, s.amount, 'failed', 'fx_unavailable')
              on conflict (subscription_id, due_on) do update set updated_at = now()
              where public.subscription_charges.status = 'failed'
                and public.subscription_charges.failure_reason = 'fx_unavailable';
            end if;
            exit;
          elsif v_rate_day <> v_due
                and v_due >= public.subscription_today()
                and extract(hour from (now() at time zone 'America/Argentina/Buenos_Aires')) < 12 then
            -- Today's charge, morning: wait for today's own rate instead of using an older one.
            exit;
          end if;
          v_estimated := v_rate_day <> v_due;
          v_usd := s.usd_amount;
          v_cur := 'USD';
          v_fx := v_rate;
          v_fx_day := v_rate_day;
          v_ars := round(s.usd_amount * v_rate, 2);
        end if;

        -- A previous 'fx_unavailable' attempt of this very charge is reopened with the real figures.
        insert into public.subscription_charges (owner_id, subscription_id, due_on, amount, status,
                                                 original_amount, original_currency, fx_rate, fx_rate_day, fx_estimated)
        values (s.owner_id, s.id, v_due, v_ars, 'failed', v_usd, v_cur, v_fx, v_fx_day, v_estimated)
        on conflict (subscription_id, due_on) do update
          set amount = excluded.amount, failure_reason = null,
              original_amount = excluded.original_amount, original_currency = excluded.original_currency,
              fx_rate = excluded.fx_rate, fx_rate_day = excluded.fx_rate_day, fx_estimated = excluded.fx_estimated
          where public.subscription_charges.status = 'failed'
            and public.subscription_charges.failure_reason = 'fx_unavailable'
        returning id into v_charge;

        if v_charge is not null then
          select * into v_account from public.accounts a where a.id = s.account_id and a.owner_id = s.owner_id;
          v_account_ok := found and v_account.archived_at is null;
          select exists (select 1 from public.categories c
                         where c.id = s.category_id and c.owner_id = s.owner_id
                           and c.kind = 'expense' and c.archived_at is null) into v_category_ok;

          if not v_account_ok then
            update public.subscription_charges set failure_reason = 'account_unavailable' where id = v_charge;
          elsif not v_category_ok then
            update public.subscription_charges set failure_reason = 'category_unavailable' where id = v_charge;
          else
            insert into public.transactions (owner_id, account_id, category_id, kind, amount, occurred_on, note,
                                             original_amount, original_currency, fx_rate)
            values (s.owner_id, s.account_id, s.category_id, 'expense', v_ars, v_due,
                    s.name || ' · ' || public.subscription_month_label(v_due, s.period),
                    v_usd, v_cur, v_fx)
            returning id into v_tx;

            select ab.balance into v_balance from public.account_balances ab where ab.account_id = s.account_id;
            update public.subscription_charges
            set status = 'posted',
                transaction_id = v_tx,
                failure_reason = null,
                balance_after = case when v_account.kind = 'credit_card' then null else v_balance end,
                negative_balance = (v_account.kind <> 'credit_card' and v_balance < 0),
                over_limit = (v_account.kind = 'credit_card' and v_account.credit_limit is not null
                              and -v_balance > v_account.credit_limit)
            where id = v_charge;
            v_count := v_count + 1;
          end if;
        end if;

        -- Keep the ARS equivalent of a USD subscription at the latest rate it was charged with.
        if s.currency = 'USD' then
          update public.subscriptions set amount = v_ars where id = s.id;
          s.amount := v_ars;
        end if;

        s.cycle := s.cycle + 1;
        s.next_charge_on := public.subscription_due_on(s.anchor_on, s.period, s.cycle);
        update public.subscriptions set cycle = s.cycle, next_charge_on = s.next_charge_on where id = s.id;
      end loop;
    exception when others then
      -- Roll back only this subscription's work and leave it due, so the next run retries it.
      raise warning 'subscription % skipped: %', s.id, sqlerrm;
    end;
  end loop;
  return v_count;
end;
$$;

revoke execute on function public.process_subscriptions_core(uuid, date) from public, anon, authenticated;

create or replace function public.create_subscription(
  p_service text,
  p_name text,
  p_plan text,
  p_amount numeric,
  p_period text,
  p_next_on date,
  p_account uuid,
  p_category uuid,
  p_remind boolean default true,
  p_request_key uuid default null,
  p_currency text default null,
  p_usd_amount numeric default null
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
  v_currency text := coalesce(p_currency, 'ARS');
  v_rate numeric;
  v_amount numeric;
  v_usd numeric;
begin
  if v_owner is null then
    raise exception 'not_allowed' using errcode = '42501';
  end if;

  -- A retry of the same request returns the subscription that was already created.
  if p_request_key is not null then
    select id into v_id from public.subscriptions where owner_id = v_owner and request_key = p_request_key;
    if found then
      return v_id;
    end if;
  end if;

  if v_currency not in ('ARS', 'USD') then
    raise exception 'invalid_currency' using errcode = '22023';
  end if;
  if v_currency = 'USD' then
    if p_usd_amount is null or p_usd_amount <= 0 or p_usd_amount >= 1000000000000 then
      raise exception 'invalid_amount' using errcode = '22023';
    end if;
    v_usd := round(p_usd_amount, 2);
    if v_usd <= 0 then
      raise exception 'invalid_amount' using errcode = '22023';
    end if;
    -- ARS equivalent: latest stored rate; else the client's estimate; else fail clearly.
    select r.rate into v_rate from private.dollar_card_rate_on(v_today) r;
    if v_rate is not null then
      v_amount := round(v_usd * v_rate, 2);
    elsif p_amount is not null and p_amount > 0 and p_amount < 1000000000000 then
      v_amount := round(p_amount, 2);
    else
      raise exception 'fx_unavailable' using errcode = '22023';
    end if;
  else
    if p_amount is null or p_amount <= 0 or p_amount >= 1000000000000 then
      raise exception 'invalid_amount' using errcode = '22023';
    end if;
    v_amount := round(p_amount, 2);
    v_usd := null;
  end if;
  if p_period is null or not public.subscription_period_ok(p_period) then
    raise exception 'invalid_period' using errcode = '22023';
  end if;
  if p_next_on is null or p_next_on < v_today or p_next_on > v_today + 800 then
    raise exception 'invalid_date' using errcode = '22023';
  end if;
  perform public.check_subscription_refs(v_owner, p_account, p_category);

  insert into public.subscriptions (owner_id, service_id, name, plan, amount, currency, usd_amount, period, anchor_on,
                                    cycle, next_charge_on, account_id, category_id, remind, request_key)
  values (v_owner, p_service, btrim(p_name), nullif(btrim(p_plan), ''), v_amount, v_currency, v_usd, p_period,
          p_next_on, 0, p_next_on, p_account, p_category, coalesce(p_remind, true), p_request_key)
  returning id into v_id;
  return v_id;
end;
$$;

revoke execute on function public.create_subscription(text, text, text, numeric, text, date, uuid, uuid, boolean, uuid, text, numeric) from public, anon;
grant execute on function public.create_subscription(text, text, text, numeric, text, date, uuid, uuid, boolean, uuid, text, numeric) to authenticated;

create or replace function public.update_subscription(
  p_id uuid,
  p_name text,
  p_plan text,
  p_amount numeric,
  p_period text,
  p_next_on date,
  p_account uuid,
  p_category uuid,
  p_remind boolean,
  p_currency text default null,
  p_usd_amount numeric default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner uuid := (select auth.uid());
  s public.subscriptions%rowtype;
  v_today date := public.subscription_today();
  v_currency text;
  v_rate numeric;
  v_amount numeric;
  v_usd numeric;
begin
  if v_owner is null then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  select * into s from public.subscriptions where id = p_id and owner_id = v_owner for update;
  if not found then
    raise exception 'subscription_not_found' using errcode = '23503';
  end if;
  if s.status = 'cancelled' then
    raise exception 'subscription_cancelled' using errcode = '23514';
  end if;
  -- An old client that does not send the currency keeps the one the subscription has.
  v_currency := coalesce(p_currency, s.currency);
  if v_currency not in ('ARS', 'USD') then
    raise exception 'invalid_currency' using errcode = '22023';
  end if;
  if v_currency = 'USD' then
    v_usd := round(coalesce(p_usd_amount, s.usd_amount), 2);
    if v_usd is null or v_usd <= 0 or v_usd >= 1000000000000 then
      raise exception 'invalid_amount' using errcode = '22023';
    end if;
    select r.rate into v_rate from private.dollar_card_rate_on(v_today) r;
    if v_rate is not null then
      v_amount := round(v_usd * v_rate, 2);
    elsif p_amount is not null and p_amount > 0 and p_amount < 1000000000000 then
      v_amount := round(p_amount, 2);
    else
      raise exception 'fx_unavailable' using errcode = '22023';
    end if;
  else
    if p_amount is null or p_amount <= 0 or p_amount >= 1000000000000 then
      raise exception 'invalid_amount' using errcode = '22023';
    end if;
    v_amount := round(p_amount, 2);
    v_usd := null;
  end if;
  if p_period is null or not public.subscription_period_ok(p_period) then
    raise exception 'invalid_period' using errcode = '22023';
  end if;
  perform public.check_subscription_refs(v_owner, p_account, p_category);

  if p_next_on is distinct from s.next_charge_on or p_period <> s.period then
    if p_next_on is null or p_next_on < v_today or p_next_on > v_today + 800 then
      raise exception 'invalid_date' using errcode = '22023';
    end if;
    -- A charge already registered for that date stays registered once: the unique key protects it.
    update public.subscriptions
    set anchor_on = p_next_on, cycle = 0, next_charge_on = p_next_on, period = p_period
    where id = p_id;
  end if;

  update public.subscriptions
  set name = btrim(p_name), plan = nullif(btrim(p_plan), ''), amount = v_amount,
      currency = v_currency, usd_amount = v_usd,
      account_id = p_account, category_id = p_category, remind = coalesce(p_remind, true)
  where id = p_id;
end;
$$;

revoke execute on function public.update_subscription(uuid, text, text, numeric, text, date, uuid, uuid, boolean, text, numeric) from public, anon;
grant execute on function public.update_subscription(uuid, text, text, numeric, text, date, uuid, uuid, boolean, text, numeric) to authenticated;

commit;
