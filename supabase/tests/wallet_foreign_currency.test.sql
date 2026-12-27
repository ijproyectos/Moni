-- pgTAP: run with `supabase test db` against a local stack (after 20270112000000_wallet_foreign_currency.sql).
begin;
create extension if not exists pgtap with schema extensions;

select plan(43);

-- Fixtures (superuser) -------------------------------------------------------------------------------------------
-- U1: Plus, owner of the foreign purchases. U2: another user.
insert into auth.users (id, email) values
  ('11111111-1111-1111-1111-111111111111', 'a@example.com'),
  ('22222222-2222-2222-2222-222222222222', 'b@example.com');

insert into public.plus_entitlements (user_id, source, granted_at, expires_at) values
  ('11111111-1111-1111-1111-111111111111', 'promo', now() - interval '1 day', now() + interval '30 days');

insert into public.accounts (id, owner_id, name, kind) values
  ('a1000000-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111', 'Efectivo', 'cash');
insert into public.categories (id, owner_id, kind, name, icon, color) values
  ('c1000000-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111', 'expense', 'Otros', 'Tag', '#7C8B84');

insert into public.wallet_tokens (user_id, token_hash, default_account_id)
values ('11111111-1111-1111-1111-111111111111', repeat('a', 64), 'a1000000-0000-0000-0000-000000000001');

-- Grants ---------------------------------------------------------------------------------------------------------
select is(has_function_privilege('service_role',
  'public.ingest_wallet_foreign_transaction(text, numeric, text, text, timestamptz, text, numeric, numeric, numeric, text)', 'EXECUTE'),
  true, 'service_role can execute the foreign ingest');
select is(has_function_privilege('authenticated',
  'public.ingest_wallet_foreign_transaction(text, numeric, text, text, timestamptz, text, numeric, numeric, numeric, text)', 'EXECUTE'),
  false, 'authenticated cannot execute the foreign ingest');
select is(has_function_privilege('anon',
  'public.ingest_wallet_foreign_transaction(text, numeric, text, text, timestamptz, text, numeric, numeric, numeric, text)', 'EXECUTE'),
  false, 'anon cannot execute the foreign ingest');
select is(has_function_privilege('authenticated',
  'private.wallet_ingest_core(text, numeric, text, text, timestamptz, text, numeric, numeric, numeric, text)', 'EXECUTE'),
  false, 'authenticated cannot execute the core');
select is(has_function_privilege('authenticated', 'public.resolve_wallet_fx_choice(uuid, text)', 'EXECUTE'), true, 'authenticated can resolve');
select is(has_function_privilege('anon', 'public.resolve_wallet_fx_choice(uuid, text)', 'EXECUTE'), false, 'anon cannot resolve');
select is(has_table_privilege('authenticated', 'public.wallet_fx_choices', 'SELECT'), true, 'authenticated can read choices (RLS)');
select is(has_table_privilege('authenticated', 'public.wallet_fx_choices', 'INSERT'), false, 'authenticated cannot insert choices');
select is(has_table_privilege('authenticated', 'public.wallet_fx_choices', 'UPDATE'), false, 'authenticated cannot update choices');
select is(has_table_privilege('anon', 'public.wallet_fx_choices', 'SELECT'), false, 'anon cannot read choices');

-- Foreign ingest -------------------------------------------------------------------------------------------------
-- R$ 42,50 x 0.18 USD/BRL = US$ 7,65; x $1.500 tarjeta = $11.475.
set local role service_role;
select set_config('test.r1', public.ingest_wallet_foreign_transaction(repeat('a', 64), 11475, 'Padaria', 'Visa', now(),
  'BRL', 42.50, 7.65, 1500, 'R$ 42,50')::text, true);
select is(current_setting('test.r1')::jsonb ->> 'status', 'created', 'a BRL purchase is created');
select is((current_setting('test.r1')::jsonb ->> 'amount')::numeric, 11475.00, 'it is recorded in pesos');
select is(current_setting('test.r1')::jsonb ->> 'original_currency', 'BRL', 'the result carries the original currency');
select is((current_setting('test.r1')::jsonb ->> 'usd_amount')::numeric, 7.65, 'the result carries the USD equivalent');
select ok(current_setting('test.r1')::jsonb ? 'choice_id', 'the result carries the choice id');
select is((select note || '|' || amount::text || '|' || coalesce(original_currency, '-')
           from public.transactions where id = (current_setting('test.r1')::jsonb ->> 'transaction_id')::uuid),
          'Padaria · R$ 42,50|11475.00|-', 'the note keeps the original amount; the movement is a plain peso one');
select is((select status || '|' || original_currency || '|' || original_amount::text || '|' || usd_amount::text || '|'
                  || fx_rate_ars_per_usd::text || '|' || ars_amount::text || '|' || merchant
           from public.wallet_fx_choices where id = (current_setting('test.r1')::jsonb ->> 'choice_id')::uuid),
          'pending|BRL|42.50|7.65|1500.0000|11475.00|Padaria', 'a pending choice is stored');
select is((select merchant from public.wallet_imports where transaction_id = (current_setting('test.r1')::jsonb ->> 'transaction_id')::uuid),
          'Padaria', 'the import log keeps the plain merchant');

-- The same Apple Pay event posted again, even with a moved rate, is a duplicate: no second movement, no second prompt.
select is(public.ingest_wallet_foreign_transaction(repeat('a', 64), 11550, 'Padaria', 'Visa', now() + interval '30 seconds',
  'BRL', 42.50, 7.70, 1500, 'R$ 42,50') ->> 'status', 'duplicate', 'the same foreign event is a duplicate');
select is((select count(*)::int from public.transactions where owner_id = '11111111-1111-1111-1111-111111111111'), 1, 'one movement');
select is((select count(*)::int from public.wallet_fx_choices where user_id = '11111111-1111-1111-1111-111111111111'), 1, 'one prompt');

-- An ARS purchase of the same number is not a duplicate of the foreign one.
select is(public.ingest_wallet_transaction(repeat('a', 64), 42.50, 'Padaria', 'Visa', now()) ->> 'status', 'created',
          'a peso purchase with the same digits is a different event');
select is((select count(*)::int from public.wallet_fx_choices where user_id = '11111111-1111-1111-1111-111111111111'), 1,
          'a peso purchase creates no prompt');

-- Server-side validation -----------------------------------------------------------------------------------------
select is(public.ingest_wallet_foreign_transaction(repeat('a', 64), 1000, 'X1', 'Visa', now(), 'CLP', 1000, 1, 1000, 'CLP 1.000') ->> 'reason',
          'invalid_fx', 'an unsupported currency is rejected');
select is(public.ingest_wallet_foreign_transaction(repeat('a', 64), 1000, 'X2', 'Visa', now(), null, 1, 1, 1000, 'US$ 1') ->> 'reason',
          'invalid_fx', 'a missing currency is never read as pesos');
select is(public.ingest_wallet_foreign_transaction(repeat('a', 64), 11250, 'X3', 'Visa', now(), 'USD', 7.50, 7.00, 1500, 'US$ 7,50') ->> 'reason',
          'invalid_fx', 'for USD the USD amount must equal the charged amount');
select is(public.ingest_wallet_foreign_transaction(repeat('a', 64), 99999, 'X4', 'Visa', now(), 'USD', 7.50, 7.50, 1500, 'US$ 7,50') ->> 'reason',
          'invalid_fx', 'pesos that do not match usd x rate are rejected');
select is(public.ingest_wallet_foreign_transaction(repeat('a', 64), 11250, 'X5', 'Visa', now(), 'USD', 7.50, 7.50, 1500, 'R$ 7,50') ->> 'reason',
          'invalid_fx', 'a label with another currency symbol is rejected');
select is(public.ingest_wallet_foreign_transaction(repeat('a', 64), 11250, 'X6', 'Visa', now(), 'USD', 7.50, 7.50, 1500, 'US$ 8,50') ->> 'reason',
          'invalid_fx', 'a label with another number is rejected');
select is(public.ingest_wallet_foreign_transaction(repeat('a', 64), 11250, 'X7', 'Visa', now(), 'USD', 7.50, 7.50, 0, 'US$ 7,50') ->> 'reason',
          'invalid_fx', 'a zero rate is rejected');
select is((select count(*)::int from public.transactions where owner_id = '11111111-1111-1111-1111-111111111111'), 2,
          'rejected foreign posts create nothing');

select set_config('test.r2', public.ingest_wallet_foreign_transaction(repeat('a', 64), 11250, 'Starbucks', 'Visa', now(),
  'USD', 7.50, 7.50, 1500, 'US$ 7,50')::text, true);
select is(current_setting('test.r2')::jsonb ->> 'status', 'created', 'a USD purchase is created');

-- Resolve --------------------------------------------------------------------------------------------------------
reset role;
set local role authenticated;
select set_config('request.jwt.claims', '{"role": "authenticated"}', true);
select throws_ok(format('select public.resolve_wallet_fx_choice(%L, %L)', current_setting('test.r1')::jsonb ->> 'choice_id', 'usd'),
                 '42501', 'not_authenticated', 'resolving needs a user');

select set_config('request.jwt.claims', '{"sub": "22222222-2222-2222-2222-222222222222", "role": "authenticated"}', true);
select is((select count(*)::int from public.wallet_fx_choices), 0, 'another user sees no choices');
select throws_ok(format('select public.resolve_wallet_fx_choice(%L, %L)', current_setting('test.r1')::jsonb ->> 'choice_id', 'usd'),
                 'P0002', 'fx_choice_not_found', 'another user cannot resolve the choice');

select set_config('request.jwt.claims', '{"sub": "11111111-1111-1111-1111-111111111111", "role": "authenticated"}', true);
select is((select count(*)::int from public.wallet_fx_choices where status = 'pending'), 2, 'the owner sees the pending choices');
select throws_ok(format('select public.resolve_wallet_fx_choice(%L, %L)', current_setting('test.r1')::jsonb ->> 'choice_id', 'eur'),
                 '22023', 'invalid_choice', 'only pesos or usd');

select is(public.resolve_wallet_fx_choice((current_setting('test.r1')::jsonb ->> 'choice_id')::uuid, 'usd') ->> 'choice', 'usd',
          'the owner switches the BRL purchase to dollars');
select is((select amount::text || '|' || original_currency || '|' || original_amount::text || '|' || fx_rate::text
           from public.transactions where id = (current_setting('test.r1')::jsonb ->> 'transaction_id')::uuid),
          '11475.00|USD|7.65|1500.0000', 'the movement keeps its pesos and gets the USD annotation');
select is(public.resolve_wallet_fx_choice((current_setting('test.r1')::jsonb ->> 'choice_id')::uuid, 'pesos') ->> 'choice', 'usd',
          'resolving again is a no-op that returns the first choice');

-- An edited movement is never annotated with a stale conversion.
reset role;
update public.transactions set amount = 12000 where id = (current_setting('test.r2')::jsonb ->> 'transaction_id')::uuid;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub": "11111111-1111-1111-1111-111111111111", "role": "authenticated"}', true);
select throws_ok(format('select public.resolve_wallet_fx_choice(%L, %L)', current_setting('test.r2')::jsonb ->> 'choice_id', 'usd'),
                 '55000', 'fx_movement_changed', 'an edited movement is not switched');
select is(public.resolve_wallet_fx_choice((current_setting('test.r2')::jsonb ->> 'choice_id')::uuid, 'pesos') ->> 'status', 'resolved',
          '"Dejar en pesos" resolves it');

-- Deleting the movement removes its prompt ----------------------------------------------------------------------
reset role;
delete from public.transactions where id = (current_setting('test.r2')::jsonb ->> 'transaction_id')::uuid;
select is((select count(*)::int from public.wallet_fx_choices where transaction_id = (current_setting('test.r2')::jsonb ->> 'transaction_id')::uuid),
          0, 'the choice cascades with its movement');

select * from finish();
rollback;
