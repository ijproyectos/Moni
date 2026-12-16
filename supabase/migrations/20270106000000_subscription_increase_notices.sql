-- Subscription price-increase notices: what the person decided about ONE confirmed increase.
--
-- An increase is "confirmed" when the last two posted charges of a subscription, compared in the SAME currency, went up. The app
-- detects it (same rule as chargeIncrease / detectSubscriptionIncreases); this table only remembers what the person did with it, per
-- user and per event, so it holds on every device and with push turned off.
--
--   1. public.subscription_increase_notices(owner_id, event_key, subscription_id, status, remind_on, created_at, updated_at)
--      unique (owner_id, event_key). status: 'open' | 'kept' | 'reminder_set'. No row means "open" (nothing decided yet).
--      event_key = 'subinc:<subscription>:<previous charge>:<last charge>': the same increase never re-opens, a new one (another
--      pair of charges) is a new event. Owner-only RLS (select); clients write ONLY through the two RPCs below.
--   2. public.keep_subscription_increase(p_subscription_id, p_before_charge_id, p_last_charge_id) returns text ('kept').
--      "Mantener": closes the suggestion. Idempotent. It never cancels, pauses or edits the subscription.
--   3. public.remind_subscription_increase(p_subscription_id, p_before_charge_id, p_last_charge_id, p_remind_on date) returns text
--      ('reminder_set'). Only for an ACTIVE subscription and a day between today (Argentina) and its real next_charge_on. Idempotent
--      upsert: asking again moves the day. The app shows it in Inicio and in the notice center from that day on, and
--      generate-insight-push (existing daily job, no new cron) sends ONE generic push for it when the day arrives.
--   4. Both RPCs use auth.uid(), check that the subscription and BOTH charges belong to the caller and that the charges are posted, and
--      build the event key on the server, so a client cannot write a key for something that is not its own.
--   5. public.insight_push_log accepts the new kind 'subscription_reminder' and gets a partial unique index (user_id, dedup_key) for it:
--      a reminder is logged at most once per user and event, even if two runs overlap.
--
-- Additive. Apply AFTER 20270105000000_usd_subscriptions.sql, with a backup first. NOT applied in production.
-- Rollback:
--   drop function public.keep_subscription_increase(uuid, uuid, uuid), public.remind_subscription_increase(uuid, uuid, uuid, date),
--     private.subscription_increase_key(uuid, uuid, uuid);
--   drop table public.subscription_increase_notices;
--   drop index public.insight_push_log_subscription_reminder_once;
--   delete from public.insight_push_log where insight_kind = 'subscription_reminder';
--   alter table public.insight_push_log drop constraint insight_push_log_insight_kind_check,
--     add constraint insight_push_log_insight_kind_check check (insight_kind in ('payday_risk', 'unusual_category',
--       'subscription_increase', 'ant_expenses', 'savings_opportunity', 'weekly_summary'));

begin;

create table public.subscription_increase_notices (
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  event_key text not null check (event_key ~ '^subinc:[0-9a-f-]{36}:[0-9a-f-]{36}:[0-9a-f-]{36}$'),
  subscription_id uuid not null references public.subscriptions (id) on delete cascade,
  status text not null default 'open' check (status in ('open', 'kept', 'reminder_set')),
  remind_on date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (owner_id, event_key),
  check ((status = 'reminder_set') = (remind_on is not null))
);

create index subscription_increase_notices_remind_idx
  on public.subscription_increase_notices (remind_on) where status = 'reminder_set';

alter table public.subscription_increase_notices enable row level security;
revoke all on table public.subscription_increase_notices from public, anon, authenticated;
grant select on table public.subscription_increase_notices to authenticated;
grant select on table public.subscription_increase_notices to service_role;
create policy "subscription_increase_notices_select_own" on public.subscription_increase_notices
  for select to authenticated using (owner_id = (select auth.uid()));

comment on table public.subscription_increase_notices is
  'What the person decided about one confirmed subscription price increase (kept / reminder). One row per user and event; written only through keep_/remind_subscription_increase.';

create or replace function private.subscription_increase_key(p_subscription uuid, p_before uuid, p_last uuid)
returns text
language sql
immutable
set search_path = ''
as $$
  select 'subinc:' || p_subscription::text || ':' || p_before::text || ':' || p_last::text
$$;
revoke execute on function private.subscription_increase_key(uuid, uuid, uuid) from public, anon, authenticated;

-- Shared validation: returns the event key when the subscription and both charges are the caller's and the pair is ordered.
create or replace function private.check_subscription_increase_event(
  p_user uuid, p_subscription uuid, p_before uuid, p_last uuid
)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_before date;
  v_last date;
begin
  if p_user is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  if p_subscription is null or p_before is null or p_last is null or p_before = p_last then
    raise exception 'invalid_event' using errcode = '22023';
  end if;
  if not exists (select 1 from public.subscriptions s where s.id = p_subscription and s.owner_id = p_user) then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  select c.due_on into v_before from public.subscription_charges c
  where c.id = p_before and c.subscription_id = p_subscription and c.owner_id = p_user and c.status = 'posted';
  select c.due_on into v_last from public.subscription_charges c
  where c.id = p_last and c.subscription_id = p_subscription and c.owner_id = p_user and c.status = 'posted';
  if v_before is null or v_last is null or v_before >= v_last then
    raise exception 'invalid_event' using errcode = '22023';
  end if;
  return private.subscription_increase_key(p_subscription, p_before, p_last);
end;
$$;
revoke execute on function private.check_subscription_increase_event(uuid, uuid, uuid, uuid) from public, anon, authenticated;

create or replace function public.keep_subscription_increase(
  p_subscription_id uuid, p_before_charge_id uuid, p_last_charge_id uuid
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_key text;
begin
  v_key := private.check_subscription_increase_event(v_user, p_subscription_id, p_before_charge_id, p_last_charge_id);
  insert into public.subscription_increase_notices (owner_id, event_key, subscription_id, status, remind_on)
  values (v_user, v_key, p_subscription_id, 'kept', null)
  on conflict (owner_id, event_key) do update
    set status = 'kept', remind_on = null, updated_at = now();
  return 'kept';
end;
$$;
revoke execute on function public.keep_subscription_increase(uuid, uuid, uuid) from public, anon;
grant execute on function public.keep_subscription_increase(uuid, uuid, uuid) to authenticated;

create or replace function public.remind_subscription_increase(
  p_subscription_id uuid, p_before_charge_id uuid, p_last_charge_id uuid, p_remind_on date
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_today date := (now() at time zone 'America/Argentina/Buenos_Aires')::date;
  v_key text;
  v_next date;
begin
  v_key := private.check_subscription_increase_event(v_user, p_subscription_id, p_before_charge_id, p_last_charge_id);
  select s.next_charge_on into v_next from public.subscriptions s
  where s.id = p_subscription_id and s.owner_id = v_user and s.status = 'active';
  -- A reminder needs a verified renewal date: the real next_charge_on of an active subscription, still to come.
  if v_next is null or v_next < v_today or p_remind_on is null or p_remind_on < v_today or p_remind_on > v_next then
    raise exception 'invalid_reminder_date' using errcode = '22023';
  end if;
  insert into public.subscription_increase_notices (owner_id, event_key, subscription_id, status, remind_on)
  values (v_user, v_key, p_subscription_id, 'reminder_set', p_remind_on)
  on conflict (owner_id, event_key) do update
    set status = 'reminder_set', remind_on = excluded.remind_on, updated_at = now();
  return 'reminder_set';
end;
$$;
revoke execute on function public.remind_subscription_increase(uuid, uuid, uuid, date) from public, anon;
grant execute on function public.remind_subscription_increase(uuid, uuid, uuid, date) to authenticated;

-- generate-insight-push: new kind, logged once per user and event.
alter table public.insight_push_log drop constraint insight_push_log_insight_kind_check;
alter table public.insight_push_log add constraint insight_push_log_insight_kind_check check (insight_kind in (
  'payday_risk', 'unusual_category', 'subscription_increase', 'ant_expenses', 'savings_opportunity',
  'weekly_summary', 'subscription_reminder'
));
create unique index insight_push_log_subscription_reminder_once
  on public.insight_push_log (user_id, dedup_key) where insight_kind = 'subscription_reminder';

commit;
