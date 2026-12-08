-- pgTAP: «Eliminar para todos» con deudas pendientes (20270101000000_delete_group_with_debts).
-- A (administrador) elimina "Depto" donde B le debe 50.00 a A y C no tiene saldo. "Otro" (de D) no se toca.
begin;
create extension if not exists pgtap with schema extensions;

select plan(17);

insert into auth.users (id, email) values
  ('11111111-1111-1111-1111-111111111111', 'a@example.com'),
  ('22222222-2222-2222-2222-222222222222', 'b@example.com'),
  ('33333333-3333-3333-3333-333333333333', 'c@example.com'),
  ('44444444-4444-4444-4444-444444444444', 'd@example.com');

insert into public.plus_entitlements (user_id, source, expires_at)
values ('11111111-1111-1111-1111-111111111111', 'promo', now() + interval '30 days');

update public.profiles set display_name = 'Ana' where id = '11111111-1111-1111-1111-111111111111';
update public.profiles set display_name = 'Beto' where id = '22222222-2222-2222-2222-222222222222';
update public.profiles set display_name = 'Caro' where id = '33333333-3333-3333-3333-333333333333';
update public.profiles set display_name = 'Dani' where id = '44444444-4444-4444-4444-444444444444';

insert into public.groups (id, name, kind, created_by) values
  ('90000000-0000-0000-0000-000000000021', 'Depto', 'hogar', '11111111-1111-1111-1111-111111111111'),
  ('90000000-0000-0000-0000-000000000022', 'Otro', 'hogar', '44444444-4444-4444-4444-444444444444');
insert into public.group_members (group_id, user_id, role) values
  ('90000000-0000-0000-0000-000000000021', '11111111-1111-1111-1111-111111111111', 'owner'),
  ('90000000-0000-0000-0000-000000000021', '22222222-2222-2222-2222-222222222222', 'member'),
  ('90000000-0000-0000-0000-000000000021', '33333333-3333-3333-3333-333333333333', 'member'),
  ('90000000-0000-0000-0000-000000000022', '44444444-4444-4444-4444-444444444444', 'owner'),
  ('90000000-0000-0000-0000-000000000022', '22222222-2222-2222-2222-222222222222', 'member');

-- A pays 100.00 split with B: A +50.00, B -50.00, C 0.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub": "11111111-1111-1111-1111-111111111111", "role": "authenticated"}', true);
select public.create_shared_expense(
  p_group => '90000000-0000-0000-0000-000000000021', p_amount => 100.00, p_description => 'Super',
  p_template_slug => null, p_occurred_on => '2026-11-01', p_paid_by => '11111111-1111-1111-1111-111111111111',
  p_split_method => 'equal',
  p_participants => array['11111111-1111-1111-1111-111111111111', '22222222-2222-2222-2222-222222222222']::uuid[]);
reset role;

-- Permissions -----------------------------------------------------------------------------------------------------------------
select ok(not has_function_privilege('anon', 'public.delete_group_for_all(uuid, text, boolean)', 'execute'),
  'anon cannot call delete_group_for_all');
select ok(not has_function_privilege('authenticated', 'private.push_group_notice()', 'execute')
          and not has_function_privilege('anon', 'private.push_group_notice()', 'execute'),
  'anon/authenticated cannot call private.push_group_notice');
select ok(not has_function_privilege('authenticated', 'public.group_open_balance_count(uuid)', 'execute')
          and not has_function_privilege('anon', 'public.group_open_balance_count(uuid)', 'execute'),
  'anon/authenticated cannot call the internal group_open_balance_count');

-- B is a member, not an administrator.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub": "22222222-2222-2222-2222-222222222222", "role": "authenticated"}', true);
select throws_ok(
  $$select public.delete_group_for_all('90000000-0000-0000-0000-000000000021', 'Depto', true)$$,
  '42501', 'not_group_admin', 'a member without permission cannot delete the group');

-- A, without accepting the open balances: refused as before.
select set_config('request.jwt.claims', '{"sub": "11111111-1111-1111-1111-111111111111", "role": "authenticated"}', true);
select throws_ok(
  $$select public.delete_group_for_all('90000000-0000-0000-0000-000000000021', 'Depto', false)$$,
  '23514', 'group_has_open_balances', 'without the explicit confirmation, open balances still block');

-- A accepts: it works.
select is(
  public.delete_group_for_all('90000000-0000-0000-0000-000000000021', 'depto ', true),
  '{"status": "archived", "open_balances": 2, "notified": 2}'::jsonb,
  'an administrator deletes the group with debts after confirming them');
reset role;

select ok((select archived_at is not null from public.groups where id = '90000000-0000-0000-0000-000000000021'),
  'the group is archived (soft), not deleted');

-- Notices: exactly one for each other member, with their own net.
select is((select count(*)::int from public.notifications
           where kind = 'group_archived' and group_id = '90000000-0000-0000-0000-000000000021'
             and user_id = '22222222-2222-2222-2222-222222222222'), 1, 'B gets exactly one notice');
select is((select amount from public.notifications
           where kind = 'group_archived' and group_id = '90000000-0000-0000-0000-000000000021'
             and user_id = '22222222-2222-2222-2222-222222222222'), -50.00::numeric, 'B''s notice says B owes 50.00');
select is((select count(*)::int from public.notifications
           where kind = 'group_archived' and group_id = '90000000-0000-0000-0000-000000000021'
             and user_id = '33333333-3333-3333-3333-333333333333' and amount is null), 1,
  'C gets exactly one notice, without amount (nothing pending for C)');
select is((select count(*)::int from public.notifications
           where kind = 'group_archived' and user_id = '11111111-1111-1111-1111-111111111111'), 0,
  'the person who deleted it gets no notice');

-- Balances stay recorded and readable.
select is((select count(*)::int from public.shared_expenses where group_id = '90000000-0000-0000-0000-000000000021'), 1,
  'the shared expense is kept');
select is((select net from public.group_balance_rows('90000000-0000-0000-0000-000000000021')
           where user_id = '22222222-2222-2222-2222-222222222222'), -50.00::numeric, 'B''s balance is unchanged');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub": "22222222-2222-2222-2222-222222222222", "role": "authenticated"}', true);
select is((select my_net from public.get_my_hidden_and_archived_groups()
           where id = '90000000-0000-0000-0000-000000000021'), -50.00::numeric,
  'B still reads the archived group and its pending balance');
reset role;

-- Nothing else is touched.
select ok((select archived_at is null from public.groups where id = '90000000-0000-0000-0000-000000000022'),
  'another group stays active');
select is((select count(*)::int from public.notifications where group_id = '90000000-0000-0000-0000-000000000022'), 0,
  'another group gets no notices');

-- The constraint: 'group_archived' never carries amount 0 (null means nothing pending).
select throws_ok(
  $$insert into public.notifications (user_id, kind, group_id, group_name, actor_id, actor_name, amount) values
    ('22222222-2222-2222-2222-222222222222', 'group_archived', '90000000-0000-0000-0000-000000000021', 'Depto',
     '11111111-1111-1111-1111-111111111111', 'Ana', 0)$$,
  '23514', null, 'group_archived rejects amount = 0');

select * from finish();
rollback;
