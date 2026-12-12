-- Subscriptions billed in US dollars.
--
-- A subscription can now be loaded in USD (ChatGPT, Claude, Spotify abroad...). Every charge converts the dollars to
-- ARS at the "dolar tarjeta" of the charge day and keeps BOTH figures plus the rate used, so a real price increase of
-- the service (in USD) can be told apart from a fake one caused by the dollar moving.
--
--   * public.subscriptions: currency ('ARS' | 'USD', default 'ARS') and usd_amount. `amount` stays ALWAYS the ARS
--     equivalent (last known), so estimates, overview, insights, push and admin keep working untouched.
--     Constraint: USD => usd_amount > 0; ARS => usd_amount is null.
--   * public.subscription_charges: original_amount / original_currency / fx_rate (all or nothing, same shape as
--     transactions), plus fx_rate_day (the day the rate belongs to) and fx_estimated (true when the rate of the
--     charge day was not available and the latest earlier one was used).
--   * public.fx_rates_daily: one USD_ARS_CARD rate per Argentina day. RLS on, NO policy and no grant for clients: only
--     service_role (the Edge Function refresh-dollar-card-rate, through public.job_upsert_dollar_card_rate) and the
--     security-definer functions below read or write it.
--   * create_subscription / update_subscription: two new trailing parameters (p_currency, p_usd_amount, default null).
--     The previous signatures are dropped and replaced by these, so a call with the old arguments still resolves to the
--     single new function (PostgREST never sees two candidates). Old shape: p_currency null = ARS on create, "keep the
--     current currency" on update.
--     USD on create/update: the server sets amount = round(usd * latest known rate, 2). With no rate stored yet it
--     falls back to the ARS estimate the client sends in p_amount; with neither it raises 'fx_unavailable'.
--     Changing the currency or the dollar amount only affects FUTURE charges (like the amount always did).
--   * process_subscriptions_core: a USD subscription charges usd_amount * rate of the due date (fx_rates_daily). No
--     rate for that exact day: the latest earlier one is used and the charge is marked fx_estimated. No rate at all:
--     the charge stays 'failed' with failure_reason 'fx_unavailable' and the series does NOT advance; the next run
--     retries that same charge (unique (subscription_id, due_on) keeps it single). Today's charge also waits (no row,
--     no advance) until the day's rate arrives or 12:00 Argentina time, so the 00:05 run does not use yesterday's rate
--     for every USD subscription. ARS subscriptions behave exactly as before.
--   * private.push_subscription_charged: the text reads "US$ 20 (≈ $27.000)" for USD charges.
--   * get_subscription_overview: returns currency and usd_amount per subscription and original_amount, fx_rate,
--     fx_rate_day, fx_estimated per charge (all existing columns kept).
--   * Cron moni-dollar-rate-refresh: 11:30, 13:30 and 15:30 UTC (08:30, 10:30, 12:30 in Argentina) call the Edge
--     Function refresh-dollar-card-rate through pg_net with its OWN secret (private.app_secrets
--     'dollar_rate_cron_secret', header x-moni-dollar-rate-secret). The function skips the fetch when the day already
--     has a rate, so the later runs are plain retries. Switch: admin_settings.key = 'dollar_rate_refresh_enabled'.
--     Skipped when pg_cron is absent.
--
-- Additive except for the replaced create/update/overview/push functions (their previous behaviour is preserved).
-- Apply AFTER 20270104000000_usd_savings_goals.sql, with a backup first. NOT applied in production.
-- Rollback (only valid while no USD subscription exists):
--   do $$ begin
--     if to_regclass('cron.job') is not null then
--       perform cron.unschedule(j.jobid) from cron.job j where j.jobname = 'moni-dollar-rate-refresh';
--     end if;
--   end $$;
--   drop function private.run_dollar_rate_cron();
--   drop function public.create_subscription(text, text, text, numeric, text, date, uuid, uuid, boolean, uuid, text, numeric),
--     public.update_subscription(uuid, text, text, numeric, text, date, uuid, uuid, boolean, text, numeric),
--     public.job_upsert_dollar_card_rate(date, numeric, text), private.dollar_card_rate_on(date), private.format_usd(numeric);
--   alter table public.subscription_charges drop constraint subscription_charges_original_check,
--     drop column original_amount, drop column original_currency, drop column fx_rate, drop column fx_rate_day,
--     drop column fx_estimated;
--   alter table public.subscriptions drop constraint subscriptions_currency_valid,
--     drop constraint subscriptions_usd_amount_consistent, drop column currency, drop column usd_amount;
--   drop table public.fx_rates_daily;  delete from public.admin_settings where key = 'dollar_rate_refresh_enabled';
--   and re-run the previous definitions of create_subscription / update_subscription (20261101000000),
--   process_subscriptions_core (20261101000000), get_subscription_overview (20261104000000) and
--   private.push_subscription_charged (20261215000000).

begin;

-- 1. Daily rate table -----------------------------------------------------------------------------------------

create table if not exists public.fx_rates_daily (
  day date not null,
  pair text not null check (pair in ('USD_ARS_CARD')),
  rate numeric(12,4) not null check (rate >= 1 and rate <= 100000),
  source text not null default 'dolarapi.com' check (char_length(source) between 1 and 60),
  fetched_at timestamptz not null default now(),
  primary key (day, pair)
);

alter table public.fx_rates_daily enable row level security;
revoke all on table public.fx_rates_daily from public, anon, authenticated;
grant select, insert on table public.fx_rates_daily to service_role;

comment on table public.fx_rates_daily is 'One exchange rate per Argentina day (USD_ARS_CARD = dolar tarjeta, venta, as published by dolarapi.com: taxes NOT included). Server side only.';

-- Latest rate on or before p_on (the rate of that exact day when it exists).
create or replace function private.dollar_card_rate_on(p_on date, out rate numeric, out rate_day date)
language sql
stable
set search_path = ''
as $$
  select f.rate, f.day from public.fx_rates_daily f
  where f.pair = 'USD_ARS_CARD' and f.day <= p_on
  order by f.day desc
  limit 1
$$;
revoke all on function private.dollar_card_rate_on(date) from public, anon, authenticated;

-- Stores the rate of a day (default: today in Argentina). The first value of a day wins: a later call for the same day
-- returns 'unchanged' and touches nothing, so a charge never sees the day's rate change under it.
create or replace function public.job_upsert_dollar_card_rate(
  p_day date default null,
  p_rate numeric default null,
  p_source text default 'dolarapi.com'
)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_today date := public.subscription_today();
  v_day date := coalesce(p_day, v_today);
begin
  if p_rate is null or p_rate < 1 or p_rate > 100000 then
    raise exception 'invalid_rate' using errcode = '22023';
  end if;
  if v_day < v_today - 1 or v_day > v_today + 1 then
    raise exception 'invalid_day' using errcode = '22023';
  end if;
  insert into public.fx_rates_daily (day, pair, rate, source)
  values (v_day, 'USD_ARS_CARD', round(p_rate, 4), coalesce(nullif(btrim(p_source), ''), 'dolarapi.com'))
  on conflict (day, pair) do nothing;
  return case when found then 'inserted' else 'unchanged' end;
end;
$$;
revoke all on function public.job_upsert_dollar_card_rate(date, numeric, text) from public, anon, authenticated;
grant execute on function public.job_upsert_dollar_card_rate(date, numeric, text) to service_role;

-- 2. Columns ----------------------------------------------------------------------------------------------------

alter table public.subscriptions
  add column if not exists currency text not null default 'ARS',
  add column if not exists usd_amount numeric(14,2);

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'subscriptions_currency_valid') then
    alter table public.subscriptions add constraint subscriptions_currency_valid check (currency in ('ARS', 'USD'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'subscriptions_usd_amount_consistent') then
    alter table public.subscriptions add constraint subscriptions_usd_amount_consistent check (
      (currency = 'ARS' and usd_amount is null)
      or (currency = 'USD' and usd_amount is not null and usd_amount > 0 and usd_amount < 1000000000000)
    );
  end if;
end $$;

alter table public.subscription_charges
  add column if not exists original_amount numeric(14,2),
  add column if not exists original_currency text,
  add column if not exists fx_rate numeric(12,4),
  add column if not exists fx_rate_day date,
  add column if not exists fx_estimated boolean not null default false;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'subscription_charges_original_check') then
    alter table public.subscription_charges add constraint subscription_charges_original_check check (
      (original_amount is null and original_currency is null and fx_rate is null and fx_rate_day is null
       and not fx_estimated)
      or (original_amount is not null and original_amount > 0 and original_currency = 'USD'
          and fx_rate is not null and fx_rate > 0 and fx_rate_day is not null)
    );
  end if;
end $$;

-- 3. The job: register every charge that is due ------------------------------------------------------------------
-- Same behaviour as 20261101000000 for ARS. See the header for the USD rules.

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
begin
  for s in
    select * from public.subscriptions
    where status = 'active' and next_charge_on <= p_today and (p_owner is null or owner_id = p_owner)
    order by owner_id, next_charge_on
    for update skip locked
  loop
    begin
      v_guard := 0;
      -- Catch up every missed date, oldest first (bounded: three years of monthly charges).
      while s.next_charge_on <= p_today and v_guard < 36 loop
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

-- 4. Create / edit ------------------------------------------------------------------------------------------------

drop function if exists public.create_subscription(text, text, text, numeric, text, date, uuid, uuid, boolean, uuid);
drop function if exists public.update_subscription(uuid, text, text, numeric, text, date, uuid, uuid, boolean);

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
  if p_period is null or p_period not in ('monthly', 'yearly') then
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

-- Edits apply to future charges only (amount, currency and dollar amount included). A new date or frequency
-- restarts the series on that date; the charges already registered are untouched.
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
  if p_period is null or p_period not in ('monthly', 'yearly') then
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

-- 5. Overview (definition of 20261104000000 + the new fields) ---------------------------------------------------

create or replace function public.get_subscription_overview(p_today date default null)
returns json
language sql
stable
set search_path = ''
as $$
  with params as (select coalesce(p_today, public.subscription_today()) as today)
  select json_build_object(
    'today', (select today from params),
    'subscriptions', coalesce((
      select json_agg(json_build_object(
        'id', s.id, 'service_id', s.service_id, 'name', s.name, 'plan', s.plan, 'amount', s.amount,
        'currency', s.currency, 'usd_amount', s.usd_amount,
        'period', s.period, 'next_charge_on', s.next_charge_on, 'account_id', s.account_id,
        'account_name', a.name, 'account_kind', a.kind, 'category_id', s.category_id, 'remind', s.remind,
        'status', s.status, 'paused_at', s.paused_at, 'cancelled_at', s.cancelled_at, 'created_at', s.created_at
      ) order by s.created_at)
      from public.subscriptions s
      join public.accounts a on a.id = s.account_id
    ), '[]'::json),
    'charges', coalesce((
      select json_agg(x order by x.due_on desc, x.created_at desc) from (
        select c.id, c.subscription_id, c.due_on, c.amount, c.status, c.transaction_id, c.linked_transaction_id,
               c.failure_reason, c.balance_after, c.negative_balance, c.over_limit, c.reverted_at, c.created_at,
               c.original_amount, c.original_currency, c.fx_rate, c.fx_rate_day, c.fx_estimated,
               (c.status = 'posted' and tx.status = 'voided') as voided_elsewhere,
               case when c.status = 'posted' and not c.duplicate_dismissed and tx.status = 'posted' then (
                 select json_build_object('id', d.id, 'occurred_on', d.occurred_on, 'note', d.note, 'amount', d.amount)
                 from public.transactions d
                 where d.owner_id = c.owner_id and d.kind = 'expense' and d.status = 'posted'
                   and d.account_id = tx.account_id and d.amount = c.amount
                   and d.occurred_on between c.due_on - 3 and c.due_on + 3
                   and d.id <> c.transaction_id
                   and not exists (select 1 from public.subscription_charges o
                                   where o.transaction_id = d.id or o.linked_transaction_id = d.id)
                   and not exists (select 1 from public.fixed_expense_payments fp
                                   where fp.transaction_id = d.id and fp.status = 'posted')
                 order by abs(d.occurred_on - c.due_on), d.created_at
                 limit 1
               ) end as possible_duplicate
        from public.subscription_charges c
        left join public.transactions tx on tx.id = c.transaction_id
        order by c.due_on desc, c.created_at desc
        limit 100
      ) x
    ), '[]'::json)
  );
$$;

revoke execute on function public.get_subscription_overview(date) from public, anon;
grant execute on function public.get_subscription_overview(date) to authenticated;

-- 6. Push text: "US$ 20 (≈ $27.000)" -------------------------------------------------------------------------------

-- "US$ 20" or "US$ 1.234,50" (same convention as private.format_ars).
create or replace function private.format_usd(p_amount numeric)
returns text
language sql
immutable
set search_path = pg_catalog, pg_temp
as $$
  select 'US$ ' || regexp_replace(trunc(abs(p_amount))::text, '(\d)(?=(\d{3})+$)', '\1.', 'g')
         || case when abs(p_amount) <> trunc(abs(p_amount))
                 then ',' || lpad(((abs(p_amount) - trunc(abs(p_amount))) * 100)::int::text, 2, '0')
                 else '' end;
$$;
revoke execute on function private.format_usd(numeric) from public, anon, authenticated;

create or replace function private.push_subscription_charged()
returns trigger
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_today date := (now() at time zone 'America/Argentina/Buenos_Aires')::date;
  v_name text;
  v_account_kind text;
  v_account_name text;
  v_title text;
  v_body text;
  v_amount text;
begin
  -- Old catch-up charges (after an outage) are registered silently: only today's or yesterday's are news.
  if new.due_on < v_today - 1 or new.transaction_id is null then
    return new;
  end if;
  if not private.recurring_push_ok(new.owner_id) then
    return new;
  end if;
  select s.name, a.kind, a.name into v_name, v_account_kind, v_account_name
  from public.subscriptions s join public.accounts a on a.id = s.account_id
  where s.id = new.subscription_id;
  if v_name is null then
    return new;
  end if;
  insert into private.recurring_push_log (kind, ref_id, due_on, user_id)
  values ('sub_charged', new.id, new.due_on, new.owner_id)
  on conflict do nothing;
  if not found then
    return new;
  end if;
  if private.recurring_hide_details(new.owner_id) then
    v_title := 'Registré un pago';
    v_body := 'Ya podés verlo en Movimientos.';
  else
    v_amount := case when new.original_amount is not null
                     then private.format_usd(new.original_amount) || ' (≈ ' || private.format_ars(new.amount) || ')'
                     else private.format_ars(new.amount) end;
    v_title := '¡' || private.clean_push_text(v_name) || ' registrado!';
    v_body := case
      when v_account_kind = 'credit_card'
        then 'Registré tu gasto de ' || v_amount || ' como consumo de tu tarjeta ' || private.clean_push_text(v_account_name)
             || '. Ya podés verlo en Movimientos'
      else 'Registré tu gasto de ' || v_amount || ' y lo descontué de tu saldo disponible. Ya podés verlo en Movimientos'
    end;
  end if;
  perform private.run_push_cron(
    jsonb_build_object(
      'kind', 'reminder',
      'title', v_title,
      'body', v_body,
      'audience', 'user',
      'user_id', new.owner_id,
      'url', '/actividad?mov=' || new.transaction_id || '&aviso=charged:' || new.id
    ),
    'recurring_push_enabled'
  );
  return new;
exception when others then
  -- A failed notice must never undo or block the charge it is about.
  return new;
end;
$$;
revoke all on function private.push_subscription_charged() from public, anon, authenticated;

-- 7. Switch + scheduled call --------------------------------------------------------------------------------------

insert into public.admin_settings (key, enabled) values ('dollar_rate_refresh_enabled', true)
on conflict (key) do nothing;

-- Fires one async pg_net request to refresh-dollar-card-rate. Returns the request id, or NULL when it did nothing:
-- switch off, or the URL / secret is not stored yet. Same shape as private.run_price_refresh_cron().
create or replace function private.run_dollar_rate_cron()
returns bigint
language plpgsql
volatile
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_enabled boolean;
  v_url text;
  v_secret text;
begin
  select s.enabled into v_enabled from public.admin_settings s where s.key = 'dollar_rate_refresh_enabled';
  if coalesce(v_enabled, true) is not true then
    return null;
  end if;
  select value into v_url from private.app_secrets where name = 'supabase_url';
  select value into v_secret from private.app_secrets where name = 'dollar_rate_cron_secret';
  if v_url is null or v_secret is null then
    return null;
  end if;
  return net.http_post(
    url := rtrim(v_url, '/') || '/functions/v1/refresh-dollar-card-rate',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-moni-dollar-rate-secret', v_secret),
    body := jsonb_build_object('job', 'refresh_dollar_rate'),
    timeout_milliseconds := 30000
  );
end;
$$;

revoke all on function private.run_dollar_rate_cron() from public, anon, authenticated;

do $$
begin
  if to_regclass('cron.job') is not null then
    perform cron.unschedule(j.jobid) from cron.job j where j.jobname = 'moni-dollar-rate-refresh';
    -- 11:30, 13:30 and 15:30 UTC = 08:30, 10:30 and 12:30 in Argentina (UTC-3, no daylight saving). The function
    -- skips the fetch when the day already has a rate, so the later runs are only retries.
    perform cron.schedule('moni-dollar-rate-refresh', '30 11,13,15 * * *', $job$ select private.run_dollar_rate_cron() $job$);
  end if;
end $$;

commit;
