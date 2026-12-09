-- pgTAP: run with `supabase test db` against a local stack (after 20270102000000_wallet_ingest.sql).
begin;
create extension if not exists pgtap with schema extensions;

select plan(69);

-- Fixtures (superuser) -------------------------------------------------------------------------------------------
-- U1: Plus, several accounts. U2: free. U3: Plus, used for the rate limit. U4: Plus, no accounts and no profile default.
insert into auth.users (id, email) values
  ('11111111-1111-1111-1111-111111111111', 'a@example.com'),
  ('22222222-2222-2222-2222-222222222222', 'b@example.com'),
  ('33333333-3333-3333-3333-333333333333', 'c@example.com'),
  ('44444444-4444-4444-4444-444444444444', 'd@example.com');

insert into public.plus_entitlements (user_id, source, granted_at, expires_at) values
  ('11111111-1111-1111-1111-111111111111', 'promo', now() - interval '1 day', now() + interval '30 days'),
  ('33333333-3333-3333-3333-333333333333', 'promo', now() - interval '1 day', now() + interval '30 days'),
  ('44444444-4444-4444-4444-444444444444', 'promo', now() - interval '1 day', now() + interval '30 days');

insert into public.accounts (id, owner_id, name, kind) values
  ('a1000000-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111', 'Efectivo', 'cash'),
  ('a1000000-0000-0000-0000-000000000002', '11111111-1111-1111-1111-111111111111', 'Galicia', 'bank'),
  ('a1000000-0000-0000-0000-000000000004', '11111111-1111-1111-1111-111111111111', 'Vieja', 'bank'),
  ('a1000000-0000-0000-0000-000000000005', '11111111-1111-1111-1111-111111111111', 'Mercado Pago', 'wallet'),
  ('a3000000-0000-0000-0000-000000000001', '33333333-3333-3333-3333-333333333333', 'Caja', 'cash'),
  ('b2000000-0000-0000-0000-000000000001', '22222222-2222-2222-2222-222222222222', 'Ajena', 'bank');
insert into public.accounts (id, owner_id, name, kind, closing_day, due_day) values
  ('a1000000-0000-0000-0000-000000000003', '11111111-1111-1111-1111-111111111111', 'Visa Galicia Crédito', 'credit_card', 20, 5);
update public.accounts set archived_at = now() where id = 'a1000000-0000-0000-0000-000000000004';

insert into public.categories (id, owner_id, kind, name, icon, color, created_at) values
  ('c1000000-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111', 'expense', 'Comida', 'Utensils', '#E5533D', now() - interval '2 days'),
  ('c1000000-0000-0000-0000-000000000002', '11111111-1111-1111-1111-111111111111', 'expense', 'Otros', 'Tag', '#7C8B84', now()),
  ('c3000000-0000-0000-0000-000000000001', '33333333-3333-3333-3333-333333333333', 'expense', 'Otros', 'Tag', '#7C8B84', now()),
  ('c4000000-0000-0000-0000-000000000001', '44444444-4444-4444-4444-444444444444', 'expense', 'Otros', 'Tag', '#7C8B84', now());

-- Grants ---------------------------------------------------------------------------------------------------------
select is(has_function_privilege('anon', 'public.ingest_wallet_transaction(text, numeric, text, text, timestamptz)', 'EXECUTE'), false, 'anon cannot execute ingest');
select is(has_function_privilege('authenticated', 'public.ingest_wallet_transaction(text, numeric, text, text, timestamptz)', 'EXECUTE'), false, 'authenticated cannot execute ingest');
select is(has_function_privilege('service_role', 'public.ingest_wallet_transaction(text, numeric, text, text, timestamptz)', 'EXECUTE'), true, 'service_role can execute ingest');
select is(has_function_privilege('authenticated', 'public.create_wallet_token()', 'EXECUTE'), true, 'authenticated can create a token');
select is(has_function_privilege('authenticated', 'public.revoke_wallet_token()', 'EXECUTE'), true, 'authenticated can revoke');
select is(has_function_privilege('authenticated', 'public.get_wallet_import_status()', 'EXECUTE'), true, 'authenticated can read status');
select is(has_function_privilege('authenticated', 'public.set_wallet_default_account(uuid)', 'EXECUTE'), true, 'authenticated can set the default account');
select is(has_function_privilege('anon', 'public.create_wallet_token()', 'EXECUTE'), false, 'anon cannot create a token');
select is(has_function_privilege('anon', 'public.get_wallet_import_status()', 'EXECUTE'), false, 'anon cannot read status');
select is(has_table_privilege('authenticated', 'public.wallet_tokens', 'SELECT'), false, 'authenticated cannot read wallet_tokens');
select is(has_table_privilege('anon', 'public.wallet_tokens', 'SELECT'), false, 'anon cannot read wallet_tokens');
select is(has_table_privilege('authenticated', 'public.wallet_imports', 'INSERT'), false, 'authenticated cannot write wallet_imports');
select is(has_table_privilege('authenticated', 'public.wallet_imports', 'SELECT'), true, 'authenticated can read wallet_imports (RLS: own rows)');

-- Auth / Plus guards ---------------------------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"role": "authenticated"}', true);
select throws_ok($$select public.create_wallet_token()$$, '42501', 'not_authenticated', 'no user cannot create a token');

select set_config('request.jwt.claims', '{"sub": "22222222-2222-2222-2222-222222222222", "role": "authenticated"}', true);
select throws_ok($$select public.create_wallet_token()$$, '54000', 'plus_required', 'a free user cannot create a token');
select is(public.get_wallet_import_status() - 'created_at' - 'last_used_at' - 'default_account_id',
          '{"enabled": false, "plus": false, "imported_30d": 0}'::jsonb, 'a free user reads status without Plus (plus: false)');
select throws_ok($$select * from public.wallet_tokens$$, '42501', null, 'the client cannot select wallet_tokens');

-- Create / status / rotate ---------------------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub": "11111111-1111-1111-1111-111111111111", "role": "authenticated"}', true);
select is((public.get_wallet_import_status() ->> 'enabled')::boolean, false, 'status: disabled before any token');
select is((public.get_wallet_import_status() ->> 'plus')::boolean, true, 'status: plus true for a Plus user');
select throws_ok($$select public.set_wallet_default_account(null)$$, '55000', 'wallet_not_enabled', 'default account needs a token row');

select set_config('test.tok1', public.create_wallet_token(), true);
select matches(current_setting('test.tok1'), '^[A-Za-z0-9_-]{32}$', 'the token is 32 URL-safe characters');
select is((public.get_wallet_import_status() ->> 'enabled')::boolean, true, 'status: enabled after create');
select is((public.get_wallet_import_status() ->> 'imported_30d')::int, 0, 'status: nothing imported yet');

select lives_ok($$select public.set_wallet_default_account('a1000000-0000-0000-0000-000000000001')$$, 'the owner sets a default account');
select throws_ok($$select public.set_wallet_default_account('b2000000-0000-0000-0000-000000000001')$$, '23503', 'account_not_found', 'another user''s account is rejected');
select throws_ok($$select public.set_wallet_default_account('a1000000-0000-0000-0000-000000000004')$$, '23514', 'account_archived', 'an archived account is rejected');

select set_config('test.tok2', public.create_wallet_token(), true);
select isnt(current_setting('test.tok2'), current_setting('test.tok1'), 'rotation returns a new token');
select is(public.get_wallet_import_status() ->> 'default_account_id', 'a1000000-0000-0000-0000-000000000001', 'rotation keeps the default account');

reset role;
select is((select token_hash from public.wallet_tokens where user_id = '11111111-1111-1111-1111-111111111111'),
          encode(sha256(convert_to(current_setting('test.tok2'), 'UTF8')), 'hex'), 'the stored value is sha256 hex of the token');
select is((select count(*)::int from public.wallet_tokens where token_hash = current_setting('test.tok2') or token_hash = current_setting('test.tok1')),
          0, 'the plaintext token is never stored');
select set_config('test.h1', encode(sha256(convert_to(current_setting('test.tok1'), 'UTF8')), 'hex'), true);
select set_config('test.h', encode(sha256(convert_to(current_setting('test.tok2'), 'UTF8')), 'hex'), true);

-- Ingest ---------------------------------------------------------------------------------------------------------
set local role service_role;
select is(public.ingest_wallet_transaction(current_setting('test.h1'), 100, 'Café', 'Visa', now()) ->> 'reason', 'invalid_token', 'the rotated-out token is rejected');
select is(public.ingest_wallet_transaction(repeat('0', 64), 100, 'Café', 'Visa', now()) ->> 'reason', 'invalid_token', 'an unknown hash is rejected');
select is(public.ingest_wallet_transaction('not-a-hash', 100, 'Café', 'Visa', now()) ->> 'reason', 'invalid_token', 'a malformed hash is rejected');

select is(public.ingest_wallet_transaction(current_setting('test.h'), 0, 'Café', 'Visa', now()) ->> 'reason', 'missing_data', 'zero amount is rejected');
select is(public.ingest_wallet_transaction(current_setting('test.h'), 1000000000, 'Café', 'Visa', now()) ->> 'reason', 'missing_data', 'an amount of 1e9 is rejected');
select is(public.ingest_wallet_transaction(current_setting('test.h'), 50, '   ', 'Visa', now()) ->> 'reason', 'missing_data', 'a blank merchant is rejected');

-- Card name -> account (accent- and case-insensitive; only a UNIQUE match counts).
select set_config('test.r1', public.ingest_wallet_transaction(current_setting('test.h'), 1234.56, '  Café   Martínez ', 'VISA GALICIA CREDITO', now())::text, true);
select is(current_setting('test.r1')::jsonb ->> 'status', 'created', 'a valid purchase is created');
select is((select account_id from public.transactions where id = (current_setting('test.r1')::jsonb ->> 'transaction_id')::uuid),
          'a1000000-0000-0000-0000-000000000001'::uuid, 'a card matching two accounts (Galicia, Visa Galicia Crédito) falls back to the default');
select is(current_setting('test.r1')::jsonb ->> 'account_name', 'Efectivo', 'created returns the account name');
select is((select note || '|' || kind || '|' || status || '|' || amount::text || '|' || category_id::text
           from public.transactions where id = (current_setting('test.r1')::jsonb ->> 'transaction_id')::uuid),
          'Café Martínez|expense|posted|1234.56|c1000000-0000-0000-0000-000000000002', 'note, kind, status, amount and the Otros category');

select is(public.ingest_wallet_transaction(current_setting('test.h'), 1234.56, 'café martínez', 'visa galicia credito', now() + interval '30 seconds') ->> 'status',
          'duplicate', 'the same purchase fired again is a duplicate');
select is((select count(*)::int from public.transactions where owner_id = '11111111-1111-1111-1111-111111111111'), 1, 'the duplicate created nothing');

select set_config('test.r2', public.ingest_wallet_transaction(current_setting('test.h'), 500, 'Kiosco', 'Galicia Débito', now())::text, true);
select is((select account_id from public.transactions where id = (current_setting('test.r2')::jsonb ->> 'transaction_id')::uuid),
          'a1000000-0000-0000-0000-000000000002'::uuid, 'Galicia Débito uniquely matches the Galicia account');
select is(current_setting('test.r2')::jsonb ->> 'account_name', 'Galicia', 'the uniquely matched account name is returned');

select set_config('test.r3', public.ingest_wallet_transaction(current_setting('test.h'), 700, 'Farmacia', 'Amex', now())::text, true);
select is((select account_id from public.transactions where id = (current_setting('test.r3')::jsonb ->> 'transaction_id')::uuid),
          'a1000000-0000-0000-0000-000000000001'::uuid, 'no card match falls back to the wallet default account');

select set_config('test.r4', public.ingest_wallet_transaction(current_setting('test.h'), 800, 'Panadería', 'Vieja', now())::text, true);
select is((select account_id from public.transactions where id = (current_setting('test.r4')::jsonb ->> 'transaction_id')::uuid),
          'a1000000-0000-0000-0000-000000000001'::uuid, 'an archived account is never matched by name');

-- Argentina date: 01:30 UTC on Dec 8 is still Dec 7 in Buenos Aires.
select set_config('test.r5', public.ingest_wallet_transaction(current_setting('test.h'), 90, 'Bar', 'Amex', '2026-12-08 01:30:00+00')::text, true);
select is((select occurred_on from public.transactions where id = (current_setting('test.r5')::jsonb ->> 'transaction_id')::uuid),
          '2026-12-07'::date, 'occurred_on is the Argentina date of received_at');

-- Mercado Pago: a same-amount, same-day MP transfer never swallows a bank-card purchase; an MP card is left to the MP import.
reset role;
insert into public.transactions (id, owner_id, account_id, category_id, kind, amount, occurred_on, note)
values ('d1000000-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111', 'a1000000-0000-0000-0000-000000000005',
        'c1000000-0000-0000-0000-000000000001', 'expense', 2500, (now() at time zone 'America/Argentina/Buenos_Aires')::date, 'MP transfer');
insert into public.mp_imported_payments (payment_id, owner_id, transaction_id, mp_status, outcome, amount, occurred_on, merchant, operation_type)
values ('mp-wallet-1', '11111111-1111-1111-1111-111111111111', 'd1000000-0000-0000-0000-000000000001', 'approved', 'posted', 2500,
        (now() at time zone 'America/Argentina/Buenos_Aires')::date, 'Juan', 'money_transfer');
set local role service_role;
select is(public.ingest_wallet_transaction(current_setting('test.h'), 2500, 'Supermercado', 'Galicia Visa', now()) ->> 'status', 'created',
          'a bank-card purchase equal to a same-day MP transfer is created');
select set_config('test.mp', public.ingest_wallet_transaction(current_setting('test.h'), 3000, 'Kiosco', 'Mercado Pago Mastercard', now())::text, true);
select is(current_setting('test.mp')::jsonb - 'amount' - 'merchant', '{"status": "skipped_mp", "reason": "mp_card"}'::jsonb,
          'a Mercado Pago card is skipped with reason mp_card');
select is(public.ingest_wallet_transaction(current_setting('test.h'), 3100, 'Bar', 'Prepaga MP', now()) ->> 'reason', 'mp_card',
          'the whole word MP also identifies a Mercado Pago card');
select is(public.ingest_wallet_transaction(current_setting('test.h'), 3200, 'Bar', 'MercadoPago', now()) ->> 'reason', 'mp_card',
          'mercadopago written together is a Mercado Pago card');
reset role;
select is((select count(*)::int from public.transactions where owner_id = '11111111-1111-1111-1111-111111111111' and amount in (3000, 3100, 3200)), 0,
          'an MP card purchase creates no transaction');
select is((select count(*)::int from public.wallet_imports where outcome = 'skipped_mp' and transaction_id is null and reason = 'mp_card'), 3,
          'skipped_mp rows carry no transaction_id');
select is((select count(*)::int from public.wallet_imports where transaction_id is not null and outcome <> 'posted'), 0,
          'only posted rows carry a transaction_id');
select throws_ok($$insert into public.wallet_imports (owner_id, transaction_id, dedupe_key, outcome)
                  values ('11111111-1111-1111-1111-111111111111', 'd1000000-0000-0000-0000-000000000001', 'x-check', 'skipped_mp')$$,
                 '23514', null, 'the check constraint keeps transaction_id for posted rows only');

-- Profile default and no account (U4).
select set_config('request.jwt.claims', '{"sub": "44444444-4444-4444-4444-444444444444", "role": "authenticated"}', true);
set local role authenticated;
select set_config('test.tok4', public.create_wallet_token(), true);
reset role;
set local role service_role;
select is(public.ingest_wallet_transaction(encode(sha256(convert_to(current_setting('test.tok4'), 'UTF8')), 'hex'), 10, 'Café', 'Visa', now()) ->> 'reason',
          'no_account', 'no matching, wallet or profile default account is rejected');
reset role;
insert into public.accounts (id, owner_id, name, kind) values ('a4000000-0000-0000-0000-000000000001', '44444444-4444-4444-4444-444444444444', 'Banco', 'bank');
update public.profiles set default_account_id = 'a4000000-0000-0000-0000-000000000001' where id = '44444444-4444-4444-4444-444444444444';
set local role service_role;
select is(public.ingest_wallet_transaction(encode(sha256(convert_to(current_setting('test.tok4'), 'UTF8')), 'hex'), 10, 'Café', 'Visa', now()) ->> 'status',
          'created', 'the profile default account is the last fallback');
reset role;

-- Non-Plus owner with a leftover token.
insert into public.wallet_tokens (user_id, token_hash) values ('22222222-2222-2222-2222-222222222222', repeat('b', 64));
set local role service_role;
select is(public.ingest_wallet_transaction(repeat('b', 64), 10, 'Café', 'Visa', now()) ->> 'reason', 'plus_required', 'a non-Plus owner is rejected');
reset role;

-- Rate limit (U3): 60 rows in the last hour.
insert into public.wallet_tokens (user_id, token_hash) values ('33333333-3333-3333-3333-333333333333', repeat('c', 64));
insert into public.wallet_imports (owner_id, dedupe_key, amount, merchant, outcome, received_at)
select '33333333-3333-3333-3333-333333333333', 'seed-' || g, 1, 'x', 'posted', now() - interval '10 minutes' from generate_series(1, 60) g;
set local role service_role;
select is(public.ingest_wallet_transaction(repeat('c', 64), 10, 'Café', 'Caja', now()) ->> 'reason', 'rate_limited', 'the 61st ingest in an hour is rate limited');
reset role;
select is((select count(*)::int from public.wallet_imports where owner_id = '33333333-3333-3333-3333-333333333333'), 60, 'a rate-limited call writes nothing');

-- Last used and status ------------------------------------------------------------------------------------------
select isnt((select last_used_at from public.wallet_tokens where user_id = '11111111-1111-1111-1111-111111111111'), null, 'last_used_at is set by ingest');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub": "11111111-1111-1111-1111-111111111111", "role": "authenticated"}', true);
select is((public.get_wallet_import_status() ->> 'imported_30d')::int, 5 + (case when '2026-12-08 01:30:00+00'::timestamptz > now() - interval '30 days' then 1 else 0 end),
          'status counts the posted imports of the last 30 days');
select is((select count(*)::int from public.wallet_imports where owner_id <> '11111111-1111-1111-1111-111111111111'), 0, 'the client reads only its own wallet_imports');
select ok((select count(*) from public.wallet_imports) > 0, 'the owner reads its own wallet_imports');
select throws_ok($$insert into public.wallet_imports (owner_id, dedupe_key, outcome) values ('11111111-1111-1111-1111-111111111111', 'x', 'posted')$$,
                 '42501', null, 'the client cannot insert into wallet_imports');

-- Revoke ---------------------------------------------------------------------------------------------------------
select lives_ok($$select public.revoke_wallet_token()$$, 'the owner revokes the token');
select is((public.get_wallet_import_status() ->> 'enabled')::boolean, false, 'status: disabled after revoke');
reset role;
set local role service_role;
select is(public.ingest_wallet_transaction(current_setting('test.h'), 100, 'Café', 'Visa', now()) ->> 'reason', 'invalid_token', 'a revoked token is rejected');
reset role;

-- Deleting the user cascades -------------------------------------------------------------------------------------
delete from auth.users where id = '33333333-3333-3333-3333-333333333333';
select is((select count(*)::int from public.wallet_tokens where user_id = '33333333-3333-3333-3333-333333333333')
          + (select count(*)::int from public.wallet_imports where owner_id = '33333333-3333-3333-3333-333333333333'), 0,
          'deleting the user removes the token and the import log');

select * from finish();
rollback;
