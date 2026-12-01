-- pgTAP: run with `supabase test db` against a local stack (after 20261221000000_assistant_memories.sql).
begin;
create extension if not exists pgtap with schema extensions;

select plan(46);

insert into auth.users (id, email) values
  ('11111111-1111-1111-1111-111111111111', 'a@example.com'),
  ('22222222-2222-2222-2222-222222222222', 'b@example.com'),
  ('33333333-3333-3333-3333-333333333333', 'c@example.com');

-- Grants, RLS, cap ----------------------------------------------------------------------------------------
select is((select relrowsecurity from pg_class where oid = 'public.assistant_memories'::regclass), true, 'RLS is enabled');
select is(has_table_privilege('authenticated', 'public.assistant_memories', 'SELECT'), true, 'authenticated can SELECT');
select is(has_table_privilege('authenticated', 'public.assistant_memories', 'DELETE'), true, 'authenticated can DELETE');
select is(has_table_privilege('authenticated', 'public.assistant_memories', 'INSERT'), false, 'authenticated cannot INSERT');
select is(has_table_privilege('authenticated', 'public.assistant_memories', 'UPDATE'), false, 'authenticated cannot UPDATE');
select is(has_table_privilege('anon', 'public.assistant_memories', 'SELECT'), false, 'anon has no SELECT');
select is(has_function_privilege('anon', 'public.save_assistant_memory(text,text)', 'EXECUTE'), false, 'anon cannot execute the save RPC');
select is(public.assistant_memory_limit(), 30, 'the cap is 30');

-- Save through the RPC as A --------------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub": "11111111-1111-1111-1111-111111111111", "role": "authenticated"}', true);

select is((public.save_assistant_memory('goal', E'  Quiere juntar \n para un auto en 2027  ')->>'content'),
  'Quiere juntar para un auto en 2027', 'the RPC trims and collapses whitespace');
select is((select count(*)::int from public.assistant_memories), 1, 'one row stored');
select is((select kind from public.assistant_memories), 'goal', 'the kind is stored');
select is(public.save_assistant_memory('goal', 'QUIERE JUNTAR   para un AUTO en 2027')->>'already_saved', 'true',
  'a case and whitespace variant is a duplicate');
select is((select count(*)::int from public.assistant_memories), 1, 'the duplicate did not insert a row');
select is(public.save_assistant_memory('preference', 'Prefiere que le hablen directo')->>'already_saved', 'false',
  'a new note reports already_saved = false');

select throws_ok($$select public.save_assistant_memory('secret', 'algo')$$, '22023', 'invalid_kind', 'invalid kind is rejected');
select throws_ok($$select public.save_assistant_memory(null, 'algo')$$, '22023', 'invalid_kind', 'null kind is rejected');
select throws_ok($$select public.save_assistant_memory('goal', '   ')$$, '22023', 'invalid_content', 'blank content is rejected');
select throws_ok($$select public.save_assistant_memory('goal', null)$$, '22023', 'invalid_content', 'null content is rejected');
select throws_ok($$select public.save_assistant_memory('goal', repeat('a', 201))$$, '22023', 'invalid_content', '201 chars are rejected');
select lives_ok($$select public.save_assistant_memory('context', repeat('b', 200))$$, '200 chars are accepted');
select throws_ok($$select public.save_assistant_memory('goal', 'hola' || chr(7) || 'mundo')$$, '22023', 'invalid_content',
  'control characters are rejected');

-- Direct writes are denied -------------------------------------------------------------------------------
select throws_ok($$insert into public.assistant_memories (user_id, kind, content)
  values ('11111111-1111-1111-1111-111111111111', 'goal', 'directo')$$, '42501', null, 'a client cannot insert directly');
select throws_ok($$update public.assistant_memories set content = 'cambiado'$$, '42501', null, 'a client cannot update directly');

-- Cap: A has 3 rows; fill up to 30 then the 31st fails with the typed error ---------------------------------
select lives_ok($$select public.save_assistant_memory('context', 'Nota numero ' || g) from generate_series(1, 27) g$$,
  'A fills the cap (30 rows)');
select is((select count(*)::int from public.assistant_memories), 30, 'A has 30 rows');
select throws_ok($$select public.save_assistant_memory('context', 'Una nota de mas')$$, '22023', 'memory_limit_reached',
  'the 31st note is rejected with the typed error');
select is((select count(*)::int from public.assistant_memories), 30, 'nothing was deleted to make room');
select is(public.save_assistant_memory('goal', 'Quiere juntar para un auto en 2027')->>'already_saved', 'true',
  'a duplicate still answers at the cap');

-- B cannot see or delete A's rows ---------------------------------------------------------------------------
create temp table a_row as select id from public.assistant_memories where kind = 'goal' limit 1;
select set_config('request.jwt.claims', '{"sub": "22222222-2222-2222-2222-222222222222", "role": "authenticated"}', true);
select is((select count(*)::int from public.assistant_memories), 0, 'B cannot read A rows');
select is(public.save_assistant_memory('goal', 'Quiere juntar para un auto en 2027')->>'already_saved', 'false',
  'the same text from B is not a duplicate of A');
select is(public.delete_assistant_memory((select id from public.assistant_memories limit 1)), true, 'B deletes their own note through the RPC');
select is(public.delete_assistant_memory(gen_random_uuid()), false, 'deleting a missing id returns false');
select is(public.delete_assistant_memory((select id from a_row)), false, 'B calling the delete RPC with the ACTUAL id of an A row deletes nothing');
set local role postgres;
select is((select count(*)::int from public.assistant_memories where id = (select id from a_row)), 1, 'A row still exists after B tried to delete it');
set local role authenticated;

-- A reads and deletes their own rows -----------------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub": "11111111-1111-1111-1111-111111111111", "role": "authenticated"}', true);
select is((select count(*)::int from public.assistant_memories), 30, 'A still has 30 rows (B deleted nothing of A)');
select is(public.delete_assistant_memory('00000000-0000-0000-0000-000000000000'), false, 'unknown id is a no-op');
select is(public.delete_assistant_memory((select id from public.assistant_memories where kind = 'preference')), true,
  'A deletes one through the RPC');
select is((select count(*)::int from public.assistant_memories), 29, 'one row less');
delete from public.assistant_memories where kind = 'context' and content like 'Nota numero 1%';
select is((select count(*)::int from public.assistant_memories where content like 'Nota numero 1%'), 0, 'A deletes rows through RLS');

-- anon ------------------------------------------------------------------------------------------------------
set local role anon;
select throws_ok($$select count(*) from public.assistant_memories$$, '42501', null, 'anon cannot read');
select throws_ok($$select public.save_assistant_memory('goal', 'x')$$, '42501', null, 'anon cannot call the save RPC');

-- Unauthenticated authenticated role (no sub) ----------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"role": "authenticated"}', true);
select throws_ok($$select public.save_assistant_memory('goal', 'sin sesion')$$, '42501', 'not_authenticated',
  'a token without a user is rejected');

-- The real deletion entry point (private.delete_account_data) leaves no memory rows ---------------------------------
select set_config('request.jwt.claims', '{"sub": "33333333-3333-3333-3333-333333333333", "role": "authenticated"}', true);
select public.save_assistant_memory('goal', 'Quiere ahorrar para un viaje');
select public.save_assistant_memory('preference', 'Prefiere respuestas cortas');
set local role postgres;
select is((select count(*)::int from public.assistant_memories where user_id = '33333333-3333-3333-3333-333333333333'), 2,
  'C has two memories before the account is deleted');
select private.delete_account_data('33333333-3333-3333-3333-333333333333');
select is((select count(*)::int from public.assistant_memories where user_id = '33333333-3333-3333-3333-333333333333'), 0,
  'private.delete_account_data leaves no memory rows');

-- Deleting the auth user removes the rows (account deletion relies on this cascade) -----------------------------------
set local role postgres;
select ok((select count(*) from public.assistant_memories where user_id = '11111111-1111-1111-1111-111111111111') > 0,
  'A still has rows before the account is deleted');
delete from auth.users where id = '11111111-1111-1111-1111-111111111111';
select is((select count(*)::int from public.assistant_memories where user_id = '11111111-1111-1111-1111-111111111111'), 0,
  'deleting the auth user removes the memories');

select * from finish();
rollback;
