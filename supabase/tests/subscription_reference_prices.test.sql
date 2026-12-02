-- pgTAP: run with `supabase test db` against a local stack (after 20261220000000_subscription_reference_prices.sql).
begin;
create extension if not exists pgtap with schema extensions;

select plan(32);

insert into auth.users (id, email)
values ('11111111-1111-1111-1111-111111111111', 'a@example.com');

-- Seed -----------------------------------------------------------------------------------------------------
select is((select count(*)::int from public.subscription_reference_prices
  where updated_by is null and currency = 'USD'), 7, 'the seven bundled USD prices are seeded');
select is((select yearly_amount from public.subscription_reference_prices
  where service_id = 'claude' and plan = 'Pro'), 200.00::numeric, 'claude Pro keeps its yearly price');
select is((select count(*)::int from public.subscription_reference_prices
  where service_id in ('netflix', 'spotify') and origin = 'auto'), 7,
  'netflix and spotify are seeded by 20261222000000_subscription_price_refresh.sql (see subscription_price_refresh.test.sql)');

-- Grants and RLS ------------------------------------------------------------------------------------------
select is((select relrowsecurity from pg_class where oid = 'public.subscription_reference_prices'::regclass), true,
  'RLS is enabled');
select is(has_table_privilege('anon', 'public.subscription_reference_prices', 'SELECT'), false,
  'anon has no table-level SELECT');
select is(has_table_privilege('authenticated', 'public.subscription_reference_prices', 'INSERT'), false,
  'authenticated cannot INSERT');
select is(has_table_privilege('authenticated', 'public.subscription_reference_prices', 'UPDATE'), false,
  'authenticated cannot UPDATE');
select is(has_table_privilege('authenticated', 'public.subscription_reference_prices', 'DELETE'), false,
  'authenticated cannot DELETE');
select is(has_function_privilege('authenticated',
  'public.admin_upsert_subscription_reference_price(text,text,text,text,numeric,numeric,text,date,boolean)', 'EXECUTE'), false,
  'authenticated cannot execute the admin upsert');
select is(has_function_privilege('anon', 'public.admin_delete_subscription_reference_price(text,text)', 'EXECUTE'), false,
  'anon cannot execute the admin delete');
select is(has_function_privilege('authenticated', 'public.admin_list_subscription_reference_prices()', 'EXECUTE'), false,
  'authenticated cannot execute the admin list');
select is(has_function_privilege('service_role', 'public.admin_list_subscription_reference_prices()', 'EXECUTE'), true,
  'service_role can execute the admin list');

-- A signed-in person reads the public columns, cannot read the admin email, cannot write ------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub": "11111111-1111-1111-1111-111111111111", "role": "authenticated"}', true);

select is((select count(*)::int from public.subscription_reference_prices), 14, 'authenticated can read the prices');
select throws_ok($$select updated_by from public.subscription_reference_prices$$, '42501', null,
  'authenticated cannot read updated_by (the admin email)');
select throws_ok($$insert into public.subscription_reference_prices (service_id, plan, currency, monthly_amount, source_url, checked_on)
  values ('netflix', 'Premium', 'ARS', 1000, 'https://x.com', '2026-12-01')$$, '42501', null,
  'authenticated cannot insert directly');
select throws_ok($$update public.subscription_reference_prices set monthly_amount = 1$$, '42501', null,
  'authenticated cannot update directly');
select throws_ok($$delete from public.subscription_reference_prices$$, '42501', null,
  'authenticated cannot delete directly');
select throws_ok($$select public.admin_delete_subscription_reference_price('claude', 'Pro')$$, '42501', null,
  'a non-admin cannot call the admin delete RPC');

set local role anon;
select throws_ok($$select count(*) from public.subscription_reference_prices$$, '42501', null,
  'anon cannot read the prices');

-- Admin RPCs (postgres stands in for service_role) --------------------------------------------------------
set local role postgres;

select lives_ok($$select public.admin_upsert_subscription_reference_price(
  'admin@moni.app', 'netflix', 'Premium', 'ARS', 17999.50, null, 'https://www.netflix.com/ar/', '2026-12-01')$$,
  'admin upserts a new ARS price');
select is((select monthly_amount from public.subscription_reference_prices
  where service_id = 'netflix' and plan = 'Premium'), 17999.50::numeric, 'the new price is stored');
select is((select updated_by from public.subscription_reference_prices
  where service_id = 'netflix' and plan = 'Premium'), 'admin@moni.app', 'the admin email is recorded');

select public.admin_upsert_subscription_reference_price(
  'admin@moni.app', 'netflix', 'Premium', 'ARS', 18500, 190000, 'https://www.netflix.com/ar/', '2026-12-02');
select is((select count(*)::int from public.subscription_reference_prices
  where service_id = 'netflix' and plan = 'Premium'), 1, 'upserting the same service and plan updates in place');
select is((select monthly_amount from public.subscription_reference_prices
  where service_id = 'netflix' and plan = 'Premium'), 18500.00::numeric, 'the amount was updated');

-- A service without plans: null plan is a value for uniqueness --------------------------------------------
select public.admin_upsert_subscription_reference_price(
  'admin@moni.app', 'prime-video', null, 'ARS', 3000, null, 'https://www.primevideo.com/', '2026-12-01');
select public.admin_upsert_subscription_reference_price(
  'admin@moni.app', 'prime-video', '  ', 'ARS', 3200, null, 'https://www.primevideo.com/', '2026-12-01');
select is((select count(*)::int from public.subscription_reference_prices where service_id = 'prime-video'), 1,
  'a null or blank plan is the same row');
select throws_ok($$insert into public.subscription_reference_prices (service_id, plan, currency, monthly_amount, source_url, checked_on)
  values ('prime-video', null, 'ARS', 1, 'https://x.com', '2026-12-01')$$, '23505', null,
  'the unique index treats a null plan as a value');

-- RPC and table validation -------------------------------------------------------------------------------
select throws_ok($$select public.admin_upsert_subscription_reference_price(
  'admin@moni.app', 'netflix', 'Premium', 'ARS', 100, null, 'http://insecure.example.com', '2026-12-01')$$,
  '22023', 'invalid_source_url', 'the source URL must be https');
select throws_ok($$select public.admin_upsert_subscription_reference_price(
  'admin@moni.app', 'netflix', 'Premium', 'ARS', null, null, 'https://x.com', '2026-12-01')$$,
  '22023', 'invalid_amount', 'at least one amount is required');
select throws_ok($$select public.admin_upsert_subscription_reference_price(
  'admin@moni.app', 'netflix', 'Premium', 'ARS', 0, null, 'https://x.com', '2026-12-01')$$,
  '22023', 'invalid_amount', 'amounts must be positive');
select throws_ok($$insert into public.subscription_reference_prices (service_id, plan, currency, monthly_amount, yearly_amount, source_url, checked_on)
  values ('x', 'P', 'ARS', null, null, 'https://x.com', '2026-12-01')$$, '23514', null,
  'the table rejects a row with no amount');

-- Delete ------------------------------------------------------------------------------------------------------
select is(public.admin_delete_subscription_reference_price('netflix', 'Premium'), true, 'admin deletes a price');
select is(public.admin_delete_subscription_reference_price('netflix', 'Premium'), false,
  'deleting a missing price is a no-op that returns false');

select * from finish();
rollback;
