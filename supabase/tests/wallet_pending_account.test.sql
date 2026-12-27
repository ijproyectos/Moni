-- pgTAP: run with `supabase test db` against a local stack (after 20270114000000_wallet_pending_account.sql).
begin;
create extension if not exists pgtap with schema extensions;

select plan(62);

-- Fixtures (superuser) -------------------------------------------------------------------------------------------
-- U1: Plus, no account at all (the "Cocos" case). U2: Plus, no expense category. U3: another user without Plus.
insert into auth.users (id, email) values
  ('11111111-1111-1111-1111-111111111111', 'a@example.com'),
  ('22222222-2222-2222-2222-222222222222', 'b@example.com'),
  ('33333333-3333-3333-3333-333333333333', 'c@example.com');

insert into public.plus_entitlements (user_id, source, granted_at, expires_at) values
  ('11111111-1111-1111-1111-111111111111', 'promo', now() - interval '1 day', now() + interval '30 days'),
  ('22222222-2222-2222-2222-222222222222', 'promo', now() - interval '1 day', now() + interval '30 days');

insert into public.categories (id, owner_id, kind, name, icon, color) values
  ('c1000000-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111', 'expense', 'Otros', 'Tag', '#7C8B84'),
  ('c1000000-0000-0000-0000-000000000002', '11111111-1111-1111-1111-111111111111', 'expense', 'Comida', 'Tag', '#7C8B84');

-- U3 owns an account, to prove another user's account cannot be used.
insert into public.accounts (id, owner_id, name, kind) values
  ('a3000000-0000-0000-0000-000000000003', '33333333-3333-3333-3333-333333333333', 'Ajena', 'cash');

insert into public.wallet_tokens (user_id, token_hash) values
  ('11111111-1111-1111-1111-111111111111', repeat('a', 64)),
  ('22222222-2222-2222-2222-222222222222', repeat('b', 64));

-- Grants ---------------------------------------------------------------------------------------------------------
select is(has_function_privilege('authenticated', 'public.resolve_wallet_pending_payment(uuid, text, uuid)', 'EXECUTE'), true,
          'authenticated can resolve');
select is(has_function_privilege('anon', 'public.resolve_wallet_pending_payment(uuid, text, uuid)', 'EXECUTE'), false,
          'anon cannot resolve');
select is(has_function_privilege('authenticated', 'public.list_wallet_pending_payments()', 'EXECUTE'), true, 'authenticated can list');
select is(has_function_privilege('anon', 'public.list_wallet_pending_payments()', 'EXECUTE'), false, 'anon cannot list');
select is(has_table_privilege('authenticated', 'public.wallet_pending_payments', 'SELECT'), true, 'authenticated can read (RLS)');
select is(has_table_privilege('authenticated', 'public.wallet_pending_payments', 'INSERT'), false, 'authenticated cannot insert');
select is(has_table_privilege('authenticated', 'public.wallet_pending_payments', 'UPDATE'), false, 'authenticated cannot update');
select is(has_table_privilege('authenticated', 'public.wallet_pending_payments', 'DELETE'), false, 'authenticated cannot delete');
select is(has_table_privilege('anon', 'public.wallet_pending_payments', 'SELECT'), false, 'anon cannot read');
select is(has_function_privilege('authenticated',
  'private.wallet_ingest_core(text, numeric, text, text, timestamptz, text, numeric, numeric, numeric, text)', 'EXECUTE'),
  false, 'authenticated still cannot execute the core');

-- Ingest: no account -> pending ----------------------------------------------------------------------------------
set local role service_role;
select set_config('test.p1', public.ingest_wallet_transaction(repeat('a', 64), 1200, 'Netflix', 'Cocos', now())::text, true);
select is(current_setting('test.p1')::jsonb ->> 'status', 'pending_account', 'no account: the payment is kept as pending');
select ok(current_setting('test.p1')::jsonb ? 'pending_id', 'the result carries the pending id');
select is(current_setting('test.p1')::jsonb ->> 'card', 'Cocos', 'the result carries the card');
select is((select count(*)::int from public.transactions where owner_id = '11111111-1111-1111-1111-111111111111'), 0,
          'no movement is created yet');
select is((select count(*)::int from public.accounts where owner_id = '11111111-1111-1111-1111-111111111111'), 0,
          'no account is created silently');
select is((select count(*)::int from public.wallet_imports
           where owner_id = '11111111-1111-1111-1111-111111111111' and reason = 'no_account'), 0,
          'nothing is logged as rejected no_account');
select is((select status || '|' || amount::text || '|' || merchant || '|' || card
           from public.wallet_pending_payments where id = (current_setting('test.p1')::jsonb ->> 'pending_id')::uuid),
          'pending|1200.00|Netflix|Cocos', 'the pending row stores the payment');

-- Dedupe: the same event again (even later in the window) is a duplicate with a single pending row.
select is(public.ingest_wallet_transaction(repeat('a', 64), 1200, 'Netflix', 'Cocos', now() + interval '30 seconds') ->> 'status',
          'duplicate', 'the same payment again is a duplicate');
select is((select count(*)::int from public.wallet_pending_payments where owner_id = '11111111-1111-1111-1111-111111111111'), 1,
          'still one pending row');

-- Other payments are kept separately: same card (different case, to prove reuse later), a foreign one, one for another card.
select set_config('test.p2', public.ingest_wallet_transaction(repeat('a', 64), 800, 'Spotify', 'COCOS', now() - interval '1 hour')::text, true);
select is(current_setting('test.p2')::jsonb ->> 'status', 'pending_account', 'a second payment is kept too');
select set_config('test.p3', public.ingest_wallet_foreign_transaction(repeat('a', 64), 11475, 'Padaria', 'Visa', now() - interval '2 hours',
  'BRL', 42.50, 7.65, 1500, 'R$ 42,50')::text, true);
select is(current_setting('test.p3')::jsonb ->> 'status', 'pending_account', 'a foreign charge with no account is kept as pending');
select is((select note || '|' || amount::text from public.wallet_pending_payments
           where id = (current_setting('test.p3')::jsonb ->> 'pending_id')::uuid),
          'Padaria · R$ 42,50|11475.00', 'it keeps the pesos amount and the note with the original amount');
select set_config('test.p4', public.ingest_wallet_transaction(repeat('a', 64), 500, 'Kiosco', 'Brubank', now() - interval '3 hours')::text, true);
select set_config('test.p5', public.ingest_wallet_transaction(repeat('a', 64), 300, 'Farmacia', 'Brubank', now() - interval '4 hours')::text, true);

-- Other branches are untouched ------------------------------------------------------------------------------------
select is(public.ingest_wallet_transaction(repeat('c', 64), 100, 'X', 'Cocos', now()) ->> 'reason', 'invalid_token',
          'an unknown token is still rejected');
select is(public.ingest_wallet_transaction(repeat('a', 64), 0, 'X', 'Cocos', now()) ->> 'reason', 'missing_data',
          'a missing amount is still rejected');
select is((select count(*)::int from public.wallet_pending_payments where owner_id = '11111111-1111-1111-1111-111111111111'), 5,
          'rejected payments are not kept as pending');

-- U2 has no expense category: the pending payment is kept, but cannot be posted ----------------------------------------
select set_config('test.u2', public.ingest_wallet_transaction(repeat('b', 64), 700, 'Cine', 'Cocos', now())::text, true);
select is(current_setting('test.u2')::jsonb ->> 'status', 'pending_account', 'U2: kept as pending');

-- Resolve: security ---------------------------------------------------------------------------------------------
reset role;
set local role authenticated;
select set_config('request.jwt.claims', '{"role": "authenticated"}', true);
select throws_ok(format('select public.resolve_wallet_pending_payment(%L, %L)', current_setting('test.p1')::jsonb ->> 'pending_id', 'dismiss'),
                 '42501', 'not_authenticated', 'resolving needs a user');
select throws_ok('select * from public.list_wallet_pending_payments()', '42501', 'not_authenticated', 'listing needs a user');

select set_config('request.jwt.claims', '{"sub": "33333333-3333-3333-3333-333333333333", "role": "authenticated"}', true);
select is((select count(*)::int from public.wallet_pending_payments), 0, 'another user sees no pending payments (RLS)');
select is((select count(*)::int from public.list_wallet_pending_payments()), 0, 'another user lists none');
select throws_ok(format('select public.resolve_wallet_pending_payment(%L, %L)', current_setting('test.p1')::jsonb ->> 'pending_id', 'dismiss'),
                 'P0002', 'pending_payment_not_found', 'another user cannot resolve it');

select set_config('request.jwt.claims', '{"sub": "11111111-1111-1111-1111-111111111111", "role": "authenticated"}', true);
select is((select count(*)::int from public.list_wallet_pending_payments()), 5, 'the owner lists the pending payments');
select is((select merchant from public.list_wallet_pending_payments() limit 1), 'Netflix', 'newest first');
select throws_ok(format('select public.resolve_wallet_pending_payment(%L, %L)', current_setting('test.p1')::jsonb ->> 'pending_id', 'delete'),
                 '22023', 'invalid_action', 'only the three actions');
select throws_ok(format('select public.resolve_wallet_pending_payment(%L, %L)', current_setting('test.p1')::jsonb ->> 'pending_id', 'use_account'),
                 '22023', 'account_required', 'use_account needs an account');
select throws_ok(format('select public.resolve_wallet_pending_payment(%L, %L, %L)', current_setting('test.p1')::jsonb ->> 'pending_id',
                        'use_account', 'a3000000-0000-0000-0000-000000000003'),
                 'P0002', 'account_not_found', 'another user''s account cannot be used');

-- create_account ------------------------------------------------------------------------------------------------
select is(public.resolve_wallet_pending_payment((current_setting('test.p1')::jsonb ->> 'pending_id')::uuid, 'create_account') ->> 'status',
          'resolved', 'create_account resolves the payment');
select is((select name || '|' || kind || '|' || currency || '|' || opening_balance::text from public.accounts
           where owner_id = '11111111-1111-1111-1111-111111111111'),
          'Cocos|wallet|ARS|0.00', 'an account named after the card is created');
select is((select t.amount::text || '|' || t.note || '|' || t.kind || '|' || t.status || '|' || c.name || '|' || a.name
           from public.transactions t join public.categories c on c.id = t.category_id join public.accounts a on a.id = t.account_id
           where t.owner_id = '11111111-1111-1111-1111-111111111111'),
          '1200.00|Netflix|expense|posted|Otros|Cocos', 'the expense is posted like the ingest does (Otros fallback)');
select is((select count(*)::int from public.wallet_imports where owner_id = '11111111-1111-1111-1111-111111111111' and outcome = 'posted'), 1,
          'a posted import row is logged');

-- Idempotent: resolving again creates neither a second movement nor a second account.
select is(public.resolve_wallet_pending_payment((current_setting('test.p1')::jsonb ->> 'pending_id')::uuid, 'create_account') ->> 'status',
          'resolved', 'resolving again returns the resolved row');
select is(public.resolve_wallet_pending_payment((current_setting('test.p1')::jsonb ->> 'pending_id')::uuid, 'dismiss') ->> 'status',
          'resolved', 'a later dismiss does not undo it');
select is((select count(*)::int from public.transactions where owner_id = '11111111-1111-1111-1111-111111111111'), 1, 'still one movement');
select is((select count(*)::int from public.accounts where owner_id = '11111111-1111-1111-1111-111111111111'), 1, 'still one account');

-- An account with the same normalized name is reused, never duplicated ('COCOS' vs 'Cocos').
select is(public.resolve_wallet_pending_payment((current_setting('test.p2')::jsonb ->> 'pending_id')::uuid, 'create_account') ->> 'status',
          'resolved', 'the second payment resolves');
select is((select count(*)::int from public.accounts where owner_id = '11111111-1111-1111-1111-111111111111'), 1,
          'the existing account is reused (same name ignoring case)');
select is((select count(*)::int from public.transactions where owner_id = '11111111-1111-1111-1111-111111111111'), 2, 'two movements');

-- From now on that card matches the account: the ingest posts directly.
reset role;
set local role service_role;
select is(public.ingest_wallet_transaction(repeat('a', 64), 90, 'Uber', 'Cocos', now()) ->> 'status', 'created',
          'a later payment with that card is posted directly');

-- use_account / dismiss / archived --------------------------------------------------------------------------------
reset role;
insert into public.accounts (id, owner_id, name, kind) values
  ('a1000000-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111', 'Efectivo', 'cash'),
  ('a1000000-0000-0000-0000-000000000002', '11111111-1111-1111-1111-111111111111', 'Vieja', 'bank');
update public.accounts set archived_at = now() where id = 'a1000000-0000-0000-0000-000000000002';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub": "11111111-1111-1111-1111-111111111111", "role": "authenticated"}', true);
select throws_ok(format('select public.resolve_wallet_pending_payment(%L, %L, %L)', current_setting('test.p4')::jsonb ->> 'pending_id',
                        'use_account', 'a1000000-0000-0000-0000-000000000002'),
                 '23514', 'account_archived', 'an archived account is refused');
select is((select status from public.wallet_pending_payments where id = (current_setting('test.p4')::jsonb ->> 'pending_id')::uuid),
          'pending', 'the payment stays pending after a refusal');
select is(public.resolve_wallet_pending_payment((current_setting('test.p4')::jsonb ->> 'pending_id')::uuid, 'use_account',
          'a1000000-0000-0000-0000-000000000001') ->> 'status', 'resolved', 'use_account posts it on the chosen account');
select is((select a.name || '|' || t.amount::text || '|' || t.note from public.transactions t join public.accounts a on a.id = t.account_id
           where t.id = (select transaction_id from public.wallet_pending_payments
                         where id = (current_setting('test.p4')::jsonb ->> 'pending_id')::uuid)),
          'Efectivo|500.00|Kiosco', 'on that account, with the merchant as note');
select is((select count(*)::int from public.accounts where owner_id = '11111111-1111-1111-1111-111111111111'), 3,
          'use_account creates no account');

select is(public.resolve_wallet_pending_payment((current_setting('test.p5')::jsonb ->> 'pending_id')::uuid, 'dismiss') ->> 'status',
          'dismissed', 'dismiss works');
select is(public.resolve_wallet_pending_payment((current_setting('test.p5')::jsonb ->> 'pending_id')::uuid, 'use_account',
          'a1000000-0000-0000-0000-000000000001') ->> 'status', 'dismissed', 'a dismissed payment cannot be posted afterwards');
select is((select count(*)::int from public.transactions where note = 'Farmacia'), 0, 'dismissing creates no movement');

-- The foreign pending keeps its note when posted.
select is(public.resolve_wallet_pending_payment((current_setting('test.p3')::jsonb ->> 'pending_id')::uuid, 'use_account',
          'a1000000-0000-0000-0000-000000000001') ->> 'status', 'resolved', 'the foreign pending is posted on an account');
select is((select note || '|' || amount::text from public.transactions where note like 'Padaria%'), 'Padaria · R$ 42,50|11475.00',
          'with the pesos amount and the original-amount note');

-- Dedupe survives resolution: the same event after it was resolved or dismissed is still a duplicate.
reset role;
set local role service_role;
select is(public.ingest_wallet_transaction(repeat('a', 64), 300, 'Farmacia', 'Brubank', now() - interval '4 hours') ->> 'status', 'duplicate',
          'a dismissed event sent again is a duplicate');

-- No expense category: the payment cannot be posted, and the account it would create is rolled back ---------------------
reset role;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub": "22222222-2222-2222-2222-222222222222", "role": "authenticated"}', true);
select throws_ok(format('select public.resolve_wallet_pending_payment(%L, %L)', current_setting('test.u2')::jsonb ->> 'pending_id', 'create_account'),
                 '55000', 'no_category', 'without an expense category it is refused');
select is((select count(*)::int from public.accounts where owner_id = '22222222-2222-2222-2222-222222222222'), 0,
          'the account is not created when posting fails');
select is((select status from public.wallet_pending_payments where id = (current_setting('test.u2')::jsonb ->> 'pending_id')::uuid),
          'pending', 'the payment stays pending');

select * from finish();
rollback;
