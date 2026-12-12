-- pgTAP: subscriptions billed in US dollars (20270105000000_usd_subscriptions.sql).
-- Run with `supabase test db` against a local stack (after 20270105000000). NOT executed by the author of the change.
--   fx_rates_daily is server side only; job_upsert_dollar_card_rate is service_role only and keeps the first value of a day
--   process_subscriptions_core: rate of the due date / latest earlier one (fx_estimated) / none -> failed 'fx_unavailable' and
--   the series does not advance (retried later, one row per (subscription, due_on)); ARS subscriptions are unchanged
--   create_subscription / update_subscription: old call shape still works; USD uses the server rate, falls back to the client
--   estimate, raises 'fx_unavailable' with neither; get_subscription_overview carries the new fields.
begin;
create extension if not exists pgtap with schema extensions;

select plan(51);

insert into auth.users (id, email) values ('11111111-1111-1111-1111-111111111111', 'a@example.com');
-- Creating a subscription needs Plus (trigger plus_subscription_only).
insert into public.plus_entitlements (user_id, source, granted_at, expires_at)
values ('11111111-1111-1111-1111-111111111111', 'promo', now() - interval '1 day', now() + interval '30 days');
insert into public.accounts (id, owner_id, name, kind, currency, opening_balance) values
  ('a1000000-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111', 'Banco', 'bank', 'ARS', 1000000);
insert into public.categories (id, owner_id, kind, name, icon, color) values
  ('ce000000-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111', 'expense', 'Suscripciones', 'Repeat', '#111111');

-- Access ----------------------------------------------------------------------------------------------------------
select is(has_table_privilege('authenticated', 'public.fx_rates_daily', 'SELECT'), false, 'clients cannot read the rates table');
select is(has_table_privilege('anon', 'public.fx_rates_daily', 'SELECT'), false, 'anon cannot read the rates table');
select is((select relrowsecurity from pg_class where oid = 'public.fx_rates_daily'::regclass), true, 'RLS on the rates table');
select is(has_function_privilege('authenticated', 'public.job_upsert_dollar_card_rate(date, numeric, text)', 'EXECUTE'), false,
  'clients cannot store a rate');
select is(has_function_privilege('service_role', 'public.job_upsert_dollar_card_rate(date, numeric, text)', 'EXECUTE'), true,
  'service_role can store a rate');
select is(has_function_privilege('authenticated', 'private.run_dollar_rate_cron()', 'EXECUTE'), false, 'clients cannot run the cron helper');

-- Storing a rate -----------------------------------------------------------------------------------------------------
select is(public.job_upsert_dollar_card_rate(null, 1350, 'dolarapi.com'), 'inserted', 'today''s rate is stored');
select is(public.job_upsert_dollar_card_rate(null, 1400, 'dolarapi.com'), 'unchanged', 'the first value of the day wins');
select is((select rate from public.fx_rates_daily where day = public.subscription_today() and pair = 'USD_ARS_CARD'), 1350.0000::numeric,
  'the stored rate did not change');
select throws_ok($$select public.job_upsert_dollar_card_rate(null, 0, 'x')$$, '22023', 'invalid_rate', 'a rate below 1 is refused');
select throws_ok($$select public.job_upsert_dollar_card_rate(public.subscription_today() - 30, 1300, 'x')$$, '22023', 'invalid_day',
  'a rate for an old day is refused');

-- Constraints --------------------------------------------------------------------------------------------------------
select throws_ok($$insert into public.subscriptions (owner_id, service_id, name, amount, currency, period, anchor_on, next_charge_on, account_id, category_id)
  values ('11111111-1111-1111-1111-111111111111', 'custom', 'X', 100, 'USD', 'monthly', current_date, current_date,
          'a1000000-0000-0000-0000-000000000001', 'ce000000-0000-0000-0000-000000000001')$$, '23514', null, 'USD needs usd_amount');
select throws_ok($$insert into public.subscriptions (owner_id, service_id, name, amount, currency, usd_amount, period, anchor_on, next_charge_on, account_id, category_id)
  values ('11111111-1111-1111-1111-111111111111', 'custom', 'X', 100, 'ARS', 5, 'monthly', current_date, current_date,
          'a1000000-0000-0000-0000-000000000001', 'ce000000-0000-0000-0000-000000000001')$$, '23514', null, 'ARS cannot carry usd_amount');

-- Processing -----------------------------------------------------------------------------------------------------------
-- Rates: today-6 = 1300, today-3 = 1350 (today's 1350 was stored above).
insert into public.fx_rates_daily (day, pair, rate) values
  (public.subscription_today() - 6, 'USD_ARS_CARD', 1300),
  (public.subscription_today() - 3, 'USD_ARS_CARD', 1350);

-- A: USD, due today-3 (exact rate). B: USD, due today-4 (latest earlier rate: today-6). C: USD, due today-20 (no rate at all).
-- D: ARS, due today-3.
insert into public.subscriptions (id, owner_id, service_id, name, amount, currency, usd_amount, period, anchor_on, next_charge_on, account_id, category_id) values
  ('51000000-0000-0000-0000-00000000000a', '11111111-1111-1111-1111-111111111111', 'custom', 'ChatGPT', 20000, 'USD', 20, 'monthly',
   public.subscription_today() - 3, public.subscription_today() - 3, 'a1000000-0000-0000-0000-000000000001', 'ce000000-0000-0000-0000-000000000001'),
  ('51000000-0000-0000-0000-00000000000b', '11111111-1111-1111-1111-111111111111', 'custom', 'Claude', 20000, 'USD', 20, 'monthly',
   public.subscription_today() - 4, public.subscription_today() - 4, 'a1000000-0000-0000-0000-000000000001', 'ce000000-0000-0000-0000-000000000001'),
  ('51000000-0000-0000-0000-00000000000c', '11111111-1111-1111-1111-111111111111', 'custom', 'Cursor', 20000, 'USD', 20, 'monthly',
   public.subscription_today() - 20, public.subscription_today() - 20, 'a1000000-0000-0000-0000-000000000001', 'ce000000-0000-0000-0000-000000000001'),
  ('51000000-0000-0000-0000-00000000000d', '11111111-1111-1111-1111-111111111111', 'netflix', 'Netflix', 5000, 'ARS', null, 'monthly',
   public.subscription_today() - 3, public.subscription_today() - 3, 'a1000000-0000-0000-0000-000000000001', 'ce000000-0000-0000-0000-000000000001');

select is(public.process_subscriptions_core('11111111-1111-1111-1111-111111111111', public.subscription_today()), 3,
  'three charges registered (A, B, D); C waits for a rate');

select is((select amount from public.subscription_charges where subscription_id = '51000000-0000-0000-0000-00000000000a'), 27000.00::numeric,
  'A: 20 USD x 1350 = 27000 ARS');
select is((select original_amount || '/' || original_currency || '/' || fx_rate from public.subscription_charges
           where subscription_id = '51000000-0000-0000-0000-00000000000a'), '20.00/USD/1350.0000', 'A: the charge keeps USD and the rate');
select is((select fx_estimated from public.subscription_charges where subscription_id = '51000000-0000-0000-0000-00000000000a'), false,
  'A: the rate of the due day is not an estimate');
select is((select fx_rate_day from public.subscription_charges where subscription_id = '51000000-0000-0000-0000-00000000000a'),
  public.subscription_today() - 3, 'A: the rate day is the due day');
select is((select t.amount || '/' || t.original_amount || '/' || t.original_currency || '/' || t.fx_rate
           from public.subscription_charges c join public.transactions t on t.id = c.transaction_id
           where c.subscription_id = '51000000-0000-0000-0000-00000000000a'), '27000.00/20.00/USD/1350.0000',
  'A: the expense is in ARS with the USD annotation');
select is((select amount from public.subscriptions where id = '51000000-0000-0000-0000-00000000000a'), 27000.00::numeric,
  'A: the ARS equivalent of the subscription follows the last charge');
select is((select cycle from public.subscriptions where id = '51000000-0000-0000-0000-00000000000a'), 1, 'A: the series advanced');

select is((select fx_estimated from public.subscription_charges where subscription_id = '51000000-0000-0000-0000-00000000000b'), true,
  'B: no rate for its day, the earlier one is marked as an estimate');
select is((select amount || '/' || fx_rate from public.subscription_charges where subscription_id = '51000000-0000-0000-0000-00000000000b'),
  '26000.00/1300.0000', 'B: charged at the latest earlier rate');
select is((select fx_rate_day from public.subscription_charges where subscription_id = '51000000-0000-0000-0000-00000000000b'),
  public.subscription_today() - 6, 'B: the rate day is the earlier day');

select is((select status || '/' || failure_reason from public.subscription_charges where subscription_id = '51000000-0000-0000-0000-00000000000c'),
  'failed/fx_unavailable', 'C: no rate at all keeps the charge failed with fx_unavailable');
select is((select cycle from public.subscriptions where id = '51000000-0000-0000-0000-00000000000c'), 0, 'C: the series did not advance');
select is((select count(*)::int from public.transactions where owner_id = '11111111-1111-1111-1111-111111111111'
           and note like 'Cursor%'), 0, 'C: nothing was registered as an expense');

select is((select amount || '/' || coalesce(original_amount::text, 'null') || '/' || fx_estimated from public.subscription_charges
           where subscription_id = '51000000-0000-0000-0000-00000000000d'), '5000.00/null/false', 'D: an ARS subscription is charged exactly as before');
select is((select t.original_amount is null and t.fx_rate is null from public.subscription_charges c
           join public.transactions t on t.id = c.transaction_id where c.subscription_id = '51000000-0000-0000-0000-00000000000d'), true,
  'D: its expense has no USD annotation');

-- Idempotency and retry ---------------------------------------------------------------------------------------------------
select is(public.process_subscriptions_core('11111111-1111-1111-1111-111111111111', public.subscription_today()), 0,
  'a second run registers nothing (C is still without a rate)');
select is((select count(*)::int from public.subscription_charges where owner_id = '11111111-1111-1111-1111-111111111111'), 4,
  'still one charge per subscription and due date');

insert into public.fx_rates_daily (day, pair, rate) values (public.subscription_today() - 21, 'USD_ARS_CARD', 1200);
select is(public.process_subscriptions_core('11111111-1111-1111-1111-111111111111', public.subscription_today()), 1,
  'C is registered once a rate exists');
select is((select count(*)::int from public.subscription_charges where subscription_id = '51000000-0000-0000-0000-00000000000c'
           and due_on = public.subscription_today() - 20), 1, 'C: the same charge row was reused');
select is((select status || '/' || amount || '/' || fx_rate || '/' || coalesce(failure_reason, 'null') from public.subscription_charges
           where subscription_id = '51000000-0000-0000-0000-00000000000c'), 'posted/24000.00/1200.0000/null',
  'C: posted at the earlier rate, without the failure reason');

-- Create / update / overview ---------------------------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub": "11111111-1111-1111-1111-111111111111", "role": "authenticated"}', true);

select lives_ok($$select public.create_subscription('custom', 'Viejo', null, 1000, 'monthly', public.subscription_today() + 5,
  'a1000000-0000-0000-0000-000000000001', 'ce000000-0000-0000-0000-000000000001')$$, 'the old call shape (no currency) still works');
select is((select currency || '/' || coalesce(usd_amount::text, 'null') from public.subscriptions where name = 'Viejo'), 'ARS/null',
  'and creates a peso subscription');
select lives_ok($$select public.create_subscription('custom', 'Dolar', null, 1, 'monthly', public.subscription_today() + 5,
  'a1000000-0000-0000-0000-000000000001', 'ce000000-0000-0000-0000-000000000001', true, null, 'USD', 20)$$,
  'a USD subscription is created');
select is((select amount || '/' || usd_amount from public.subscriptions where name = 'Dolar'), '27000.00/20.00',
  'its ARS equivalent comes from the server rate, not the client estimate');
select throws_ok($$select public.create_subscription('custom', 'Mal', null, 1000, 'monthly', public.subscription_today() + 5,
  'a1000000-0000-0000-0000-000000000001', 'ce000000-0000-0000-0000-000000000001', true, null, 'USD', null)$$, '22023', 'invalid_amount',
  'USD needs the dollar amount');
select throws_ok($$select public.create_subscription('custom', 'Mal', null, 1000, 'monthly', public.subscription_today() + 5,
  'a1000000-0000-0000-0000-000000000001', 'ce000000-0000-0000-0000-000000000001', true, null, 'EUR', null)$$, '22023', 'invalid_currency',
  'only ARS and USD');

select lives_ok($$select public.update_subscription((select id from public.subscriptions where name = 'Dolar'), 'Dolar', null, 1, 'monthly',
  (select next_charge_on from public.subscriptions where name = 'Dolar'), 'a1000000-0000-0000-0000-000000000001',
  'ce000000-0000-0000-0000-000000000001', true, 'USD', 25)$$, 'a dollar subscription can be edited');
select is((select amount || '/' || usd_amount from public.subscriptions where name = 'Dolar'), '33750.00/25.00', 'the new dollar amount is applied');
select lives_ok($$select public.update_subscription((select id from public.subscriptions where name = 'Dolar'), 'Dolar', null, 9000, 'monthly',
  (select next_charge_on from public.subscriptions where name = 'Dolar'), 'a1000000-0000-0000-0000-000000000001',
  'ce000000-0000-0000-0000-000000000001', true)$$, 'an old client edit (no currency) keeps the currency');
select is((select currency || '/' || usd_amount from public.subscriptions where name = 'Dolar'), 'USD/25.00', 'it stays in dollars');
select lives_ok($$select public.update_subscription((select id from public.subscriptions where name = 'Dolar'), 'Dolar', null, 9000, 'monthly',
  (select next_charge_on from public.subscriptions where name = 'Dolar'), 'a1000000-0000-0000-0000-000000000001',
  'ce000000-0000-0000-0000-000000000001', true, 'ARS', null)$$, 'the currency can be changed to pesos for future charges');
select is((select currency || '/' || amount || '/' || coalesce(usd_amount::text, 'null') from public.subscriptions where name = 'Dolar'),
  'ARS/9000.00/null', 'now a peso subscription');

select is((select (s->>'currency') || '/' || (s->>'usd_amount') from json_array_elements(public.get_subscription_overview()->'subscriptions') s
           where s->>'name' = 'Claude'), 'USD/20.00', 'the overview returns currency and usd_amount');
select is((select (c->>'original_amount') || '/' || (c->>'fx_rate') || '/' || (c->>'fx_estimated')
           from json_array_elements(public.get_subscription_overview()->'charges') c
           where c->>'subscription_id' = '51000000-0000-0000-0000-00000000000b'), '20.00/1300.0000/true',
  'the overview returns the conversion of each charge');

reset role;
delete from public.fx_rates_daily;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub": "11111111-1111-1111-1111-111111111111", "role": "authenticated"}', true);
select throws_ok($$select public.create_subscription('custom', 'SinRate', null, null, 'monthly', public.subscription_today() + 5,
  'a1000000-0000-0000-0000-000000000001', 'ce000000-0000-0000-0000-000000000001', true, null, 'USD', 20)$$, '22023', 'fx_unavailable',
  'no stored rate and no client estimate: fx_unavailable');
select lives_ok($$select public.create_subscription('custom', 'ConEstimado', null, 25000, 'monthly', public.subscription_today() + 5,
  'a1000000-0000-0000-0000-000000000001', 'ce000000-0000-0000-0000-000000000001', true, null, 'USD', 20)$$,
  'with no stored rate the client estimate is used');
select is((select amount from public.subscriptions where name = 'ConEstimado'), 25000.00::numeric, 'and it is stored as the ARS equivalent');

select * from finish();
rollback;
