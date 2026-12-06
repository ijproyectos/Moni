-- Mercado Pago import: bounded, privacy-safe DIAGNOSTIC of payments that mp-sync dropped.
--
-- Why: the owner sees real MP transfers that are not imported while similar ones are, and dropped payments were never stored, so the
-- real reason (operation_type, status, poi type, payer/collector side) was invisible. mp-sync now reports a sample of the dropped
-- payments (reasons operation_type, status, not_payer, collector_is_me, other) through public.record_mp_dropped_payments.
--
-- Privacy: technical fields ONLY. No merchant, description, counterparty name, email or any free text is stored (text columns are
-- capped at 64 chars; payer/collector are reduced to booleans "is the owner"). Rows older than 30 days are purged on every call.
-- Access: private schema table, RLS on, no grants to anon/authenticated; the RPC is executable by service_role only.
-- Kill switch: admin_settings.key = 'mp_dropped_diagnostic_enabled' (no row = enabled; enabled = false = the RPC writes nothing):
--   insert into public.admin_settings (key, enabled) values ('mp_dropped_diagnostic_enabled', false)
--     on conflict (key) do update set enabled = false, updated_at = now();
-- Read the diagnostic (service role / SQL editor):
--   select reason, operation_type, status, poi_type, count(*) from private.mp_dropped_payments group by 1, 2, 3, 4 order by 5 desc;
--
-- Additive and idempotent, one transaction. Apply AFTER 20261229000000. NOT applied in production.
-- Rollback:
--   drop function public.record_mp_dropped_payments(uuid, jsonb);
--   drop table private.mp_dropped_payments;
--   delete from public.admin_settings where key = 'mp_dropped_diagnostic_enabled';

begin;

create table if not exists private.mp_dropped_payments (
  payment_id text not null check (char_length(payment_id) between 1 and 64),
  owner_id uuid not null references auth.users (id) on delete cascade,
  reason text not null check (reason in ('not_payer', 'collector_is_me', 'not_ars', 'status', 'operation_type', 'before_import_since', 'other')),
  operation_type text check (char_length(operation_type) <= 64),
  status text check (char_length(status) <= 64),
  poi_type text check (char_length(poi_type) <= 64),
  payer_is_me boolean,
  collector_is_me boolean,
  currency text check (char_length(currency) <= 64),
  amount numeric(14, 2),
  date_created timestamptz,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  seen_count int not null default 1,
  primary key (owner_id, payment_id)
);
create index if not exists mp_dropped_payments_last_seen_idx on private.mp_dropped_payments (owner_id, last_seen_at);
alter table private.mp_dropped_payments enable row level security;
revoke all on table private.mp_dropped_payments from public, anon, authenticated;

-- p_rows: jsonb array of {payment_id, reason, operation_type, status, poi_type, payer_is_me, collector_is_me, currency, amount,
-- date_created}. Returns the number of rows written. More than 100 rows raises 'too_many_rows'; invalid rows are skipped.
create or replace function public.record_mp_dropped_payments(p_owner uuid, p_rows jsonb)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_written int := 0;
begin
  if p_owner is null or p_rows is null or jsonb_typeof(p_rows) <> 'array' then
    return 0;
  end if;
  if not coalesce((select s.enabled from public.admin_settings s where s.key = 'mp_dropped_diagnostic_enabled'), true) then
    return 0;
  end if;
  if jsonb_array_length(p_rows) > 100 then
    raise exception 'too_many_rows';
  end if;
  if not exists (select 1 from auth.users u where u.id = p_owner) then
    return 0;
  end if;

  with src as (
    select e.value as r
    from jsonb_array_elements(p_rows) e
    where jsonb_typeof(e.value) = 'object'
  ), parsed as (
    select
      r ->> 'payment_id' as payment_id,
      r ->> 'reason' as reason,
      case when jsonb_typeof(r -> 'operation_type') = 'string' then r ->> 'operation_type' end as operation_type,
      case when jsonb_typeof(r -> 'status') = 'string' then r ->> 'status' end as status,
      case when jsonb_typeof(r -> 'poi_type') = 'string' then r ->> 'poi_type' end as poi_type,
      case when jsonb_typeof(r -> 'payer_is_me') = 'boolean' then (r ->> 'payer_is_me')::boolean end as payer_is_me,
      case when jsonb_typeof(r -> 'collector_is_me') = 'boolean' then (r ->> 'collector_is_me')::boolean end as collector_is_me,
      case when jsonb_typeof(r -> 'currency') = 'string' then r ->> 'currency' end as currency,
      case when jsonb_typeof(r -> 'amount') = 'number' and abs((r ->> 'amount')::numeric) < 1e12
           then round((r ->> 'amount')::numeric, 2) end as amount,
      case when jsonb_typeof(r -> 'date_created') = 'string'
                and (r ->> 'date_created') ~ '^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}(:?\d{2})?)$'
           then (r ->> 'date_created')::timestamptz end as date_created
    from src
  ), valid as (
    select distinct on (payment_id) *
    from parsed
    where payment_id is not null and char_length(payment_id) between 1 and 64
      and reason in ('not_payer', 'collector_is_me', 'not_ars', 'status', 'operation_type', 'before_import_since', 'other')
      and coalesce(char_length(operation_type), 0) <= 64
      and coalesce(char_length(status), 0) <= 64
      and coalesce(char_length(poi_type), 0) <= 64
      and coalesce(char_length(currency), 0) <= 64
    order by payment_id
  ), up as (
    insert into private.mp_dropped_payments as d
      (payment_id, owner_id, reason, operation_type, status, poi_type, payer_is_me, collector_is_me, currency, amount, date_created)
    select payment_id, p_owner, reason, operation_type, status, poi_type, payer_is_me, collector_is_me, currency, amount, date_created
    from valid
    on conflict (owner_id, payment_id) do update
      set last_seen_at = now(), seen_count = d.seen_count + 1, reason = excluded.reason, status = excluded.status
    returning 1
  )
  select count(*)::int into v_written from up;

  -- Bounded retention: at most 500 expired rows of this owner per call.
  delete from private.mp_dropped_payments d
  where d.ctid in (
    select x.ctid from private.mp_dropped_payments x
    where x.owner_id = p_owner and x.last_seen_at < now() - interval '30 days'
    limit 500
  );

  return v_written;
end;
$$;

revoke execute on function public.record_mp_dropped_payments(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.record_mp_dropped_payments(uuid, jsonb) to service_role;

commit;
