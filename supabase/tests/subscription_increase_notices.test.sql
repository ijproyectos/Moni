-- pgTAP: subscription price-increase notices (table + keep_/remind_ RPCs).
-- Run with `supabase test db` (after 20270106000000_subscription_increase_notices.sql).
begin;
create extension if not exists pgtap with schema extensions;

select plan(22);

create function pg_temp.uid(n int) returns uuid language sql as $$ select (lpad(n::text, 8, '0') || '-0000-0000-0000-000000000000')::uuid $$;

do $$
declare
  v_today date := (now() at time zone 'America/Argentina/Buenos_Aires')::date;
  n int;
begin
  for n in select x from unnest(array[1, 2]) x loop
    insert into auth.users (id, email) values (pg_temp.uid(n), 'sin' || n || '@example.com');
    insert into public.categories (id, owner_id, kind, name, icon, color)
    values (pg_temp.uid(n + 1000), pg_temp.uid(n), 'expense', 'Suscripciones', 'Utensils', '#064735');
    insert into public.accounts (id, owner_id, name, kind) values (pg_temp.uid(n + 2000), pg_temp.uid(n), 'Efectivo ' || n, 'cash');
    insert into public.subscriptions (id, owner_id, service_id, name, amount, period, anchor_on, next_charge_on, account_id, category_id)
    values (pg_temp.uid(n + 3000), pg_temp.uid(n), 'netflix', 'Netflix', 200, 'monthly', v_today + 10, v_today + 10,
            pg_temp.uid(n + 2000), pg_temp.uid(n + 1000));
    insert into public.subscription_charges (id, owner_id, subscription_id, due_on, amount, status) values
      (pg_temp.uid(n + 4000), pg_temp.uid(n), pg_temp.uid(n + 3000), v_today - 60, 100, 'posted'),
      (pg_temp.uid(n + 5000), pg_temp.uid(n), pg_temp.uid(n + 3000), v_today - 30, 200, 'posted');
  end loop;
  -- A failed charge (not confirmed) for user 1.
  insert into public.subscription_charges (id, owner_id, subscription_id, due_on, amount, status, failure_reason)
  values (pg_temp.uid(6001), pg_temp.uid(1), pg_temp.uid(3001), v_today - 5, 300, 'failed', 'x');
end $$;

select has_table('public', 'subscription_increase_notices', 'table exists');
select is(has_table_privilege('authenticated', 'public.subscription_increase_notices', 'INSERT'), false, 'clients cannot write the table directly');
select is(has_table_privilege('anon', 'public.subscription_increase_notices', 'SELECT'), false, 'anon cannot read it');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub": "00000001-0000-0000-0000-000000000000", "role": "authenticated"}', true);

select is(public.keep_subscription_increase(pg_temp.uid(3001), pg_temp.uid(4001), pg_temp.uid(5001)), 'kept', 'keep returns kept');
select is(
  (select event_key from public.subscription_increase_notices),
  'subinc:00003001-0000-0000-0000-000000000000:00004001-0000-0000-0000-000000000000:00005001-0000-0000-0000-000000000000',
  'event key is built from subscription and both charges'
);
select is(public.keep_subscription_increase(pg_temp.uid(3001), pg_temp.uid(4001), pg_temp.uid(5001)), 'kept', 'keep is idempotent');
select is((select count(*)::int from public.subscription_increase_notices), 1, 'still one row per event (unique owner + event)');

select is(public.remind_subscription_increase(pg_temp.uid(3001), pg_temp.uid(4001), pg_temp.uid(5001),
  (now() at time zone 'America/Argentina/Buenos_Aires')::date + 9), 'reminder_set', 'reminder with a day before the renewal');
select is((select status from public.subscription_increase_notices), 'reminder_set', 'upsert moves the same row to reminder_set');
select is(public.remind_subscription_increase(pg_temp.uid(3001), pg_temp.uid(4001), pg_temp.uid(5001),
  (now() at time zone 'America/Argentina/Buenos_Aires')::date + 5), 'reminder_set', 'asking again moves the day');
select is((select count(*)::int from public.subscription_increase_notices), 1, 'still one row');
select is((select remind_on from public.subscription_increase_notices), (now() at time zone 'America/Argentina/Buenos_Aires')::date + 5, 'new day stored');

select throws_ok($$select public.remind_subscription_increase('00003001-0000-0000-0000-000000000000', '00004001-0000-0000-0000-000000000000',
  '00005001-0000-0000-0000-000000000000', (now() at time zone 'America/Argentina/Buenos_Aires')::date + 11)$$, '22023', null, 'a reminder after the renewal is refused');
select throws_ok($$select public.remind_subscription_increase('00003001-0000-0000-0000-000000000000', '00004001-0000-0000-0000-000000000000',
  '00005001-0000-0000-0000-000000000000', (now() at time zone 'America/Argentina/Buenos_Aires')::date - 1)$$, '22023', null, 'a reminder in the past is refused');
select throws_ok($$select public.remind_subscription_increase('00003001-0000-0000-0000-000000000000', '00004001-0000-0000-0000-000000000000',
  '00005001-0000-0000-0000-000000000000', null)$$, '22023', null, 'a reminder without a date is refused');
select throws_ok($$select public.keep_subscription_increase('00003001-0000-0000-0000-000000000000', '00004001-0000-0000-0000-000000000000',
  '00006001-0000-0000-0000-000000000000')$$, '22023', null, 'a failed charge does not back a notice');
select throws_ok($$select public.keep_subscription_increase('00003001-0000-0000-0000-000000000000', '00005001-0000-0000-0000-000000000000',
  '00004001-0000-0000-0000-000000000000')$$, '22023', null, 'the charges must be ordered by date');

-- Owner isolation: user 2 cannot touch user 1's subscription nor read its notices.
select set_config('request.jwt.claims', '{"sub": "00000002-0000-0000-0000-000000000000", "role": "authenticated"}', true);
select is((select count(*)::int from public.subscription_increase_notices), 0, 'user 2 sees no notice of user 1');
select throws_ok($$select public.keep_subscription_increase('00003001-0000-0000-0000-000000000000', '00004001-0000-0000-0000-000000000000',
  '00005001-0000-0000-0000-000000000000')$$, 'P0002', null, 'user 2 cannot write on user 1 subscription');
select is(public.keep_subscription_increase(pg_temp.uid(3002), pg_temp.uid(4002), pg_temp.uid(5002)), 'kept', 'user 2 can keep their own');
select is((select count(*)::int from public.subscription_increase_notices), 1, 'user 2 sees only their own row');

select set_config('request.jwt.claims', '{"role": "anon"}', true);
set local role anon;
select throws_ok($$select public.keep_subscription_increase('00003001-0000-0000-0000-000000000000', '00004001-0000-0000-0000-000000000000',
  '00005001-0000-0000-0000-000000000000')$$, '42501', null, 'anon cannot call the RPC');

reset role;
select * from finish();
rollback;
