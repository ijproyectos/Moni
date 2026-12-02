-- pgTAP: run with `supabase test db` against a local stack (after 20261226000000_installment_confirmation.sql).
-- Future installments are 'scheduled' (excluded from every money computation) until the person confirms them.
begin;
create extension if not exists pgtap with schema extensions;

select no_plan();

insert into auth.users (id, email) values
  ('11111111-1111-1111-1111-111111111111', 'a@example.com'),
  ('22222222-2222-2222-2222-222222222222', 'b@example.com'),
  ('33333333-3333-3333-3333-333333333333', 'c@example.com'),
  ('44444444-4444-4444-4444-444444444444', 'd@example.com');

insert into public.accounts (id, owner_id, name, kind, closing_day, due_day, credit_limit) values
  ('a0000000-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111', 'A Visa', 'credit_card', 25, 5, 1000000),
  ('a0000000-0000-0000-0000-000000000002', '11111111-1111-1111-1111-111111111111', 'A Master', 'credit_card', 25, 5, null),
  ('a0000000-0000-0000-0000-000000000003', '11111111-1111-1111-1111-111111111111', 'A Efectivo', 'cash', null, null, null),
  ('b0000000-0000-0000-0000-000000000001', '22222222-2222-2222-2222-222222222222', 'B Visa', 'credit_card', 25, 5, null),
  ('c0000000-0000-0000-0000-000000000001', '33333333-3333-3333-3333-333333333333', 'C Visa', 'credit_card', 25, 5, null),
  ('d0000000-0000-0000-0000-000000000001', '44444444-4444-4444-4444-444444444444', 'D Efectivo', 'cash', null, null, null),
  ('d0000000-0000-0000-0000-000000000002', '44444444-4444-4444-4444-444444444444', 'D Visa', 'credit_card', 25, 5, null);
insert into public.categories (id, owner_id, kind, name, icon, color) values
  ('ca000000-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111', 'expense', 'Compras', 'ShoppingCart', '#064735'),
  ('cb000000-0000-0000-0000-000000000001', '22222222-2222-2222-2222-222222222222', 'expense', 'Compras', 'ShoppingCart', '#064735'),
  ('cc000000-0000-0000-0000-000000000001', '33333333-3333-3333-3333-333333333333', 'expense', 'Compras', 'ShoppingCart', '#064735'),
  ('cd000000-0000-0000-0000-000000000001', '44444444-4444-4444-4444-444444444444', 'expense', 'Compras', 'ShoppingCart', '#064735');
insert into public.budgets (owner_id, category_id, amount)
values ('11111111-1111-1111-1111-111111111111', 'ca000000-0000-0000-0000-000000000001', 500000);

-- Dates used by the assertions (computed once, with the same helpers the RPCs use).
create temp table d as
select public.card_statement_closing_for(current_date, 25) as f1,                          -- first closing of a plan bought today
       public.card_statement_closing_for(current_date - 100, 25) as f2;                    -- first closing of the back-dated plan
grant select on d to authenticated;
create temp table plans (label text primary key, id uuid);
grant all on plans to authenticated;

-- Snapshot of everything a late confirmation could move: the month the installment closed in (prev), the current month,
-- the card statements, the confirmed debt and the card balance. Runs as the caller (security invoker).
create function pg_temp.snap() returns jsonb language sql as $$
  with p as (
    select ((select f2 from d) + interval '1 month')::date as pm,
           (now() at time zone 'America/Argentina/Buenos_Aires')::date as td
  )
  select jsonb_build_object(
    'prev_exp', (public.get_month_summary(p.pm)::jsonb ->> 'expense')::numeric,
    'prev_period', (public.get_period_summary(date_trunc('month', p.pm)::date, (date_trunc('month', p.pm) + interval '1 month')::date)::jsonb ->> 'expense')::numeric,
    'prev_budget', (public.get_budget_status(p.pm)::jsonb -> 0 ->> 'spent')::numeric,
    'cur_exp', (public.get_month_summary(p.td)::jsonb ->> 'expense')::numeric,
    'stmts', public.get_card_overview('a0000000-0000-0000-0000-000000000001')::jsonb -> 'statements',
    'debt', (public.get_card_overview('a0000000-0000-0000-0000-000000000001')::jsonb ->> 'debt_total')::numeric,
    'bal', (select balance from public.account_balances where account_id = 'a0000000-0000-0000-0000-000000000001')
  ) from p
$$;
create temp table snaps (label text primary key, j jsonb);
grant all on snaps to authenticated;
create temp table bt as select (now() at time zone 'America/Argentina/Buenos_Aires')::date as today;
grant select on bt to authenticated;

-- Grants ------------------------------------------------------------------------------------------------------
select is(has_function_privilege('anon', 'public.confirm_installment(uuid,numeric)', 'EXECUTE'), false, 'anon cannot confirm');
select is(has_function_privilege('public', 'public.confirm_installment(uuid,numeric)', 'EXECUTE'), false, 'public cannot confirm');
select is(has_function_privilege('authenticated', 'public.confirm_installment(uuid,numeric)', 'EXECUTE'), true, 'authenticated can confirm');
select is(has_function_privilege('anon', 'public.confirm_due_installments(uuid)', 'EXECUTE'), false, 'anon cannot confirm due');
select is(has_function_privilege('public', 'public.confirm_due_installments(uuid)', 'EXECUTE'), false, 'public cannot confirm due');
select is(has_function_privilege('authenticated', 'public.confirm_due_installments(uuid)', 'EXECUTE'), true, 'authenticated can confirm due');
select is(has_table_privilege('anon', 'public.card_scheduled_commitments', 'SELECT'), false, 'anon cannot read the view');
select is(has_table_privilege('authenticated', 'public.card_scheduled_commitments', 'SELECT'), true, 'authenticated can read the view');
select is(has_table_privilege('authenticated', 'public.card_scheduled_commitments', 'INSERT'), false, 'the view is read-only');
select is(has_function_privilege('authenticated', 'private.transactions_guard_status()', 'EXECUTE'), false, 'the guard is not callable by clients');
select is((select count(*)::int from pg_constraint where conrelid = 'public.transactions'::regclass and contype = 'c'
           and pg_get_constraintdef(oid) like '%''scheduled''%' and pg_get_constraintdef(oid) like '%''posted''%'
           and conname = 'transactions_status_check'), 1, 'the status check is named transactions_status_check and lists scheduled');
select is((select count(*)::int from pg_constraint where conrelid = 'public.transactions'::regclass and contype = 'c'
           and pg_get_constraintdef(oid) like '%status%' and pg_get_constraintdef(oid) like '%''posted''%'
           and pg_get_constraintdef(oid) not like '%scheduled%' and pg_get_constraintdef(oid) not like '%voided_at%'), 0, 'no stale status IN-list check remains');

-- Unauthenticated -----------------------------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"role": "authenticated"}', true);
select throws_ok($$select public.confirm_installment(gen_random_uuid())$$, '42501', 'not_authenticated', 'confirm_installment without a user is rejected');
select throws_ok($$select public.confirm_due_installments()$$, '42501', 'not_authenticated', 'confirm_due_installments without a user is rejected');

-- A creates plans ---------------------------------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub": "11111111-1111-1111-1111-111111111111", "role": "authenticated"}', true);
insert into plans values
  -- bought today, 6 installments, on the first: 1 posted + 5 scheduled (none due)
  ('p1', public.create_installment_purchase('a0000000-0000-0000-0000-000000000001', 'Heladera', 'ca000000-0000-0000-0000-000000000001', 600000, 6, 1, current_date, null, null)),
  -- bought 100 days ago, "voy en la 3" of 5: 1 posted (closing in the past) + 2 scheduled that are already due
  ('p2', public.create_installment_purchase('a0000000-0000-0000-0000-000000000001', 'Notebook', 'ca000000-0000-0000-0000-000000000001', 500000, 5, 3, current_date - 100, null, null)),
  -- second card, for the guard tests
  ('p4', public.create_installment_purchase('a0000000-0000-0000-0000-000000000002', 'Silla', 'ca000000-0000-0000-0000-000000000001', 200000, 2, 1, current_date, null, null)),
  ('p5', public.create_installment_purchase('a0000000-0000-0000-0000-000000000002', 'Mesa', 'ca000000-0000-0000-0000-000000000001', 300000, 3, 1, current_date, null, null));

-- Statuses at creation ----------------------------------------------------------------------------------------------
select is((select count(*)::int from public.transactions t where t.installment_plan_id = (select id from plans where label = 'p1') and t.status = 'posted'), 1, 'p1: exactly one posted row');
select is((select installment_number::int from public.transactions t where t.installment_plan_id = (select id from plans where label = 'p1') and t.status = 'posted'), 1, 'p1: the posted row is the current installment');
select is((select count(*)::int from public.transactions t where t.installment_plan_id = (select id from plans where label = 'p1') and t.status = 'scheduled' and t.installment_number > 1), 5, 'p1: the 5 later installments are scheduled');
select is((select count(*)::int from public.transactions t where t.installment_plan_id = (select id from plans where label = 'p1') and t.status = 'scheduled' and t.statement_closing_on <= current_date), 0, 'p1: none is due yet');
select is((select sum(amount) from public.transactions t where t.installment_plan_id = (select id from plans where label = 'p1')), 600000.00::numeric, 'p1: the installments still add up to the total');
select is((select count(*)::int from public.transactions t where t.installment_plan_id = (select id from plans where label = 'p2') and t.status = 'posted' and t.installment_number = 3), 1, 'p2 (back-dated): installment 3 (current) is posted');
select is((select count(*)::int from public.transactions t where t.installment_plan_id = (select id from plans where label = 'p2') and t.status = 'scheduled' and t.installment_number in (4, 5)), 2, 'p2: installments 4 and 5 are scheduled');
select is((select count(*)::int from public.transactions t where t.installment_plan_id = (select id from plans where label = 'p2') and t.status = 'scheduled' and t.statement_closing_on <= current_date), 2, 'p2: both scheduled rows are already due');
select is((select count(*)::int from public.transactions t where t.installment_plan_id = (select id from plans where label = 'p2')), 3, 'p2: only installments from the current one are recorded');
select is((select count(*)::int from public.transactions t where t.planned_amount is not null), 0, 'no planned_amount until an amount is corrected');
select is(public.create_installment_purchase('a0000000-0000-0000-0000-000000000001', 'Retry', 'ca000000-0000-0000-0000-000000000001', 1000, 2, 1, current_date, null, 'key-1')
          = public.create_installment_purchase('a0000000-0000-0000-0000-000000000001', 'Retry', 'ca000000-0000-0000-0000-000000000001', 1000, 2, 1, current_date, null, 'key-1'),
          true, 'idempotent request_key still returns the same plan');
select is((select count(*)::int from public.transactions t join public.installment_plans ip on ip.id = t.installment_plan_id where ip.request_key = 'key-1'), 2, 'the retry did not duplicate rows');
-- the retry plan is voided right away so it does not disturb the totals below
select is(public.void_installment_plan((select id from public.installment_plans where request_key = 'key-1')), 2, 'the helper plan is voided (posted + scheduled)');
select throws_ok($$select public.create_installment_purchase('a0000000-0000-0000-0000-000000000003', 'Cash', 'ca000000-0000-0000-0000-000000000001', 1000, 2)$$, '23514', 'not_a_credit_card', 'cash accounts cannot hold installments');

-- Scheduled rows are excluded from every money computation -------------------------------------------------------------
select is((select balance from public.account_balances where account_id = 'a0000000-0000-0000-0000-000000000001'), -200000.00::numeric,
  'account_balances: only the two posted installments (200000) weigh on the card');
select is((select balance from public.account_balances where account_id = 'a0000000-0000-0000-0000-000000000003'), 0.00::numeric, 'the cash account is untouched');
select is((public.get_month_summary(((select f1 from d) + interval '2 months')::date)::jsonb ->> 'expense')::numeric, 0::numeric, 'get_month_summary: a month with only a scheduled installment has no expense');
select is((public.get_month_summary((select f1 from d))::jsonb ->> 'expense')::numeric, 300000::numeric, 'get_month_summary: the posted installments (p1, p4, p5) of the current statement count');
select is((public.get_month_summary(((select f2 from d) + interval '1 month')::date)::jsonb ->> 'expense')::numeric, 0::numeric, 'get_month_summary: a due-but-unconfirmed installment still does not count');
select is((public.get_month_summary((select f2 from d))::jsonb ->> 'expense')::numeric, 100000::numeric, 'get_month_summary: the posted back-dated installment counts');
select is((public.get_period_summary((select f2 from d), (select f1 from d) + 200)::jsonb ->> 'expense')::numeric, 400000::numeric,
  'get_period_summary: only posted installments (p1 #1, p2 #3, p4 #1, p5 #1 = 100000 each) are counted over the whole span');
select is((public.get_budget_status(((select f1 from d) + interval '2 months')::date)::jsonb -> 0 ->> 'spent')::numeric, 0::numeric, 'get_budget_status: scheduled installments do not consume the budget');
select is((public.get_budget_status((select f2 from d))::jsonb -> 0 ->> 'spent')::numeric, 100000::numeric, 'get_budget_status: the posted one does');
select is((select count(*)::int from public.personal_movements((select f2 from d), (select f1 from d) + 200) m where m.kind = 'expense'), 4, 'personal_movements: only the 4 posted installments');

-- get_card_overview ----------------------------------------------------------------------------------------------------
create temp table ov as select public.get_card_overview('a0000000-0000-0000-0000-000000000001')::jsonb as j;
grant select on ov to authenticated;
select is((select (j ->> 'debt_total')::numeric from ov), 200000::numeric, 'overview: debt_total is the confirmed debt only');
select is((select (j ->> 'scheduled_total')::numeric from ov), 700000::numeric, 'overview: scheduled_total (p1 5 x 100000 + p2 2 x 100000)');
select is((select (j ->> 'scheduled_due_total')::numeric from ov), 200000::numeric, 'overview: scheduled_due_total');
select is((select (j ->> 'scheduled_due_count')::int from ov), 2, 'overview: scheduled_due_count');
select is((select (j ->> 'available')::numeric from ov), 100000::numeric, 'overview: available = limit - debt_total - scheduled_total');
select is((select jsonb_array_length(j -> 'scheduled_by_statement') from ov), 7, 'overview: one group per closing date');
select is((select sum((e ->> 'count')::int)::int from ov, jsonb_array_elements(j -> 'scheduled_by_statement') e), 7, 'overview: group counts add up');
select is((select sum((e ->> 'amount')::numeric) from ov, jsonb_array_elements(j -> 'scheduled_by_statement') e), 700000::numeric, 'overview: group amounts add up');
select is((select count(*)::int from ov, jsonb_array_elements(j -> 'scheduled_by_statement') e where (e ->> 'due')::boolean), 2, 'overview: two groups are due');
select is((select (j -> 'scheduled_by_statement' -> 0 ->> 'due')::boolean from ov), true, 'overview: groups are ordered by closing date (oldest, due, first)');
select is((select (j -> 'scheduled_by_statement' -> 6 ->> 'due')::boolean from ov), false, 'overview: the last group is not due');
select is((select (j ->> 'billed')::numeric + (j ->> 'open')::numeric + (j ->> 'future')::numeric from ov), 200000::numeric, 'overview: scheduled rows are not merged into the statement buckets');
select is((select jsonb_array_length(j -> 'statements') from ov), 2, 'overview: statements only hold the posted charges');
select is((public.get_card_overview('a0000000-0000-0000-0000-000000000002')::jsonb ->> 'available'), null, 'overview: no limit means available stays null');
select is((public.get_card_overview('a0000000-0000-0000-0000-000000000002')::jsonb ->> 'scheduled_total')::numeric, 300000::numeric, 'overview: second card scheduled_total');

-- card_scheduled_commitments ----------------------------------------------------------------------------------------------
select is((select count(*)::int from public.card_scheduled_commitments), 2, 'view: A sees only A''s two credit cards');
select results_eq($$select scheduled_total, scheduled_count, due_total, due_count from public.card_scheduled_commitments where account_id = 'a0000000-0000-0000-0000-000000000001'$$,
  $$values (700000.00::numeric, 7, 200000.00::numeric, 2)$$, 'view: card A sums and counts');
select results_eq($$select scheduled_total, scheduled_count, due_total, due_count from public.card_scheduled_commitments where account_id = 'a0000000-0000-0000-0000-000000000002'$$,
  $$values (300000.00::numeric, 3, 0.00::numeric, 0)$$, 'view: card A2 sums and counts');
select is((select count(*)::int from public.card_scheduled_commitments where account_id in ('a0000000-0000-0000-0000-000000000003', 'b0000000-0000-0000-0000-000000000001')), 0, 'view: no cash account and no foreign card');

-- Direct client writes stay closed ---------------------------------------------------------------------------------------------
create temp table upd1 as with u as (update public.transactions set status = 'posted' where installment_plan_id is not null and status = 'scheduled' returning 1) select count(*)::int as c from u;
select is((select c from upd1), 0,
  'a client cannot change the status of a plan row (RLS hides them from UPDATE)');
create temp table upd2 as with u as (update public.transactions set amount = 1 where installment_plan_id is not null returning 1) select count(*)::int as c from u;
select is((select c from upd2), 0, 'a client cannot change the amount of a plan row');
select throws_ok($$insert into public.transactions (account_id, category_id, kind, amount, status) values ('a0000000-0000-0000-0000-000000000003', 'ca000000-0000-0000-0000-000000000001', 'expense', 10, 'scheduled')$$,
  '42501', null, 'a client cannot insert a scheduled row (no INSERT grant on status)');
select throws_ok($$insert into public.transactions (account_id, category_id, kind, amount, planned_amount) values ('a0000000-0000-0000-0000-000000000003', 'ca000000-0000-0000-0000-000000000001', 'expense', 10, 5)$$,
  '42501', null, 'a client cannot insert planned_amount');
create temp table plain as
  with i as (insert into public.transactions (account_id, category_id, kind, amount) values ('a0000000-0000-0000-0000-000000000003', 'ca000000-0000-0000-0000-000000000001', 'expense', 10) returning id)
  select id from i;
grant select on plain to authenticated;
select throws_ok($$update public.transactions set status = 'scheduled' where id = (select id from plain)$$, '23514', 'invalid_status_transition', 'a client cannot hide a plain posted row by scheduling it');
select is((select status from public.transactions where id = (select id from plain)), 'posted', 'the plain row is still posted');
select throws_ok($$select public.confirm_installment((select id from plain))$$, '23503', 'installment_not_found', 'a plain expense is not an installment');

-- confirm_installment -------------------------------------------------------------------------------------------------------------
create temp table rows_ as
select t.id, ip.label, t.installment_number as n from public.transactions t join plans ip on ip.id = t.installment_plan_id;
grant select on rows_ to authenticated;

select throws_ok($$select public.confirm_installment((select id from rows_ where label = 'p1' and n = 2))$$, '23514', 'installment_not_due', 'a future installment cannot be confirmed yet');
select is((select status from public.transactions where id = (select id from rows_ where label = 'p1' and n = 2)), 'scheduled', 'a rejected confirmation changed nothing');
select throws_ok($$select public.confirm_installment((select id from rows_ where label = 'p2' and n = 4), 0)$$, '22023', 'invalid_amount', 'zero amount is rejected');
select throws_ok($$select public.confirm_installment((select id from rows_ where label = 'p2' and n = 4), -5)$$, '22023', 'invalid_amount', 'negative amount is rejected');
select throws_ok($$select public.confirm_installment((select id from rows_ where label = 'p2' and n = 4), 1000000000000)$$, '22023', 'invalid_amount', 'an amount over the bound is rejected');
select throws_ok($$select public.confirm_installment((select id from rows_ where label = 'p2' and n = 4), 10.005)$$, '22023', 'invalid_amount', 'more than 2 decimals is rejected');
select is((select status from public.transactions where id = (select id from rows_ where label = 'p2' and n = 4)), 'scheduled', 'an invalid amount changed nothing');

-- another user cannot
select set_config('request.jwt.claims', '{"sub": "22222222-2222-2222-2222-222222222222", "role": "authenticated"}', true);
select throws_ok($$select public.confirm_installment((select id from rows_ where label = 'p2' and n = 4))$$, '23503', 'installment_not_found', 'B cannot confirm A''s installment');
select throws_ok($$select public.confirm_installment(gen_random_uuid())$$, '23503', 'installment_not_found', 'an unknown id is not found');
select set_config('request.jwt.claims', '{"sub": "11111111-1111-1111-1111-111111111111", "role": "authenticated"}', true);
select is((select status from public.transactions where id = (select id from rows_ where label = 'p2' and n = 4)), 'scheduled', 'the attempt of B changed nothing');

-- happy path (due installment, registered amount). The installment closed in a PREVIOUS month and is confirmed late.
insert into snaps select 'before4', pg_temp.snap();
select is((public.confirm_installment((select id from rows_ where label = 'p2' and n = 4)) ->> 'status'), 'posted', 'a due installment is confirmed');
insert into snaps select 'after4', pg_temp.snap();
select is((select occurred_on from public.transactions where id = (select id from rows_ where label = 'p2' and n = 4)), (select today from bt), 'late confirm: the installment is dated the day it is confirmed');
select is((select statement_closing_on from public.transactions where id = (select id from rows_ where label = 'p2' and n = 4)), ((select f2 from d) + interval '1 month')::date, 'late confirm: statement_closing_on keeps the original closing date');
select is((select j -> 'prev_exp' from snaps where label = 'after4'), (select j -> 'prev_exp' from snaps where label = 'before4'), 'late confirm: the previous (closed) month summary is unchanged');
select is((select j -> 'prev_period' from snaps where label = 'after4'), (select j -> 'prev_period' from snaps where label = 'before4'), 'late confirm: the previous month period summary is unchanged');
select is((select j -> 'prev_budget' from snaps where label = 'after4'), (select j -> 'prev_budget' from snaps where label = 'before4'), 'late confirm: the previous month budget is unchanged');
select is((select (j ->> 'cur_exp')::numeric from snaps where label = 'after4') - (select (j ->> 'cur_exp')::numeric from snaps where label = 'before4'), 100000::numeric, 'late confirm: the current month counts the installment');
select is((select count(*)::int from snaps s, jsonb_array_elements(s.j -> 'stmts') e where s.label = 'after4'
           and e ->> 'closing_on' = (((select f2 from d) + interval '1 month')::date)::text and (e ->> 'charged')::numeric = 100000), 1, 'late confirm: the statement bucket sits at the original closing date');
select is((select (j ->> 'debt')::numeric from snaps where label = 'after4') - (select (j ->> 'debt')::numeric from snaps where label = 'before4'), 100000::numeric, 'late confirm: debt_total grows by the installment');
select is((select (j ->> 'bal')::numeric from snaps where label = 'after4') - (select (j ->> 'bal')::numeric from snaps where label = 'before4'), -100000::numeric, 'late confirm: the card balance agrees with the debt');
select is((select amount from public.transactions where id = (select id from rows_ where label = 'p2' and n = 4)), 100000.00::numeric, 'the registered amount is kept');
select is((select planned_amount from public.transactions where id = (select id from rows_ where label = 'p2' and n = 4)), null, 'no planned_amount when the amount is not corrected');
select is((select balance from public.account_balances where account_id = 'a0000000-0000-0000-0000-000000000001'), -300000.00::numeric, 'confirming applies the outflow to the card balance');
select is((public.get_card_overview('a0000000-0000-0000-0000-000000000001')::jsonb ->> 'scheduled_total')::numeric, 600000::numeric, 'and it leaves the scheduled total');
-- idempotent
select is((public.confirm_installment((select id from rows_ where label = 'p2' and n = 4), 5) ->> 'amount')::numeric, 100000::numeric, 'confirming a posted row again returns it unchanged (even with another amount)');
select is((select planned_amount from public.transactions where id = (select id from rows_ where label = 'p2' and n = 4)), null, 'and does not touch planned_amount');
select is((select balance from public.account_balances where account_id = 'a0000000-0000-0000-0000-000000000001'), -300000.00::numeric, 'and does not apply the outflow twice');
-- amount correction (also late)
insert into snaps select 'before5', pg_temp.snap();
select is(public.confirm_installment((select id from rows_ where label = 'p2' and n = 5), 95000.50),
  jsonb_build_object('id', (select id from rows_ where label = 'p2' and n = 5), 'amount', 95000.50, 'status', 'posted', 'planned_amount', 100000.00),
  'a corrected amount is applied and the registered one is kept as planned_amount');
select is((select balance from public.account_balances where account_id = 'a0000000-0000-0000-0000-000000000001'), -395000.50::numeric, 'the corrected amount is what weighs on the card');
select is((public.confirm_installment((select id from rows_ where label = 'p2' and n = 5), 1) ->> 'amount')::numeric, 95000.50::numeric, 'a posted row cannot be re-corrected');
insert into snaps select 'after5', pg_temp.snap();
select is((select occurred_on from public.transactions where id = (select id from rows_ where label = 'p2' and n = 5)), (select today from bt), 'corrected late confirm: dated the day it is confirmed');
select is((select statement_closing_on from public.transactions where id = (select id from rows_ where label = 'p2' and n = 5)), public.card_closing_after((select f2 from d), 25, 2), 'corrected late confirm: statement_closing_on untouched');
select is((select j -> 'prev_exp' from snaps where label = 'after5'), (select j -> 'prev_exp' from snaps where label = 'before5'), 'corrected late confirm: the previous month summary is unchanged');
select is((select j -> 'prev_budget' from snaps where label = 'after5'), (select j -> 'prev_budget' from snaps where label = 'before5'), 'corrected late confirm: the previous month budget is unchanged');
select is((select (j ->> 'cur_exp')::numeric from snaps where label = 'after5') - (select (j ->> 'cur_exp')::numeric from snaps where label = 'before5'), 95000.50::numeric, 'corrected late confirm: the current month counts the corrected amount');
select is((select (j ->> 'debt')::numeric from snaps where label = 'after5') - (select (j ->> 'debt')::numeric from snaps where label = 'before5'), 95000.50::numeric, 'corrected late confirm: debt_total grows by the corrected amount');
select is((select (j ->> 'bal')::numeric from snaps where label = 'after5') - (select (j ->> 'bal')::numeric from snaps where label = 'before5'), -95000.50::numeric, 'corrected late confirm: the balance agrees');
select is((select count(*)::int from snaps s, jsonb_array_elements(s.j -> 'stmts') e where s.label = 'after5'
           and e ->> 'closing_on' = (public.card_closing_after((select f2 from d), 25, 2))::text and (e ->> 'charged')::numeric = 95000.50), 1, 'corrected late confirm: the bucket sits at the original closing date with the corrected amount');

-- confirm_due_installments ---------------------------------------------------------------------------------------------------------
insert into plans values
  ('p6', public.create_installment_purchase('a0000000-0000-0000-0000-000000000001', 'Tele', 'ca000000-0000-0000-0000-000000000001', 300000, 3, 2, current_date - 100, null, null)),
  ('p7', public.create_installment_purchase('a0000000-0000-0000-0000-000000000001', 'Horno', 'ca000000-0000-0000-0000-000000000001', 400000, 4, 3, current_date - 100, null, null)),
  ('p3', public.create_installment_purchase('a0000000-0000-0000-0000-000000000001', 'Cancelada', 'ca000000-0000-0000-0000-000000000001', 200000, 4, 3, current_date - 100, null, null));
-- p6: #2 posted + #3 scheduled (due); p7: #3 posted + #4 scheduled (due); p3 likewise
select is((select count(*)::int from public.transactions t where t.installment_plan_id = (select id from plans where label = 'p6') and t.status = 'scheduled' and t.statement_closing_on <= current_date), 1, 'p6 has one due scheduled row');
select is(public.void_installment_plan((select id from plans where label = 'p3')), 2, 'p3 is voided: its posted and scheduled rows');
select is((select count(*)::int from public.transactions t where t.installment_plan_id = (select id from plans where label = 'p3') and t.status = 'voided'), 2, 'p3: every row is voided, scheduled included');
select throws_ok($$select public.confirm_installment((select t.id from public.transactions t where t.installment_plan_id = (select id from plans where label = 'p3') and t.installment_number = 4))$$, '23514', 'plan_voided', 'a voided plan cannot be confirmed');

select throws_ok($$select public.confirm_due_installments(gen_random_uuid())$$, '23503', 'plan_not_found', 'an unknown plan is not found');
select set_config('request.jwt.claims', '{"sub": "22222222-2222-2222-2222-222222222222", "role": "authenticated"}', true);
select throws_ok($$select public.confirm_due_installments((select id from plans where label = 'p6'))$$, '23503', 'plan_not_found', 'B cannot confirm the due rows of A''s plan');
select is(public.confirm_due_installments(), 0, 'B (global call) confirms none of A''s due rows');
select set_config('request.jwt.claims', '{"sub": "11111111-1111-1111-1111-111111111111", "role": "authenticated"}', true);
select is((select count(*)::int from public.transactions t where t.status = 'scheduled' and t.statement_closing_on <= (select today from bt)), 2, 'A''s two due rows (p6, p7) are still scheduled after B''s call');
select is((select count(*)::int from public.transactions t where t.status = 'scheduled' and t.statement_closing_on <= (select today from bt) and t.occurred_on = t.statement_closing_on), 2, '... and still dated at their closing');
insert into snaps select 'before6', pg_temp.snap();
select is(public.confirm_due_installments((select id from plans where label = 'p6')), 1, 'per plan: only that plan''s due rows');
insert into snaps select 'after6', pg_temp.snap();
select is((select occurred_on from public.transactions t where t.installment_plan_id = (select id from plans where label = 'p6') and t.installment_number = 3), (select today from bt), 'bulk late confirm: dated the day it is confirmed');
select is((select statement_closing_on from public.transactions t where t.installment_plan_id = (select id from plans where label = 'p6') and t.installment_number = 3), ((select f2 from d) + interval '1 month')::date, 'bulk late confirm: statement_closing_on untouched');
select is((select j -> 'prev_exp' from snaps where label = 'after6'), (select j -> 'prev_exp' from snaps where label = 'before6'), 'bulk late confirm: the previous month summary is unchanged');
select is((select j -> 'prev_period' from snaps where label = 'after6'), (select j -> 'prev_period' from snaps where label = 'before6'), 'bulk late confirm: the previous month period summary is unchanged');
select is((select j -> 'prev_budget' from snaps where label = 'after6'), (select j -> 'prev_budget' from snaps where label = 'before6'), 'bulk late confirm: the previous month budget is unchanged');
select is((select (j ->> 'cur_exp')::numeric from snaps where label = 'after6') - (select (j ->> 'cur_exp')::numeric from snaps where label = 'before6'), 100000::numeric, 'bulk late confirm: the current month counts it');
select is((select (j ->> 'debt')::numeric from snaps where label = 'after6') - (select (j ->> 'debt')::numeric from snaps where label = 'before6'), 100000::numeric, 'bulk late confirm: debt_total grows by it');
select is((select (j ->> 'bal')::numeric from snaps where label = 'after6') - (select (j ->> 'bal')::numeric from snaps where label = 'before6'), -100000::numeric, 'bulk late confirm: the balance agrees');
select is((select count(*)::int from snaps s, jsonb_array_elements(s.j -> 'stmts') e where s.label = 'after6'
           and e ->> 'closing_on' = (((select f2 from d) + interval '1 month')::date)::text), 1, 'bulk late confirm: the bucket stays at the original closing date');
select is((select count(*)::int from public.transactions t where t.installment_plan_id = (select id from plans where label = 'p7') and t.status = 'scheduled'), 1, 'the other plan is untouched');
select is(public.confirm_due_installments((select id from plans where label = 'p6')), 0, 'per plan: running it again confirms nothing');
select is(public.confirm_due_installments((select id from plans where label = 'p3')), 0, 'a voided plan is skipped');
select is(public.confirm_due_installments(), 1, 'all: confirms the remaining due rows (p7)');
select is((select occurred_on from public.transactions t where t.installment_plan_id = (select id from plans where label = 'p7') and t.installment_number = 4), (select today from bt), 'all: the confirmed row is dated today');
select is(public.confirm_due_installments(), 0, 'all: idempotent');
select is((select count(*)::int from public.transactions t where t.installment_plan_id = (select id from plans where label = 'p1') and t.status = 'scheduled'), 5, 'future installments are never confirmed in bulk');
select is((select count(*)::int from public.transactions t where t.installment_plan_id = (select id from plans where label = 'p3') and t.status = 'voided'), 2, 'voided rows stay voided');
select is((select count(*)::int from public.transactions t where t.planned_amount is not null), 1, 'bulk confirmation does not set planned_amount');

-- Rename and void reach scheduled rows -----------------------------------------------------------------------------------------------
select is(public.rename_installment_plan((select id from plans where label = 'p1'), 'Heladera Samsung'), 'Heladera Samsung', 'rename returns the new name');
select is((select count(*)::int from public.transactions t where t.installment_plan_id = (select id from plans where label = 'p1') and t.note = 'Heladera Samsung'), 6, 'rename updates posted and scheduled notes');
select is((select count(*)::int from public.transactions t where t.installment_plan_id = (select id from plans where label = 'p1') and t.status = 'scheduled' and t.note = 'Heladera Samsung'), 5, '... including the 5 scheduled ones');
select is(public.void_installment_plan((select id from plans where label = 'p1')), 6, 'void_installment_plan voids the posted row and the 5 scheduled ones');
select is((select count(*)::int from public.transactions t where t.installment_plan_id = (select id from plans where label = 'p1') and t.status = 'voided'), 6, 'all p1 rows are voided');
select is((select scheduled_total from public.card_scheduled_commitments where account_id = 'a0000000-0000-0000-0000-000000000001'), 0.00::numeric, 'voided scheduled rows leave the commitments');

-- B: own plan, isolation ---------------------------------------------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub": "22222222-2222-2222-2222-222222222222", "role": "authenticated"}', true);
insert into plans values
  ('pb', public.create_installment_purchase('b0000000-0000-0000-0000-000000000001', 'Moto', 'cb000000-0000-0000-0000-000000000001', 90000, 3, 1, current_date, null, null));
select results_eq($$select account_id, scheduled_total, scheduled_count from public.card_scheduled_commitments$$,
  $$values ('b0000000-0000-0000-0000-000000000001'::uuid, 60000.00::numeric, 2)$$, 'view: B sees only B''s card and B''s sums');
select is((select count(*)::int from public.transactions where installment_plan_id = (select id from plans where label = 'p5')), 0, 'B cannot read A''s plan rows at all');

-- Guard transitions (as the table owner, i.e. what a definer RPC or admin could do) -----------------------------------------------
reset role;
select is(
  (select count(*)::int from public.transactions t where t.installment_plan_id = (select id from plans where label = 'p4') and t.status = 'posted'), 1, 'p4 starts with one posted row');
select throws_ok($$update public.transactions set status = 'scheduled' where installment_plan_id = (select id from plans where label = 'p4') and installment_number = 1$$,
  '23514', 'invalid_status_transition', 'guard: posted -> scheduled is rejected');
select lives_ok($$update public.transactions set status = 'posted' where installment_plan_id = (select id from plans where label = 'p4') and installment_number = 2$$, 'guard: scheduled -> posted is allowed');
select is((select voided_at from public.transactions where installment_plan_id = (select id from plans where label = 'p4') and installment_number = 2), null, 'guard: posting leaves voided_at empty');
select lives_ok($$update public.transactions set status = 'voided' where installment_plan_id = (select id from plans where label = 'p4') and installment_number = 1$$, 'guard: posted -> voided is allowed');
select isnt((select voided_at from public.transactions where installment_plan_id = (select id from plans where label = 'p4') and installment_number = 1), null, 'guard: voiding sets voided_at');
select throws_ok($$update public.transactions set status = 'posted' where installment_plan_id = (select id from plans where label = 'p4') and installment_number = 1$$,
  '23514', 'voided_row_is_immutable', 'guard: voided is terminal (-> posted)');
select throws_ok($$update public.transactions set status = 'scheduled' where installment_plan_id = (select id from plans where label = 'p4') and installment_number = 1$$,
  '23514', 'voided_row_is_immutable', 'guard: voided is terminal (-> scheduled)');
select throws_ok($$update public.transactions set note = 'x' where installment_plan_id = (select id from plans where label = 'p4') and installment_number = 1$$,
  '23514', 'voided_row_is_immutable', 'guard: a voided row cannot be edited at all');
select lives_ok($$update public.transactions set status = 'voided' where installment_plan_id = (select id from plans where label = 'p5') and installment_number = 2$$, 'guard: scheduled -> voided is allowed');
select isnt((select voided_at from public.transactions where installment_plan_id = (select id from plans where label = 'p5') and installment_number = 2), null, 'guard: scheduled -> voided sets voided_at');
select throws_ok($$update public.transactions set status = 'scheduled' where installment_plan_id is null and id = (select id from plain)$$, '23514', 'invalid_status_transition', 'guard: a plain row cannot become scheduled');
select throws_ok($$insert into public.transactions (owner_id, account_id, category_id, kind, amount, status) values ('11111111-1111-1111-1111-111111111111', 'a0000000-0000-0000-0000-000000000003', 'ca000000-0000-0000-0000-000000000001', 'expense', 10, 'scheduled')$$,
  '23514', null, 'a scheduled row must belong to a plan (check constraint)');
select throws_ok($$update public.transactions set planned_amount = 5 where id = (select id from plain)$$, '23514', null, 'planned_amount only on plan rows (check constraint)');
select throws_ok($$update public.transactions set planned_amount = 0 where installment_plan_id = (select id from plans where label = 'p4') and installment_number = 2$$, '23514', null, 'planned_amount must be positive');
select is(
  (select tgfoid::regproc::text from pg_trigger where tgname = 'transactions_guard_status' and tgrelid = 'public.transactions'::regclass), 'private.transactions_guard_status', 'the trigger keeps its name and uses the new function');
select is((select count(*)::int from pg_trigger where tgname in ('transfers_guard_status', 'shared_expenses_guard_status', 'settlements_guard_status') and tgfoid = 'public.guard_status_transition()'::regprocedure), 3, 'the shared guard is still used by the other tables');

-- Weekly digest and ants: behavioral proof that scheduled rows are ignored ---------------------------------------------------------
-- D has 3 small posted 'cafe' expenses and one 5000 expense today, plus a back-dated plan also named 'cafe' whose scheduled
-- installment is (artificially) dated today, i.e. inside the digest week and the ants month. get_weekly_digest is service-role
-- only, so it is called here as the privileged test role.
insert into public.transactions (owner_id, account_id, category_id, kind, amount, occurred_on, note) values
  ('44444444-4444-4444-4444-444444444444', 'd0000000-0000-0000-0000-000000000001', 'cd000000-0000-0000-0000-000000000001', 'expense', 100, (select today from bt), 'cafe'),
  ('44444444-4444-4444-4444-444444444444', 'd0000000-0000-0000-0000-000000000001', 'cd000000-0000-0000-0000-000000000001', 'expense', 100, (select today from bt), 'cafe'),
  ('44444444-4444-4444-4444-444444444444', 'd0000000-0000-0000-0000-000000000001', 'cd000000-0000-0000-0000-000000000001', 'expense', 100, (select today from bt), 'cafe'),
  ('44444444-4444-4444-4444-444444444444', 'd0000000-0000-0000-0000-000000000001', 'cd000000-0000-0000-0000-000000000001', 'expense', 5000, (select today from bt), 'alquiler');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub": "44444444-4444-4444-4444-444444444444", "role": "authenticated"}', true);
insert into plans values
  ('pd', public.create_installment_purchase('d0000000-0000-0000-0000-000000000002', 'cafe', 'cd000000-0000-0000-0000-000000000001', 300, 3, 2, (select today from bt) - 100, null, null));
reset role;
update public.transactions set occurred_on = (select today from bt)
where installment_plan_id = (select id from plans where label = 'pd') and status = 'scheduled';
select is((select count(*)::int from public.transactions t where t.owner_id = '44444444-4444-4444-4444-444444444444' and t.status = 'scheduled' and t.occurred_on = (select today from bt)), 1,
  'digest fixture: one scheduled row dated today (inside the week)');
select is((public.get_weekly_digest('44444444-4444-4444-4444-444444444444') ->> 'expenseWeekCents')::bigint, 530000::bigint, 'get_weekly_digest: the scheduled amount is not in the week''s expenses');
select is((public.get_weekly_digest('44444444-4444-4444-4444-444444444444') ->> 'antsCount')::int, 3, 'get_weekly_digest: the scheduled row is not an ant');
select is((public.get_weekly_digest('44444444-4444-4444-4444-444444444444') ->> 'antsTotalCents')::bigint, 30000::bigint, 'get_weekly_digest: ants total only counts posted rows');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub": "44444444-4444-4444-4444-444444444444", "role": "authenticated"}', true);
select is((public.get_ant_expenses((select today from bt), 1000)::jsonb -> 'groups' -> 0 ->> 'count')::int, 3, 'get_ant_expenses: the cafe group counts only the 3 posted rows');
select is((public.get_ant_expenses((select today from bt), 1000)::jsonb -> 'groups' -> 0 ->> 'total')::numeric, 300::numeric, 'get_ant_expenses: and totals only their amounts');
select is(jsonb_array_length(public.get_ant_expenses((select today from bt), 1000)::jsonb -> 'groups'), 1, 'get_ant_expenses: a single group');
-- Mutation check: once the row is confirmed (dated today) it does count, so the assertions above can fail.
select is((public.confirm_installment((select t.id from public.transactions t where t.installment_plan_id = (select id from plans where label = 'pd') and t.installment_number = 3)) ->> 'status'), 'posted', 'D confirms the scheduled cafe installment');
select is((public.get_ant_expenses((select today from bt), 1000)::jsonb -> 'groups' -> 0 ->> 'count')::int, 4, 'get_ant_expenses: after confirmation the group counts 4');
reset role;
select is((public.get_weekly_digest('44444444-4444-4444-4444-444444444444') ->> 'expenseWeekCents')::bigint, 540000::bigint, 'get_weekly_digest: after confirmation the week includes it');
select is((public.get_weekly_digest('44444444-4444-4444-4444-444444444444') ->> 'antsCount')::int, 4, 'get_weekly_digest: and it becomes the 4th ant');

-- Account deletion with scheduled rows ------------------------------------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub": "33333333-3333-3333-3333-333333333333", "role": "authenticated"}', true);
select lives_ok($$select public.create_installment_purchase('c0000000-0000-0000-0000-000000000001', 'Auto', 'cc000000-0000-0000-0000-000000000001', 120000, 4, 1, current_date - 40, null, null)$$, 'C creates a plan');
select is((select count(*)::int from public.transactions where status = 'scheduled'), 3, 'C has 3 scheduled rows');
reset role;
select lives_ok($$select private.delete_account_data('33333333-3333-3333-3333-333333333333')$$, 'delete_account_data works for a user with scheduled rows');
select is((select count(*)::int from auth.users where id = '33333333-3333-3333-3333-333333333333'), 0, 'the account is gone');
select is((select count(*)::int from public.transactions t where t.owner_id = '33333333-3333-3333-3333-333333333333'), 0, 'and none of their movements remain');
select is((select count(*)::int from public.installment_plans ip where ip.owner_id = '33333333-3333-3333-3333-333333333333'), 0, 'nor their plans');

select * from finish();
rollback;
