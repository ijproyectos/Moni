-- pgTAP: run with `supabase test db` against a local stack (after 20261219000100_plus_monthly_renewal.sql).
begin;
create extension if not exists pgtap with schema extensions;

select plan(29);

-- Fixtures as superuser ----------------------------------------------------------------------------
-- A: free, redeems a 'temporal' code. B: free, redeems a 'monthly' code. C: free, redeems an 'infinite' code.
-- D: active plus (granted directly), gets cut by an admin. E: free, wins a race for a single-use code.
-- F: free, loses that same race.
insert into auth.users (id, email)
values
  ('11111111-1111-1111-1111-111111111111', 'a@example.com'),
  ('22222222-2222-2222-2222-222222222222', 'b@example.com'),
  ('33333333-3333-3333-3333-333333333333', 'c@example.com'),
  ('44444444-4444-4444-4444-444444444444', 'd@example.com'),
  ('55555555-5555-5555-5555-555555555555', 'e@example.com'),
  ('66666666-6666-6666-6666-666666666666', 'f@example.com');

-- granted_at is in the past (not now()): the whole test runs inside one transaction, where now() is frozen at
-- the transaction's start, so admin_cut_plus's `expires_at = now()` would otherwise collide with granted_at and
-- trip the plus_entitlements_check constraint -- an artifact of the test running in one transaction, not a real
-- production scenario (two separate calls always get two distinct transaction timestamps).
insert into public.plus_entitlements (user_id, source, granted_at, expires_at) values
  ('44444444-4444-4444-4444-444444444444', 'promo', now() - interval '5 days', now() + interval '30 days');

-- Grants -------------------------------------------------------------------------------------------
select is(has_table_privilege('authenticated', 'public.promo_codes', 'SELECT'), false,
  'authenticated cannot read promo_codes');
select is(has_table_privilege('anon', 'public.promo_codes', 'SELECT'), false,
  'anon cannot read promo_codes');
select is(has_function_privilege('authenticated', 'public.admin_generate_promo_code(text,text,int)', 'EXECUTE'), false,
  'authenticated cannot generate promo codes');
select is(has_function_privilege('anon', 'public.admin_cut_plus(uuid)', 'EXECUTE'), false,
  'anon cannot cut plus');
select is((select prosecdef from pg_proc where oid = 'public.admin_generate_promo_code(text,text,int)'::regprocedure), true,
  'admin_generate_promo_code is SECURITY DEFINER');

-- Admin generates one code of each kind, as superuser (stands in for service_role in this test session) -----
set local role postgres;

select throws_ok($$select public.admin_generate_promo_code('admin@moni.app', 'temporal', 400)$$,
  '22023', 'invalid_duration_days', 'temporal rejects more than 365 days');
select throws_ok($$select public.admin_generate_promo_code('admin@moni.app', 'monthly', 30)$$,
  '22023', 'invalid_duration_days', 'monthly must not carry duration_days');
select throws_ok($$select public.admin_generate_promo_code('admin@moni.app', 'yearly', null)$$,
  '22023', 'invalid_duration_kind', 'an unknown duration kind is rejected');

select public.admin_generate_promo_code('admin@moni.app', 'temporal', 7) as temporal_code \gset
select public.admin_generate_promo_code('admin@moni.app', 'monthly', null) as monthly_code \gset
select public.admin_generate_promo_code('admin@moni.app', 'infinite', null) as infinite_code \gset
select public.admin_generate_promo_code('admin@moni.app', 'temporal', 5) as race_code \gset

select is((select count(*)::int from public.promo_codes), 4, 'four codes were generated');
select is((select count(*)::int from public.promo_codes where redeemed_by is not null), 0,
  'none are redeemed yet');
select matches(:'temporal_code'::text, '^[23456789A-HJ-NP-Z]{4}-[23456789A-HJ-NP-Z]{4}-[23456789A-HJ-NP-Z]{4}$',
  'the plaintext code has the expected shape and alphabet');

-- User A redeems the temporal code: +7 days, and it is single-use ---------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub": "11111111-1111-1111-1111-111111111111", "role": "authenticated"}', true);

select cmp_ok(public.redeem_promo_code(:'temporal_code'), '<', now() + interval '8 days',
  'a temporal code grants about 7 days, not 30');
select is(public.redeem_promo_code(:'temporal_code'), null::timestamptz,
  'redeeming the same single-use code again returns null (no idempotent retry, unlike the legacy code)');
select is(public.is_plus(), true, 'user A is now plus');

-- User B redeems the monthly code: +30 days and auto_renew turns on ------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub": "22222222-2222-2222-2222-222222222222", "role": "authenticated"}', true);

select cmp_ok(public.redeem_promo_code(:'monthly_code'), '>', now() + interval '29 days',
  'a monthly code grants about 30 days');
select is((select auto_renew from public.plus_entitlements where user_id = '22222222-2222-2222-2222-222222222222'),
  true, 'a monthly code turns auto_renew on');

-- User C redeems the infinite code: far-future sentinel ------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub": "33333333-3333-3333-3333-333333333333", "role": "authenticated"}', true);

select is(public.redeem_promo_code(:'infinite_code'), '9999-12-31 00:00:00+00'::timestamptz,
  'an infinite code jumps straight to the far-future sentinel');
select is((select auto_renew from public.plus_entitlements where user_id = '33333333-3333-3333-3333-333333333333'),
  false, 'an infinite code does not turn auto_renew on (nothing to renew)');

-- A wrong code still falls through to the legacy hardcoded path, and still throttles -------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub": "55555555-5555-5555-5555-555555555555", "role": "authenticated"}', true);
select cmp_ok(public.redeem_promo_code('moniplus'), '>', now() + interval '29 days',
  'the legacy hardcoded code still works as a fallback');
reset role;
select is((select count(*)::int from public.promo_redeem_attempts
  where user_id = '55555555-5555-5555-5555-555555555555'), 0,
  'a successful legacy redemption records no failed attempt');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub": "55555555-5555-5555-5555-555555555555", "role": "authenticated"}', true);
select is(public.redeem_promo_code('bogus-code'), null::timestamptz, 'an unknown code (neither path) returns null');
reset role;
select is((select count(*)::int from public.promo_redeem_attempts
  where user_id = '55555555-5555-5555-5555-555555555555'), 1,
  'a code that fails BOTH paths records exactly one attempt, not two');

-- Two users race for the same single-use code: only one wins -------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub": "55555555-5555-5555-5555-555555555555", "role": "authenticated"}', true);
select cmp_ok(public.redeem_promo_code(:'race_code'), '>', now() + interval '4 days',
  'the first user to redeem the race code gets it');

select set_config('request.jwt.claims', '{"sub": "66666666-6666-6666-6666-666666666666", "role": "authenticated"}', true);
select is(public.redeem_promo_code(:'race_code'), null::timestamptz,
  'the second user to try the same code gets null: it is already redeemed');

-- Admin cuts user D's plus (granted directly, not via a code) -------------------------------------------
set local role postgres;
select is(public.admin_cut_plus('44444444-4444-4444-4444-444444444444'), true,
  'cutting an existing entitlement returns true');
select is((select expires_at <= now() from public.plus_entitlements
  where user_id = '44444444-4444-4444-4444-444444444444'), true,
  'user D''s Plus now ends immediately');
select is((select auto_renew from public.plus_entitlements
  where user_id = '44444444-4444-4444-4444-444444444444'), false,
  'cutting also turns auto_renew off');
select is((select cancelled_at is not null from public.plus_entitlements
  where user_id = '44444444-4444-4444-4444-444444444444'), true,
  'cutting records cancelled_at');
select is(public.admin_cut_plus('99999999-9999-9999-9999-999999999999'), false,
  'cutting a user with no entitlement row is a no-op that returns false');

select * from finish();
rollback;
