-- Reference prices for the subscription form: the amount the app prefills when a person picks a service and a plan
-- (e.g. Netflix / Premium). The owner maintains them from the admin panel, so a price change never needs a new app
-- version. The app falls back to the prices bundled in src/features/subscriptions/domain/referencePrices.ts when a
-- row is missing or the fetch fails.
--
--   * public.subscription_reference_prices: one row per (service_id, plan). plan is NULL for a service that has no
--     plans; the unique index treats NULL as a value (coalesce(plan, '')), so there is at most one "no plan" row.
--     currency is 'ARS' (prefilled as is) or 'USD' (the app multiplies by the "dolar tarjeta" rate). At least one of
--     monthly_amount / yearly_amount is set; both are positive. source_url is https only; checked_on is the date the
--     owner verified the price, shown in the admin panel so stale prices are visible.
--   * RLS on. Authenticated users may SELECT, and only the public columns (updated_by, the admin's email, is NOT
--     granted). anon reads nothing. Nobody can INSERT / UPDATE / DELETE directly: writes go through the admin RPCs,
--     which are SECURITY DEFINER and granted to service_role only (the admin-panel Edge Function, after its
--     ADMIN_EMAILS check), exactly like admin_generate_promo_code.
--   * public.admin_list_subscription_reference_prices(), public.admin_upsert_subscription_reference_price(...),
--     public.admin_delete_subscription_reference_price(service, plan).
--   * Seed: only the prices that were already bundled in referencePrices.ts (same values, sources and dates).
--     `on conflict do nothing`, so re-running never overwrites a price the owner has edited.
--
-- Idempotent and wrapped in one transaction. Does not alter any existing table.
-- Apply AFTER 20261219000100_plus_monthly_renewal.sql.
-- Rollback:
--   drop function public.admin_list_subscription_reference_prices(),
--     public.admin_upsert_subscription_reference_price(text, text, text, text, numeric, numeric, text, date),
--     public.admin_delete_subscription_reference_price(text, text);
--   drop table public.subscription_reference_prices;

begin;

create table if not exists public.subscription_reference_prices (
  id bigint generated always as identity primary key,
  service_id text not null check (service_id ~ '^[a-z0-9_-]{1,40}$'),
  plan text check (plan is null or char_length(plan) between 1 and 40),
  currency text not null check (currency in ('ARS', 'USD')),
  monthly_amount numeric(14, 2) check (monthly_amount is null or monthly_amount > 0),
  yearly_amount numeric(14, 2) check (yearly_amount is null or yearly_amount > 0),
  source_url text not null check (source_url ~ '^https://[^[:space:]]+$' and char_length(source_url) <= 500),
  checked_on date not null,
  updated_at timestamptz not null default now(),
  updated_by text check (updated_by is null or char_length(updated_by) between 3 and 320),
  constraint subscription_reference_prices_has_amount check (monthly_amount is not null or yearly_amount is not null)
);

create unique index if not exists subscription_reference_prices_service_plan_key
  on public.subscription_reference_prices (service_id, (coalesce(plan, '')));

alter table public.subscription_reference_prices enable row level security;

revoke all on table public.subscription_reference_prices from public, anon, authenticated;
grant select (id, service_id, plan, currency, monthly_amount, yearly_amount, source_url, checked_on, updated_at)
  on table public.subscription_reference_prices to authenticated;

drop policy if exists "subscription_reference_prices_select" on public.subscription_reference_prices;
create policy "subscription_reference_prices_select" on public.subscription_reference_prices
for select to authenticated using (true);

comment on table public.subscription_reference_prices is
  'Reference prices prefilled in the subscription form. Read by authenticated users (public columns only); written only by the admin_* RPCs (service_role).';

-- Seed: the prices that were already bundled in the app ------------------------------------------------------

insert into public.subscription_reference_prices
  (service_id, plan, currency, monthly_amount, yearly_amount, source_url, checked_on, updated_by)
values
  ('claude', 'Pro', 'USD', 20, 200, 'https://claude.com/pricing', '2026-10-30', null),
  ('cursor', 'Ultra', 'USD', 200, null, 'https://cursor.com/pricing', '2026-10-30', null),
  ('github-copilot', 'Pro', 'USD', 10, null, 'https://github.com/features/copilot/plans', '2026-10-30', null),
  ('github-copilot', 'Pro+', 'USD', 39, null, 'https://github.com/features/copilot/plans', '2026-10-30', null),
  ('elevenlabs', 'Starter', 'USD', 6, 60, 'https://elevenlabs.io/pricing', '2026-10-30', null),
  ('elevenlabs', 'Creator', 'USD', 22, 220, 'https://elevenlabs.io/pricing', '2026-10-30', null),
  ('elevenlabs', 'Pro', 'USD', 99, 990, 'https://elevenlabs.io/pricing', '2026-10-30', null)
on conflict (service_id, (coalesce(plan, ''))) do nothing;

-- Admin: list -------------------------------------------------------------------------------------------------

create or replace function public.admin_list_subscription_reference_prices()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'service_id', p.service_id,
      'plan', p.plan,
      'currency', p.currency,
      'monthly_amount', p.monthly_amount,
      'yearly_amount', p.yearly_amount,
      'source_url', p.source_url,
      'checked_on', p.checked_on,
      'updated_at', p.updated_at,
      'updated_by', p.updated_by
    ) order by p.service_id, p.plan nulls first
  ), '[]'::jsonb)
  from public.subscription_reference_prices p;
$$;

-- Admin: upsert one price ---------------------------------------------------------------------------------------

create or replace function public.admin_upsert_subscription_reference_price(
  p_admin_email text,
  p_service_id text,
  p_plan text,
  p_currency text,
  p_monthly_amount numeric,
  p_yearly_amount numeric,
  p_source_url text,
  p_checked_on date
)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_admin text := btrim(coalesce(p_admin_email, ''));
  v_plan text := nullif(btrim(coalesce(p_plan, '')), '');
begin
  if char_length(v_admin) not between 3 and 320 then
    raise exception 'invalid_admin' using errcode = '22023';
  end if;
  if p_service_id is null or p_service_id !~ '^[a-z0-9_-]{1,40}$' then
    raise exception 'invalid_service' using errcode = '22023';
  end if;
  if v_plan is not null and char_length(v_plan) > 40 then
    raise exception 'invalid_plan' using errcode = '22023';
  end if;
  if p_currency is null or p_currency not in ('ARS', 'USD') then
    raise exception 'invalid_currency' using errcode = '22023';
  end if;
  if (p_monthly_amount is null and p_yearly_amount is null)
     or coalesce(p_monthly_amount, 1) <= 0 or coalesce(p_yearly_amount, 1) <= 0 then
    raise exception 'invalid_amount' using errcode = '22023';
  end if;
  if p_source_url is null or p_source_url !~ '^https://[^[:space:]]+$' or char_length(p_source_url) > 500 then
    raise exception 'invalid_source_url' using errcode = '22023';
  end if;
  if p_checked_on is null then
    raise exception 'invalid_checked_on' using errcode = '22023';
  end if;

  insert into public.subscription_reference_prices as t
    (service_id, plan, currency, monthly_amount, yearly_amount, source_url, checked_on, updated_at, updated_by)
  values
    (p_service_id, v_plan, p_currency, p_monthly_amount, p_yearly_amount, p_source_url, p_checked_on, now(), v_admin)
  on conflict (service_id, (coalesce(plan, ''))) do update
    set currency = excluded.currency,
        monthly_amount = excluded.monthly_amount,
        yearly_amount = excluded.yearly_amount,
        source_url = excluded.source_url,
        checked_on = excluded.checked_on,
        updated_at = now(),
        updated_by = excluded.updated_by;
end;
$$;

-- Admin: delete one price ---------------------------------------------------------------------------------------

-- Returns false (no-op) when there was no such row.
create or replace function public.admin_delete_subscription_reference_price(
  p_service_id text,
  p_plan text
)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_rows int;
begin
  if p_service_id is null or p_service_id !~ '^[a-z0-9_-]{1,40}$' then
    raise exception 'invalid_service' using errcode = '22023';
  end if;

  delete from public.subscription_reference_prices t
  where t.service_id = p_service_id
    and coalesce(t.plan, '') = coalesce(nullif(btrim(coalesce(p_plan, '')), ''), '');
  get diagnostics v_rows = row_count;

  return v_rows > 0;
end;
$$;

-- Grants --------------------------------------------------------------------------------------------------------

revoke all on function
  public.admin_list_subscription_reference_prices(),
  public.admin_upsert_subscription_reference_price(text, text, text, text, numeric, numeric, text, date),
  public.admin_delete_subscription_reference_price(text, text)
from public, anon, authenticated;
grant execute on function
  public.admin_list_subscription_reference_prices(),
  public.admin_upsert_subscription_reference_price(text, text, text, text, numeric, numeric, text, date),
  public.admin_delete_subscription_reference_price(text, text)
to service_role;

commit;
