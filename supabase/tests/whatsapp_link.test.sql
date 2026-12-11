-- pgTAP: run with `supabase test db` against a local stack (after 20270103000000_whatsapp_link_codes.sql).
begin;
create extension if not exists pgtap with schema extensions;

select plan(17);

-- Fixtures as superuser ----------------------------------------------------------------------------
-- A: Plus. B: Plus. C: free.
insert into auth.users (id, email)
values
  ('11111111-1111-1111-1111-111111111111', 'a@example.com'),
  ('22222222-2222-2222-2222-222222222222', 'b@example.com'),
  ('33333333-3333-3333-3333-333333333333', 'c@example.com');

insert into public.plus_entitlements (user_id, source, granted_at, expires_at) values
  ('11111111-1111-1111-1111-111111111111', 'promo', now(), now() + interval '30 days'),
  ('22222222-2222-2222-2222-222222222222', 'promo', now(), now() + interval '30 days');

-- Grants -------------------------------------------------------------------------------------------
select is(has_table_privilege('authenticated', 'public.whatsapp_link_codes', 'SELECT'), false,
  'authenticated cannot read the codes table');
select is(has_function_privilege('authenticated', 'public.consume_whatsapp_link_code(text, text)', 'EXECUTE'), false,
  'authenticated cannot consume a code');
select is(has_function_privilege('anon', 'public.request_whatsapp_link_code()', 'EXECUTE'), false,
  'anon cannot request a code');

create temp table codes (who text primary key, code text);
grant all on table codes to authenticated;

-- Free user is refused -----------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub": "33333333-3333-3333-3333-333333333333", "role": "authenticated"}', true);
select throws_ok($$select * from public.request_whatsapp_link_code()$$, '54000', 'plus_required',
  'a free user cannot request a code');

-- Plus user A requests a code ----------------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub": "11111111-1111-1111-1111-111111111111", "role": "authenticated"}', true);
select matches((select code from public.request_whatsapp_link_code()), '^[A-HJKMNP-Z2-9]{8}$',
  'a Plus user gets an 8-char code');
select is((select linked from public.whatsapp_link_status()), false, 'not linked yet');

-- A second request replaces the first one (only one valid code per user).
insert into codes select 'a0', code from public.request_whatsapp_link_code();
insert into codes select 'a', code from public.request_whatsapp_link_code();
reset role;
select is((select count(*)::int from public.whatsapp_link_codes where user_id = '11111111-1111-1111-1111-111111111111'), 1,
  'one row per user: a new request replaces the previous code');

-- Consuming (service role) -------------------------------------------------------------------------
select is(public.consume_whatsapp_link_code((select code from codes where who = 'a0'), '5491111111111'), 'invalid',
  'the replaced (first) code no longer works');
select is(public.consume_whatsapp_link_code('WRONGCODE', '5491111111111'), 'invalid', 'unknown code is invalid');
select is(public.consume_whatsapp_link_code((select code from codes where who = 'a'), '5491111111111'), 'linked',
  'a valid code links the number');
select is(public.consume_whatsapp_link_code((select code from codes where who = 'a'), '5492222222222'), 'invalid',
  'the same code cannot be used twice');

-- Expired code -------------------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub": "22222222-2222-2222-2222-222222222222", "role": "authenticated"}', true);
insert into codes select 'b', code from public.request_whatsapp_link_code();
reset role;
update public.whatsapp_link_codes set expires_at = now() - interval '1 minute'
  where user_id = '22222222-2222-2222-2222-222222222222';
select is(public.consume_whatsapp_link_code((select code from codes where who = 'b'), '5493333333333'), 'invalid',
  'an expired code is invalid');

-- A number already linked is not re-linked ---------------------------------------------------------
update public.whatsapp_link_codes set expires_at = now() + interval '5 minutes'
  where user_id = '22222222-2222-2222-2222-222222222222';
select is(public.consume_whatsapp_link_code((select code from codes where who = 'b'), '5491111111111'), 'wa_taken',
  'a number linked to another user cannot be linked again');

-- Status and unlink of the caller only --------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub": "11111111-1111-1111-1111-111111111111", "role": "authenticated"}', true);
select is((select phone_last4 from public.whatsapp_link_status()), '1111', 'status shows only the last 4 digits');
select throws_ok($$select * from public.request_whatsapp_link_code()$$, '23505', 'already_linked',
  'a linked user cannot request another code before unlinking');
select lives_ok($$select public.unlink_whatsapp()$$, 'unlink works');
select is((select linked from public.whatsapp_link_status()), false, 'unlinked');

select * from finish();
rollback;
