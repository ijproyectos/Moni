-- Mercado Pago import: persist fund transfers that the double-count guard decided NOT to import.
--
-- Why: a "Transferencia enviada" paid from a bank reaches payments/search only as its funding leg (operation_fund, payer =
-- collector = owner). mp-sync imports it as an expense unless it only topped up the MP account for a payment that is already
-- imported (same amount, fund up to 15 minutes before / 2 minutes after the spend). That skip decision must survive the run:
-- otherwise a later run (2-day overlap, a window that splits fund and spend, a date_last_updated change) could import the
-- same fund as a second expense. The decision is stored as mp_imported_payments.outcome = 'skipped_fund' with no movement
-- (transaction_id null); import_mp_payments treats any seen row other than 'posted' as skipped, so the fund is never posted
-- or voided afterwards.
--
--   1. mp_imported_payments.outcome CHECK gains 'skipped_fund' (the inline CHECK is found by definition, dropped and re-added).
--   2. public.record_mp_skipped_funds(p_owner, p_rows): service_role only. Inserts one 'skipped_fund' row per fund;
--      an existing payment_id is left untouched (ON CONFLICT DO NOTHING). Returns the number of rows inserted.
--
-- Additive and idempotent, one transaction. Apply AFTER 20261230000000. NOT applied in production.
-- Rollback:
--   drop function public.record_mp_skipped_funds(uuid, jsonb);
--   delete from public.mp_imported_payments where outcome = 'skipped_fund';
--   (then drop the outcome CHECK by definition and re-add it with ('posted', 'voided', 'skipped_subscription', 'needs_review'))

begin;

-- 1. Outcome CHECK ------------------------------------------------------------------------------------------------------------------
-- Created inline in 20261112000000: find it by definition instead of assuming its name.
do $$
declare
  c record;
begin
  for c in
    select con.conname from pg_constraint con
    where con.conrelid = 'public.mp_imported_payments'::regclass and con.contype = 'c'
      and pg_get_constraintdef(con.oid) like '%skipped_subscription%'
  loop
    execute format('alter table public.mp_imported_payments drop constraint %I', c.conname);
  end loop;
end $$;
alter table public.mp_imported_payments add constraint mp_imported_payments_outcome_check
  check (outcome in ('posted', 'voided', 'skipped_subscription', 'needs_review', 'skipped_fund'));

-- 2. Record RPC ---------------------------------------------------------------------------------------------------------------------
-- p_rows: jsonb array (1..100) of {payment_id, status, amount, date_approved, date_created}. Every row must be valid, otherwise
-- the whole call raises 'invalid_payload' and nothing is stored (mp-sync then does not import the fund and retries next run).
-- occurred_on = Buenos Aires date of coalesce(date_approved, date_created), like import_mp_payments.
create or replace function public.record_mp_skipped_funds(p_owner uuid, p_rows jsonb)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  r jsonb;
  v_id text;
  v_status text;
  v_amount numeric(14, 2);
  v_date date;
  v_written int := 0;
  v_rows int;
begin
  if p_owner is null or p_rows is null or jsonb_typeof(p_rows) <> 'array' then
    raise exception 'invalid_payload' using errcode = '22023';
  end if;
  if jsonb_array_length(p_rows) > 100 then
    raise exception 'too_many_rows' using errcode = '22023';
  end if;
  if not exists (select 1 from auth.users u where u.id = p_owner) then
    raise exception 'invalid_payload' using errcode = '22023';
  end if;

  for r in select value from jsonb_array_elements(p_rows) loop
    if jsonb_typeof(r) <> 'object'
       or coalesce(jsonb_typeof(r -> 'payment_id'), '') <> 'string'
       or coalesce(jsonb_typeof(r -> 'status'), '') <> 'string'
       or coalesce(jsonb_typeof(r -> 'amount'), '') <> 'number' then
      raise exception 'invalid_payload' using errcode = '22023';
    end if;
    v_id := btrim(r ->> 'payment_id');
    v_status := r ->> 'status';
    if char_length(v_id) not between 1 and 100 or char_length(v_status) not between 1 and 40
       or (r ->> 'amount')::numeric <= 0 or (r ->> 'amount')::numeric >= 1e12 then
      raise exception 'invalid_payload' using errcode = '22023';
    end if;
    v_amount := (r ->> 'amount')::numeric(14, 2);
    begin
      v_date := (coalesce(nullif(r ->> 'date_approved', ''), nullif(r ->> 'date_created', ''))::timestamptz
                 at time zone 'America/Argentina/Buenos_Aires')::date;
    exception when others then
      v_date := null;
    end;
    if v_date is null then
      raise exception 'invalid_payload' using errcode = '22023';
    end if;

    insert into public.mp_imported_payments
      (payment_id, owner_id, transaction_id, mp_status, outcome, amount, occurred_on, merchant, operation_type)
    values (v_id, p_owner, null, v_status, 'skipped_fund', v_amount, v_date, 'Transferencia enviada', 'operation_fund')
    on conflict (payment_id) do nothing;
    get diagnostics v_rows = row_count;
    v_written := v_written + v_rows;
  end loop;

  return v_written;
end;
$$;

revoke execute on function public.record_mp_skipped_funds(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.record_mp_skipped_funds(uuid, jsonb) to service_role;

commit;
