-- pgTAP: budget threshold pushes (budget_80 / budget_100) and «cuota lista para confirmar» (installment_ready).
-- Run with `supabase test db` (after 20261227000000_budget_and_installment_push.sql).
-- pg_net is not available locally: net.http_post is stubbed (inside this rolled-back transaction) to record what would be sent to push-send.
begin;
create extension if not exists pgtap with schema extensions;

select plan(57);

create schema if not exists net;
create table public.t_sent (id bigserial primary key, body jsonb not null);
create or replace function net.http_post(url text, headers jsonb, body jsonb, timeout_milliseconds int)
returns bigint language plpgsql as $$
begin
  insert into public.t_sent (body) values (body);
  return 1;
end;
$$;
select private.set_app_secret('supabase_url', 'https://example.supabase.co');
select private.set_app_secret('push_cron_secret', 'test-secret-0123456789abcdef');
delete from public.admin_settings where key = 'recurring_push_enabled';

create function pg_temp.uid(n int) returns uuid language sql as $$ select (lpad(n::text, 8, '0') || '-0000-0000-0000-000000000000')::uuid $$;
create function pg_temp.sent(n int) returns int language sql as $$ select count(*)::int from public.t_sent where body ->> 'user_id' = pg_temp.uid(n)::text $$;
create function pg_temp.last_body(n int) returns text language sql as $$
  select body ->> 'body' from public.t_sent where body ->> 'user_id' = pg_temp.uid(n)::text order by id desc limit 1 $$;
create function pg_temp.last_title(n int) returns text language sql as $$
  select body ->> 'title' from public.t_sent where body ->> 'user_id' = pg_temp.uid(n)::text order by id desc limit 1 $$;
create function pg_temp.last_url(n int) returns text language sql as $$
  select body ->> 'url' from public.t_sent where body ->> 'user_id' = pg_temp.uid(n)::text order by id desc limit 1 $$;

-- Users: 1 normal, 2 jumps past 100%, 3 archived budget, 4 budgets pref off, 5 hide_details, 6 not Plus, 7 no device, 8 suspended,
-- 9 month rollover, 10 below 80%, 11 exactly 100%, 12 existing kinds (subscription tomorrow).
-- Installments: 21 two due + one future, 22 hide_details, 23 payments pref off, 24 not Plus, 25 only future, 26 one due, 27 repeat rules.
do $$
declare
  n int;
  v_today date := (now() at time zone 'America/Argentina/Buenos_Aires')::date;
begin
  for n in select x from unnest(array[1,2,3,4,5,6,7,8,9,10,11,12,21,22,23,24,25,26,27]) x loop
    insert into auth.users (id, email) values (pg_temp.uid(n), 'u' || n || '@example.com');
    insert into public.categories (id, owner_id, kind, name, icon, color)
    values (pg_temp.uid(n + 1000), pg_temp.uid(n), 'expense', 'Comida', 'Utensils', '#064735');
    if not exists (select 1 from public.accounts a where a.id = pg_temp.uid(n + 2000)) then
      insert into public.accounts (id, owner_id, name, kind) values (pg_temp.uid(n + 2000), pg_temp.uid(n), 'Efectivo ' || n, 'cash');
    end if;
    if n not in (6, 24) then
      insert into public.plus_entitlements (user_id, source, granted_at, expires_at)
      values (pg_temp.uid(n), 'promo', now() - interval '1 day', now() + interval '30 days');
    end if;
    if n not in (7) then
      insert into public.push_subscriptions (user_id, endpoint, p256dh, auth)
      values (pg_temp.uid(n), 'https://push.example.com/' || n, 'p', 'a');
    end if;
  end loop;
  insert into public.account_suspensions (user_id, reason, suspended_by) values (pg_temp.uid(8), 'test', 'admin@example.com');
  insert into public.notice_prefs_extra (user_id, center_budgets) values (pg_temp.uid(4), false);
  insert into public.notice_prefs_extra (user_id, center_payments_due) values (pg_temp.uid(23), false);
  insert into public.notification_prefs (user_id, hide_details) values (pg_temp.uid(5), true), (pg_temp.uid(22), true);
end $$;

-- Budgets of 1000 on Comida and the month's spend (posted expenses dated today).
insert into public.budgets (id, owner_id, category_id, amount, archived_at)
select pg_temp.uid(n + 3000), pg_temp.uid(n), pg_temp.uid(n + 1000), 1000, case when n = 3 then now() else null end
from unnest(array[1,2,3,4,5,6,7,8,9,10,11]) n;
insert into public.transactions (owner_id, account_id, category_id, kind, amount)
select pg_temp.uid(n), pg_temp.uid(n + 2000), pg_temp.uid(n + 1000), 'expense', amt
from (values (1, 800), (2, 1500), (3, 1500), (4, 1500), (5, 900), (6, 1500), (7, 1500), (8, 1500), (9, 850), (10, 790), (11, 1000)) v(n, amt);

-- Privileges ---------------------------------------------------------------------------------------------------------------
select is(has_function_privilege('anon', 'private.budget_status_for_user(uuid, date)', 'EXECUTE'), false, 'anon cannot execute the per-user budget status');
select is(has_function_privilege('authenticated', 'private.budget_status_for_user(uuid, date)', 'EXECUTE'), false, 'authenticated cannot execute it');
select is(has_function_privilege('authenticated', 'private.run_budget_reminders()', 'EXECUTE'), false, 'authenticated cannot run the budget reminders');
select is(has_function_privilege('anon', 'private.run_installment_reminders()', 'EXECUTE'), false, 'anon cannot run the installment reminders');
select is(has_function_privilege('authenticated', 'private.run_recurring_reminders()', 'EXECUTE'), false, 'authenticated cannot run the recurring reminders');

-- Same semantics as get_budget_status ---------------------------------------------------------------------------------------------
select is((select state from private.budget_status_for_user(pg_temp.uid(1), (now() at time zone 'America/Argentina/Buenos_Aires')::date)), 'warning', '800 of 1000 is warning');
select is((select state from private.budget_status_for_user(pg_temp.uid(11), (now() at time zone 'America/Argentina/Buenos_Aires')::date)), 'warning', 'exactly 100% is still warning (over needs spent > amount)');
select is((select state from private.budget_status_for_user(pg_temp.uid(10), (now() at time zone 'America/Argentina/Buenos_Aires')::date)), 'ok', '79% is ok');
select is((select state from private.budget_status_for_user(pg_temp.uid(2), (now() at time zone 'America/Argentina/Buenos_Aires')::date)), 'over', '1500 of 1000 is over');
select is((select count(*)::int from private.budget_status_for_user(pg_temp.uid(3), (now() at time zone 'America/Argentina/Buenos_Aires')::date)), 0, 'archived budgets are not reported');
select is(current_setting('request.jwt.claim.sub', true), '', 'the auth claim is restored after reading the status');
set local role authenticated;
select set_config('request.jwt.claim.sub', pg_temp.uid(1)::text, true);
select is((public.get_budget_status((now() at time zone 'America/Argentina/Buenos_Aires')::date)::jsonb -> 0 ->> 'state'), 'warning', 'get_budget_status agrees for the same user (state)');
select is((public.get_budget_status((now() at time zone 'America/Argentina/Buenos_Aires')::date)::jsonb -> 0 ->> 'spent')::numeric, 800::numeric, 'and for the spent amount');
reset role;
select set_config('request.jwt.claim.sub', '', true);

-- First run: thresholds ----------------------------------------------------------------------------------------------------------
-- User 9 already got the 80% notice LAST month: the month rollover must allow this month's.
insert into private.recurring_push_log (kind, ref_id, due_on, user_id)
values ('budget_80', pg_temp.uid(9 + 3000), (date_trunc('month', now() at time zone 'America/Argentina/Buenos_Aires') - interval '1 month')::date, pg_temp.uid(9));
select is(private.run_budget_reminders(), 5, 'first run sends users 1, 2, 5, 9 and 11 only');
select is(pg_temp.sent(1), 1, 'user 1 got one push');
select is(pg_temp.last_title(1), 'Presupuesto al 80%', 'warning title');
select is(pg_temp.last_body(1), 'Llegaste al 80% de tu presupuesto de Comida: gastaste $800 de $1.000.', 'warning body uses recorded numbers');
select ok(pg_temp.last_url(1) = '/presupuesto?aviso=budget:' || pg_temp.uid(1001) || ':' || to_char(now() at time zone 'America/Argentina/Buenos_Aires', 'YYYY-MM') || ':warning', 'deep link goes to the budgets screen with the notice-center key');
select is((select count(*)::int from private.recurring_push_log where kind = 'budget_80' and ref_id = pg_temp.uid(3001)), 1, 'the 80% notice is logged once');

-- Jump past 100%: only the 100% push, 80% marked as sent
select is(pg_temp.sent(2), 1, 'user 2 (jumped to 150%) got exactly one push');
select is(pg_temp.last_body(2), 'Superaste tu presupuesto de Comida: gastaste $1.500 de $1.000.', 'it is the over message');
select is((select count(*)::int from private.recurring_push_log where ref_id = pg_temp.uid(3002) and kind in ('budget_80', 'budget_100')), 2,
  'budget_80 is marked as sent too so it never arrives late');

-- Skips
select is(pg_temp.sent(3), 0, 'archived budget is ignored');
select is(pg_temp.sent(4), 0, 'center_budgets off: nothing');
select is(pg_temp.sent(6), 0, 'not Plus: nothing');
select is(pg_temp.sent(7), 0, 'no push device: nothing');
select is(pg_temp.sent(8), 0, 'suspended: nothing');
select is(pg_temp.sent(10), 0, 'below 80%: nothing');
select is(pg_temp.last_body(5), 'Abrí Moni para ver el detalle.', 'hide_details: generic text');
select ok((pg_temp.last_title(5) || pg_temp.last_body(5)) !~ '[\$]|Comida', 'hide_details text has no amount or category');
select is(pg_temp.sent(9), 1, 'month rollover: last month''s 80% log does not block this month');
select is(pg_temp.sent(11), 1, 'exactly 100% sends the 80% kind (not over)');
select is((select count(*)::int from private.recurring_push_log where ref_id = pg_temp.uid(3011) and kind = 'budget_100'), 0, 'and not budget_100');

-- Dedup and crossing 100% later
select is(private.run_budget_reminders(), 0, 'second run sends nothing');
insert into public.transactions (owner_id, account_id, category_id, kind, amount)
values (pg_temp.uid(1), pg_temp.uid(2001), pg_temp.uid(1001), 'expense', 300);
select is(private.run_budget_reminders(), 1, 'crossing 100% later sends the over push');
select is(pg_temp.sent(1), 2, 'user 1 now has two pushes (80 then 100)');
select is(private.run_budget_reminders(), 0, 'and nothing more');

-- Installments -------------------------------------------------------------------------------------------------------------------
create function pg_temp.inst(p_user int, p_n int, p_amount numeric, p_closing date) returns void language plpgsql as $$
declare
  v_card uuid := pg_temp.uid(p_user + 4000);
  v_plan uuid := gen_random_uuid();
begin
  if not exists (select 1 from public.accounts where id = v_card) then
    insert into public.accounts (id, owner_id, name, kind, closing_day, due_day) values (v_card, pg_temp.uid(p_user), 'Visa ' || p_user, 'credit_card', 25, 5);
  end if;
  insert into public.installment_plans (id, owner_id, account_id, category_id, description, total_amount, installments_count, first_number,
    purchase_on, first_statement_closing_on)
  values (v_plan, pg_temp.uid(p_user), v_card, pg_temp.uid(p_user + 1000), 'Compra', p_amount * 3, 3, 1, p_closing, p_closing);
  insert into public.transactions (owner_id, account_id, category_id, kind, amount, status, occurred_on, statement_closing_on,
    installment_plan_id, installment_number, installments_total)
  values (pg_temp.uid(p_user), v_card, pg_temp.uid(p_user + 1000), 'expense', p_amount, 'scheduled', p_closing, p_closing, v_plan, p_n, 3);
end $$;

select pg_temp.inst(21, 1, 1000, (now() at time zone 'America/Argentina/Buenos_Aires')::date - 1);
select pg_temp.inst(21, 2, 2500, (now() at time zone 'America/Argentina/Buenos_Aires')::date);
select pg_temp.inst(21, 3, 9999, (now() at time zone 'America/Argentina/Buenos_Aires')::date + 30);
select pg_temp.inst(22, 1, 500, (now() at time zone 'America/Argentina/Buenos_Aires')::date - 1);
select pg_temp.inst(23, 1, 500, (now() at time zone 'America/Argentina/Buenos_Aires')::date - 1);
select pg_temp.inst(24, 1, 500, (now() at time zone 'America/Argentina/Buenos_Aires')::date - 1);
select pg_temp.inst(25, 1, 500, (now() at time zone 'America/Argentina/Buenos_Aires')::date + 5);
select pg_temp.inst(26, 1, 750, (now() at time zone 'America/Argentina/Buenos_Aires')::date - 3);
select pg_temp.inst(27, 1, 100, (now() at time zone 'America/Argentina/Buenos_Aires')::date - 1);

select is(private.run_installment_reminders(), 4, 'sends to users 21, 22, 26 and 27 only');
select is(pg_temp.last_title(21), 'Cuotas listas para confirmar', 'plural title');
select is(pg_temp.last_body(21), 'Tenés 2 cuotas listas para confirmar por $3.500.', 'count and total are the due ones only (future excluded)');
select is(pg_temp.last_url(21), '/cuentas?tab=cuotas&aviso=installments_due:2:350000', 'deep link goes to Medios de pago > Cuotas');
select is(pg_temp.last_body(26), 'Tenés 1 cuota lista para confirmar por $750.', 'singular text');
select is(pg_temp.last_body(22), 'Abrí Moni para ver el detalle.', 'hide_details: generic text');
select is(pg_temp.sent(23) + pg_temp.sent(24) + pg_temp.sent(25), 0, 'payments pref off, not Plus, only future installments: nothing');
select is(private.run_installment_reminders(), 0, 'same day: nothing is resent');

-- Repeat rules on later days
update private.recurring_push_log set due_on = due_on - 1 where kind = 'installment_ready' and ref_id = pg_temp.uid(21);
select is(private.run_installment_reminders(), 0, 'next day, nothing changed: no repeat');
update private.recurring_push_log set due_on = due_on - 2 where kind = 'installment_ready' and ref_id = pg_temp.uid(21);
select is(private.run_installment_reminders(), 1, '3 days later and still unconfirmed: repeats');
update private.recurring_push_log set due_on = due_on - 1, meta = jsonb_build_object('n', 1, 'total', 1000)
  where kind = 'installment_ready' and ref_id = pg_temp.uid(27);
select is(private.run_installment_reminders(), 1, 'count/total changed vs the last push: sends the next day');
update public.transactions set status = 'voided' where owner_id = pg_temp.uid(21) and status = 'scheduled';
update private.recurring_push_log set due_on = due_on - 5 where kind = 'installment_ready' and ref_id = pg_temp.uid(21);
select is(private.run_installment_reminders(), 0, 'nothing due any more (voided): nothing');

-- Existing kinds still work ---------------------------------------------------------------------------------------------------------
insert into public.subscriptions (owner_id, service_id, name, amount, period, anchor_on, next_charge_on, account_id, category_id)
values (pg_temp.uid(12), 'netflix', 'Netflix', 200, 'monthly', (now() at time zone 'America/Argentina/Buenos_Aires')::date + 1, (now() at time zone 'America/Argentina/Buenos_Aires')::date + 1,
        pg_temp.uid(2012), pg_temp.uid(1012));
select is(private.run_recurring_reminders(), 1, 'run_recurring_reminders still sends the day-before subscription reminder (and nothing else new)');
select is(pg_temp.last_title(12), '¡Mañana se cobra Netflix!', 'with the existing text');
select is((select count(*)::int from private.recurring_push_log where kind = 'sub_reminder' and user_id = pg_temp.uid(12)), 1, 'and logs sub_reminder');
select is(private.run_recurring_reminders(), 0, 'a second full run sends nothing');
select throws_ok($$insert into private.recurring_push_log (kind, ref_id, due_on, user_id) values ('nope', gen_random_uuid(), current_date, '00000001-0000-0000-0000-000000000000')$$,
  '23514', null, 'the kind CHECK still rejects unknown kinds');

select is((select count(*)::int from private.recurring_push_log where kind = 'budget_80' and ref_id = pg_temp.uid(3001)), 1, 'dedup ref_id is still the budget id');
select is(pg_get_function_result('private.run_recurring_reminders()'::regprocedure), 'integer', 'run_recurring_reminders keeps its 20261215 signature');
select is(position('run_budget_reminders' in pg_get_functiondef('private.run_recurring_reminders()'::regprocedure)), 0,
  'run_recurring_reminders does not call the new runners (they have their own cron jobs)');
select * from finish();
rollback;
