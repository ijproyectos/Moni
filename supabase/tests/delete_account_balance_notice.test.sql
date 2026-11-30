-- pgTAP: `supabase test db` en un stack local, después de aplicar 20261217000100_delete_account_balance_notice (y toda la cadena
-- de migraciones anteriores). No se corrió en este cambio (no había Docker/Supabase local disponible en el entorno que lo escribió):
-- correrlo antes de confiar en él.
--
-- Cubre solo lo que agrega 20261217000100: el monto/dirección del aviso 'member_left' y la reasignación de
-- trip_booking_participants.user_id. El resto de private.delete_account_data (anonimización, grupos sin integrantes, etc.) ya está
-- cubierto por el comportamiento esperado documentado en 20261210000000/20261216000000, no por un test existente.
begin;
create extension if not exists pgtap with schema extensions;

select plan(7);

-- Fixtures as superuser ------------------------------------------------------------------------------
-- A is the one who deletes the account. B stays in "Depto" (where A has a 50.00 balance). C stays in
-- "Viaje Sur" (where A never had any shared expense, so the balance is zero).
insert into auth.users (id, email) values
  ('11111111-1111-1111-1111-111111111111', 'a@example.com'),
  ('22222222-2222-2222-2222-222222222222', 'b@example.com'),
  ('33333333-3333-3333-3333-333333333333', 'c@example.com');

insert into public.plus_entitlements (user_id, source, expires_at)
values ('11111111-1111-1111-1111-111111111111', 'promo', now() + interval '30 days');

update public.profiles set display_name = 'Ana' where id = '11111111-1111-1111-1111-111111111111';
update public.profiles set display_name = 'Beto' where id = '22222222-2222-2222-2222-222222222222';
update public.profiles set display_name = 'Caro' where id = '33333333-3333-3333-3333-333333333333';

insert into public.groups (id, name, kind, created_by) values
  ('90000000-0000-0000-0000-000000000011', 'Depto', 'hogar', '11111111-1111-1111-1111-111111111111'),
  ('90000000-0000-0000-0000-000000000012', 'Viaje Sur', 'viaje', '11111111-1111-1111-1111-111111111111');
insert into public.group_members (group_id, user_id, role) values
  ('90000000-0000-0000-0000-000000000011', '11111111-1111-1111-1111-111111111111', 'owner'),
  ('90000000-0000-0000-0000-000000000011', '22222222-2222-2222-2222-222222222222', 'member'),
  ('90000000-0000-0000-0000-000000000012', '11111111-1111-1111-1111-111111111111', 'owner'),
  ('90000000-0000-0000-0000-000000000012', '33333333-3333-3333-3333-333333333333', 'member');

-- A pays 100.00 in Depto split evenly with B: A's net ends up at +50.00 (paid 100 - owed 50).
set local role authenticated;
select set_config('request.jwt.claims', '{"sub": "11111111-1111-1111-1111-111111111111", "role": "authenticated"}', true);
select public.create_shared_expense(
  p_group => '90000000-0000-0000-0000-000000000011', p_amount => 100.00, p_description => 'Super',
  p_template_slug => null, p_occurred_on => '2026-11-01', p_paid_by => '11111111-1111-1111-1111-111111111111',
  p_split_method => 'equal',
  p_participants => array['11111111-1111-1111-1111-111111111111', '22222222-2222-2222-2222-222222222222']::uuid[]);
reset role;

select is(
  (select net from public.group_balance_rows('90000000-0000-0000-0000-000000000011')
   where user_id = '11111111-1111-1111-1111-111111111111'),
  50.00::numeric, 'fixture: A is owed 50.00 in Depto before deleting the account');

-- A trip booking that B (not A) owns in Depto, with A added as a participant: the known FK bug (see migration header).
insert into public.trip_bookings (id, owner_id, group_id, scope, kind, title, total) values
  ('b0000000-0000-0000-0000-000000000001', '22222222-2222-2222-2222-222222222222',
   '90000000-0000-0000-0000-000000000011', 'shared', 'other', 'Vuelo', 100);
insert into public.trip_booking_participants (booking_id, user_id) values
  ('b0000000-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111');

-- notifications.amount: 'member_left' admits null or any value distinct from zero (the sign is the direction), never zero.
select throws_ok(
  $$insert into public.notifications (user_id, kind, group_id, group_name, actor_id, actor_name, amount) values
    ('22222222-2222-2222-2222-222222222222', 'member_left', '90000000-0000-0000-0000-000000000011', 'Depto',
     '11111111-1111-1111-1111-111111111111', 'Ana', 0)$$,
  '23514', null, 'member_left rejects amount = 0 (null is how "no balance" is represented)');
select lives_ok(
  $$insert into public.notifications (user_id, kind, group_id, group_name, actor_id, actor_name, amount) values
    ('22222222-2222-2222-2222-222222222222', 'member_left', '90000000-0000-0000-0000-000000000011', 'Depto',
     '11111111-1111-1111-1111-111111111111', 'Ana', -50)$$,
  'member_left accepts a negative amount (the other direction)');
delete from public.notifications where kind = 'member_left';

-- Deleting A's account: lives_ok alone already proves the trip_booking_participants FK no longer blocks it.
select lives_ok($$select private.delete_account_data('11111111-1111-1111-1111-111111111111')$$,
  'delete_account_data succeeds even with A as a participant on someone else''s shared booking');

select is(
  (select user_id from public.trip_booking_participants where booking_id = 'b0000000-0000-0000-0000-000000000001'),
  (select ghost_id from private.deleted_account_ghosts order by created_at desc limit 1),
  'the booking seat is reassigned to the ghost, not deleted or left dangling');

select is(
  (select amount from public.notifications
   where kind = 'member_left' and group_id = '90000000-0000-0000-0000-000000000011'
     and user_id = '22222222-2222-2222-2222-222222222222'),
  50.00::numeric, 'B''s notice carries A''s 50.00 net balance in Depto (now owed to "Ex integrante")');
select is(
  (select amount from public.notifications
   where kind = 'member_left' and group_id = '90000000-0000-0000-0000-000000000012'
     and user_id = '33333333-3333-3333-3333-333333333333'),
  null::numeric, 'C gets the plain notice (no amount) in Viaje Sur, where A had no balance');

select * from finish();
rollback;
