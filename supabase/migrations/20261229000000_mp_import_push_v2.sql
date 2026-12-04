-- Mercado Pago import: restore the poison-row quarantine and replace the dead per-row push with ONE summary push per import call.
--
-- Background (three earlier definitions of public.import_mp_payments):
--   * 20261112000100_mp_import_rpc.sql      base body.
--   * 20261112000400_mp_import_poison_rows.sql  base + quarantine (public.mp_import_failures, 3rd failed run -> needs_review).
--   * 20261124000000_mp_import_push.sql      base + per-row push. It was written from the 000100 body, so it silently DROPPED the
--     quarantine (regression), and its push never arrived: kind 'expense' is rejected by push-send (allowed kinds: maintenance,
--     feedback, news, reminder, plus_expiry, support). It also ignored Plus/device/suspension/prefs/hide_details and fired per row.
--
-- This migration:
--   1. Re-issues import_mp_payments on the 000400 body (quarantine, idempotency, outcomes, Plus requirement, advisory lock, 200 max,
--      signature, return shape and grants unchanged) WITHOUT the per-row push. The only addition inside the loop is collecting the
--      regular payments that were posted as new expenses (id, transaction, amount, merchant, payment time) for the summary push.
--   2. At the END of every call, one best-effort summary push (private.mp_import_push), wrapped in its own begin/exception block: it
--      can never break or roll back the import, and nothing is logged. Rules (evaluated against an explicit clock p_now):
--        - candidates: rows posted as NEW expenses in this call with operation_type 'regular_payment' only (money_transfer is posted
--          as before but never pushed: the counterparty name would end up in push_messages.body, visible to admins), whose approval
--          (else creation) time is within 36 h;
--        - backfill guard (counts only this call's new candidates, never pending ones): more than 20, or a fresh connection
--          (created or consented < 1 h ago, or never synced). NOTE: mp_connections.updated_at is NOT used: claim_mp_sync_batch and
--          token refresh bump it on every cron run;
--        - gate: private.recurring_push_base_ok (Plus + push device + not suspended) and notice_prefs_extra.mp_import_push not false;
--        - kill switch: admin_settings 'mp_expense_push_enabled' (no row = on);
--        - quiet hours: only 08:00-22:59 America/Argentina/Buenos_Aires (private.in_push_hours);
--        - throttle: no push if the last one to that user was < 10 minutes ago (private.mp_import_push_state).
--      PENDING: mp-sync calls import_mp_payments once per MP search page, so page 2 would always hit the throttle. When (and only when)
--      the decision is quiet_hours or throttled, the candidates are stored in private.mp_import_push_log with sent_at NULL. The next
--      call that passes every check sends ONE summary covering its new candidates plus the pending rows still within 36 h, and marks
--      them all sent. Pending rows older than 36 h are never announced. Dedup: payment_id is the PK, so a payment is pushed at most once.
--      KNOWN LIMIT: pending rows are flushed only when a later import call happens (every mp-sync run calls the RPC; no extra cron).
--      Text (kind 'reminder'): 1 row -> 'Nuevo gasto de Mercado Pago' / '<merchant> · $<amount>', url /actividad?mov=<tx>;
--      2-30 rows -> 'Nuevos gastos de Mercado Pago' / 'Registré N gastos de Mercado Pago por $<total>', url /actividad;
--      more than 30 -> count only: 'Registré N gastos de Mercado Pago. Abrí Moni para verlos.';
--      hide_details -> 'Mercado Pago' / 'Registré un gasto. Abrí Moni para verlo.' (or 'Registré N gastos. Abrí Moni para verlos.').
--   3. Preference: notice_prefs_extra.mp_import_push (default true). get_my_notice_prefs_extra() returns it as an extra column;
--      set_notice_prefs_extra gains a LAST optional parameter p_mp_import_push (null = leave unchanged). The 4-argument signature is
--      dropped (it would make 4-argument calls ambiguous); named 4-argument calls keep working through the default.
--
-- DEPLOY ORDER: apply this migration BEFORE shipping a client that sends p_mp_import_push (older servers reject the 5th argument).
-- KILL SWITCH: the key 'mp_expense_push_enabled' is REUSED from 20261124. Check production before applying:
--   select * from public.admin_settings where key = 'mp_expense_push_enabled';  -- a row with enabled = false ships the feature OFF.
-- Additive and idempotent, one transaction. Apply AFTER 20261228000000. NOT applied in production.
-- Rollback:
--   re-run the import_mp_payments definition of 20261112000400_mp_import_poison_rows.sql (keeps the quarantine, no push);
--   drop function private.mp_import_push(uuid, jsonb, timestamptz), private.in_push_hours(timestamptz);
--   drop table private.mp_import_push_log, private.mp_import_push_state;
--   drop function public.set_notice_prefs_extra(boolean, boolean, boolean, boolean, boolean), public.get_my_notice_prefs_extra();
--   re-run section 2 (get_my_notice_prefs_extra / set_notice_prefs_extra + grants) of 20261204000000_expense_notices_and_center_reads.sql;
--   alter table public.notice_prefs_extra drop column mp_import_push;

begin;

-- 1. Preference ----------------------------------------------------------------------------------------------------------------------
alter table public.notice_prefs_extra add column if not exists mp_import_push boolean not null default true;

drop function if exists public.get_my_notice_prefs_extra();
create function public.get_my_notice_prefs_extra()
returns table (expense_added_push boolean, center_payments_due boolean, center_price_changes boolean, center_budgets boolean,
               mp_import_push boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(p.expense_added_push, true), coalesce(p.center_payments_due, true),
         coalesce(p.center_price_changes, true), coalesce(p.center_budgets, true), coalesce(p.mp_import_push, true)
  from (select 1) x left join public.notice_prefs_extra p on p.user_id = (select auth.uid())
$$;

drop function if exists public.set_notice_prefs_extra(boolean, boolean, boolean, boolean);
create or replace function public.set_notice_prefs_extra(
  p_expense_added_push boolean,
  p_center_payments_due boolean,
  p_center_price_changes boolean,
  p_center_budgets boolean,
  p_mp_import_push boolean default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
begin
  if v_user is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;
  insert into public.notice_prefs_extra as e
    (user_id, expense_added_push, center_payments_due, center_price_changes, center_budgets, mp_import_push)
  values (v_user, coalesce(p_expense_added_push, true), coalesce(p_center_payments_due, true),
          coalesce(p_center_price_changes, true), coalesce(p_center_budgets, true), coalesce(p_mp_import_push, true))
  on conflict (user_id) do update
    set expense_added_push = excluded.expense_added_push, center_payments_due = excluded.center_payments_due,
        center_price_changes = excluded.center_price_changes, center_budgets = excluded.center_budgets,
        mp_import_push = coalesce(p_mp_import_push, e.mp_import_push), updated_at = now();
end;
$$;

revoke execute on function public.get_my_notice_prefs_extra(), public.set_notice_prefs_extra(boolean, boolean, boolean, boolean, boolean)
  from public, anon;
grant execute on function public.get_my_notice_prefs_extra(), public.set_notice_prefs_extra(boolean, boolean, boolean, boolean, boolean)
  to authenticated;

-- 2. Push bookkeeping (server only) -----------------------------------------------------------------------------------------------------
-- One row per announced (sent_at set) or pending (sent_at null) payment. The data columns let a later call build the summary.
create table if not exists private.mp_import_push_log (
  payment_id text primary key check (char_length(payment_id) between 1 and 100),
  user_id uuid not null references auth.users (id) on delete cascade,
  sent_at timestamptz
);
alter table private.mp_import_push_log alter column sent_at drop not null, alter column sent_at drop default;
alter table private.mp_import_push_log add column if not exists transaction_id uuid;
alter table private.mp_import_push_log add column if not exists amount numeric(14, 2);
alter table private.mp_import_push_log add column if not exists merchant text;
alter table private.mp_import_push_log add column if not exists paid_at timestamptz;
create index if not exists mp_import_push_log_pending_idx on private.mp_import_push_log (user_id) where sent_at is null;
alter table private.mp_import_push_log enable row level security;
revoke all on table private.mp_import_push_log from public, anon, authenticated;

create table if not exists private.mp_import_push_state (
  user_id uuid primary key references auth.users (id) on delete cascade,
  last_sent_at timestamptz not null
);
alter table private.mp_import_push_state enable row level security;
revoke all on table private.mp_import_push_state from public, anon, authenticated;

-- 3. Quiet hours: pushes only 08:00-22:59 in Argentina ---------------------------------------------------------------------------------
create or replace function private.in_push_hours(ts timestamptz default now())
returns boolean
language sql
stable
set search_path = ''
as $$
  select extract(hour from (ts at time zone 'America/Argentina/Buenos_Aires')) between 8 and 22;
$$;
revoke all on function private.in_push_hours(timestamptz) from public, anon, authenticated;

-- 4. Summary push decision + send ------------------------------------------------------------------------------------------------------
-- p_rows: [{payment_id, transaction_id, amount, merchant, paid_at}] = regular payments posted as NEW expenses in one import call.
-- Returns a reason code (sent, none, backfill, gated, pref_off, disabled, quiet_hours, throttled, dedup) for tests; callers ignore it.
-- It may raise (e.g. the HTTP call): the caller wraps it, and a raise rolls back its log/state writes too.
create or replace function private.mp_import_push(p_owner uuid, p_rows jsonb, p_now timestamptz default now())
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  c_fresh constant interval := interval '36 hours';
  c_backfill_max constant int := 20;
  c_detail_max constant int := 30;
  v_fresh jsonb;
  v_n int;
  v_pending int;
  v_hide boolean;
  v_count int;
  v_total numeric;
  v_one_tx uuid;
  v_one_amount numeric;
  v_one_merchant text;
  v_title text;
  v_body text;
  v_url text;
begin
  if p_owner is null then
    return 'none';
  end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then
    p_rows := '[]'::jsonb;
  end if;

  select coalesce(jsonb_agg(x.value), '[]'::jsonb) into v_fresh
  from jsonb_array_elements(p_rows) x
  where (x.value ->> 'paid_at')::timestamptz >= p_now - c_fresh;
  v_n := jsonb_array_length(v_fresh);
  select count(*)::int into v_pending
  from private.mp_import_push_log l
  where l.user_id = p_owner and l.sent_at is null and l.paid_at >= p_now - c_fresh;
  if v_n = 0 and v_pending = 0 then
    return 'none';
  end if;

  -- Backfill: a big batch or a just-linked / never-synced connection is history, not news (only this call's rows count).
  if v_n > c_backfill_max or (v_n > 0 and exists (
       select 1 from public.mp_connections c
       where c.user_id = p_owner
         and (c.created_at > p_now - interval '1 hour'
              or c.consented_at > p_now - interval '1 hour'
              or c.last_sync_at is null)
     )) then
    return 'backfill';
  end if;

  if not private.recurring_push_base_ok(p_owner) then
    return 'gated';
  end if;
  if not coalesce((select e.mp_import_push from public.notice_prefs_extra e where e.user_id = p_owner), true) then
    return 'pref_off';
  end if;
  if not coalesce((select s.enabled from public.admin_settings s where s.key = 'mp_expense_push_enabled'), true) then
    return 'disabled';
  end if;

  -- From here on every candidate is logged: as pending when the push is deferred, as sent otherwise. Existing ids are kept (dedup).
  insert into private.mp_import_push_log (payment_id, user_id, sent_at, transaction_id, amount, merchant, paid_at)
  select x.value ->> 'payment_id', p_owner, null, (x.value ->> 'transaction_id')::uuid, (x.value ->> 'amount')::numeric,
         left(x.value ->> 'merchant', 120), (x.value ->> 'paid_at')::timestamptz
  from jsonb_array_elements(v_fresh) x
  on conflict (payment_id) do nothing;

  if not private.in_push_hours(p_now) then
    return 'quiet_hours';
  end if;
  if exists (select 1 from private.mp_import_push_state st
             where st.user_id = p_owner and st.last_sent_at > p_now - interval '10 minutes') then
    return 'throttled';
  end if;

  -- Announce every pending row of this user that is still fresh (this call's new rows included) and mark them sent.
  with sent as (
    update private.mp_import_push_log l
    set sent_at = p_now
    where l.user_id = p_owner and l.sent_at is null and l.paid_at >= p_now - c_fresh
    returning l.transaction_id, l.amount, l.merchant, l.paid_at
  )
  select count(*)::int, coalesce(sum(s.amount), 0), (array_agg(s.transaction_id))[1], (array_agg(s.amount))[1],
         (array_agg(s.merchant))[1]
  into v_count, v_total, v_one_tx, v_one_amount, v_one_merchant
  from sent s;
  if v_count = 0 then
    return 'dedup';
  end if;
  v_hide := private.recurring_hide_details(p_owner);

  if v_count = 1 then
    v_url := '/actividad?mov=' || v_one_tx;
    if v_hide then
      v_title := 'Mercado Pago';
      v_body := 'Registré un gasto. Abrí Moni para verlo.';
    else
      v_title := 'Nuevo gasto de Mercado Pago';
      v_body := coalesce(nullif(private.clean_push_text(v_one_merchant), ''), 'Mercado Pago') || ' · ' || private.format_ars(v_one_amount);
    end if;
  else
    v_url := '/actividad';
    if v_hide then
      v_title := 'Mercado Pago';
      v_body := 'Registré ' || v_count || ' gastos. Abrí Moni para verlos.';
    elsif v_count > c_detail_max then
      v_title := 'Nuevos gastos de Mercado Pago';
      v_body := 'Registré ' || v_count || ' gastos de Mercado Pago. Abrí Moni para verlos.';
    else
      v_title := 'Nuevos gastos de Mercado Pago';
      v_body := 'Registré ' || v_count || ' gastos de Mercado Pago por ' || private.format_ars(v_total);
    end if;
  end if;

  insert into private.mp_import_push_state (user_id, last_sent_at) values (p_owner, p_now)
  on conflict (user_id) do update set last_sent_at = excluded.last_sent_at;

  perform private.run_push_cron(
    jsonb_build_object(
      'kind', 'reminder',
      'title', v_title,
      'body', v_body,
      'audience', 'user',
      'user_id', p_owner,
      'url', v_url
    ),
    'mp_expense_push_enabled'
  );
  return 'sent';
end;
$$;
revoke all on function private.mp_import_push(uuid, jsonb, timestamptz) from public, anon, authenticated;

-- 5. import_mp_payments: 20261112000400 body (quarantine restored), per-row push removed, one summary push at the end ------------------
create or replace function public.import_mp_payments(p_owner uuid, p_payments jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  c_max_attempts constant int := 3;
  v_account uuid;
  v_fallback uuid;
  v_posted int := 0;
  v_voided int := 0;
  v_skipped int := 0;
  v_review int := 0;
  v_failed int := 0;
  p jsonb;
  v_id text;
  v_status text;
  v_op text;
  v_amount numeric(14, 2);
  v_date date;
  v_merchant text;
  v_cat uuid;
  v_tx uuid;
  v_sub uuid;
  v_seen public.mp_imported_payments;
  v_attempts int;
  v_quarantined boolean;
  v_new_rows jsonb := '[]'::jsonb;
begin
  if p_owner is null or p_payments is null or jsonb_typeof(p_payments) <> 'array' then
    raise exception 'invalid_payload' using errcode = '22023';
  end if;
  if jsonb_array_length(p_payments) > 200 then
    raise exception 'invalid_payload' using errcode = '22023';
  end if;
  if not public.is_plus_user(p_owner) then
    raise exception 'plus_required' using errcode = '54000';
  end if;

  -- One import per user at a time (concurrent runs queue here; dedupe keeps the second one idempotent).
  perform pg_advisory_xact_lock(hashtextextended('mp_import:' || p_owner::text, 0));

  select a.id into v_account
  from public.mp_connections c
  join public.accounts a on a.id = c.account_id and a.owner_id = p_owner and a.archived_at is null
  where c.user_id = p_owner;
  if v_account is null then
    raise exception 'account_unavailable' using errcode = '23503';
  end if;

  select c.id into v_fallback
  from public.categories c
  where c.owner_id = p_owner and c.kind = 'expense' and c.archived_at is null
  order by (lower(c.name) = 'otros') desc, c.created_at, c.id
  limit 1;

  for p in select value from jsonb_array_elements(p_payments) loop
    v_id := null;
    v_status := null;
    v_op := null;
    v_amount := null;
    v_date := null;
    v_merchant := null;
    begin
      v_id := nullif(btrim(p ->> 'payment_id'), '');
      if v_id is null then
        raise exception 'invalid_payment' using errcode = '22023';
      end if;
      v_status := coalesce(p ->> 'status', '');
      v_op := coalesce(p ->> 'operation_type', '');

      select * into v_seen from public.mp_imported_payments m where m.payment_id = v_id for update;

      if found then
        if v_seen.owner_id <> p_owner then
          raise exception 'invalid_payment' using errcode = '22023';
        end if;
        if v_status in ('refunded', 'charged_back', 'cancelled') and v_seen.outcome = 'posted' then
          if v_seen.edited_at is null and not exists (
               select 1 from public.subscription_charges x
               where x.transaction_id = v_seen.transaction_id or x.linked_transaction_id = v_seen.transaction_id
             ) and not exists (
               select 1 from public.fixed_expense_payments f
               where f.transaction_id = v_seen.transaction_id and f.status = 'posted'
             ) then
            update public.transactions set status = 'voided'
            where id = v_seen.transaction_id and status = 'posted';
            update public.mp_imported_payments
            set outcome = 'voided', mp_status = v_status, updated_at = now()
            where payment_id = v_id;
            v_voided := v_voided + 1;
          else
            update public.mp_imported_payments
            set outcome = 'needs_review', mp_status = v_status, updated_at = now()
            where payment_id = v_id;
            v_review := v_review + 1;
          end if;
        else
          v_skipped := v_skipped + 1;
        end if;
        continue;
      end if;

      -- Unseen payment: only approved ones are ever stored.
      if v_status <> 'approved' or v_op not in ('regular_payment', 'money_transfer', 'recurring_payment') then
        v_skipped := v_skipped + 1;
        continue;
      end if;

      v_amount := (p ->> 'amount')::numeric(14, 2);
      v_date := (coalesce(nullif(p ->> 'date_approved', ''), p ->> 'date_created')::timestamptz
                 at time zone 'America/Argentina/Buenos_Aires')::date;
      if v_date is null then
        raise exception 'invalid_payment' using errcode = '22023';
      end if;
      v_merchant := nullif(btrim(p ->> 'merchant'), '');

      if v_op = 'recurring_payment' then
        v_sub := null;
        select s.id into v_sub
        from public.subscriptions s
        where s.owner_id = p_owner and s.status = 'active' and s.amount = v_amount
          and (s.next_charge_on between v_date - 3 and v_date + 3
               or exists (select 1 from public.subscription_charges c
                          where c.subscription_id = s.id and c.due_on between v_date - 3 and v_date + 3))
        order by abs(s.next_charge_on - v_date), s.created_at
        limit 1;
        if v_sub is null then
          v_skipped := v_skipped + 1;
        else
          insert into public.mp_imported_payments
            (payment_id, owner_id, mp_status, outcome, amount, occurred_on, merchant, operation_type,
             suggested_subscription_id)
          values (v_id, p_owner, v_status, 'skipped_subscription', v_amount, v_date, left(v_merchant, 120), v_op, v_sub);
          v_skipped := v_skipped + 1;
        end if;
        continue;
      end if;

      -- The model-chosen category is re-validated: the owner's own, active, expense kind.
      v_cat := null;
      if (p ->> 'category_id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
        select c.id into v_cat
        from public.categories c
        where c.id = (p ->> 'category_id')::uuid and c.owner_id = p_owner and c.kind = 'expense'
          and c.archived_at is null;
      end if;
      v_cat := coalesce(v_cat, v_fallback);
      if v_cat is null then
        raise exception 'category_unavailable' using errcode = '23503';
      end if;

      insert into public.transactions (owner_id, account_id, category_id, kind, amount, occurred_on, note)
      values (p_owner, v_account, v_cat, 'expense', v_amount, v_date, left(v_merchant, 200))
      returning id into v_tx;
      insert into public.mp_imported_payments
        (payment_id, owner_id, transaction_id, mp_status, outcome, amount, occurred_on, merchant, operation_type)
      values (v_id, p_owner, v_tx, v_status, 'posted', v_amount, v_date, left(v_merchant, 120), v_op);
      delete from public.mp_import_failures f where f.payment_id = v_id and f.owner_id = p_owner;
      -- Candidate for the summary push: new posted regular payments only (never money_transfer: counterparty names stay out of
      -- push bodies). The push itself filters by payment time.
      if v_op = 'regular_payment' then
        v_new_rows := v_new_rows || jsonb_build_array(jsonb_build_object(
          'payment_id', v_id, 'transaction_id', v_tx, 'amount', v_amount, 'merchant', v_merchant,
          'paid_at', coalesce(nullif(p ->> 'date_approved', ''), p ->> 'date_created')::timestamptz));
      end if;
      v_posted := v_posted + 1;
    exception when others then
      -- The sub-transaction above is rolled back. Neither the payload nor the message is logged (privacy, R2.8).
      -- Count the failure; from the c_max_attempts-th consecutive failed run the payment is quarantined.
      v_quarantined := false;
      if v_id is not null then
        begin
          insert into public.mp_import_failures as f (payment_id, owner_id)
          values (v_id, p_owner)
          on conflict (payment_id) do update
            set attempts = least(f.attempts + 1, 1000), updated_at = now()
            where f.owner_id = p_owner
          returning f.attempts into v_attempts;

          if v_attempts >= c_max_attempts then
            -- Re-read what can still be read; whatever cannot be parsed falls back to a neutral value.
            begin v_amount := (p ->> 'amount')::numeric(14, 2); exception when others then v_amount := null; end;
            begin
              v_date := (coalesce(nullif(p ->> 'date_approved', ''), p ->> 'date_created')::timestamptz
                         at time zone 'America/Argentina/Buenos_Aires')::date;
            exception when others then v_date := null; end;
            v_merchant := nullif(btrim(p ->> 'merchant'), '');
            if exists (select 1 from public.mp_imported_payments m where m.payment_id = v_id) then
              update public.mp_imported_payments m
              set outcome = 'needs_review', updated_at = now()
              where m.payment_id = v_id and m.owner_id = p_owner and m.outcome = 'posted';
            else
              insert into public.mp_imported_payments
                (payment_id, owner_id, transaction_id, mp_status, outcome, amount, occurred_on, merchant, operation_type)
              values (v_id, p_owner, null, left(coalesce(nullif(v_status, ''), 'unknown'), 40), 'needs_review',
                      greatest(coalesce(v_amount, 0), 0), coalesce(v_date, current_date), left(v_merchant, 120),
                      nullif(v_op, ''));
            end if;
            delete from public.mp_import_failures f where f.payment_id = v_id and f.owner_id = p_owner;
            v_quarantined := true;
          end if;
        exception when others then
          v_quarantined := false;
        end;
      end if;
      if v_quarantined then
        v_review := v_review + 1;
      else
        v_failed := v_failed + 1;
      end if;
    end;
  end loop;

  -- One best-effort summary push per call (also flushes pending rows): its own sub-transaction, so it can never break or roll
  -- back the import.
  begin
    perform private.mp_import_push(p_owner, v_new_rows, now());
  exception when others then
    null;
  end;

  return jsonb_build_object('posted', v_posted, 'voided', v_voided, 'skipped', v_skipped,
                            'needs_review', v_review, 'failed', v_failed);
end;
$$;

revoke execute on function public.import_mp_payments(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.import_mp_payments(uuid, jsonb) to service_role;

commit;
