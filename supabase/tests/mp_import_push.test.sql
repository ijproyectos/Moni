-- pgTAP: one summary push per Mercado Pago import call (20261229000000_mp_import_push_v2.sql).
-- Run with `supabase test db`. pg_net is not available locally: net.http_post is stubbed (inside this rolled-back transaction) to record
-- what would be sent to push-send. Quiet hours are tested on the real helper with explicit timestamps, then private.in_push_hours is
-- stubbed (also rolled back) so the import-path assertions do not depend on the wall clock.
begin;
create extension if not exists pgtap with schema extensions;

select plan(118);

create schema if not exists net;
create table public.t_sent (id bigserial primary key, body jsonb not null);
create table public.t_fail (on_ boolean not null);
insert into public.t_fail values (false);
create or replace function net.http_post(url text, headers jsonb, body jsonb, timeout_milliseconds int)
returns bigint language plpgsql as $$
begin
  if (select on_ from public.t_fail) then
    raise exception 'push_down';
  end if;
  insert into public.t_sent (body) values (body);
  return 1;
end;
$$;
select private.set_app_secret('supabase_url', 'https://example.supabase.co');
select private.set_app_secret('push_cron_secret', 'test-secret-0123456789abcdef');
delete from public.admin_settings where key = 'mp_expense_push_enabled';

create function pg_temp.uid(n int) returns uuid language sql as $$ select (lpad(n::text, 8, '0') || '-0000-0000-0000-000000000000')::uuid $$;
create function pg_temp.sent(n int) returns int language sql as $$ select count(*)::int from public.t_sent where body ->> 'user_id' = pg_temp.uid(n)::text $$;
create function pg_temp.last(n int, f text) returns text language sql as $$
  select body ->> f from public.t_sent where body ->> 'user_id' = pg_temp.uid(n)::text order by id desc limit 1 $$;
-- One MP payment as mp-sync sends it; `ago` = how long ago it was approved.
create function pg_temp.pay(p_id text, p_amount numeric, p_ago interval, p_merchant text default 'Carrefour',
                            p_status text default 'approved', p_op text default 'regular_payment')
returns jsonb language sql as $$
  select jsonb_build_object('payment_id', p_id, 'status', p_status, 'operation_type', p_op, 'amount', p_amount,
                            'date_approved', to_jsonb(now() - p_ago) #>> '{}', 'merchant', p_merchant)
$$;
create function pg_temp.imp(n int, p jsonb) returns jsonb language sql as $$ select public.import_mp_payments(pg_temp.uid(n), p) $$;
create function pg_temp.txs(n int) returns int language sql as $$
  select count(*)::int from public.transactions where owner_id = pg_temp.uid(n) and status = 'posted' $$;
create function pg_temp.at_ar(h text) returns timestamptz language sql as $$
  select ((now() at time zone 'America/Argentina/Buenos_Aires')::date + h::time) at time zone 'America/Argentina/Buenos_Aires' $$;
create function pg_temp.old_state(n int) returns void language sql as $$
  update private.mp_import_push_state set last_sent_at = now() - interval '11 minutes' where user_id = pg_temp.uid(n) $$;

-- Users: 1 single/replay/throttle, 2 batch of 3, 3 >20 rows, 4 fresh connection, 5 old payment, 6 not Plus (direct), 7 no device,
-- 8 suspended, 9 pref off, 10 kill switch, 11 hide single, 12 hide batch, 13 refund/void/needs_review/subscription,
-- 14 failing push, 15 poison (no category), 16 quiet hours via import, 17 direct decision clock, 18 never synced connection,
-- 19 stale pending, 20 calls spanning pages, 21 exactly 20 rows, 22 >30 count-only, 23 date_created fallback, 24/25 36 h edge,
-- 26 relinked (consented < 1 h), 27 money_transfer.
do $$
declare
  n int;
begin
  for n in select generate_series(1, 27) loop
    insert into auth.users (id, email) values (pg_temp.uid(n), 'u' || n || '@example.com');
    if n <> 15 then
      insert into public.categories (id, owner_id, kind, name, icon, color)
      values (pg_temp.uid(n + 1000), pg_temp.uid(n), 'expense', 'Comida', 'Utensils', '#064735');
    end if;
    insert into public.accounts (id, owner_id, name, kind) values (pg_temp.uid(n + 2000), pg_temp.uid(n), 'Mercado Pago', 'wallet');
    insert into public.mp_connections (user_id, mp_user_id, account_id, created_at, consented_at, last_sync_at)
    values (pg_temp.uid(n), 'mp-' || n, pg_temp.uid(n + 2000),
            case when n = 4 then now() - interval '10 minutes' else now() - interval '2 days' end,
            case when n = 26 then now() - interval '10 minutes' else now() - interval '2 days' end,
            case when n = 18 then null else now() - interval '1 day' end);
    if n <> 6 then
      insert into public.plus_entitlements (user_id, source, granted_at, expires_at)
      values (pg_temp.uid(n), 'promo', now() - interval '1 day', now() + interval '30 days');
    end if;
    if n <> 7 then
      insert into public.push_subscriptions (user_id, endpoint, p256dh, auth)
      values (pg_temp.uid(n), 'https://push.example.com/' || n, 'p', 'a');
    end if;
  end loop;
  insert into public.account_suspensions (user_id, reason, suspended_by) values (pg_temp.uid(8), 'test', 'admin@example.com');
  insert into public.notice_prefs_extra (user_id, mp_import_push) values (pg_temp.uid(9), false);
  insert into public.notification_prefs (user_id, hide_details) values (pg_temp.uid(11), true), (pg_temp.uid(12), true);
end $$;

-- Privileges --------------------------------------------------------------------------------------------------------------------
select is(has_function_privilege('anon', 'public.import_mp_payments(uuid, jsonb)', 'EXECUTE'), false, 'anon cannot import');
select is(has_function_privilege('authenticated', 'public.import_mp_payments(uuid, jsonb)', 'EXECUTE'), false, 'authenticated cannot import');
select is(has_function_privilege('service_role', 'public.import_mp_payments(uuid, jsonb)', 'EXECUTE'), true, 'service_role can import');
select is(has_function_privilege('anon', 'private.mp_import_push(uuid, jsonb, timestamptz)', 'EXECUTE'), false, 'anon cannot run the push helper');
select is(has_function_privilege('authenticated', 'private.mp_import_push(uuid, jsonb, timestamptz)', 'EXECUTE'), false, 'authenticated cannot run the push helper');
select is(has_function_privilege('anon', 'private.in_push_hours(timestamptz)', 'EXECUTE'), false, 'anon cannot run in_push_hours');
select is(has_function_privilege('authenticated', 'private.in_push_hours(timestamptz)', 'EXECUTE'), false, 'authenticated cannot run in_push_hours');
select is(has_table_privilege('authenticated', 'private.mp_import_push_log', 'SELECT'), false, 'authenticated cannot read the push log');
select is(has_table_privilege('authenticated', 'private.mp_import_push_state', 'SELECT'), false, 'authenticated cannot read the push state');
select ok((select relrowsecurity from pg_class where oid = 'private.mp_import_push_log'::regclass)
          and (select relrowsecurity from pg_class where oid = 'private.mp_import_push_state'::regclass), 'RLS is on for both tables');

-- Quiet hours: real helper, explicit clock ----------------------------------------------------------------------------------------
select is(private.in_push_hours('2026-06-15 07:59:59-03'), false, '07:59 Argentina: quiet');
select is(private.in_push_hours('2026-06-15 08:00:00-03'), true, '08:00 Argentina: allowed');
select is(private.in_push_hours('2026-06-15 22:59:59-03'), true, '22:59 Argentina: allowed');
select is(private.in_push_hours('2026-06-15 23:00:00-03'), false, '23:00 Argentina: quiet');
select is(private.in_push_hours('2026-06-15 11:00:00Z'), true, '11:00 UTC = 08:00 Argentina: allowed (time zone applied)');

-- Decision function with an explicit clock (user 17) -------------------------------------------------------------------------------
select is(private.mp_import_push(pg_temp.uid(17),
  jsonb_build_array(jsonb_build_object('payment_id', 'd1', 'transaction_id', gen_random_uuid(), 'amount', 100, 'merchant', 'X',
                                       'paid_at', pg_temp.at_ar('02:00'))), pg_temp.at_ar('03:00')),
  'quiet_hours', '03:00 Argentina: no push');
select is((select count(*)::int from private.mp_import_push_log where payment_id = 'd1' and sent_at is null), 1, 'a quiet-hours skip is kept pending');
select is(private.mp_import_push(pg_temp.uid(17),
  jsonb_build_array(jsonb_build_object('payment_id', 'd1', 'transaction_id', gen_random_uuid(), 'amount', 100, 'merchant', 'X',
                                       'paid_at', pg_temp.at_ar('02:00'))), pg_temp.at_ar('10:00')),
  'sent', '10:00 Argentina: sent');
select is((select count(*)::int from private.mp_import_push_log where payment_id = 'd1' and sent_at is not null), 1, 'the pending row is marked sent');
select is(private.mp_import_push(pg_temp.uid(17),
  jsonb_build_array(jsonb_build_object('payment_id', 'd2', 'transaction_id', gen_random_uuid(), 'amount', 100, 'merchant', 'X',
                                       'paid_at', pg_temp.at_ar('02:00'))), pg_temp.at_ar('10:05')),
  'throttled', '5 minutes later: throttled');
select is(private.mp_import_push(pg_temp.uid(17),
  jsonb_build_array(jsonb_build_object('payment_id', 'd1', 'transaction_id', gen_random_uuid(), 'amount', 100, 'merchant', 'X',
                                       'paid_at', pg_temp.at_ar('02:00'))), pg_temp.at_ar('10:20')),
  'sent', '20 minutes later: the throttled d2 is flushed (d1 is not resent)');
select is(pg_temp.sent(17), 2, 'two pushes so far for user 17');
select is(private.mp_import_push(pg_temp.uid(17),
  jsonb_build_array(jsonb_build_object('payment_id', 'd1', 'transaction_id', gen_random_uuid(), 'amount', 100, 'merchant', 'X',
                                       'paid_at', pg_temp.at_ar('02:00'))), pg_temp.at_ar('10:40')),
  'dedup', 'an already pushed payment is never pushed again');

-- Stale pending (user 19): a pending row older than 36 h is never announced
select is(private.mp_import_push(pg_temp.uid(19),
  jsonb_build_array(jsonb_build_object('payment_id', 's1', 'transaction_id', gen_random_uuid(), 'amount', 999, 'merchant', 'Viejo',
                                       'paid_at', pg_temp.at_ar('02:00'))), pg_temp.at_ar('03:00')),
  'quiet_hours', 'stale setup: s1 pending');
select is(private.mp_import_push(pg_temp.uid(19),
  jsonb_build_array(jsonb_build_object('payment_id', 's2', 'transaction_id', gen_random_uuid(), 'amount', 50, 'merchant', 'Nuevo',
                                       'paid_at', pg_temp.at_ar('03:00') + interval '39 hours')), pg_temp.at_ar('03:00') + interval '40 hours'),
  'sent', '40 hours later a new payment is sent');
select is(pg_temp.last(19, 'body'), 'Nuevo · $50', 'only the new payment is announced (stale pending dropped)');
select is((select count(*)::int from private.mp_import_push_log where payment_id = 's1' and sent_at is null), 1, 's1 is never announced');
select is(private.mp_import_push(pg_temp.uid(6),
  jsonb_build_array(jsonb_build_object('payment_id', 'd6', 'transaction_id', gen_random_uuid(), 'amount', 100, 'merchant', 'X',
                                       'paid_at', now())), pg_temp.at_ar('12:00')),
  'gated', 'not Plus: no push');

-- From here the import path runs with in_push_hours stubbed to "allowed".
create or replace function private.in_push_hours(ts timestamptz default now()) returns boolean language sql as $$ select true $$;
delete from public.t_sent;

-- Single fresh import ---------------------------------------------------------------------------------------------------------------
select is(pg_temp.imp(1, jsonb_build_array(pg_temp.pay('p1a', 4500, '1 hour'))),
  '{"posted": 1, "voided": 0, "skipped": 0, "needs_review": 0, "failed": 0}'::jsonb, 'single import posts');
select is(pg_temp.sent(1), 1, 'exactly one push');
select is(pg_temp.last(1, 'title'), 'Nuevo gasto de Mercado Pago', 'single title');
select is(pg_temp.last(1, 'body'), 'Carrefour · $4.500', 'single body: merchant · amount');
select is(pg_temp.last(1, 'url'), '/actividad?mov=' || (select transaction_id::text from public.mp_imported_payments where payment_id = 'p1a'),
  'deep link to the movement');
select is(pg_temp.last(1, 'kind'), 'reminder', 'kind accepted by push-send');
select is((select count(*)::int from private.mp_import_push_log where payment_id = 'p1a'), 1, 'the payment is logged');

-- Replay: idempotent import, nothing sent
select is((pg_temp.imp(1, jsonb_build_array(pg_temp.pay('p1a', 4500, '1 hour'))) ->> 'skipped')::int, 1, 'replay is skipped');
select is(pg_temp.sent(1), 1, 'replay sends nothing');

-- Throttle: a new payment within 10 minutes posts, does not push, and stays pending
select is((pg_temp.imp(1, jsonb_build_array(pg_temp.pay('p1b', 100, '5 minutes'))) ->> 'posted')::int, 1, 'second payment posts');
select is(pg_temp.sent(1), 1, 'within 10 minutes: no push');
select is((select count(*)::int from private.mp_import_push_log where payment_id = 'p1b' and sent_at is null), 1, 'a throttled payment is pending');
select pg_temp.old_state(1);
select is((pg_temp.imp(1, jsonb_build_array(pg_temp.pay('p1c', 250.5, '1 minute', 'Kiosco'))) ->> 'posted')::int, 1, 'third payment posts');
select is(pg_temp.sent(1), 2, 'after 10 minutes: pushes again');
select is(pg_temp.last(1, 'body'), 'Registré 2 gastos de Mercado Pago por $350,50', 'the pending payment is included in the summary');
select is((select count(*)::int from private.mp_import_push_log where user_id = pg_temp.uid(1) and sent_at is null), 0, 'nothing left pending');
select pg_temp.old_state(1);
select is(private.mp_import_push(pg_temp.uid(1),
  jsonb_build_array(jsonb_build_object('payment_id', 'p1a', 'transaction_id', gen_random_uuid(), 'amount', 4500, 'merchant', 'Carrefour',
                                       'paid_at', now())), now()),
  'dedup', 'log dedup: an already pushed payment id is never pushed again');

-- Batch of 3 -----------------------------------------------------------------------------------------------------------------------
select is((pg_temp.imp(2, jsonb_build_array(pg_temp.pay('p2a', 1000, '1 hour'), pg_temp.pay('p2b', 2500.5, '2 hours', 'Coto'),
                                            pg_temp.pay('p2c', 300, '3 hours', 'Uber'))) ->> 'posted')::int, 3, 'batch posts 3');
select is(pg_temp.sent(2), 1, 'one summary push');
select is(pg_temp.last(2, 'title'), 'Nuevos gastos de Mercado Pago', 'summary title');
select is(pg_temp.last(2, 'body'), 'Registré 3 gastos de Mercado Pago por $3.800,50', 'summary body with the total');
select is(pg_temp.last(2, 'url'), '/actividad', 'summary link');

-- Backfill guards -----------------------------------------------------------------------------------------------------------------
select is((pg_temp.imp(3, (select jsonb_agg(pg_temp.pay('p3-' || i, 10, '1 hour')) from generate_series(1, 21) i)) ->> 'posted')::int, 21,
  '21 rows post');
select is(pg_temp.sent(3), 0, 'more than 20 fresh rows: no push (backfill)');
select is((pg_temp.imp(4, jsonb_build_array(pg_temp.pay('p4a', 10, '1 hour'))) ->> 'posted')::int, 1, 'fresh connection posts');
select is(pg_temp.sent(4), 0, 'connection created < 1 hour ago: no push');
select is((pg_temp.imp(18, jsonb_build_array(pg_temp.pay('p18a', 10, '1 hour'))) ->> 'posted')::int, 1, 'never-synced connection posts');
select is(pg_temp.sent(18), 0, 'first sync ever: no push');
select is((pg_temp.imp(26, jsonb_build_array(pg_temp.pay('p26a', 10, '1 hour'))) ->> 'posted')::int, 1, 'relinked connection posts');
select is(pg_temp.sent(26), 0, 'consented < 1 hour ago (relink): no push');
select is((select count(*)::int from private.mp_import_push_log where user_id in (pg_temp.uid(3), pg_temp.uid(4), pg_temp.uid(18), pg_temp.uid(26))), 0,
  'backfill rows are not kept pending');
select is((pg_temp.imp(21, (select jsonb_agg(pg_temp.pay('p21-' || i, 10, '1 hour')) from generate_series(1, 20) i)) ->> 'posted')::int, 20,
  '20 rows post');
select is(pg_temp.last(21, 'body'), 'Registré 20 gastos de Mercado Pago por $200', 'exactly 20 fresh rows: summary push');

-- Calls spanning MP search pages (user 20) ------------------------------------------------------------------------------------------
select pg_temp.imp(20, jsonb_build_array(pg_temp.pay('p20a', 100, '1 hour'), pg_temp.pay('p20b', 200, '1 hour')));
select is(pg_temp.sent(20), 1, 'page 1 sends');
select pg_temp.imp(20, jsonb_build_array(pg_temp.pay('p20c', 300, '1 hour'), pg_temp.pay('p20d', 400, '1 hour')));
select is(pg_temp.sent(20), 1, 'page 2 within 10 minutes: no push');
select is((select count(*)::int from private.mp_import_push_log where user_id = pg_temp.uid(20) and sent_at is null), 2, 'page 2 rows are pending');
select pg_temp.old_state(20);
select pg_temp.imp(20, jsonb_build_array(pg_temp.pay('p20e', 500, '1 hour')));
select is(pg_temp.sent(20), 2, 'a later call sends exactly one more push');
select is(pg_temp.last(20, 'body'), 'Registré 3 gastos de Mercado Pago por $1.200', 'covering the pending and the new rows');
select is((select count(*)::int from private.mp_import_push_log where user_id = pg_temp.uid(20) and sent_at is null), 0, 'all marked sent');

-- More than 30 (pending + new): count-only summary (user 22)
select pg_temp.imp(22, (select jsonb_agg(pg_temp.pay('p22a-' || i, 10, '1 hour')) from generate_series(1, 20) i));
select pg_temp.imp(22, (select jsonb_agg(pg_temp.pay('p22b-' || i, 10, '1 hour')) from generate_series(1, 20) i));
select pg_temp.old_state(22);
select pg_temp.imp(22, (select jsonb_agg(pg_temp.pay('p22c-' || i, 10, '1 hour')) from generate_series(1, 15) i));
select is(pg_temp.sent(22), 2, 'two pushes for three pages');
select is(pg_temp.last(22, 'body'), 'Registré 35 gastos de Mercado Pago. Abrí Moni para verlos.', 'more than 30: count only');

-- date_created fallback and the 36 h edge -----------------------------------------------------------------------------------------
select is((pg_temp.imp(23, jsonb_build_array(jsonb_build_object('payment_id', 'p23a', 'status', 'approved', 'operation_type', 'regular_payment',
  'amount', 250.5, 'date_approved', '', 'date_created', to_jsonb(now() - interval '2 hours') #>> '{}', 'merchant', null))) ->> 'posted')::int, 1,
  'empty date_approved: posts with date_created');
select is(pg_temp.last(23, 'body'), 'Mercado Pago · $250,50', 'date_created fallback pushes; no merchant: "Mercado Pago", cents formatted');
select is(private.mp_import_push(pg_temp.uid(24),
  jsonb_build_array(jsonb_build_object('payment_id', 'e24', 'transaction_id', gen_random_uuid(), 'amount', 1, 'merchant', 'X',
                                       'paid_at', now() - interval '36 hours')), now()),
  'sent', 'exactly 36 hours old: still fresh');
select is(private.mp_import_push(pg_temp.uid(25),
  jsonb_build_array(jsonb_build_object('payment_id', 'e25', 'transaction_id', gen_random_uuid(), 'amount', 1, 'merchant', 'X',
                                       'paid_at', now() - interval '36 hours 1 second')), now()),
  'none', 'one second older than 36 hours: no push');

-- money_transfer posts and is announced WITHOUT the counterparty (user 27); a balance-fund load is never announced
select is((pg_temp.imp(27, jsonb_build_array(pg_temp.pay('p27a', 5000, '1 hour', 'Juan Perez', 'approved', 'money_transfer'))) ->> 'posted')::int, 1,
  'money_transfer posts');
select is(pg_temp.sent(27), 1, 'money_transfer: one push');
select is(pg_temp.last(27, 'title'), 'Transferencia de Mercado Pago', 'transfer title');
select is(pg_temp.last(27, 'body'), 'Registré una transferencia por $5.000', 'transfer body has the amount and no counterparty');
select is((select count(*)::int from private.mp_import_push_log where payment_id = 'p27a' and kind = 'transfer' and merchant is null), 1,
  'logged as a transfer with no merchant stored');
select is((pg_temp.imp(27, jsonb_build_array(pg_temp.pay('p27b', 9000, '1 hour', 'Transferencia enviada', 'approved', 'money_transfer'))) ->> 'posted')::int, 1,
  'balance-fund load posts');
select is((select count(*)::int from private.mp_import_push_log where payment_id = 'p27b'), 0, 'and it is never logged nor announced');

-- Old payment ---------------------------------------------------------------------------------------------------------------------
select is((pg_temp.imp(5, jsonb_build_array(pg_temp.pay('p5a', 10, '37 hours'))) ->> 'posted')::int, 1, 'old payment still posts');
select is(pg_temp.txs(5), 1, 'and its transaction exists');
select is(pg_temp.sent(5), 0, 'older than 36 hours: no push');
select is((pg_temp.imp(5, jsonb_build_array(pg_temp.pay('p5b', 10, '37 hours'), pg_temp.pay('p5c', 20, '2 hours', 'Coto'))) ->> 'posted')::int, 2,
  'mixed batch posts both');
select is(pg_temp.last(5, 'body'), 'Coto · $20', 'only the fresh row counts (single text)');

-- Gates ----------------------------------------------------------------------------------------------------------------------------
select pg_temp.imp(7, jsonb_build_array(pg_temp.pay('p7a', 10, '1 hour')));
select is(pg_temp.sent(7), 0, 'no push device: nothing');
select pg_temp.imp(8, jsonb_build_array(pg_temp.pay('p8a', 10, '1 hour')));
select is(pg_temp.sent(8), 0, 'suspended: nothing');
select pg_temp.imp(9, jsonb_build_array(pg_temp.pay('p9a', 10, '1 hour')));
select is(pg_temp.sent(9), 0, 'mp_import_push pref off: nothing');
insert into public.admin_settings (key, enabled) values ('mp_expense_push_enabled', false)
  on conflict (key) do update set enabled = false;
select pg_temp.imp(10, jsonb_build_array(pg_temp.pay('p10a', 10, '1 hour')));
select is(pg_temp.sent(10), 0, 'kill switch off: nothing');
select is((select count(*)::int from private.mp_import_push_log where payment_id = 'p10a'), 0, 'and nothing is logged');
delete from public.admin_settings where key = 'mp_expense_push_enabled';
select is(pg_temp.txs(7) + pg_temp.txs(8) + pg_temp.txs(9) + pg_temp.txs(10), 4, 'all gated imports still post');

-- hide_details ---------------------------------------------------------------------------------------------------------------------
select pg_temp.imp(11, jsonb_build_array(pg_temp.pay('p11a', 4500, '1 hour')));
select is(pg_temp.last(11, 'title') || ' / ' || pg_temp.last(11, 'body'), 'Mercado Pago / Registré un gasto. Abrí Moni para verlo.', 'hide_details single');
select pg_temp.imp(12, jsonb_build_array(pg_temp.pay('p12a', 10, '1 hour'), pg_temp.pay('p12b', 20, '1 hour')));
select is(pg_temp.last(12, 'title') || ' / ' || pg_temp.last(12, 'body'), 'Mercado Pago / Registré 2 gastos. Abrí Moni para verlos.', 'hide_details batch');
select ok(pg_temp.last(11, 'body') || pg_temp.last(12, 'body') !~ '[\$]|Carrefour', 'hide_details text has no amount or merchant');

-- Refund / void / needs_review / skipped_subscription ---------------------------------------------------------------------------------
select pg_temp.imp(13, jsonb_build_array(pg_temp.pay('p13a', 100, '1 hour'), pg_temp.pay('p13b', 200, '1 hour')));
select is(pg_temp.sent(13), 1, 'setup: one push for the two new expenses');
update public.transactions set amount = 201 where id = (select transaction_id from public.mp_imported_payments where payment_id = 'p13b');
select pg_temp.old_state(13);
select is(pg_temp.imp(13, jsonb_build_array(pg_temp.pay('p13a', 100, '1 hour', 'Carrefour', 'refunded'),
                                            pg_temp.pay('p13b', 200, '1 hour', 'Carrefour', 'refunded'))),
  '{"posted": 0, "voided": 1, "skipped": 0, "needs_review": 1, "failed": 0}'::jsonb, 'refund voids one, the edited one needs review');
select is(pg_temp.sent(13), 1, 'void and needs_review send nothing');
insert into public.subscriptions (owner_id, service_id, name, amount, period, anchor_on, next_charge_on, account_id, category_id)
values (pg_temp.uid(13), 'netflix', 'Netflix', 999, 'monthly', (now() at time zone 'America/Argentina/Buenos_Aires')::date,
        (now() at time zone 'America/Argentina/Buenos_Aires')::date, pg_temp.uid(2013), pg_temp.uid(1013));
select is((pg_temp.imp(13, jsonb_build_array(pg_temp.pay('p13c', 999, '1 hour', 'Netflix', 'approved', 'recurring_payment'))) ->> 'skipped')::int, 1,
  'subscription charge is skipped');
select is((select outcome from public.mp_imported_payments where payment_id = 'p13c'), 'skipped_subscription', 'as skipped_subscription');
select is(pg_temp.sent(13), 1, 'skipped_subscription sends nothing');
select pg_temp.imp(13, jsonb_build_array(pg_temp.pay('p13d', 50, '1 hour', 'X', 'pending')));
select is(pg_temp.sent(13), 1, 'a non-approved payment sends nothing');

-- Poison quarantine still works and never pushes ------------------------------------------------------------------------------------
select pg_temp.imp(15, jsonb_build_array(pg_temp.pay('p15a', 10, '1 hour')));
select pg_temp.imp(15, jsonb_build_array(pg_temp.pay('p15a', 10, '1 hour')));
select is(pg_temp.imp(15, jsonb_build_array(pg_temp.pay('p15a', 10, '1 hour'))),
  '{"posted": 0, "voided": 0, "skipped": 0, "needs_review": 1, "failed": 0}'::jsonb, 'third failure is quarantined');
select is(pg_temp.sent(15), 0, 'quarantine sends nothing');

-- Quiet hours through the import path -------------------------------------------------------------------------------------------------
create or replace function private.in_push_hours(ts timestamptz default now()) returns boolean language sql as $$ select false $$;
select is((pg_temp.imp(16, jsonb_build_array(pg_temp.pay('p16a', 10, '1 hour'))) ->> 'posted')::int, 1, 'quiet hours: posts');
select is(pg_temp.sent(16), 0, 'quiet hours: no push');
select is((select count(*)::int from private.mp_import_push_log where payment_id = 'p16a' and sent_at is null), 1, 'quiet hours: kept pending');
create or replace function private.in_push_hours(ts timestamptz default now()) returns boolean language sql as $$ select true $$;
select is(pg_temp.imp(16, '[]'::jsonb), '{"posted": 0, "voided": 0, "skipped": 0, "needs_review": 0, "failed": 0}'::jsonb,
  'a later call with no new payments');
select is(pg_temp.sent(16), 1, 'flushes the pending payment after quiet hours');
select is(pg_temp.last(16, 'body'), 'Carrefour · $10', 'with the stored merchant and amount');

-- A failing push never breaks the import ------------------------------------------------------------------------------------------
update public.t_fail set on_ = true;
select is(pg_temp.imp(14, jsonb_build_array(pg_temp.pay('p14a', 10, '1 hour'))),
  '{"posted": 1, "voided": 0, "skipped": 0, "needs_review": 0, "failed": 0}'::jsonb, 'push error: import result unchanged');
select is(pg_temp.txs(14), 1, 'push error: the transaction is created');
select is((select count(*)::int from private.mp_import_push_log where payment_id = 'p14a')
        + (select count(*)::int from private.mp_import_push_state where user_id = pg_temp.uid(14)), 0,
  'push error: its log/state writes are rolled back');
update public.t_fail set on_ = false;

-- Prefs RPCs ------------------------------------------------------------------------------------------------------------------------
select is((select count(*)::int from pg_proc where proname = 'set_notice_prefs_extra' and pronamespace = 'public'::regnamespace), 1,
  'set_notice_prefs_extra has a single overload');
set local role authenticated;
select set_config('request.jwt.claim.sub', pg_temp.uid(1)::text, true);
select is((select mp_import_push from public.get_my_notice_prefs_extra()), true, 'default: mp_import_push on');
select public.set_notice_prefs_extra(true, true, true, false, false);
select is((select mp_import_push from public.get_my_notice_prefs_extra()), false, '5th argument turns it off');
select public.set_notice_prefs_extra(p_expense_added_push => true, p_center_payments_due => true,
                                     p_center_price_changes => true, p_center_budgets => true);
select is((select row(center_budgets, mp_import_push)::text from public.get_my_notice_prefs_extra()), '(t,f)',
  '4-argument call still works and leaves mp_import_push unchanged');
reset role;
select set_config('request.jwt.claim.sub', '', true);
select is(has_function_privilege('anon', 'public.set_notice_prefs_extra(boolean, boolean, boolean, boolean, boolean)', 'EXECUTE'), false,
  'anon cannot set prefs');
select is(has_function_privilege('authenticated', 'public.get_my_notice_prefs_extra()', 'EXECUTE'), true, 'authenticated can read prefs');

select * from finish();
rollback;
