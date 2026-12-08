-- pgTAP: public.record_mp_skipped_funds + outcome 'skipped_fund' (after 20261231000000_mp_skipped_funds.sql).
begin;
create extension if not exists pgtap with schema extensions;

select plan(22);

insert into auth.users (id, email) values
  ('bbbbbbbb-0000-0000-0000-000000000001', 'sf1@example.com'),
  ('bbbbbbbb-0000-0000-0000-000000000002', 'sf2@example.com');
insert into public.plus_entitlements (user_id, source, granted_at, expires_at) values
  ('bbbbbbbb-0000-0000-0000-000000000001', 'promo', now() - interval '1 day', now() + interval '30 days');
insert into public.accounts (id, owner_id, name, kind) values
  ('bb100000-0000-0000-0000-000000000001', 'bbbbbbbb-0000-0000-0000-000000000001', 'Mercado Pago', 'wallet');
insert into public.mp_connections (user_id, mp_user_id, account_id) values
  ('bbbbbbbb-0000-0000-0000-000000000001', 'mp-sf-1', 'bb100000-0000-0000-0000-000000000001');
insert into public.categories (id, owner_id, kind, name, icon, color) values
  ('bbc00000-0000-0000-0000-000000000001', 'bbbbbbbb-0000-0000-0000-000000000001', 'expense', 'Otros', 'Utensils', '#E5533D');

create function pg_temp.fund(p_id text, p_amount numeric default 25000, p_status text default 'approved') returns jsonb
language sql as $$
  select jsonb_build_object('payment_id', p_id, 'status', p_status, 'amount', p_amount,
    'date_approved', '2026-12-01T01:30:00.000Z', 'date_created', '2026-12-01T01:29:00.000Z') $$;
create function pg_temp.rec(p jsonb) returns int language sql as $$
  select public.record_mp_skipped_funds('bbbbbbbb-0000-0000-0000-000000000001', p) $$;
create function pg_temp.txs() returns int language sql as $$
  select count(*)::int from public.transactions where owner_id = 'bbbbbbbb-0000-0000-0000-000000000001' $$;

-- Insert
select is(pg_temp.rec(jsonb_build_array(pg_temp.fund('sf-1'), pg_temp.fund('sf-2', 99.999))), 2, 'two funds recorded');
select is((select outcome from public.mp_imported_payments where payment_id = 'sf-1'), 'skipped_fund', 'outcome skipped_fund');
select is((select transaction_id from public.mp_imported_payments where payment_id = 'sf-1'), null, 'no movement');
select is((select merchant from public.mp_imported_payments where payment_id = 'sf-1')::text, 'Transferencia enviada', 'fixed merchant');
select is((select occurred_on from public.mp_imported_payments where payment_id = 'sf-1'), '2026-11-30'::date,
  'occurred_on is the Buenos Aires date of date_approved');
select is((select amount from public.mp_imported_payments where payment_id = 'sf-2'), 100.00::numeric, 'amount rounded to cents');
select is(pg_temp.txs(), 0, 'recording creates no transaction');

-- Conflict is a no-op
insert into public.transactions (id, owner_id, account_id, category_id, kind, amount, occurred_on)
values ('bbd00000-0000-0000-0000-000000000001', 'bbbbbbbb-0000-0000-0000-000000000001', 'bb100000-0000-0000-0000-000000000001',
        'bbc00000-0000-0000-0000-000000000001', 'expense', 500, '2026-11-30');
insert into public.mp_imported_payments (payment_id, owner_id, transaction_id, mp_status, outcome, amount, occurred_on)
values ('sf-posted', 'bbbbbbbb-0000-0000-0000-000000000001', 'bbd00000-0000-0000-0000-000000000001', 'approved', 'posted', 500, '2026-11-30');
select is(pg_temp.rec(jsonb_build_array(pg_temp.fund('sf-1', 1), pg_temp.fund('sf-posted'))), 0, 'existing ids are not written');
select is((select amount from public.mp_imported_payments where payment_id = 'sf-1'), 25000.00::numeric, 'existing skip untouched');
select is((select outcome from public.mp_imported_payments where payment_id = 'sf-posted'), 'posted', 'existing posted row untouched');

-- Validation
select throws_ok($$ select pg_temp.rec(jsonb_build_array(pg_temp.fund('sf-3'), pg_temp.fund('sf-4', 0))) $$,
  '22023', 'invalid_payload', 'a zero amount rejects the whole call');
select is((select count(*)::int from public.mp_imported_payments where payment_id = 'sf-3'), 0, 'nothing stored on a rejected call');
select throws_ok($$ select pg_temp.rec(jsonb_build_array(pg_temp.fund('sf-5') - 'date_approved' - 'date_created')) $$,
  '22023', 'invalid_payload', 'a fund without dates is rejected');
select throws_ok($$ select pg_temp.rec(jsonb_build_array(pg_temp.fund('sf-6') - 'payment_id')) $$,
  '22023', 'invalid_payload', 'a fund without payment_id is rejected');
select throws_ok($$ select public.record_mp_skipped_funds('bbbbbbbb-0000-0000-0000-00000000dead', jsonb_build_array(pg_temp.fund('sf-7'))) $$,
  '22023', 'invalid_payload', 'an unknown owner is rejected');

-- Cap
select throws_ok(format($f$ select pg_temp.rec(%L::jsonb) $f$,
  (select jsonb_agg(pg_temp.fund('cap-' || i)) from generate_series(1, 101) i)), '22023', 'too_many_rows', '101 rows are rejected');
select is(pg_temp.rec((select jsonb_agg(pg_temp.fund('cap-' || i)) from generate_series(1, 100) i)), 100, '100 rows are accepted');

-- Outcome CHECK
select lives_ok($$ insert into public.mp_imported_payments (payment_id, owner_id, mp_status, outcome, amount, occurred_on)
  values ('chk-1', 'bbbbbbbb-0000-0000-0000-000000000002', 'approved', 'skipped_fund', 1, '2026-12-01') $$, 'CHECK accepts skipped_fund');
select throws_ok($$ insert into public.mp_imported_payments (payment_id, owner_id, mp_status, outcome, amount, occurred_on)
  values ('chk-2', 'bbbbbbbb-0000-0000-0000-000000000002', 'approved', 'junk', 1, '2026-12-01') $$, '23514', null,
  'CHECK still rejects junk');

-- import_mp_payments later skips a skipped_fund row (approved replay and refund alike): no movement, outcome unchanged.
select is((public.import_mp_payments('bbbbbbbb-0000-0000-0000-000000000001', jsonb_build_array(
  jsonb_build_object('payment_id', 'sf-1', 'status', 'approved', 'operation_type', 'money_transfer', 'amount', 25000,
                     'date_approved', '2026-12-01T01:30:00.000Z', 'merchant', 'Transferencia enviada'),
  jsonb_build_object('payment_id', 'sf-2', 'status', 'refunded', 'operation_type', 'money_transfer', 'amount', 100,
                     'date_approved', '2026-12-01T01:30:00.000Z', 'merchant', 'Transferencia enviada'))) ->> 'skipped')::int,
  2, 'import_mp_payments skips both skipped_fund rows');
select ok(pg_temp.txs() = 1 and (select count(*) from public.mp_imported_payments
  where payment_id in ('sf-1', 'sf-2') and outcome = 'skipped_fund' and transaction_id is null) = 2,
  'no movement created and outcomes unchanged');

-- Privileges
select ok(not has_function_privilege('anon', 'public.record_mp_skipped_funds(uuid, jsonb)', 'execute')
  and not has_function_privilege('authenticated', 'public.record_mp_skipped_funds(uuid, jsonb)', 'execute')
  and has_function_privilege('service_role', 'public.record_mp_skipped_funds(uuid, jsonb)', 'execute'),
  'only service_role can execute');

select * from finish();
rollback;
