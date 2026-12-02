-- pgTAP: run with `supabase test db` against a local stack (after 20261226000000_installment_confirmation.sql).
begin;
create extension if not exists pgtap with schema extensions;

select plan(27);

insert into auth.users (id, email) values
  ('11111111-1111-1111-1111-111111111111', 'a@example.com'),
  ('22222222-2222-2222-2222-222222222222', 'b@example.com');

insert into public.accounts (id, owner_id, name, kind, closing_day, due_day) values
  ('a0000000-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111', 'A Visa', 'credit_card', 25, 5);
insert into public.categories (id, owner_id, kind, name, icon, color) values
  ('ca000000-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111', 'expense', 'Compras', 'ShoppingCart', '#064735');

-- Grants ----------------------------------------------------------------------------------------------------
select is(has_function_privilege('anon', 'public.rename_installment_plan(uuid,text)', 'EXECUTE'), false, 'anon cannot execute the rename RPC');
select is(has_function_privilege('authenticated', 'public.rename_installment_plan(uuid,text)', 'EXECUTE'), true, 'authenticated can execute it');
select is(has_function_privilege('public', 'public.rename_installment_plan(uuid,text)', 'EXECUTE'), false, 'public cannot execute it');

-- Unauthenticated ----------------------------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"role": "authenticated"}', true);
select throws_ok($$select public.rename_installment_plan(gen_random_uuid(), 'x')$$, '42501', 'not_authenticated', 'no user is rejected');

-- A creates two plans ------------------------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub": "11111111-1111-1111-1111-111111111111", "role": "authenticated"}', true);
create temp table plans (label text primary key, id uuid);
grant all on plans to authenticated;
insert into plans values
  ('live', public.create_installment_purchase('a0000000-0000-0000-0000-000000000001', 'Heladera', 'ca000000-0000-0000-0000-000000000001', 600000, 6, 1, current_date, null, null)),
  ('dead', public.create_installment_purchase('a0000000-0000-0000-0000-000000000001', 'Notebook', 'ca000000-0000-0000-0000-000000000001', 300000, 3, 1, current_date, null, null));
select is((select count(*)::int from public.transactions t join plans p on p.id = t.installment_plan_id where p.label = 'live'), 6, 'the plan has 6 rows');
select is((select count(distinct note)::int from public.transactions t join plans p on p.id = t.installment_plan_id where p.label = 'live'), 1, 'all rows share the plan name as note');
select is((select count(*)::int from public.transactions t join plans p on p.id = t.installment_plan_id where p.label = 'live' and t.status = 'scheduled'), 5, 'only the current installment is posted; the other 5 are scheduled');

-- Owner renames ---------------------------------------------------------------------------------------------------
create temp table before_rows as
  select t.id, t.amount, t.occurred_on, t.statement_closing_on, t.account_id, t.category_id, t.installment_number, t.status
  from public.transactions t join plans p on p.id = t.installment_plan_id where p.label = 'live';
select is(public.rename_installment_plan((select id from plans where label = 'live'), E'  Heladera Samsung  '), 'Heladera Samsung', 'the owner renames and gets the trimmed name');
select is((select description from public.installment_plans where id = (select id from plans where label = 'live')), 'Heladera Samsung', 'the plan description changed');
select is((select count(*)::int from public.transactions t join plans p on p.id = t.installment_plan_id
  where p.label = 'live' and t.note = 'Heladera Samsung'), 6, 'every row note follows the plan name');
select is((select count(*)::int from public.transactions t join before_rows b using (id)
  where t.amount = b.amount and t.occurred_on = b.occurred_on and t.statement_closing_on is not distinct from b.statement_closing_on
    and t.account_id = b.account_id and t.category_id = b.category_id and t.installment_number = b.installment_number and t.status = b.status), 6,
  'nothing but the note changed on the rows');
select is((select count(*)::int from public.transactions where note = 'Notebook'), 3, 'the other plan keeps its name');
select lives_ok($$select public.rename_installment_plan((select id from plans where label = 'live'), 'Heladera Samsung')$$, 'renaming to the same name is fine');
select lives_ok($$select public.rename_installment_plan((select id from plans where label = 'live'), repeat('b', 80))$$, '80 characters are accepted');

-- Validation -----------------------------------------------------------------------------------------------------------
select throws_ok($$select public.rename_installment_plan((select id from plans where label = 'live'), '   ')$$, '22023', 'invalid_description', 'blank is rejected');
select throws_ok($$select public.rename_installment_plan((select id from plans where label = 'live'), null)$$, '22023', 'invalid_description', 'null is rejected');
select throws_ok($$select public.rename_installment_plan((select id from plans where label = 'live'), repeat('c', 81))$$, '22023', 'invalid_description', '81 characters are rejected');
select is((select description from public.installment_plans where id = (select id from plans where label = 'live')), repeat('b', 80), 'a rejected rename left the name alone');
select throws_ok($$select public.rename_installment_plan(gen_random_uuid(), 'x')$$, '23503', 'plan_not_found', 'an unknown plan is not found');

-- Direct writes stay closed -----------------------------------------------------------------------------------------
select throws_ok($$update public.installment_plans set description = 'directo'$$, '42501', null, 'a client cannot update plans directly');

-- Another user cannot -------------------------------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub": "22222222-2222-2222-2222-222222222222", "role": "authenticated"}', true);
select throws_ok($$select public.rename_installment_plan((select id from plans where label = 'live'), 'Robado')$$, '23503', 'plan_not_found', 'B cannot rename the plan of A');
select set_config('request.jwt.claims', '{"sub": "11111111-1111-1111-1111-111111111111", "role": "authenticated"}', true);
select is((select description from public.installment_plans where id = (select id from plans where label = 'live')), repeat('b', 80), 'the plan of A is intact after the attempt of B');
select is((select count(*)::int from public.transactions t join plans p on p.id = t.installment_plan_id where p.label = 'live' and t.note = repeat('b', 80)), 6, 'the rows of A are intact too');

-- Voided plan --------------------------------------------------------------------------------------------------------------
select is(public.void_installment_plan((select id from plans where label = 'dead')), 3, 'A voids the other plan');
select throws_ok($$select public.rename_installment_plan((select id from plans where label = 'dead'), 'Nuevo')$$, '23514', 'plan_voided', 'a voided plan cannot be renamed');
select is((select description from public.installment_plans where id = (select id from plans where label = 'dead')), 'Notebook', 'the voided plan keeps its name');
select is((select count(*)::int from public.transactions t join plans p on p.id = t.installment_plan_id where p.label = 'dead' and t.note = 'Notebook'), 3, 'and so do its voided rows');

select * from finish();
rollback;
