-- pgTAP: public.record_mp_dropped_payments + private.mp_dropped_payments (after 20261230000000_mp_dropped_payments_diagnostic.sql).
begin;
create extension if not exists pgtap with schema extensions;

select plan(23);

insert into auth.users (id, email) values
  ('aaaaaaaa-0000-0000-0000-000000000001', 'dp1@example.com'),
  ('aaaaaaaa-0000-0000-0000-000000000002', 'dp2@example.com');
delete from public.admin_settings where key = 'mp_dropped_diagnostic_enabled';

create function pg_temp.row(n int, reason text default 'operation_type') returns jsonb language sql as $$
  select jsonb_build_object('payment_id', 'p' || n, 'reason', reason, 'operation_type', 'account_fund', 'status', 'approved',
    'poi_type', 'BANK_TRANSFER', 'payer_is_me', true, 'collector_is_me', false, 'currency', 'ARS', 'amount', 1234.5,
    'date_created', '2026-12-01T10:00:00.000-03:00') $$;
create function pg_temp.cnt(u uuid) returns int language sql as $$
  select count(*)::int from private.mp_dropped_payments where owner_id = u $$;

-- Upsert idempotency
select is(public.record_mp_dropped_payments('aaaaaaaa-0000-0000-0000-000000000001', jsonb_build_array(pg_temp.row(1), pg_temp.row(2))),
  2, 'first call writes 2 rows');
select is(pg_temp.cnt('aaaaaaaa-0000-0000-0000-000000000001'), 2, '2 rows stored');
select is(public.record_mp_dropped_payments('aaaaaaaa-0000-0000-0000-000000000001', jsonb_build_array(pg_temp.row(1, 'status'))),
  1, 'replay upserts');
select is(pg_temp.cnt('aaaaaaaa-0000-0000-0000-000000000001'), 2, 'replay creates no duplicate');
select is((select seen_count from private.mp_dropped_payments where payment_id = 'p1'), 2, 'seen_count incremented');
select is((select reason from private.mp_dropped_payments where payment_id = 'p1'), 'status', 'reason updated on conflict');
select is((select seen_count from private.mp_dropped_payments where payment_id = 'p2'), 1, 'untouched row keeps seen_count 1');
select is((select amount from private.mp_dropped_payments where payment_id = 'p2'), 1234.50::numeric, 'amount stored');
select is((select poi_type from private.mp_dropped_payments where payment_id = 'p2'), 'BANK_TRANSFER', 'poi_type stored');

-- Same payment twice in one call does not fail
select is(public.record_mp_dropped_payments('aaaaaaaa-0000-0000-0000-000000000002', jsonb_build_array(pg_temp.row(9), pg_temp.row(9))),
  1, 'duplicate ids in one call collapse');

-- Validation: bad reason / too long text / non-object are skipped
select is(public.record_mp_dropped_payments('aaaaaaaa-0000-0000-0000-000000000002', jsonb_build_array(
  pg_temp.row(20, 'bogus'),
  pg_temp.row(21) || jsonb_build_object('status', repeat('x', 65)),
  to_jsonb('junk'::text),
  pg_temp.row(22))), 1, 'invalid reason, oversized text and non-objects are skipped');
select is((select count(*)::int from private.mp_dropped_payments where payment_id in ('p20', 'p21')), 0, 'skipped rows not stored');
select throws_ok($$ insert into private.mp_dropped_payments (payment_id, owner_id, reason)
  values ('x', 'aaaaaaaa-0000-0000-0000-000000000001', 'bogus') $$, '23514', null, 'table check rejects unknown reason');

-- 100-row cap
select throws_ok(format($f$ select public.record_mp_dropped_payments('aaaaaaaa-0000-0000-0000-000000000002', %L::jsonb) $f$,
  (select jsonb_agg(pg_temp.row(i)) from generate_series(1000, 1100) i)), 'P0001', 'too_many_rows', '101 rows are rejected');
select is(public.record_mp_dropped_payments('aaaaaaaa-0000-0000-0000-000000000002',
  (select jsonb_agg(pg_temp.row(i)) from generate_series(2000, 2099) i)), 100, '100 rows are accepted');

-- Purge older than 30 days (only this owner)
update private.mp_dropped_payments set last_seen_at = now() - interval '31 days'
  where owner_id = 'aaaaaaaa-0000-0000-0000-000000000002' and payment_id in ('p9', 'p22');
update private.mp_dropped_payments set last_seen_at = now() - interval '31 days'
  where owner_id = 'aaaaaaaa-0000-0000-0000-000000000001' and payment_id = 'p2';
select public.record_mp_dropped_payments('aaaaaaaa-0000-0000-0000-000000000002', jsonb_build_array(pg_temp.row(3000)));
select is((select count(*)::int from private.mp_dropped_payments where owner_id = 'aaaaaaaa-0000-0000-0000-000000000002' and payment_id in ('p9', 'p22')),
  0, 'expired rows of the owner are purged');
select is((select count(*)::int from private.mp_dropped_payments where payment_id = 'p2'), 1, 'other owner rows are not purged');

-- Kill switch
insert into public.admin_settings (key, enabled) values ('mp_dropped_diagnostic_enabled', false);
select is(public.record_mp_dropped_payments('aaaaaaaa-0000-0000-0000-000000000001', jsonb_build_array(pg_temp.row(77))), 0, 'kill switch off returns 0');
select is((select count(*)::int from private.mp_dropped_payments where payment_id = 'p77'), 0, 'kill switch off writes nothing');
delete from public.admin_settings where key = 'mp_dropped_diagnostic_enabled';

-- Cascade
delete from auth.users where id = 'aaaaaaaa-0000-0000-0000-000000000002';
select is(pg_temp.cnt('aaaaaaaa-0000-0000-0000-000000000002'), 0, 'user deletion cascades');

-- Privileges
select is(has_function_privilege('anon', 'public.record_mp_dropped_payments(uuid, jsonb)', 'execute'), false, 'anon cannot execute');
select is(has_function_privilege('authenticated', 'public.record_mp_dropped_payments(uuid, jsonb)', 'execute'), false, 'authenticated cannot execute');
select is(has_function_privilege('service_role', 'public.record_mp_dropped_payments(uuid, jsonb)', 'execute')
  and not has_table_privilege('authenticated', 'private.mp_dropped_payments', 'select')
  and not has_table_privilege('anon', 'private.mp_dropped_payments', 'select'), true,
  'service_role can execute the RPC; anon/authenticated have no table access');

select * from finish();
rollback;
