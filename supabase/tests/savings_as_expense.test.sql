-- pgTAP: money saved from an account is an expense (20261228000000_savings_as_expense.sql).
--   deposit from an account -> one savings_out movement (balance down, month egreso, 'savings:out' bucket, income unchanged)
--   withdrawal to an account -> legacy reservation released first, the rest as savings_in (balance up, never income)
--   voids are atomic, the movements are locked for clients and for definer code without the flag, user deletion cascades.
begin;
create extension if not exists pgtap with schema extensions;

select plan(146);

-- Fixtures (as postgres) -----------------------------------------------------------------------------------------------------------
insert into auth.users (id, email) values
  ('11111111-1111-1111-1111-111111111111', 'a@example.com'),
  ('22222222-2222-2222-2222-222222222222', 'b@example.com');
insert into public.accounts (id, owner_id, name, kind, currency, opening_balance) values
  ('a1000000-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111', 'Banco', 'bank', 'ARS', 100000),
  ('a2000000-0000-0000-0000-000000000002', '11111111-1111-1111-1111-111111111111', 'Efectivo', 'cash', 'ARS', 50000);
insert into public.categories (id, owner_id, kind, name, icon, color) values
  ('ce000000-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111', 'expense', 'Super', 'Cart', '#111111'),
  ('ce000000-0000-0000-0000-000000000002', '11111111-1111-1111-1111-111111111111', 'income', 'Sueldo', 'Cash', '#222222');
insert into public.transactions (owner_id, account_id, category_id, kind, amount, occurred_on) values
  ('11111111-1111-1111-1111-111111111111', 'a1000000-0000-0000-0000-000000000001', 'ce000000-0000-0000-0000-000000000001',
   'expense', 1000, public.subscription_today());
-- Legacy reservations (transaction_id null): 3000 of Mis ahorros in Efectivo, 2000 of a goal in Banco.
insert into public.ahorro_entries (id, owner_id, currency, kind, amount, occurred_on, account_id) values
  ('e1000000-0000-0000-0000-0000000000aa', '11111111-1111-1111-1111-111111111111', 'ARS', 'deposit', 3000, public.subscription_today(),
   'a2000000-0000-0000-0000-000000000002');
insert into public.savings_goals (id, owner_id, name, icon, target_amount, account_id) values
  ('b0000000-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111', 'Viaje', 'viaje', 100000,
   'a1000000-0000-0000-0000-000000000001');
insert into public.savings_movements (owner_id, goal_id, kind, amount, occurred_on) values
  ('11111111-1111-1111-1111-111111111111', 'b0000000-0000-0000-0000-000000000001', 'deposit', 2000, public.subscription_today());
-- For the later sections: a third account and two more goals of A (empty), and an account of B.
insert into public.accounts (id, owner_id, name, kind, currency, opening_balance) values
  ('a3000000-0000-0000-0000-000000000003', '11111111-1111-1111-1111-111111111111', 'Otra', 'cash', 'ARS', 0),
  ('a4000000-0000-0000-0000-000000000004', '22222222-2222-2222-2222-222222222222', 'Banco B', 'bank', 'ARS', 5000);
insert into public.savings_goals (id, owner_id, name, icon, target_amount, account_id) values
  ('b0000000-0000-0000-0000-000000000002', '11111111-1111-1111-1111-111111111111', 'Auto', 'auto', 100000,
   'a1000000-0000-0000-0000-000000000001'),
  ('b0000000-0000-0000-0000-000000000004', '11111111-1111-1111-1111-111111111111', 'Nada', 'nada', 1000,
   'a3000000-0000-0000-0000-000000000003');
-- A shared expense A paid (3000) from Banco.
insert into public.groups (id, name, kind, created_by) values
  ('90000000-0000-0000-0000-000000000001', 'Viaje', 'viaje', '11111111-1111-1111-1111-111111111111');
insert into public.group_members (group_id, user_id, role) values
  ('90000000-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111', 'owner'),
  ('90000000-0000-0000-0000-000000000001', '22222222-2222-2222-2222-222222222222', 'member');
insert into public.shared_expenses (id, group_id, created_by, paid_by, description, amount, occurred_on, split_method) values
  ('91000000-0000-0000-0000-000000000001', '90000000-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111',
   '11111111-1111-1111-1111-111111111111', 'Hotel', 3000, public.subscription_today(), 'equal');
insert into public.shared_expense_splits (group_id, expense_id, user_id, share_amount) values
  ('90000000-0000-0000-0000-000000000001', '91000000-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111', 1500),
  ('90000000-0000-0000-0000-000000000001', '91000000-0000-0000-0000-000000000001', '22222222-2222-2222-2222-222222222222', 1500);
insert into public.transactions (id, owner_id, account_id, kind, amount, occurred_on, shared_expense_id) values
  ('f5000000-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111', 'a1000000-0000-0000-0000-000000000001',
   'shared_payment', 3000, public.subscription_today(), '91000000-0000-0000-0000-000000000001');

create temp table snap (k text primary key, v jsonb);
grant all on snap to authenticated;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub": "11111111-1111-1111-1111-111111111111", "role": "authenticated"}', true);

insert into snap values
  ('month', public.get_month_summary(public.subscription_today())::jsonb),
  ('pm', (select coalesce(jsonb_agg(to_jsonb(p) order by p.kind, p.category_id, p.amount), '[]') from public.personal_movements(
            date_trunc('month', public.subscription_today())::date, (date_trunc('month', public.subscription_today()) + interval '1 month')::date) p)),
  ('ants', public.get_ant_expenses(public.subscription_today(), null)::jsonb),
  ('budget', public.get_budget_status(public.subscription_today())::jsonb);

-- Starting point.
select is((select balance from public.account_balances where account_id = 'a1000000-0000-0000-0000-000000000001'), 96000.00, 'Banco starts at 96000');
select is((snap.v ->> 'savings_out')::numeric, 0::numeric, 'month savings_out starts at 0') from snap where k = 'month';

-- 1) Deposit from an account ------------------------------------------------------------------------------------------------------
select lives_ok($$select public.create_ahorro_entry('ARS', 'deposit', 10000, null, null, 'a1000000-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000001')$$,
                'deposit from Banco');
select is((select count(*)::int from public.transactions t join public.ahorro_entries e on e.transaction_id = t.id
           where e.request_key = 'c0000000-0000-0000-0000-000000000001' and t.kind = 'savings_out' and t.amount = 10000
             and t.account_id = 'a1000000-0000-0000-0000-000000000001' and t.status = 'posted' and t.category_id is null),
          1, 'the deposit created exactly one savings_out movement');
select is((select count(*)::int from public.transactions where kind = 'savings_out'), 1, 'only one savings_out exists');
select is((select note from public.transactions where kind = 'savings_out'), 'Ahorro', 'default movement note');
select is((select balance from public.account_balances where account_id = 'a1000000-0000-0000-0000-000000000001'), 86000.00, 'the deposit lowers the balance');
select is((public.get_month_summary(public.subscription_today()) ->> 'expense')::numeric,
          (select (v ->> 'expense')::numeric + 10000 from snap where k = 'month'), 'month expense rises by the deposit');
select is((public.get_month_summary(public.subscription_today()) ->> 'savings_out')::numeric, 10000::numeric, 'month savings_out');
select is((public.get_month_summary(public.subscription_today()) ->> 'income')::numeric,
          (select (v ->> 'income')::numeric from snap where k = 'month'), 'month income unchanged');
select is((select x from json_array_elements(public.get_month_summary(public.subscription_today()) -> 'by_category') x
           where x ->> 'category_id' = 'savings:out')::jsonb - 'percent',
          '{"category_id": "savings:out", "name": "Ahorro", "color": "#0EA5E9", "icon": "PiggyBank", "amount": 10000.00}'::jsonb,
          'the savings:out bucket');
select is((select (x ->> 'expense')::numeric from json_array_elements(public.get_month_summary(public.subscription_today()) -> 'daily') x
           where (x ->> 'day')::date = public.subscription_today()),
          (select (x ->> 'expense')::numeric + 10000 from snap, jsonb_array_elements(snap.v -> 'daily') x
           where snap.k = 'month' and (x ->> 'day')::date = public.subscription_today()), 'daily expense includes the deposit');
select is((public.get_period_summary(date_trunc('month', public.subscription_today())::date,
           (date_trunc('month', public.subscription_today()) + interval '1 month')::date) ->> 'savings_out')::numeric, 10000::numeric,
          'period savings_out');
select is((public.get_period_summary(date_trunc('month', public.subscription_today())::date,
           (date_trunc('month', public.subscription_today()) + interval '1 month')::date) ->> 'expense')::numeric,
          (select (v ->> 'expense')::numeric + 10000 from snap where k = 'month'), 'period expense matches the month');
select ok(exists (select 1 from json_array_elements(public.get_period_summary(date_trunc('month', public.subscription_today())::date,
           (date_trunc('month', public.subscription_today()) + interval '1 month')::date) -> 'by_category') x
           where x ->> 'category_id' = 'savings:out' and (x ->> 'amount')::numeric = 10000), 'period savings:out bucket');

-- Replay with the same request key: one entry, one movement.
select is(public.create_ahorro_entry('ARS', 'deposit', 10000, null, null, 'a1000000-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000001'),
          (select id from public.ahorro_entries where request_key = 'c0000000-0000-0000-0000-000000000001'), 'replay returns the same entry');
select is((select count(*)::int from public.ahorro_entries where kind = 'deposit' and transaction_id is not null), 1, 'replay: one entry');
select is((select count(*)::int from public.transactions where kind = 'savings_out'), 1, 'replay: one movement');

-- 2) Cap, account required, USD unchanged ------------------------------------------------------------------------------------------
select throws_ok($$select public.create_ahorro_entry('ARS', 'deposit', 84000.01, null, null, 'a1000000-0000-0000-0000-000000000001', null)$$,
                 '23514', 'not_enough_free_money', 'a deposit is capped by the free money (balance - legacy reservations)');
select lives_ok($$select public.create_ahorro_entry('ARS', 'deposit', 0.01, null, null, 'a1000000-0000-0000-0000-000000000001', null)$$,
                'a small deposit fits');
select throws_ok($$select public.create_ahorro_entry('ARS', 'deposit', 100, null, null, null, null)$$,
                 '22023', 'account_required', 'pesos saved now need an account');
select lives_ok($$select public.create_ahorro_entry('ARS', 'opening', 100, null, null, null, null)$$, 'what was already saved is an opening');
select lives_ok($$select public.create_ahorro_entry('USD', 'deposit', 50, null, null, null, null)$$, 'USD deposits are unchanged');
select is((select count(*)::int from public.transactions where kind in ('savings_out', 'savings_in')), 2,
          'opening and USD create no movement');
-- Undo the 0.01 and the opening so the numbers below stay round.
select lives_ok($$select public.void_ahorro_entry(id) from public.ahorro_entries where amount in (0.01, 100) and currency = 'ARS'$$, 'cleanup voids');
select is((select balance from public.account_balances where account_id = 'a1000000-0000-0000-0000-000000000001'), 86000.00, 'back to 86000');

-- 3) Withdrawal to an account (no legacy reservation there) ------------------------------------------------------------------------
select lives_ok($$select public.create_ahorro_entry('ARS', 'withdrawal', 4000, null, null, 'a1000000-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000002')$$,
                'withdrawal to Banco');
select is((select count(*)::int from public.ahorro_entries e join public.transactions t on t.id = e.transaction_id
           where e.request_key = 'c0000000-0000-0000-0000-000000000002' and t.kind = 'savings_in' and t.amount = 4000 and e.split_of is null),
          1, 'one row with a savings_in movement');
select is((select count(*)::int from public.ahorro_entries where kind = 'withdrawal'), 1, 'no legacy half (nothing reserved in Banco)');
select is((select balance from public.account_balances where account_id = 'a1000000-0000-0000-0000-000000000001'), 90000.00, 'the withdrawal raises the balance');
select is((public.get_month_summary(public.subscription_today()) ->> 'income')::numeric,
          (select (v ->> 'income')::numeric from snap where k = 'month'), 'a withdrawal is not income');
select is((public.get_month_summary(public.subscription_today()) ->> 'savings_in')::numeric, 4000::numeric, 'month savings_in');
select is((public.get_month_summary(public.subscription_today()) ->> 'expense')::numeric,
          (select (v ->> 'expense')::numeric + 10000 from snap where k = 'month'), 'a withdrawal does not lower the expense');

-- Voiding it takes the money back out (it is free).
select lives_ok($$select public.void_ahorro_entry(id) from public.ahorro_entries where request_key = 'c0000000-0000-0000-0000-000000000002'$$,
                'void the withdrawal');
select is((select t.status from public.transactions t join public.ahorro_entries e on e.transaction_id = t.id
           where e.request_key = 'c0000000-0000-0000-0000-000000000002'), 'voided', 'its movement is voided');
select is((select balance from public.account_balances where account_id = 'a1000000-0000-0000-0000-000000000001'), 86000.00, 'balance back');

-- Voiding a withdrawal needs that money to be free.
select lives_ok($$select public.create_ahorro_entry('ARS', 'withdrawal', 1000, null, null, 'a1000000-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000003')$$,
                'another withdrawal');
reset role;
insert into public.transactions (id, owner_id, account_id, category_id, kind, amount, occurred_on) values
  ('f9000000-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111', 'a1000000-0000-0000-0000-000000000001',
   'ce000000-0000-0000-0000-000000000001', 'expense', 86500, public.subscription_today());
set local role authenticated;
select throws_ok($$select public.void_ahorro_entry(id) from public.ahorro_entries where request_key = 'c0000000-0000-0000-0000-000000000003'$$,
                 '23514', 'not_enough_free_money', 'voiding a transfer withdrawal needs free money');
reset role;
update public.transactions set status = 'voided' where id = 'f9000000-0000-0000-0000-000000000001';
set local role authenticated;
select lives_ok($$select public.void_ahorro_entry(id) from public.ahorro_entries where request_key = 'c0000000-0000-0000-0000-000000000003'$$,
                'with free money it can be voided');
select is((select balance from public.account_balances where account_id = 'a1000000-0000-0000-0000-000000000001'), 86000.00, 'still 86000');

-- 4) Locks -----------------------------------------------------------------------------------------------------------------------------
select throws_ok($$insert into public.transactions (owner_id, account_id, kind, amount) values
                   ('11111111-1111-1111-1111-111111111111', 'a1000000-0000-0000-0000-000000000001', 'savings_out', 1)$$,
                 '42501', null, 'a client cannot insert a savings movement');
select throws_ok($$update public.transactions set note = 'x' where kind = 'savings_out'$$,
                 '23514', 'savings_movement_locked', 'a client cannot edit a savings movement');
select throws_ok($$update public.transactions set status = 'voided' where kind = 'savings_out'$$,
                 '23514', 'savings_movement_locked', 'a client cannot void a savings movement');
reset role;
select throws_ok($$update public.transactions set note = 'x' where kind = 'savings_out'$$,
                 '23514', 'savings_movement_locked', 'definer code without the flag cannot edit a savings movement');
select throws_ok($$insert into public.transactions (owner_id, account_id, kind, amount) values
                   ('11111111-1111-1111-1111-111111111111', 'a1000000-0000-0000-0000-000000000001', 'savings_in', 1)$$,
                 '23514', 'savings_movement_locked', 'definer code without the flag cannot insert a savings movement');
select throws_ok($$update public.transactions set kind = 'savings_in', category_id = null where id = 'f9000000-0000-0000-0000-000000000001'$$,
                 '23514', 'savings_movement_locked', 'nothing can turn a movement into a savings one');
select is(current_setting('moni.savings_sync', true), '', 'the helper flag is not left on');
set local role authenticated;

-- 5) Legacy reservation: still reserves, released first ------------------------------------------------------------------------------
select is(public.ahorro_account_reserved('a2000000-0000-0000-0000-000000000002'), 3000.00, 'legacy row still reserves');
select is(public.savings_account_reserved('a2000000-0000-0000-0000-000000000002'), 3000.00, 'counted in the account reservation');
select is(public.savings_account_reserved('a1000000-0000-0000-0000-000000000001'), 2000.00, 'Banco: only the legacy goal reservation');
select is((x ->> 'free')::numeric, 47000.00, 'free money in Efectivo') from json_array_elements(public.get_savings_overview(null) -> 'accounts') x where x ->> 'id' = 'a2000000-0000-0000-0000-000000000002';
select lives_ok($$select public.create_ahorro_entry('ARS', 'withdrawal', 5000, null, null, 'a2000000-0000-0000-0000-000000000002', 'c0000000-0000-0000-0000-000000000004')$$,
                'withdrawal to Efectivo');
select is((select amount from public.ahorro_entries where request_key = 'c0000000-0000-0000-0000-000000000004' and transaction_id is null),
          3000.00, 'first row releases the legacy reservation (no movement)');
select is((select e.amount from public.ahorro_entries e join public.transactions t on t.id = e.transaction_id
           where e.split_of = (select id from public.ahorro_entries where request_key = 'c0000000-0000-0000-0000-000000000004')
             and t.kind = 'savings_in' and t.amount = 2000 and e.request_key is null),
          2000.00, 'second row credits the rest as savings_in');
select is((select balance from public.account_balances where account_id = 'a2000000-0000-0000-0000-000000000002'), 52000.00, 'only the rest moves money');
select is(public.ahorro_account_reserved('a2000000-0000-0000-0000-000000000002'), 0.00, 'reservation released');
select lives_ok($$select public.void_ahorro_entry(id) from public.ahorro_entries where split_of is not null and account_id = 'a2000000-0000-0000-0000-000000000002'$$,
                'voiding the second half');
select is((select count(*)::int from public.ahorro_entries where account_id = 'a2000000-0000-0000-0000-000000000002' and kind = 'withdrawal' and status = 'voided'),
          2, 'voids both halves');
select is((select balance from public.account_balances where account_id = 'a2000000-0000-0000-0000-000000000002'), 50000.00, 'and the movement');
select is(public.ahorro_account_reserved('a2000000-0000-0000-0000-000000000002'), 3000.00, 'the legacy reservation is back');

-- 6) Shared payment funded from savings --------------------------------------------------------------------------------------------
select lives_ok($$select public.fund_shared_payment_from_savings('91000000-0000-0000-0000-000000000001')$$, 'fund the shared payment');
select is((select funding from public.transactions where id = 'f5000000-0000-0000-0000-000000000001'), 'savings', 'payment marked as savings');
select is((select t.amount from public.transactions p join public.ahorro_entries e on e.id = p.ahorro_entry_id
           join public.transactions t on t.id = e.transaction_id
           where p.id = 'f5000000-0000-0000-0000-000000000001' and t.kind = 'savings_in'), 3000.00,
          'no legacy reservation in Banco: the whole amount comes back as savings_in');
select is((select balance from public.account_balances where account_id = 'a1000000-0000-0000-0000-000000000001'), 89000.00, 'Banco is not charged twice');
reset role;
update public.transactions set status = 'voided' where id = 'f5000000-0000-0000-0000-000000000001';
set local role authenticated;
select is((select e.status from public.transactions p join public.ahorro_entries e on e.id = p.ahorro_entry_id
           where p.id = 'f5000000-0000-0000-0000-000000000001'), 'voided', 'voiding the payment voids the withdrawal');
select is((select t.status from public.transactions p join public.ahorro_entries e on e.id = p.ahorro_entry_id
           join public.transactions t on t.id = e.transaction_id where p.id = 'f5000000-0000-0000-0000-000000000001'), 'voided',
          'and its savings_in');
select is((select balance from public.account_balances where account_id = 'a1000000-0000-0000-0000-000000000001'), 89000.00,
          'Banco: payment refunded, savings_in taken back');

-- 7) Voiding the transfer deposit returns the money ------------------------------------------------------------------------------
select lives_ok($$select public.void_ahorro_entry(id) from public.ahorro_entries where request_key = 'c0000000-0000-0000-0000-000000000001'$$,
                'void the deposit');
select is((select t.status from public.transactions t join public.ahorro_entries e on e.transaction_id = t.id
           where e.request_key = 'c0000000-0000-0000-0000-000000000001'), 'voided', 'its savings_out is voided');
select is((select balance from public.account_balances where account_id = 'a1000000-0000-0000-0000-000000000001'), 99000.00, 'money back in Banco');

-- 8) Goals -----------------------------------------------------------------------------------------------------------------------------
select lives_ok($$select public.add_goal_deposit('b0000000-0000-0000-0000-000000000001', 5000, null, null, 'c0000000-0000-0000-0000-000000000005')$$,
                'goal deposit');
select is((select t.kind || ':' || t.amount || ':' || t.note from public.savings_movements m join public.transactions t on t.id = m.transaction_id
           where m.request_key = 'c0000000-0000-0000-0000-000000000005'), 'savings_out:5000.00:Meta: Viaje', 'goal deposit posts savings_out');
select is((select balance from public.account_balances where account_id = 'a1000000-0000-0000-0000-000000000001'), 94000.00, 'goal deposit lowers Banco');
select is(public.savings_goal_reserved('b0000000-0000-0000-0000-000000000001'), 7000.00, 'goal balance includes both');
select is(public.savings_account_reserved('a1000000-0000-0000-0000-000000000001'), 2000.00, 'only the legacy part stays reserved');
select lives_ok($$select public.withdraw_goal_reserve('b0000000-0000-0000-0000-000000000001', 3000, null, null, 'c0000000-0000-0000-0000-000000000006')$$,
                'goal withdrawal');
select is((select string_agg(m.amount::text || ':' || coalesce(t.kind, 'legacy'), ',' order by m.split_of nulls first)
           from public.savings_movements m left join public.transactions t on t.id = m.transaction_id
           where m.kind = 'withdrawal' and m.status = 'posted'), '2000.00:legacy,1000.00:savings_in', 'legacy first, the rest as savings_in');
select is((select balance from public.account_balances where account_id = 'a1000000-0000-0000-0000-000000000001'), 95000.00, 'only 1000 comes back');
select lives_ok($$select public.void_goal_movement(id) from public.savings_movements where request_key = 'c0000000-0000-0000-0000-000000000006'$$,
                'void the goal withdrawal');
select is((select count(*)::int from public.savings_movements where kind = 'withdrawal' and status = 'voided'), 2, 'both halves voided');
select is(public.savings_goal_legacy_reserved('b0000000-0000-0000-0000-000000000001'), 2000.00, 'legacy reservation back');
select lives_ok($$select public.void_goal_movement(id) from public.savings_movements where request_key = 'c0000000-0000-0000-0000-000000000005'$$,
                'void the transfer goal deposit');
select is((select balance from public.account_balances where account_id = 'a1000000-0000-0000-0000-000000000001'), 99000.00, 'Banco back to 99000');
select lives_ok($$select public.add_goal_deposit('b0000000-0000-0000-0000-000000000001', 4000, null, null, null)$$, 'another goal deposit');
select lives_ok($$select public.set_savings_goal_status('b0000000-0000-0000-0000-000000000001', 'archived', true)$$, 'archive releasing');
select is((select string_agg(m.amount::text || ':' || coalesce(t.kind, 'legacy'), ',' order by m.split_of nulls first)
           from public.savings_movements m left join public.transactions t on t.id = m.transaction_id
           where m.kind = 'withdrawal' and m.status = 'posted'), '2000.00:legacy,4000.00:savings_in', 'release: legacy first, transfer money back');
select is((select balance from public.account_balances where account_id = 'a1000000-0000-0000-0000-000000000001'), 99000.00, 'Banco whole again');
select is((x ->> 'free')::numeric, 99000.00, 'nothing reserved any more') from json_array_elements(public.get_savings_overview(null) -> 'accounts') x where x ->> 'id' = 'a1000000-0000-0000-0000-000000000001';

-- 9) Final month and unchanged reports ------------------------------------------------------------------------------------------------
select is((public.get_month_summary(public.subscription_today()) ->> 'savings_out')::numeric, 4000::numeric, 'month savings_out = posted deposits');
select is((public.get_month_summary(public.subscription_today()) ->> 'savings_in')::numeric, 4000::numeric, 'month savings_in = posted credits');
select is((select coalesce(jsonb_agg(to_jsonb(p) order by p.kind, p.category_id, p.amount), '[]') from public.personal_movements(
            date_trunc('month', public.subscription_today())::date, (date_trunc('month', public.subscription_today()) + interval '1 month')::date) p),
          (select v from snap where k = 'pm'), 'personal_movements unchanged');
select is(public.get_ant_expenses(public.subscription_today(), null)::jsonb, (select v from snap where k = 'ants'), 'ant expenses unchanged');
select is(public.get_budget_status(public.subscription_today())::jsonb, (select v from snap where k = 'budget'), 'budgets unchanged');

-- 10) Review fixes ----------------------------------------------------------------------------------------------------------------------
-- State: Banco 99000, Efectivo 50000 with a legacy reservation of 3000, ARS savings 3000 (all of it reserved in Efectivo).
-- a) A legacy reservation in another account is never credited elsewhere.
select throws_ok($$select public.create_ahorro_entry('ARS', 'withdrawal', 1000, null, null, 'a1000000-0000-0000-0000-000000000001', null)$$,
                 '23514', 'not_enough_saved_in_account', 'the savings reserved in Efectivo cannot be credited to Banco');
select is((select balance from public.account_balances where account_id = 'a1000000-0000-0000-0000-000000000001'), 99000.00, 'no money created');
select lives_ok($$select public.create_ahorro_entry('ARS', 'deposit', 2000, null, null, 'a1000000-0000-0000-0000-000000000001', null)$$,
                'save 2000 from Banco (unreserved savings)');
select throws_ok($$select public.create_ahorro_entry('ARS', 'withdrawal', 2500, null, null, 'a1000000-0000-0000-0000-000000000001', null)$$,
                 '23514', 'not_enough_saved_in_account', 'only the unreserved savings can be credited');
select lives_ok($$select public.create_ahorro_entry('ARS', 'withdrawal', 2000, null, null, 'a1000000-0000-0000-0000-000000000001', null)$$,
                'the unreserved savings can');
select is((select balance from public.account_balances where account_id = 'a1000000-0000-0000-0000-000000000001'), 99000.00, 'Banco back to 99000');

-- b) A split withdrawal replayed with the same key returns the first row and creates nothing.
select lives_ok($$select public.create_ahorro_entry('ARS', 'deposit', 1000, null, null, 'a1000000-0000-0000-0000-000000000001', null)$$,
                'save 1000 more from Banco');
select lives_ok($$select public.create_ahorro_entry('ARS', 'withdrawal', 4000, null, null, 'a2000000-0000-0000-0000-000000000002', 'c0000000-0000-0000-0000-000000000007')$$,
                'withdraw 4000 to Efectivo: 3000 legacy + 1000 unreserved');
select is(public.create_ahorro_entry('ARS', 'withdrawal', 4000, null, null, 'a2000000-0000-0000-0000-000000000002', 'c0000000-0000-0000-0000-000000000007'),
          (select id from public.ahorro_entries where request_key = 'c0000000-0000-0000-0000-000000000007' and transaction_id is null),
          'replay returns the first (legacy) row');
select is((select count(*)::int from public.ahorro_entries e
           where e.request_key = 'c0000000-0000-0000-0000-000000000007'
              or e.split_of = (select id from public.ahorro_entries where request_key = 'c0000000-0000-0000-0000-000000000007')), 2,
          'still exactly two rows');
select is((select count(*)::int from public.transactions where kind = 'savings_in' and account_id = 'a2000000-0000-0000-0000-000000000002' and status = 'posted'),
          1, 'and one savings_in');
select is((select balance from public.account_balances where account_id = 'a2000000-0000-0000-0000-000000000002'), 51000.00, 'Efectivo +1000');

-- c) A shared payment cannot be funded with savings reserved elsewhere (nothing unreserved is left).
reset role;
insert into public.shared_expenses (id, group_id, created_by, paid_by, description, amount, occurred_on, split_method) values
  ('91000000-0000-0000-0000-000000000002', '90000000-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111',
   '11111111-1111-1111-1111-111111111111', 'Cena', 500, public.subscription_today(), 'equal');
insert into public.shared_expense_splits (group_id, expense_id, user_id, share_amount) values
  ('90000000-0000-0000-0000-000000000001', '91000000-0000-0000-0000-000000000002', '11111111-1111-1111-1111-111111111111', 250),
  ('90000000-0000-0000-0000-000000000001', '91000000-0000-0000-0000-000000000002', '22222222-2222-2222-2222-222222222222', 250);
insert into public.transactions (id, owner_id, account_id, kind, amount, occurred_on, shared_expense_id) values
  ('f5000000-0000-0000-0000-000000000002', '11111111-1111-1111-1111-111111111111', 'a1000000-0000-0000-0000-000000000001',
   'shared_payment', 500, public.subscription_today(), '91000000-0000-0000-0000-000000000002');
set local role authenticated;
select throws_ok($$select public.fund_shared_payment_from_savings('91000000-0000-0000-0000-000000000002')$$,
                 '23514', 'not_enough_saved_in_account', 'funding needs the account reservation or unreserved savings');
reset role;
update public.transactions set status = 'voided' where id = 'f5000000-0000-0000-0000-000000000002';
set local role authenticated;

-- d) Cancelling a goal withdrawal after the goal moved to another account checks the account that was credited.
select lives_ok($$select public.add_goal_deposit('b0000000-0000-0000-0000-000000000002', 1000, null, null, null)$$, 'goal Auto: deposit from Banco');
select lives_ok($$select public.withdraw_goal_reserve('b0000000-0000-0000-0000-000000000002', 1000, null, null, 'c0000000-0000-0000-0000-000000000008')$$,
                'withdraw it back to Banco');
select lives_ok($$select public.update_savings_goal('b0000000-0000-0000-0000-000000000002', 'Auto', 'auto', 100000,
                   'a2000000-0000-0000-0000-000000000002', null, 'free', null, false, null)$$, 'move the goal to Efectivo');
reset role;
insert into public.transactions (id, owner_id, account_id, category_id, kind, amount, occurred_on) values
  ('f9000000-0000-0000-0000-000000000002', '11111111-1111-1111-1111-111111111111', 'a1000000-0000-0000-0000-000000000001',
   'ce000000-0000-0000-0000-000000000001', 'expense', 98500, public.subscription_today());
set local role authenticated;
select throws_ok($$select public.void_goal_movement(id) from public.savings_movements where request_key = 'c0000000-0000-0000-0000-000000000008'$$,
                 '23514', 'not_enough_free_money', 'Banco (credited) has no free money: clean error, nothing goes negative');
reset role;
update public.transactions set status = 'voided' where id = 'f9000000-0000-0000-0000-000000000002';
set local role authenticated;
select lives_ok($$select public.void_goal_movement(id) from public.savings_movements where request_key = 'c0000000-0000-0000-0000-000000000008'$$,
                'with free money in Banco it is cancelled');
select is((select balance from public.account_balances where account_id = 'a1000000-0000-0000-0000-000000000001'), 97000.00,
          'the savings_in left Banco (where it was credited)');
select is((select balance from public.account_balances where account_id = 'a2000000-0000-0000-0000-000000000002'), 51000.00, 'Efectivo untouched');

-- e) An archived goal account: crediting is refused explicitly; changing the account still works.
reset role;
update public.accounts set archived_at = now() where id = 'a2000000-0000-0000-0000-000000000002';
set local role authenticated;
select throws_ok($$select public.set_savings_goal_status('b0000000-0000-0000-0000-000000000002', 'completed', true)$$,
                 '23514', 'account_archived', 'completing with release into an archived account is refused');
select throws_ok($$select public.withdraw_goal_reserve('b0000000-0000-0000-0000-000000000002', 100, null, null, null)$$,
                 '23514', 'account_archived', 'withdrawing into an archived account is refused');
select lives_ok($$select public.update_savings_goal('b0000000-0000-0000-0000-000000000002', 'Auto', 'auto', 100000,
                   'a1000000-0000-0000-0000-000000000001', null, 'free', null, false, null)$$, 'the goal can leave the archived account');
select lives_ok($$select public.set_savings_goal_status('b0000000-0000-0000-0000-000000000002', 'completed', true)$$,
                'then it completes releasing to Banco');
select is((select balance from public.account_balances where account_id = 'a1000000-0000-0000-0000-000000000001'), 98000.00, 'Banco credited');
reset role;
update public.accounts set archived_at = now() where id = 'a3000000-0000-0000-0000-000000000003';
set local role authenticated;
select lives_ok($$select public.set_savings_goal_status('b0000000-0000-0000-0000-000000000004', 'paused', false)$$,
                'an empty goal on an archived account can be paused');
select lives_ok($$select public.set_savings_goal_status('b0000000-0000-0000-0000-000000000004', 'archived', false)$$,
                'and archived without release');

-- f) A legacy goal deposit can be voided (the legacy reservation goes away).
reset role;
insert into public.savings_movements (id, owner_id, goal_id, kind, amount, occurred_on) values
  ('5e000000-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111', 'b0000000-0000-0000-0000-000000000002',
   'deposit', 300, public.subscription_today());
set local role authenticated;
select is(public.savings_account_reserved('a1000000-0000-0000-0000-000000000001'), 300.00, 'legacy goal deposit reserves in Banco');
select lives_ok($$select public.void_goal_movement('5e000000-0000-0000-0000-000000000001')$$, 'void the legacy goal deposit');
select is(public.savings_account_reserved('a1000000-0000-0000-0000-000000000001'), 0.00, 'reservation gone');
select is((select balance from public.account_balances where account_id = 'a1000000-0000-0000-0000-000000000001'), 98000.00, 'balance untouched');

-- g) create_savings_goal: the initial amount leaves the account (B, a free user with no goals yet).
select set_config('request.jwt.claims', '{"sub": "22222222-2222-2222-2222-222222222222", "role": "authenticated"}', true);
select throws_ok($$select public.create_savings_goal('Casa', 'casa', 10000, 'a4000000-0000-0000-0000-000000000004', null, 6000)$$,
                 '23514', 'not_enough_free_money', 'the initial amount is capped by the free money');
select lives_ok($$select public.create_savings_goal('Casa', 'casa', 10000, 'a4000000-0000-0000-0000-000000000004', null, 1000)$$,
                'goal with an initial amount');
select is((select t.kind || ':' || t.amount from public.savings_movements m join public.transactions t on t.id = m.transaction_id
           where m.owner_id = '22222222-2222-2222-2222-222222222222' and m.note = 'Monto inicial'), 'savings_out:1000.00',
          'the initial amount is a savings_out');
select is((select balance from public.account_balances where account_id = 'a4000000-0000-0000-0000-000000000004'), 4000.00, 'it lowers the balance');
select is(public.savings_account_reserved('a4000000-0000-0000-0000-000000000004'), 0.00, 'and reserves nothing');
select set_config('request.jwt.claims', '{"sub": "11111111-1111-1111-1111-111111111111", "role": "authenticated"}', true);

-- h) Legacy-only user (state reachable before the migration): releasing a reservation still works even when the unreserved pool
--    is negative (an ARS withdrawal without account took it below zero), and funding works exactly when the old code did.
reset role;
insert into auth.users (id, email) values ('33333333-3333-3333-3333-333333333333', 'c@example.com');
insert into public.accounts (id, owner_id, name, kind, currency, opening_balance) values
  ('c1000000-0000-0000-0000-000000000001', '33333333-3333-3333-3333-333333333333', 'A', 'bank', 'ARS', 1000),
  ('c2000000-0000-0000-0000-000000000002', '33333333-3333-3333-3333-333333333333', 'B', 'bank', 'ARS', 1000);
insert into public.ahorro_entries (owner_id, currency, kind, amount, occurred_on, account_id) values
  ('33333333-3333-3333-3333-333333333333', 'ARS', 'deposit', 100, public.subscription_today(), 'c1000000-0000-0000-0000-000000000001'),
  ('33333333-3333-3333-3333-333333333333', 'ARS', 'deposit', 100, public.subscription_today(), 'c2000000-0000-0000-0000-000000000002'),
  ('33333333-3333-3333-3333-333333333333', 'ARS', 'withdrawal', 50, public.subscription_today(), null);
insert into public.groups (id, name, kind, created_by) values
  ('90000000-0000-0000-0000-000000000003', 'C', 'amigos', '33333333-3333-3333-3333-333333333333');
insert into public.group_members (group_id, user_id, role) values
  ('90000000-0000-0000-0000-000000000003', '33333333-3333-3333-3333-333333333333', 'owner');
insert into public.shared_expenses (id, group_id, created_by, paid_by, description, amount, occurred_on, split_method) values
  ('91000000-0000-0000-0000-000000000003', '90000000-0000-0000-0000-000000000003', '33333333-3333-3333-3333-333333333333',
   '33333333-3333-3333-3333-333333333333', 'Uno', 50, public.subscription_today(), 'equal'),
  ('91000000-0000-0000-0000-000000000004', '90000000-0000-0000-0000-000000000003', '33333333-3333-3333-3333-333333333333',
   '33333333-3333-3333-3333-333333333333', 'Dos', 150, public.subscription_today(), 'equal');
insert into public.transactions (owner_id, account_id, kind, amount, occurred_on, shared_expense_id) values
  ('33333333-3333-3333-3333-333333333333', 'c2000000-0000-0000-0000-000000000002', 'shared_payment', 50, public.subscription_today(),
   '91000000-0000-0000-0000-000000000003'),
  ('33333333-3333-3333-3333-333333333333', 'c2000000-0000-0000-0000-000000000002', 'shared_payment', 150, public.subscription_today(),
   '91000000-0000-0000-0000-000000000004');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub": "33333333-3333-3333-3333-333333333333", "role": "authenticated"}', true);
select lives_ok($$select public.create_ahorro_entry('ARS', 'withdrawal', 100, null, null, 'c1000000-0000-0000-0000-000000000001', null)$$,
                'a legacy-only release works with a negative unreserved pool (as before the migration)');
select is((select count(*)::int from public.ahorro_entries
           where owner_id = '33333333-3333-3333-3333-333333333333' and account_id = 'c1000000-0000-0000-0000-000000000001'
             and kind = 'withdrawal' and transaction_id is null), 1, 'one legacy release row, no movement');
select lives_ok($$select public.fund_shared_payment_from_savings('91000000-0000-0000-0000-000000000003')$$,
                'funding covered by the reservation of the payment account works (as before)');
select throws_ok($$select public.fund_shared_payment_from_savings('91000000-0000-0000-0000-000000000004')$$,
                 '23514', 'not_enough_saved_in_account', 'funding the old code refused is still refused');
select is((select count(*)::int from public.transactions where owner_id = '33333333-3333-3333-3333-333333333333' and kind = 'savings_in'), 0,
          'no money credited from the pool');
select is((select balance from public.account_balances where account_id = 'c2000000-0000-0000-0000-000000000002'), 800.00,
          'B only paid the two payments');

-- i) Voiding money of the unreserved pool after it was credited elsewhere does not create money.
reset role;
insert into auth.users (id, email) values ('44444444-4444-4444-4444-444444444444', 'd@example.com');
insert into public.accounts (id, owner_id, name, kind, currency, opening_balance) values
  ('d1000000-0000-0000-0000-000000000001', '44444444-4444-4444-4444-444444444444', 'A', 'bank', 'ARS', 1000),
  ('d2000000-0000-0000-0000-000000000002', '44444444-4444-4444-4444-444444444444', 'B', 'bank', 'ARS', 1000),
  ('d3000000-0000-0000-0000-000000000003', '44444444-4444-4444-4444-444444444444', 'C', 'bank', 'ARS', 0);
insert into public.ahorro_entries (owner_id, currency, kind, amount, occurred_on, account_id) values
  ('44444444-4444-4444-4444-444444444444', 'ARS', 'deposit', 100, public.subscription_today(), 'd1000000-0000-0000-0000-000000000001');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub": "44444444-4444-4444-4444-444444444444", "role": "authenticated"}', true);
select lives_ok($$select public.create_ahorro_entry('ARS', 'deposit', 50, null, null, 'd2000000-0000-0000-0000-000000000002', 'c0000000-0000-0000-0000-0000000000d1')$$,
                'transfer deposit of 50 from B');
select lives_ok($$select public.create_ahorro_entry('ARS', 'withdrawal', 50, null, null, 'd3000000-0000-0000-0000-000000000003', null)$$,
                'those 50 are credited to C');
select throws_ok($$select public.void_ahorro_entry(id) from public.ahorro_entries where request_key = 'c0000000-0000-0000-0000-0000000000d1'$$,
                 '23514', 'would_go_negative', 'the deposit cannot be voided: its money is already in C');
select is((select string_agg(balance::text, ',' order by account_id) from public.account_balances
           where owner_id = '44444444-4444-4444-4444-444444444444'), '1000.00,950.00,50.00', 'no money created');
select lives_ok($$select public.create_ahorro_entry('ARS', 'opening', 30, null, null, null, 'c0000000-0000-0000-0000-0000000000d2')$$,
                'an opening of 30');
select lives_ok($$select public.create_ahorro_entry('ARS', 'withdrawal', 30, null, null, 'd3000000-0000-0000-0000-000000000003', null)$$,
                'credited to C');
select throws_ok($$select public.void_ahorro_entry(id) from public.ahorro_entries where request_key = 'c0000000-0000-0000-0000-0000000000d2'$$,
                 '23514', 'would_go_negative', 'the opening cannot be voided either');
select lives_ok($$select public.create_ahorro_entry('ARS', 'withdrawal', 100, null, null, 'd1000000-0000-0000-0000-000000000001', null)$$,
                'the legacy reservation in A can still be released');
select is(public.ahorro_balance('44444444-4444-4444-4444-444444444444', 'ARS'), 0.00, 'savings end at exactly zero');
select set_config('request.jwt.claims', '{"sub": "11111111-1111-1111-1111-111111111111", "role": "authenticated"}', true);

-- 11) Deleting the user cascades ------------------------------------------------------------------------------------------------------
reset role;
select lives_ok($$select private.delete_account_data('11111111-1111-1111-1111-111111111111')$$, 'the account can be deleted');
select is((select count(*)::int from public.ahorro_entries where owner_id = '11111111-1111-1111-1111-111111111111')
          + (select count(*)::int from public.savings_movements where owner_id = '11111111-1111-1111-1111-111111111111')
          + (select count(*)::int from public.transactions where owner_id = '11111111-1111-1111-1111-111111111111'), 0,
          'savings rows and movements are gone');

select * from finish();
rollback;
