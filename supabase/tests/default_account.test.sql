-- pgTAP: run with `supabase test db` against a local stack (after 20261225000000_default_account.sql).
begin;
create extension if not exists pgtap with schema extensions;

select plan(23);

insert into auth.users (id, email) values
  ('11111111-1111-1111-1111-111111111111', 'a@example.com'),
  ('22222222-2222-2222-2222-222222222222', 'b@example.com');

insert into public.accounts (id, owner_id, name, kind) values
  ('a0000000-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111', 'A Efectivo', 'cash'),
  ('a0000000-0000-0000-0000-000000000002', '11111111-1111-1111-1111-111111111111', 'A Visa', 'credit_card'),
  ('a0000000-0000-0000-0000-000000000003', '11111111-1111-1111-1111-111111111111', 'A Vieja', 'bank'),
  ('b0000000-0000-0000-0000-000000000001', '22222222-2222-2222-2222-222222222222', 'B Banco', 'bank');
update public.accounts set archived_at = now() where id = 'a0000000-0000-0000-0000-000000000003';

-- Grants -------------------------------------------------------------------------------------------------------
select is(has_function_privilege('anon', 'public.set_default_account(uuid)', 'EXECUTE'), false, 'anon cannot execute the RPC');
select is(has_function_privilege('public', 'public.set_default_account(uuid)', 'EXECUTE'), false, 'public cannot execute the RPC');
select is(has_function_privilege('authenticated', 'public.set_default_account(uuid)', 'EXECUTE'), true, 'authenticated can execute the RPC');
select is(has_column_privilege('authenticated', 'public.profiles', 'default_account_id', 'UPDATE'), false, 'the client has no UPDATE on the column');
select is(has_column_privilege('authenticated', 'public.profiles', 'default_account_id', 'SELECT'), true, 'the client can read the column');

-- Unauthenticated -----------------------------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"role": "authenticated"}', true);
select throws_ok($$select public.set_default_account(null)$$, '42501', 'not_authenticated', 'no user is rejected');

-- Owner sets and clears ---------------------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub": "11111111-1111-1111-1111-111111111111", "role": "authenticated"}', true);
select is((select default_account_id from public.profiles), null, 'a new profile has no default');
select lives_ok($$select public.set_default_account('a0000000-0000-0000-0000-000000000002')$$, 'the owner sets a credit card as default');
select is((select default_account_id from public.profiles), 'a0000000-0000-0000-0000-000000000002'::uuid, 'the default is stored and readable');
select lives_ok($$select public.set_default_account('a0000000-0000-0000-0000-000000000001')$$, 'changing the default replaces it');
select is((select default_account_id from public.profiles), 'a0000000-0000-0000-0000-000000000001'::uuid, 'only one default at a time');
select lives_ok($$select public.set_default_account(null)$$, 'null clears the default');
select is((select default_account_id from public.profiles), null, 'the default is cleared');

-- Ownership and archive -----------------------------------------------------------------------------------------
select throws_ok($$select public.set_default_account('b0000000-0000-0000-0000-000000000001')$$, '23503', 'account_not_found', 'another user''s account is rejected');
select throws_ok($$select public.set_default_account(gen_random_uuid())$$, '23503', 'account_not_found', 'an unknown account is rejected');
select throws_ok($$select public.set_default_account('a0000000-0000-0000-0000-000000000003')$$, '23514', 'account_archived', 'an archived account is rejected');

-- Direct writes stay closed ------------------------------------------------------------------------------------
select throws_ok($$update public.profiles set default_account_id = 'b0000000-0000-0000-0000-000000000001'$$, '42501', null, 'a client cannot write the column directly');

-- Archiving the default clears it -----------------------------------------------------------------------------
select public.set_default_account('a0000000-0000-0000-0000-000000000002');
update public.accounts set archived_at = now() where id = 'a0000000-0000-0000-0000-000000000002';
select is((select default_account_id from public.profiles), null, 'archiving the default account clears the default');

-- Deleting the default account sets it to null ------------------------------------------------------------------
select public.set_default_account('a0000000-0000-0000-0000-000000000001');
reset role; -- clients cannot delete accounts; deletion happens through the delete-account flow (service side)
delete from public.accounts where id = 'a0000000-0000-0000-0000-000000000001';
set local role authenticated;
select is((select default_account_id from public.profiles), null, 'deleting the default account sets the default to null');

-- B is untouched ------------------------------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub": "22222222-2222-2222-2222-222222222222", "role": "authenticated"}', true);
select lives_ok($$select public.set_default_account('b0000000-0000-0000-0000-000000000001')$$, 'another user can set their own default');
reset role;
select is((select default_account_id from public.profiles where id = '11111111-1111-1111-1111-111111111111'), null, 'the other user''s change did not touch A');

-- Account deletion flow is unaffected by a default ----------------------------------------------------------
select lives_ok($$select private.delete_account_data('22222222-2222-2222-2222-222222222222')$$, 'deleting a user who has a default account works');
select is((select count(*)::int from public.profiles where id = '22222222-2222-2222-2222-222222222222'), 0, 'the profile is gone after the deletion');

select * from finish();
rollback;
