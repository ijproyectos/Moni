-- pgTAP: run with `supabase test db` against a local stack (after 20261222000000_subscription_price_refresh.sql).
begin;
create extension if not exists pgtap with schema extensions;

select plan(96);

insert into auth.users (id, email)
values ('11111111-1111-1111-1111-111111111111', 'a@example.com');

-- Seed ------------------------------------------------------------------------------------------------------
select is((select count(*)::int from public.subscription_reference_prices
  where service_id = 'netflix' and origin = 'auto' and currency = 'ARS' and tax_included = false
    and checked_on = '2026-12-01'), 3, 'the three Netflix plans are seeded (ARS, no taxes, 2026-12-01)');
select is((select count(*)::int from public.subscription_reference_prices
  where service_id = 'spotify' and origin = 'auto' and currency = 'ARS' and tax_included = false
    and checked_on = '2026-12-01'), 4, 'the four Spotify plans are seeded (ARS, no taxes, 2026-12-01)');
select is((select array_agg(plan || ':' || monthly_amount::int order by plan) from public.subscription_reference_prices
  where service_id = 'netflix'), array['Básico:8999', 'Estándar:14999', 'Premium:19999'], 'Netflix amounts');
select is((select array_agg(plan || ':' || monthly_amount::int order by plan) from public.subscription_reference_prices
  where service_id = 'spotify'), array['Duo:5999', 'Estudiantes:2299', 'Familiar:7599', 'Individual:4499'], 'Spotify amounts');
select is((select source_url from public.subscription_reference_prices where service_id = 'netflix' and plan = 'Premium'),
  'https://help.netflix.com/es/node/24926/ar', 'Netflix source URL');
select is((select count(*)::int from public.subscription_price_sources where enabled and expected_currency = 'ARS'
  and service_id in ('netflix', 'spotify')), 2, 'netflix and spotify sources are seeded and enabled');
select is((select source_url from public.subscription_price_sources where service_id = 'spotify'),
  'https://www.spotify.com/ar/premium/', 'Spotify source URL');
select is((select count(*)::int from public.subscription_reference_prices where service_id in ('claude', 'cursor', 'github-copilot', 'elevenlabs')
  and origin = 'manual'), 7, 'the older seeded prices stay manual');
select is((select enabled from public.admin_settings where key = 'price_refresh_enabled'), true, 'the refresh switch exists and is on');

-- Grants ------------------------------------------------------------------------------------------------------
select is((select bool_and(not has_function_privilege('authenticated', p.oid, 'EXECUTE')
                           and not has_function_privilege('anon', p.oid, 'EXECUTE'))
           from pg_proc p where p.pronamespace = 'public'::regnamespace
             and (p.proname like 'job\_%price%' or p.proname = 'job_record_source_result'
                  or p.proname like 'admin\_%reference\_price%' or p.proname like 'admin\_%price\_source%')),
  true, 'no job or admin price RPC is executable by clients');
select is((select count(*)::int from pg_proc p where p.pronamespace = 'public'::regnamespace
           and (p.proname like 'job\_%price%' or p.proname = 'job_record_source_result')
           and has_function_privilege('service_role', p.oid, 'EXECUTE')), 6, 'the six job RPCs are executable by service_role');
select is((select count(*)::int from pg_proc p where p.pronamespace = 'public'::regnamespace
           and p.proname in ('admin_confirm_reference_price_hold', 'admin_reject_reference_price_hold',
                             'admin_upsert_subscription_price_source', 'admin_list_subscription_price_sources')
           and has_function_privilege('service_role', p.oid, 'EXECUTE')), 4, 'the four new admin RPCs are executable by service_role');
select is(has_function_privilege('authenticated', 'private.run_price_refresh_cron()', 'EXECUTE'), false,
  'clients cannot run the cron helper');
select is(has_table_privilege('authenticated', 'public.subscription_price_sources', 'SELECT'), false, 'clients cannot read sources');
select is(has_table_privilege('authenticated', 'public.subscription_price_runs', 'SELECT'), false, 'clients cannot read runs');
select is(has_table_privilege('authenticated', 'public.subscription_price_checks', 'SELECT'), false, 'clients cannot read checks');
select is(has_table_privilege('anon', 'public.subscription_price_sources', 'SELECT'), false, 'anon cannot read sources');
select is((select relrowsecurity from pg_class where oid = 'public.subscription_price_sources'::regclass), true, 'RLS on sources');
select is((select relrowsecurity from pg_class where oid = 'public.subscription_price_runs'::regclass), true, 'RLS on runs');
select is((select relrowsecurity from pg_class where oid = 'public.subscription_price_checks'::regclass), true, 'RLS on checks');
select is(has_table_privilege('service_role', 'public.subscription_price_checks', 'INSERT'), true, 'service_role can log checks');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub": "11111111-1111-1111-1111-111111111111", "role": "authenticated"}', true);

select lives_ok($$select service_id, plan, currency, monthly_amount, yearly_amount, source_url, checked_on, tax_included
  from public.subscription_reference_prices$$, 'authenticated reads the public columns and the tax flag');
select throws_ok($$select origin from public.subscription_reference_prices$$, '42501', null, 'clients cannot read origin');
select throws_ok($$select last_check_status from public.subscription_reference_prices$$, '42501', null, 'clients cannot read the check status');
select throws_ok($$select last_checked_at from public.subscription_reference_prices$$, '42501', null, 'clients cannot read last_checked_at');
select throws_ok($$select proposed_monthly_amount from public.subscription_reference_prices$$, '42501', null, 'clients cannot read a held proposal');
select throws_ok($$select proposed_at from public.subscription_reference_prices$$, '42501', null, 'clients cannot read proposed_at');
select throws_ok($$select proposed_change_pct from public.subscription_reference_prices$$, '42501', null, 'clients cannot read proposed_change_pct');
select throws_ok($$select * from public.subscription_price_sources$$, '42501', null, 'clients cannot select sources');
select throws_ok($$select * from public.subscription_price_runs$$, '42501', null, 'clients cannot select runs');
select throws_ok($$select * from public.subscription_price_checks$$, '42501', null, 'clients cannot select checks');
select throws_ok($$insert into public.subscription_price_sources (service_id, source_url, expected_currency)
  values ('x', 'https://x.com', 'ARS')$$, '42501', null, 'clients cannot write sources');
select throws_ok($$update public.subscription_reference_prices set tax_included = true$$, '42501', null, 'clients cannot update prices');
select throws_ok($$select public.admin_confirm_reference_price_hold('a@example.com', 'netflix', 'Premium')$$, '42501', null,
  'a non-admin cannot confirm a held change');
select throws_ok($$select public.admin_reject_reference_price_hold('a@example.com', 'netflix', 'Premium')$$, '42501', null,
  'a non-admin cannot reject a held change');
select throws_ok($$select public.admin_upsert_subscription_price_source('a@example.com', 'netflix', 'https://x.com', 'ARS', true)$$,
  '42501', null, 'a non-admin cannot manage sources');
select throws_ok($$select public.job_apply_reference_price(null, 'netflix', 'Premium', 1, null, null, null)$$, '42501', null,
  'a client cannot call the job RPCs');

set local role postgres;

-- Admin RPCs validate the admin identity and their input ----------------------------------------------------
select throws_ok($$select public.admin_confirm_reference_price_hold('', 'netflix', 'Premium')$$, '22023', 'invalid_admin', 'confirm needs an admin email');
select throws_ok($$select public.admin_upsert_subscription_price_source('admin@moni.app', 'netflix', 'http://x.com', 'ARS', true)$$,
  '22023', 'invalid_source_url', 'a source must be https');
select throws_ok($$select public.admin_upsert_subscription_price_source('admin@moni.app', 'netflix', 'https://x.com', 'EUR', true)$$,
  '22023', 'invalid_currency', 'a source currency is ARS or USD');

-- Job: apply ---------------------------------------------------------------------------------------------------
create temp table run_ids as select public.job_start_price_run('cron') as id;
select is((select trigger from public.subscription_price_runs where id = (select id from run_ids)), 'cron', 'a run is started');

select is(public.job_apply_reference_price((select id from run_ids), 'netflix', 'Premium', 19999, false, 1000, 50), 'unchanged',
  'the same price is unchanged');
select is((select last_check_status from public.subscription_reference_prices where service_id = 'netflix' and plan = 'Premium'),
  'unchanged', 'unchanged is recorded');
select is((select checked_on from public.subscription_reference_prices where service_id = 'netflix' and plan = 'Premium'),
  (now() at time zone 'America/Argentina/Buenos_Aires')::date, 'unchanged refreshes the checked date');

select is(public.job_apply_reference_price((select id from run_ids), 'netflix', 'Premium', 20999, null, null, null), 'applied',
  'a different price is applied');
select is((select monthly_amount from public.subscription_reference_prices where service_id = 'netflix' and plan = 'Premium'),
  20999.00::numeric, 'the new amount is stored');
select is((select tax_included from public.subscription_reference_prices where service_id = 'netflix' and plan = 'Premium'),
  false, 'an unknown tax statement keeps the stored flag');
select is((select origin || '/' || last_check_status from public.subscription_reference_prices where service_id = 'netflix' and plan = 'Premium'),
  'auto/ok', 'applied rows are auto and ok');

-- Tax flag: unknown never degrades a stored value, an explicit statement overwrites it -------------------------
select is(public.job_apply_reference_price(null, 'netflix', 'Premium', 20999, null, null, null), 'unchanged',
  'unchanged with an unknown tax statement');
select is((select tax_included from public.subscription_reference_prices where service_id = 'netflix' and plan = 'Premium'), false,
  'the stored tax flag survives an unknown statement on the unchanged path');
select public.job_apply_reference_price(null, 'netflix', 'Premium', 20999, true, null, null);
select is((select tax_included from public.subscription_reference_prices where service_id = 'netflix' and plan = 'Premium'), true,
  'an explicit "included" overwrites it');
select public.job_apply_reference_price(null, 'netflix', 'Premium', 20999, false, null, null);
select is((select tax_included from public.subscription_reference_prices where service_id = 'netflix' and plan = 'Premium'), false,
  'an explicit "excluded" overwrites it');

-- Job: hold ---------------------------------------------------------------------------------------------------
select is(public.job_hold_reference_price((select id from run_ids), 'netflix', 'Premium', 40000, 90.48, 1000, 50), true, 'a big change is held');
select is((select monthly_amount from public.subscription_reference_prices where service_id = 'netflix' and plan = 'Premium'),
  20999.00::numeric, 'holding leaves the stored price untouched');
select is((select proposed_monthly_amount || '/' || proposed_change_pct || '/' || last_check_status
  from public.subscription_reference_prices where service_id = 'netflix' and plan = 'Premium'), '40000.00/90.48/held', 'the proposal is stored');
select is(public.job_hold_reference_price(null, 'netflix', 'Inexistente', 40000, 90, null, null), false, 'holding a missing row is a no-op');

-- Admin: confirm ----------------------------------------------------------------------------------------------
select is(public.admin_confirm_reference_price_hold('admin@moni.app', 'netflix', 'Premium'), true, 'admin confirms the held change');
select is((select monthly_amount from public.subscription_reference_prices where service_id = 'netflix' and plan = 'Premium'),
  40000.00::numeric, 'the proposal becomes the price');
select is((select proposed_at is null and proposed_monthly_amount is null and last_check_status = 'ok' and updated_by = 'admin@moni.app'
  from public.subscription_reference_prices where service_id = 'netflix' and plan = 'Premium'), true, 'the proposal is cleared and the admin recorded');
select is(public.admin_confirm_reference_price_hold('admin@moni.app', 'netflix', 'Premium'), false, 'confirming again is a no-op');

-- Admin: reject -----------------------------------------------------------------------------------------------
select public.job_hold_reference_price(null, 'netflix', 'Premium', 5000, -87.5, null, null);
select is(public.admin_reject_reference_price_hold('admin@moni.app', 'netflix', 'Premium'), true, 'admin rejects the held change');
select is((select monthly_amount from public.subscription_reference_prices where service_id = 'netflix' and plan = 'Premium'),
  40000.00::numeric, 'rejecting keeps the stored price');
select is((select proposed_at is null and last_check_status = 'unchanged'
  from public.subscription_reference_prices where service_id = 'netflix' and plan = 'Premium'), true, 'rejecting clears the proposal');
select is(public.admin_reject_reference_price_hold('admin@moni.app', 'netflix', 'Premium'), false, 'rejecting again is a no-op');
select is((select array_agg(outcome order by id) filter (where outcome in ('confirmed', 'discarded')) from public.subscription_price_checks
  where service_id = 'netflix'), array['confirmed', 'discarded'], 'confirm and discard are logged');

-- A later check that equals the stored price clears a pending proposal ----------------------------------------
select public.job_hold_reference_price(null, 'netflix', 'Premium', 5000, -87.5, null, null);
select public.job_apply_reference_price(null, 'netflix', 'Premium', 40000, null, null, null);
select is((select proposed_at is null from public.subscription_reference_prices where service_id = 'netflix' and plan = 'Premium'), true,
  'an unchanged check drops an obsolete proposal');

-- Job: failures leave prices untouched ----------------------------------------------------------------------
select public.job_record_price_failure((select id from run_ids), 'netflix', null, 'unreadable', 'page_timeout', null, null);
select is((select array_agg(distinct last_check_status) from public.subscription_reference_prices where service_id = 'netflix'),
  array['unreadable'], 'a failed source marks every row of the service');
select is((select monthly_amount from public.subscription_reference_prices where service_id = 'netflix' and plan = 'Básico'),
  8999.00::numeric, 'a failure never touches the price');
select public.job_record_price_failure(null, 'spotify', 'Duo', 'error', 'plan_not_found', null, null);
select is((select count(*)::int from public.subscription_reference_prices where service_id = 'spotify' and last_check_status = 'error'), 1,
  'a plan-level failure marks only that plan');
select throws_ok($$select public.job_record_price_failure(null, 'netflix', null, 'ok', 'x', null, null)$$, '22023', 'invalid_status',
  'a failure cannot claim success');

-- Job: new plan and unknown source ----------------------------------------------------------------------------
select is(public.job_apply_reference_price(null, 'spotify', 'Premium Plus', 9999, null, null, null), 'applied', 'a plan without a row is inserted');
select is((select currency || '/' || origin || '/' || source_url from public.subscription_reference_prices
  where service_id = 'spotify' and plan = 'Premium Plus'), 'ARS/auto/https://www.spotify.com/ar/premium/', 'it takes currency and URL from the source');
select throws_ok($$select public.job_apply_reference_price(null, 'disney-plus', 'Estándar', 100, null, null, null)$$, '22023', 'unknown_source',
  'a service without an enabled source is refused');
select throws_ok($$select public.job_apply_reference_price(null, 'netflix', 'Premium', 0, null, null, null)$$, '22023', 'invalid_amount',
  'a non-positive amount is refused');

-- Job: source bookkeeping and run log ------------------------------------------------------------------------
select is(public.job_record_source_result('netflix', false, 'page_timeout'), 1, 'one failure');
select is(public.job_record_source_result('netflix', false, 'page_timeout'), 2, 'two consecutive failures');
select is(public.job_record_source_result('netflix', true, 'ok'), 0, 'a success resets the counter');
select lives_ok($$select public.job_finish_price_run((select id from run_ids), 'partial', 2, 3, 1, 1, 1, 2000, 100)$$, 'a run is finished');
select is((select status || '/' || input_tokens || '/' || output_tokens from public.subscription_price_runs where id = (select id from run_ids)),
  'partial/2000/100', 'the run keeps its token counts');
select is((select count(*)::int from public.subscription_price_checks where run_id = (select id from run_ids)), 4,
  'every check of the run is logged');
select is((select sum(input_tokens)::int from public.subscription_price_checks where run_id = (select id from run_ids)), 2000,
  'token usage is logged on the checks');

-- Manual edit wins the row but the next run may overwrite it -----------------------------------------------------
select public.job_hold_reference_price(null, 'spotify', 'Individual', 99999, 2122.5, null, null);
select public.admin_upsert_subscription_reference_price('admin@moni.app', 'spotify', 'Individual', 'ARS', 4600, null,
  'https://www.spotify.com/ar/premium/', '2026-12-02', true);
select is((select origin || '/' || tax_included || '/' || (proposed_at is null) || '/' || (last_check_status is null)
  from public.subscription_reference_prices where service_id = 'spotify' and plan = 'Individual'), 'manual/true/true/true',
  'a manual edit sets origin manual, stores the tax flag and drops a held proposal');
select is(public.job_apply_reference_price(null, 'spotify', 'Individual', 4499, false, null, null), 'applied', 'the job may overwrite a manual price');
select is((select origin from public.subscription_reference_prices where service_id = 'spotify' and plan = 'Individual'), 'auto',
  'and the row becomes auto again');

-- Sources ------------------------------------------------------------------------------------------------------
select lives_ok($$select public.admin_upsert_subscription_price_source('admin@moni.app', 'disney-plus', 'https://www.disneyplus.com/es-ar', 'ARS', false)$$,
  'admin adds a disabled source');
select is((select enabled from public.subscription_price_sources where service_id = 'disney-plus'), false, 'it is stored disabled');
select is(((public.admin_list_subscription_price_sources()) -> 0 ->> 'service_id'), 'disney-plus', 'the admin list returns sources');
select is((public.admin_list_subscription_reference_prices() -> 0) ? 'proposed_monthly_amount', true, 'the admin price list carries the new fields');

-- Constraints --------------------------------------------------------------------------------------------------
select throws_ok($$update public.subscription_reference_prices set origin = 'robot'$$, '23514', null, 'origin is manual or auto');
select throws_ok($$update public.subscription_reference_prices set last_check_status = 'bogus'$$, '23514', null, 'status is one of the five values');
select throws_ok($$update public.subscription_reference_prices set proposed_monthly_amount = 5 where service_id = 'netflix'$$, '23514', null,
  'a proposal needs its timestamp');
select throws_ok($$update public.subscription_reference_prices set proposed_at = now(), proposed_monthly_amount = 0 where service_id = 'netflix'$$,
  '23514', null, 'a proposed amount is positive');
select throws_ok($$insert into public.subscription_price_sources (service_id, source_url, expected_currency) values ('x', 'http://x.com', 'ARS')$$,
  '23514', null, 'a source URL must be https');
select throws_ok($$insert into public.subscription_price_sources (service_id, source_url, expected_currency) values ('x', 'https://x.com', 'EUR')$$,
  '23514', null, 'a source currency is ARS or USD');
select throws_ok($$insert into public.subscription_price_checks (service_id, outcome) values ('x', 'bogus')$$, '23514', null,
  'a check outcome is one of the known values');
select throws_ok($$insert into public.subscription_price_runs (trigger) values ('weird')$$, '23514', null, 'a run trigger is cron or manual');

select * from finish();
rollback;
