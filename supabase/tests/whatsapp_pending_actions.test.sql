-- pgTAP: run with `supabase test db` against a local stack (after 20270107000000_whatsapp_pending_actions.sql).
begin;
create extension if not exists pgtap with schema extensions;

select plan(16);

insert into auth.users (id, email)
values
  ('11111111-1111-1111-1111-111111111111', 'a@example.com'),
  ('22222222-2222-2222-2222-222222222222', 'b@example.com');

-- Grants -------------------------------------------------------------------------------------------
select is(has_table_privilege('authenticated', 'public.whatsapp_pending_actions', 'SELECT'), false,
  'authenticated cannot read the table');
select is(has_table_privilege('anon', 'public.whatsapp_pending_actions', 'INSERT'), false,
  'anon cannot write the table');
select is(has_function_privilege('authenticated', 'public.claim_whatsapp_pending_action(uuid, uuid, text)', 'EXECUTE'), false,
  'authenticated cannot claim an action');
select is(has_function_privilege('authenticated', 'public.create_whatsapp_pending_action(uuid, text, jsonb)', 'EXECUTE'), false,
  'authenticated cannot create an action');
select is(has_function_privilege('service_role', 'public.claim_whatsapp_pending_action(uuid, uuid, text)', 'EXECUTE'), true,
  'service_role can claim');

-- Create / supersede -------------------------------------------------------------------------------
create temp table ids (who text primary key, id uuid);

insert into ids select 'a1', public.create_whatsapp_pending_action(
  '11111111-1111-1111-1111-111111111111', 'fixed_create', '{"name": "Edesur"}'::jsonb);
insert into ids select 'a2', public.create_whatsapp_pending_action(
  '11111111-1111-1111-1111-111111111111', 'fixed_pay', '{"occurrence_id": "x"}'::jsonb);
insert into ids select 'b1', public.create_whatsapp_pending_action(
  '22222222-2222-2222-2222-222222222222', 'subscription_create', '{"name": "Netflix"}'::jsonb);

select is((select status from public.whatsapp_pending_actions where id = (select id from ids where who = 'a1')), 'cancelled',
  'a new proposal cancels the previous pending one of the same user');
select is((select status from public.whatsapp_pending_actions where id = (select id from ids where who = 'b1')), 'pending',
  'another user''s pending action is untouched');
select throws_ok(
  $$insert into public.whatsapp_pending_actions (user_id, kind, payload) values ('11111111-1111-1111-1111-111111111111', 'transfer', '{}')$$,
  '23514', null, 'unknown kinds are rejected');
select throws_ok(
  $$insert into public.whatsapp_pending_actions (user_id, kind, payload) values ('11111111-1111-1111-1111-111111111111', 'fixed_pay', '[]')$$,
  '23514', null, 'the payload must be an object');

-- Claim: owner isolation ----------------------------------------------------------------------------
select is((select count(*)::int from public.claim_whatsapp_pending_action(
  (select id from ids where who = 'a2'), '22222222-2222-2222-2222-222222222222', 'confirmed')), 0,
  'a foreign user cannot claim the action');
select is((select status from public.whatsapp_pending_actions where id = (select id from ids where who = 'a2')), 'pending',
  'a foreign claim leaves it pending');

-- Claim: single execution ---------------------------------------------------------------------------
select is((select kind from public.claim_whatsapp_pending_action(
  (select id from ids where who = 'a2'), '11111111-1111-1111-1111-111111111111', 'confirmed')), 'fixed_pay',
  'the owner claims it once and gets kind and payload');
select is((select count(*)::int from public.claim_whatsapp_pending_action(
  (select id from ids where who = 'a2'), '11111111-1111-1111-1111-111111111111', 'confirmed')), 0,
  'a second claim of the same action returns nothing');
select is((select count(*)::int from public.claim_whatsapp_pending_action(
  (select id from ids where who = 'a1'), '11111111-1111-1111-1111-111111111111', 'confirmed')), 0,
  'a cancelled (superseded) action cannot be confirmed');

-- Claim: expiry ---------------------------------------------------------------------------------------
update public.whatsapp_pending_actions set expires_at = now() - interval '1 minute'
  where id = (select id from ids where who = 'b1');
select is((select count(*)::int from public.claim_whatsapp_pending_action(
  (select id from ids where who = 'b1'), '22222222-2222-2222-2222-222222222222', 'confirmed')), 0,
  'an expired action cannot be confirmed');
select is((select status from public.whatsapp_pending_actions where id = (select id from ids where who = 'b1')), 'expired',
  'the expired action is marked expired');

select * from finish();
rollback;
