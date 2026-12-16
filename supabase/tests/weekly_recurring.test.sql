-- pgTAP: weekly frequency for fixed expenses and subscriptions (20270108000000_weekly_recurring.sql).
-- Run with `supabase test db supabase/tests/weekly_recurring.test.sql --local`.
--   * due-date helpers: weekly = anchor + 7n days (month / year / leap-day boundaries, no drift); monthly, bimonthly
--     and yearly outputs are identical to the previous definitions for a table of sample inputs
--   * period CHECKs and RPC guards accept weekly, still refuse everything else; group recurring is NOT widened
--   * processing: weekly occurrences / charges are distinct per due date, idempotent, capped at 8 per run, never future
--   * notes: weekly movements are labelled "sem. del dd/mm" (never "anual")
begin;
create extension if not exists pgtap with schema extensions;

select plan(69);

-- Pure helpers ------------------------------------------------------------------------------------------------------
select is(public.recurring_step_days('weekly'), 7, 'weekly steps 7 days');
select is(public.recurring_step_days('monthly'), null, 'monthly has no fixed step');
select is(public.recurring_step_days('biweekly'), null, 'biweekly is not shipped');

select is(public.fixed_expense_due_on(date '2027-01-27', 'weekly', 1), date '2027-02-03', 'weekly crosses a month');
select is(public.fixed_expense_due_on(date '2026-12-28', 'weekly', 1), date '2027-01-04', 'weekly crosses a year');
select is(public.fixed_expense_due_on(date '2028-02-22', 'weekly', 1), date '2028-02-29', 'weekly lands on a leap day');
select is(public.fixed_expense_due_on(date '2028-02-23', 'weekly', 1), date '2028-03-01', 'weekly jumps over a leap day');
select is(public.fixed_expense_due_on(date '2027-01-31', 'weekly', 0), date '2027-01-31', 'weekly n=0 is the anchor');
select is(public.fixed_expense_due_on(date '2027-01-31', 'weekly', 104), date '2027-01-31' + 728, 'weekly: no drift after 104 weeks');
select is(extract(dow from public.fixed_expense_due_on(date '2027-01-31', 'weekly', 104))::int, extract(dow from date '2027-01-31')::int,
  'weekly keeps the weekday after 104 weeks');
select is(public.subscription_due_on(date '2027-01-27', 'weekly', 1), date '2027-02-03', 'subscription weekly crosses a month');
select is(public.subscription_due_on(date '2028-02-22', 'weekly', 1), date '2028-02-29', 'subscription weekly lands on a leap day');
select is(public.subscription_due_on(date '2026-12-28', 'weekly', 53), date '2026-12-28' + 371, 'subscription weekly: no drift');

-- Existing frequencies: identical to before for a table of sample inputs.
select is((select array_agg(public.fixed_expense_due_on(a, p, n) order by i)
           from (values (1, date '2027-01-31', 'monthly', 1), (2, date '2027-01-31', 'monthly', 2), (3, date '2028-01-31', 'monthly', 1),
                        (4, date '2027-01-31', 'bimonthly', 1), (5, date '2027-03-31', 'bimonthly', 1), (6, date '2027-12-15', 'bimonthly', 1),
                        (7, date '2027-12-31', 'bimonthly', 1), (8, date '2028-02-29', 'yearly', 1), (9, date '2028-02-29', 'yearly', 4),
                        (10, date '2027-05-15', 'monthly', 0)) v(i, a, p, n)),
          array[date '2027-02-28', date '2027-03-31', date '2028-02-29', date '2027-03-31', date '2027-05-31', date '2028-02-15',
                date '2028-02-29', date '2029-02-28', date '2032-02-29', date '2027-05-15'],
  'fixed_expense_due_on: monthly / bimonthly / yearly samples are unchanged');
select is((select array_agg(public.subscription_due_on(a, p, n) order by i)
           from (values (1, date '2027-01-31', 'monthly', 1), (2, date '2027-01-31', 'monthly', 2), (3, date '2028-01-31', 'monthly', 1),
                        (4, date '2028-02-29', 'yearly', 1), (5, date '2028-02-29', 'yearly', 4), (6, date '2027-05-15', 'monthly', 0)) v(i, a, p, n)),
          array[date '2027-02-28', date '2027-03-31', date '2028-02-29', date '2029-02-28', date '2032-02-29', date '2027-05-15'],
  'subscription_due_on: monthly / yearly samples are unchanged');

select is(public.subscription_month_label(date '2027-01-12', 'weekly'), 'sem. del 12/01', 'weekly label is a date');
select is(public.subscription_month_label(date '2027-03-05', 'weekly'), 'sem. del 05/03', 'weekly label is zero padded');
select is(public.subscription_month_label(date '2027-01-12', 'monthly'), 'ene 2027', 'monthly label unchanged');
select is(public.subscription_month_label(date '2027-01-12', 'yearly'), 'anual 2027', 'yearly label unchanged');

select is(public.fixed_expense_period_ok('weekly'), true, 'fixed accepts weekly');
select is(public.fixed_expense_period_ok('bimonthly'), true, 'fixed still accepts bimonthly');
select is(public.fixed_expense_period_ok('biweekly'), false, 'fixed refuses biweekly');
select is(public.fixed_expense_period_ok(null), false, 'fixed refuses null');
select is(public.subscription_period_ok('weekly'), true, 'subscriptions accept weekly');
select is(public.subscription_period_ok('bimonthly'), false, 'subscriptions still refuse bimonthly');
select is(has_function_privilege('anon', 'public.recurring_step_days(text)', 'EXECUTE'), false, 'anon cannot run the helper');

-- Group recurring is untouched ------------------------------------------------------------------------------------------
select is((select count(*)::int from pg_constraint where conrelid = 'public.group_recurring_expenses'::regclass and contype = 'c'
           and pg_get_constraintdef(oid) like '%period%' and pg_get_constraintdef(oid) like '%weekly%'), 0,
  'the group recurring CHECK does not accept weekly');
select is((select count(*)::int from pg_constraint where conrelid = 'public.group_recurring_expenses'::regclass and contype = 'c'
           and pg_get_constraintdef(oid) like '%bimonthly%'), 1, 'the group recurring CHECK still lists bimonthly');
select throws_ok($$select private.check_group_recurring(gen_random_uuid(), 'Alquiler', null, 100, 'weekly', gen_random_uuid(),
  'equal', array[gen_random_uuid()], null)$$, '22023', 'invalid_period', 'group recurring still rejects weekly');
select is(private.first_recurring_cycle(date '2027-01-31', 'monthly', date '2027-04-10'), 2, 'group first cycle (monthly) unchanged');
select is(private.first_recurring_cycle(date '2027-01-15', 'bimonthly', date '2027-06-01'), 2, 'group first cycle (bimonthly) unchanged');

-- Fixtures -----------------------------------------------------------------------------------------------------------------
insert into auth.users (id, email) values ('11111111-1111-1111-1111-111111111111', 'a@example.com');
insert into public.plus_entitlements (user_id, source, granted_at, expires_at)
values ('11111111-1111-1111-1111-111111111111', 'promo', now() - interval '1 day', now() + interval '30 days');
insert into public.accounts (id, owner_id, name, kind, currency, opening_balance) values
  ('a1000000-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111', 'Banco', 'bank', 'ARS', 1000000);
insert into public.categories (id, owner_id, kind, name, icon, color) values
  ('ce000000-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111', 'expense', 'Servicios', 'Repeat', '#111111');

-- Constraints ------------------------------------------------------------------------------------------------------------
select throws_ok($$insert into public.fixed_expenses (owner_id, kind_id, name, amount, period, anchor_on, next_due_on, account_id, category_id)
  values ('11111111-1111-1111-1111-111111111111', 'luz', 'X', 100, 'weekly', current_date, current_date + 1,
          'a1000000-0000-0000-0000-000000000001', 'ce000000-0000-0000-0000-000000000001')$$, '23514', null,
  'a weekly fixed expense whose next date is not the anchor + 7n is refused');
select throws_ok($$insert into public.fixed_expenses (owner_id, kind_id, name, amount, period, anchor_on, next_due_on, account_id, category_id)
  values ('11111111-1111-1111-1111-111111111111', 'luz', 'X', 100, 'biweekly', current_date, current_date,
          'a1000000-0000-0000-0000-000000000001', 'ce000000-0000-0000-0000-000000000001')$$, '23514', null, 'biweekly is refused (fixed)');
select throws_ok($$insert into public.subscriptions (owner_id, service_id, name, amount, period, anchor_on, next_charge_on, account_id, category_id)
  values ('11111111-1111-1111-1111-111111111111', 'custom', 'X', 100, 'bimonthly', current_date, current_date,
          'a1000000-0000-0000-0000-000000000001', 'ce000000-0000-0000-0000-000000000001')$$, '23514', null, 'bimonthly is refused (subscriptions)');

-- Processing: fixed expenses -------------------------------------------------------------------------------------------
-- W: weekly, due today-20 (-20, -13, -6 are due). M: monthly, due today-40 (two dates). C: weekly, due today-70 (11 dates, cap 8).
insert into public.fixed_expenses (id, owner_id, kind_id, name, amount, period, anchor_on, next_due_on, account_id, category_id) values
  ('f1000000-0000-0000-0000-00000000000a', '11111111-1111-1111-1111-111111111111', 'luz', 'Luz', 5000, 'weekly',
   public.subscription_today() - 20, public.subscription_today() - 20, 'a1000000-0000-0000-0000-000000000001', 'ce000000-0000-0000-0000-000000000001'),
  ('f1000000-0000-0000-0000-00000000000b', '11111111-1111-1111-1111-111111111111', 'gas', 'Gas', 3000, 'monthly',
   public.subscription_today() - 40, public.subscription_today() - 40, 'a1000000-0000-0000-0000-000000000001', 'ce000000-0000-0000-0000-000000000001'),
  ('f1000000-0000-0000-0000-00000000000c', '11111111-1111-1111-1111-111111111111', 'agua', 'Agua', 2000, 'weekly',
   public.subscription_today() - 70, public.subscription_today() - 70, 'a1000000-0000-0000-0000-000000000001', 'ce000000-0000-0000-0000-000000000001');

select is(public.process_fixed_expenses_core('11111111-1111-1111-1111-111111111111', public.subscription_today()), 3 + 2 + 8,
  'first run: 3 weekly + 2 monthly + 8 (capped) weekly occurrences');
select is((select count(distinct due_on)::int from public.fixed_expense_occurrences where fixed_expense_id = 'f1000000-0000-0000-0000-00000000000a'), 3,
  'weekly: one occurrence per due date');
select is((select array_agg(due_on order by due_on) from public.fixed_expense_occurrences where fixed_expense_id = 'f1000000-0000-0000-0000-00000000000a'),
  array[public.subscription_today() - 20, public.subscription_today() - 13, public.subscription_today() - 6], 'weekly: dates are 7 days apart');
select is((select next_due_on || '/' || cycle from public.fixed_expenses where id = 'f1000000-0000-0000-0000-00000000000a'),
  (public.subscription_today() + 1) || '/3', 'weekly: the series advanced to the next future date');
select is((select count(*)::int from public.fixed_expense_occurrences where fixed_expense_id = 'f1000000-0000-0000-0000-00000000000b'), 2,
  'monthly: behaves as before');
select is((select count(*)::int from public.fixed_expense_occurrences where fixed_expense_id = 'f1000000-0000-0000-0000-00000000000c'), 8,
  'weekly catch-up is capped at 8 per run');
select is(public.process_fixed_expenses_core('11111111-1111-1111-1111-111111111111', public.subscription_today()), 3,
  'second run: only the remaining 3 capped dates, nothing duplicated');
select is((select count(*)::int from public.fixed_expense_occurrences where fixed_expense_id = 'f1000000-0000-0000-0000-00000000000c'), 11,
  'weekly: all 11 dates exist after the second run');
select is((select count(*)::int from public.fixed_expense_occurrences where due_on > public.subscription_today()), 0, 'no future occurrences');
select is(public.process_fixed_expenses_core('11111111-1111-1111-1111-111111111111', public.subscription_today()), 0, 'third run: idempotent');

-- Processing: subscriptions ----------------------------------------------------------------------------------------------
insert into public.subscriptions (id, owner_id, service_id, name, amount, period, anchor_on, next_charge_on, account_id, category_id) values
  ('51000000-0000-0000-0000-00000000000a', '11111111-1111-1111-1111-111111111111', 'custom', 'Gimnasio', 1000, 'weekly',
   public.subscription_today() - 14, public.subscription_today() - 14, 'a1000000-0000-0000-0000-000000000001', 'ce000000-0000-0000-0000-000000000001'),
  ('51000000-0000-0000-0000-00000000000b', '11111111-1111-1111-1111-111111111111', 'netflix', 'Netflix', 5000, 'monthly',
   public.subscription_today() - 3, public.subscription_today() - 3, 'a1000000-0000-0000-0000-000000000001', 'ce000000-0000-0000-0000-000000000001'),
  ('51000000-0000-0000-0000-00000000000c', '11111111-1111-1111-1111-111111111111', 'custom', 'Semanal largo', 100, 'weekly',
   public.subscription_today() - 70, public.subscription_today() - 70, 'a1000000-0000-0000-0000-000000000001', 'ce000000-0000-0000-0000-000000000001');

select is(public.process_subscriptions_core('11111111-1111-1111-1111-111111111111', public.subscription_today()), 3 + 1 + 8,
  'subscriptions: 3 weekly + 1 monthly + 8 (capped) weekly charges');
select is((select count(distinct due_on)::int from public.subscription_charges where subscription_id = '51000000-0000-0000-0000-00000000000a'), 3,
  'weekly subscription: one charge per due date');
select is((select count(*)::int from public.transactions where owner_id = '11111111-1111-1111-1111-111111111111' and note like 'Gimnasio · sem. del %'), 3,
  'weekly subscription: three expenses labelled by week');
select is((select count(distinct note)::int from public.transactions where owner_id = '11111111-1111-1111-1111-111111111111' and note like 'Gimnasio%'), 3,
  'weekly subscription: every note is distinct');
select is((select count(*)::int from public.transactions where owner_id = '11111111-1111-1111-1111-111111111111' and note like '%anual%'), 0,
  'no weekly charge is labelled "anual"');
select is((select note from public.transactions where owner_id = '11111111-1111-1111-1111-111111111111' and note like 'Netflix%'),
  'Netflix · ' || public.subscription_month_label(public.subscription_today() - 3, 'monthly'), 'monthly subscription note unchanged');
select is((select count(*)::int from public.subscription_charges where subscription_id = '51000000-0000-0000-0000-00000000000c'), 8,
  'weekly subscription catch-up is capped at 8 per run');
select is(public.process_subscriptions_core('11111111-1111-1111-1111-111111111111', public.subscription_today()), 3,
  'subscriptions second run: the remaining 3 only');
select is((select count(*)::int from public.subscription_charges where due_on > public.subscription_today()), 0, 'no future charges');

-- RPCs ------------------------------------------------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub": "11111111-1111-1111-1111-111111111111", "role": "authenticated"}', true);

select lives_ok($$select public.create_fixed_expense('internet', 'Internet', 4000, 'weekly', public.subscription_today() + 3,
  'a1000000-0000-0000-0000-000000000001', 'ce000000-0000-0000-0000-000000000001')$$, 'create_fixed_expense accepts weekly');
select is((select extract(dow from anchor_on)::int = extract(dow from public.subscription_today() + 3)::int and next_due_on = anchor_on
           from public.fixed_expenses where name = 'Internet'), true, 'the anchor date fixes the weekday');
select throws_ok($$select public.create_fixed_expense('internet', 'Mal', 4000, 'biweekly', public.subscription_today() + 3,
  'a1000000-0000-0000-0000-000000000001', 'ce000000-0000-0000-0000-000000000001')$$, '22023', 'invalid_period', 'create_fixed_expense refuses biweekly');
select lives_ok($$select public.create_fixed_expense('luz', 'Mensual', 4000, 'bimonthly', public.subscription_today() + 3,
  'a1000000-0000-0000-0000-000000000001', 'ce000000-0000-0000-0000-000000000001')$$, 'create_fixed_expense still accepts bimonthly');
select lives_ok($$select public.update_fixed_expense((select id from public.fixed_expenses where name = 'Mensual'), 'Mensual', 4000, 'weekly',
  public.subscription_today() + 4, 'a1000000-0000-0000-0000-000000000001', 'ce000000-0000-0000-0000-000000000001', true)$$,
  'update_fixed_expense switches to weekly');
select is((select period || '/' || next_due_on from public.fixed_expenses where name = 'Mensual'), 'weekly/' || (public.subscription_today() + 4),
  'the series restarts on the new date');
select throws_ok($$select public.update_fixed_expense((select id from public.fixed_expenses where name = 'Mensual'), 'Mensual', 4000, 'hourly',
  public.subscription_today() + 4, 'a1000000-0000-0000-0000-000000000001', 'ce000000-0000-0000-0000-000000000001', true)$$, '22023', 'invalid_period',
  'update_fixed_expense refuses unknown periods');

select lives_ok($$select public.create_subscription('custom', 'Pilates', null, 2500, 'weekly', public.subscription_today() + 2,
  'a1000000-0000-0000-0000-000000000001', 'ce000000-0000-0000-0000-000000000001')$$, 'create_subscription accepts weekly');
select throws_ok($$select public.create_subscription('custom', 'Mal', null, 2500, 'bimonthly', public.subscription_today() + 2,
  'a1000000-0000-0000-0000-000000000001', 'ce000000-0000-0000-0000-000000000001')$$, '22023', 'invalid_period', 'create_subscription refuses bimonthly');
select lives_ok($$select public.update_subscription((select id from public.subscriptions where name = 'Pilates'), 'Pilates', null, 2600, 'weekly',
  public.subscription_today() + 2, 'a1000000-0000-0000-0000-000000000001', 'ce000000-0000-0000-0000-000000000001', true)$$,
  'update_subscription keeps a weekly one');
select throws_ok($$select public.update_subscription((select id from public.subscriptions where name = 'Pilates'), 'Pilates', null, 2600, 'bimonthly',
  public.subscription_today() + 2, 'a1000000-0000-0000-0000-000000000001', 'ce000000-0000-0000-0000-000000000001', true)$$, '22023', 'invalid_period',
  'update_subscription refuses bimonthly');

-- Pause / resume: no retroactive due dates, weekday kept
select lives_ok($$select public.set_subscription_status((select id from public.subscriptions where name = 'Gimnasio'), 'paused')$$, 'pause weekly subscription');
select lives_ok($$select public.set_subscription_status((select id from public.subscriptions where name = 'Gimnasio'), 'active')$$, 'resume weekly subscription');
select is((select next_charge_on >= public.subscription_today() and next_charge_on <= public.subscription_today() + 7
           and extract(dow from next_charge_on) = extract(dow from anchor_on) from public.subscriptions where name = 'Gimnasio'), true,
  'resume lands on the next future date of the same weekday');

-- Payment note of a weekly fixed expense
select lives_ok($$select public.register_fixed_expense_payment((select id from public.fixed_expense_occurrences
  where fixed_expense_id = 'f1000000-0000-0000-0000-00000000000a' order by due_on limit 1), 5000, public.subscription_today())$$,
  'register a payment of a weekly fixed expense');
select is((select note from public.transactions where note like 'Luz · %'),
  'Luz · ' || public.subscription_month_label(public.subscription_today() - 20, 'weekly'), 'the payment note carries the week date');

select * from finish();
rollback;
