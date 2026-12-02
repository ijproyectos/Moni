-- Automatic refresh of the subscription reference prices (builds on 20261220000000_subscription_reference_prices.sql).
--
-- A pg_cron job calls the Edge Function refresh-subscription-prices on day 1 and day 16 of every month (about every
-- 15 days). The function reads each enabled official page, has a model EXTRACT the plan prices, and then CODE decides
-- what is stored (plan/currency/number-on-page checks) and applies a safety brake: a change larger than the threshold
-- (config.ts, percent) is not applied, it is parked as a HELD proposal the admin confirms or discards in /adminmoni.
--
--   * public.subscription_reference_prices gets: tax_included (null = unknown), origin ('manual' | 'auto'),
--     last_checked_at, last_check_status ('ok' | 'unchanged' | 'unreadable' | 'held' | 'error') and the held proposal
--     (proposed_monthly_amount, proposed_yearly_amount, proposed_at, proposed_change_pct). Clients may now also read
--     tax_included; they never read origin, the status, the proposal or last_checked_at (a held proposal is never
--     shown to people).
--   * public.subscription_price_sources: one row per service the job checks (https URL, expected currency, enabled,
--     last run result, consecutive failures). Admin-managed, no client access.
--   * public.subscription_price_runs / subscription_price_checks: run log (outcome per plan, old and new price, token
--     counts). No page content is ever stored. No client access.
--   * Job RPCs (service_role only): job_start_price_run, job_apply_reference_price, job_hold_reference_price,
--     job_record_price_failure, job_record_source_result, job_finish_price_run.
--   * Admin RPCs (service_role only; admin-panel checks ADMIN_EMAILS first, exactly like the existing price RPCs):
--     admin_confirm_reference_price_hold, admin_reject_reference_price_hold, admin_upsert_subscription_price_source,
--     admin_list_subscription_price_sources; admin_list_subscription_reference_prices now returns the new fields and
--     admin_upsert_subscription_reference_price gains p_tax_included (default null) and marks the row origin 'manual'.
--   * Seed: sources for netflix and spotify and the prices verified on 2026-12-01 (ARS, taxes NOT included). The price
--     insert is `on conflict do nothing`: a row the owner already created for the same service and plan is left as is
--     (the first scheduled run refreshes it). The source insert is `on conflict do nothing` too.
--   * Cron: moni-price-refresh, '0 7 1,16 * *' = 07:00 UTC = 04:00 in Argentina (UTC-3), days 1 and 16. It calls the
--     function through pg_net with its OWN secret (private.app_secrets 'price_refresh_cron_secret', header
--     x-moni-price-refresh-secret), same handling as private.run_insight_push_cron(). Skipped when pg_cron is absent.
--   * Switch: admin_settings.key = 'price_refresh_enabled' (no row = on).
--
-- Not additive in one place: admin_upsert_subscription_reference_price(8 args) is replaced by the 9-arg version
-- (p_tax_included default null), so the old call shape still works. Wrapped in one transaction.
-- Apply AFTER 20261221000000_assistant_memories.sql.
-- Rollback:
--   do $$ begin
--     if to_regclass('cron.job') is not null then
--       perform cron.unschedule(j.jobid) from cron.job j where j.jobname = 'moni-price-refresh';
--     end if;
--   end $$;
--   drop function private.run_price_refresh_cron();
--   drop function public.job_start_price_run(text), public.job_apply_reference_price(uuid, text, text, numeric, boolean, int, int),
--     public.job_hold_reference_price(uuid, text, text, numeric, numeric, int, int),
--     public.job_record_price_failure(uuid, text, text, text, text, int, int),
--     public.job_record_source_result(text, boolean, text),
--     public.job_finish_price_run(uuid, text, int, int, int, int, int, int, int),
--     public.admin_confirm_reference_price_hold(text, text, text), public.admin_reject_reference_price_hold(text, text, text),
--     public.admin_upsert_subscription_price_source(text, text, text, text, boolean),
--     public.admin_list_subscription_price_sources();
--   drop table public.subscription_price_checks, public.subscription_price_runs, public.subscription_price_sources;
--   delete from public.admin_settings where key = 'price_refresh_enabled';
--   (and drop the new columns of subscription_reference_prices, restore the 8-arg admin upsert from 20261220000000)

begin;

-- 1. New columns on the price table ----------------------------------------------------------------------------

alter table public.subscription_reference_prices
  add column if not exists tax_included boolean,
  add column if not exists origin text not null default 'manual',
  add column if not exists last_checked_at timestamptz,
  add column if not exists last_check_status text,
  add column if not exists proposed_monthly_amount numeric(14, 2),
  add column if not exists proposed_yearly_amount numeric(14, 2),
  add column if not exists proposed_at timestamptz,
  add column if not exists proposed_change_pct numeric(8, 2);

alter table public.subscription_reference_prices
  drop constraint if exists subscription_reference_prices_origin_check,
  add constraint subscription_reference_prices_origin_check check (origin in ('manual', 'auto')),
  drop constraint if exists subscription_reference_prices_status_check,
  add constraint subscription_reference_prices_status_check
    check (last_check_status is null or last_check_status in ('ok', 'unchanged', 'unreadable', 'held', 'error')),
  drop constraint if exists subscription_reference_prices_proposal_check,
  add constraint subscription_reference_prices_proposal_check check (
    (proposed_at is null and proposed_monthly_amount is null and proposed_yearly_amount is null
       and proposed_change_pct is null)
    or (proposed_at is not null and (proposed_monthly_amount is not null or proposed_yearly_amount is not null))
  ),
  drop constraint if exists subscription_reference_prices_proposed_positive_check,
  add constraint subscription_reference_prices_proposed_positive_check check (
    coalesce(proposed_monthly_amount, 1) > 0 and coalesce(proposed_yearly_amount, 1) > 0
  );

-- Clients may read the tax flag (it is shown in the form hint). Everything else new stays admin-only.
grant select (tax_included) on table public.subscription_reference_prices to authenticated;

-- 2. Sources ---------------------------------------------------------------------------------------------------

create table if not exists public.subscription_price_sources (
  service_id text primary key check (service_id ~ '^[a-z0-9_-]{1,40}$'),
  source_url text not null check (source_url ~ '^https://[^[:space:]]+$' and char_length(source_url) <= 500),
  expected_currency text not null check (expected_currency in ('ARS', 'USD')),
  enabled boolean not null default true,
  last_run_at timestamptz,
  last_run_status text check (last_run_status is null or char_length(last_run_status) <= 40),
  consecutive_failures int not null default 0 check (consecutive_failures >= 0),
  updated_at timestamptz not null default now(),
  updated_by text check (updated_by is null or char_length(updated_by) between 3 and 320)
);

alter table public.subscription_price_sources enable row level security;
revoke all on table public.subscription_price_sources from public, anon, authenticated;
grant select, insert, update on table public.subscription_price_sources to service_role;

comment on table public.subscription_price_sources is
  'Official pages checked by refresh-subscription-prices. Admin-managed; service role only.';

-- 3. Run log ---------------------------------------------------------------------------------------------------

create table if not exists public.subscription_price_runs (
  id uuid primary key default gen_random_uuid(),
  trigger text not null check (trigger in ('cron', 'manual')),
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  status text check (status is null or status in ('ok', 'partial', 'failed', 'budget_exhausted')),
  sources_total int not null default 0,
  applied_count int not null default 0,
  unchanged_count int not null default 0,
  held_count int not null default 0,
  failed_count int not null default 0,
  input_tokens int not null default 0,
  output_tokens int not null default 0
);

-- One row per plan check; a source that fails as a whole has plan null. Token counts are recorded once per
-- source, on its first row. reason is a short code ('page_unreadable', 'number_not_on_page', ...), never page text.
create table if not exists public.subscription_price_checks (
  id bigint generated always as identity primary key,
  run_id uuid references public.subscription_price_runs (id) on delete cascade,
  service_id text not null,
  plan text,
  outcome text not null check (outcome in ('applied', 'unchanged', 'held', 'unreadable', 'error', 'confirmed', 'discarded')),
  old_amount numeric(14, 2),
  new_amount numeric(14, 2),
  change_pct numeric(8, 2),
  reason text check (reason is null or char_length(reason) <= 80),
  input_tokens int,
  output_tokens int,
  checked_at timestamptz not null default now()
);

create index if not exists subscription_price_checks_run_idx on public.subscription_price_checks (run_id);
create index if not exists subscription_price_checks_service_idx
  on public.subscription_price_checks (service_id, checked_at desc);

alter table public.subscription_price_runs enable row level security;
alter table public.subscription_price_checks enable row level security;
revoke all on table public.subscription_price_runs, public.subscription_price_checks from public, anon, authenticated;
grant select, insert, update on table public.subscription_price_runs to service_role;
grant select, insert on table public.subscription_price_checks to service_role;
grant usage on sequence public.subscription_price_checks_id_seq to service_role;

-- 4. Seed ------------------------------------------------------------------------------------------------------

insert into public.subscription_price_sources (service_id, source_url, expected_currency, enabled) values
  ('netflix', 'https://help.netflix.com/es/node/24926/ar', 'ARS', true),
  ('spotify', 'https://www.spotify.com/ar/premium/', 'ARS', true)
on conflict (service_id) do nothing;

insert into public.subscription_reference_prices
  (service_id, plan, currency, monthly_amount, source_url, checked_on, tax_included, origin,
   last_checked_at, last_check_status)
values
  ('netflix', 'Básico', 'ARS', 8999, 'https://help.netflix.com/es/node/24926/ar', '2026-12-01', false, 'auto',
   '2026-12-01T12:00:00Z', 'ok'),
  ('netflix', 'Estándar', 'ARS', 14999, 'https://help.netflix.com/es/node/24926/ar', '2026-12-01', false, 'auto',
   '2026-12-01T12:00:00Z', 'ok'),
  ('netflix', 'Premium', 'ARS', 19999, 'https://help.netflix.com/es/node/24926/ar', '2026-12-01', false, 'auto',
   '2026-12-01T12:00:00Z', 'ok'),
  ('spotify', 'Individual', 'ARS', 4499, 'https://www.spotify.com/ar/premium/', '2026-12-01', false, 'auto',
   '2026-12-01T12:00:00Z', 'ok'),
  ('spotify', 'Estudiantes', 'ARS', 2299, 'https://www.spotify.com/ar/premium/', '2026-12-01', false, 'auto',
   '2026-12-01T12:00:00Z', 'ok'),
  ('spotify', 'Duo', 'ARS', 5999, 'https://www.spotify.com/ar/premium/', '2026-12-01', false, 'auto',
   '2026-12-01T12:00:00Z', 'ok'),
  ('spotify', 'Familiar', 'ARS', 7599, 'https://www.spotify.com/ar/premium/', '2026-12-01', false, 'auto',
   '2026-12-01T12:00:00Z', 'ok')
on conflict (service_id, (coalesce(plan, ''))) do nothing;

-- 5. Admin: list (now with the refresh fields) -----------------------------------------------------------------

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
      'updated_by', p.updated_by,
      'tax_included', p.tax_included,
      'origin', p.origin,
      'last_checked_at', p.last_checked_at,
      'last_check_status', p.last_check_status,
      'proposed_monthly_amount', p.proposed_monthly_amount,
      'proposed_yearly_amount', p.proposed_yearly_amount,
      'proposed_at', p.proposed_at,
      'proposed_change_pct', p.proposed_change_pct
    ) order by p.service_id, p.plan nulls first
  ), '[]'::jsonb)
  from public.subscription_reference_prices p;
$$;

-- 6. Admin: manual upsert (widened: tax flag; marks the row manual and drops any held proposal) ----------------

drop function if exists public.admin_upsert_subscription_reference_price(text, text, text, text, numeric, numeric, text, date);

create or replace function public.admin_upsert_subscription_reference_price(
  p_admin_email text,
  p_service_id text,
  p_plan text,
  p_currency text,
  p_monthly_amount numeric,
  p_yearly_amount numeric,
  p_source_url text,
  p_checked_on date,
  p_tax_included boolean default null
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
    (service_id, plan, currency, monthly_amount, yearly_amount, source_url, checked_on, updated_at, updated_by,
     tax_included, origin)
  values
    (p_service_id, v_plan, p_currency, p_monthly_amount, p_yearly_amount, p_source_url, p_checked_on, now(), v_admin,
     p_tax_included, 'manual')
  on conflict (service_id, (coalesce(plan, ''))) do update
    set currency = excluded.currency,
        monthly_amount = excluded.monthly_amount,
        yearly_amount = excluded.yearly_amount,
        source_url = excluded.source_url,
        checked_on = excluded.checked_on,
        updated_at = now(),
        updated_by = excluded.updated_by,
        tax_included = excluded.tax_included,
        origin = 'manual',
        last_check_status = null,
        proposed_monthly_amount = null,
        proposed_yearly_amount = null,
        proposed_at = null,
        proposed_change_pct = null;
end;
$$;

-- 7. Admin: confirm / reject a held change ---------------------------------------------------------------------

-- Returns false when there is no held proposal for that service and plan.
create or replace function public.admin_confirm_reference_price_hold(
  p_admin_email text,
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
  v_admin text := btrim(coalesce(p_admin_email, ''));
  v_plan text := nullif(btrim(coalesce(p_plan, '')), '');
  v_row public.subscription_reference_prices%rowtype;
begin
  if char_length(v_admin) not between 3 and 320 then
    raise exception 'invalid_admin' using errcode = '22023';
  end if;
  if p_service_id is null or p_service_id !~ '^[a-z0-9_-]{1,40}$' then
    raise exception 'invalid_service' using errcode = '22023';
  end if;

  select * into v_row from public.subscription_reference_prices t
  where t.service_id = p_service_id and coalesce(t.plan, '') = coalesce(v_plan, '') and t.proposed_at is not null
  for update;
  if not found then
    return false;
  end if;

  update public.subscription_reference_prices t
  set monthly_amount = coalesce(v_row.proposed_monthly_amount, t.monthly_amount),
      yearly_amount = coalesce(v_row.proposed_yearly_amount, t.yearly_amount),
      checked_on = (now() at time zone 'America/Argentina/Buenos_Aires')::date,
      last_checked_at = now(),
      last_check_status = 'ok',
      updated_at = now(),
      updated_by = v_admin,
      proposed_monthly_amount = null,
      proposed_yearly_amount = null,
      proposed_at = null,
      proposed_change_pct = null
  where t.id = v_row.id;

  insert into public.subscription_price_checks (service_id, plan, outcome, old_amount, new_amount, change_pct, reason)
  values (p_service_id, v_plan, 'confirmed', v_row.monthly_amount, v_row.proposed_monthly_amount,
          v_row.proposed_change_pct, 'admin');
  return true;
end;
$$;

create or replace function public.admin_reject_reference_price_hold(
  p_admin_email text,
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
  v_admin text := btrim(coalesce(p_admin_email, ''));
  v_plan text := nullif(btrim(coalesce(p_plan, '')), '');
  v_row public.subscription_reference_prices%rowtype;
begin
  if char_length(v_admin) not between 3 and 320 then
    raise exception 'invalid_admin' using errcode = '22023';
  end if;
  if p_service_id is null or p_service_id !~ '^[a-z0-9_-]{1,40}$' then
    raise exception 'invalid_service' using errcode = '22023';
  end if;

  select * into v_row from public.subscription_reference_prices t
  where t.service_id = p_service_id and coalesce(t.plan, '') = coalesce(v_plan, '') and t.proposed_at is not null
  for update;
  if not found then
    return false;
  end if;

  -- The stored price stands.
  update public.subscription_reference_prices t
  set last_check_status = 'unchanged',
      updated_at = now(),
      updated_by = v_admin,
      proposed_monthly_amount = null,
      proposed_yearly_amount = null,
      proposed_at = null,
      proposed_change_pct = null
  where t.id = v_row.id;

  insert into public.subscription_price_checks (service_id, plan, outcome, old_amount, new_amount, change_pct, reason)
  values (p_service_id, v_plan, 'discarded', v_row.monthly_amount, v_row.proposed_monthly_amount,
          v_row.proposed_change_pct, 'admin');
  return true;
end;
$$;

-- 8. Admin: sources ---------------------------------------------------------------------------------------------

create or replace function public.admin_list_subscription_price_sources()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'service_id', s.service_id,
      'source_url', s.source_url,
      'expected_currency', s.expected_currency,
      'enabled', s.enabled,
      'last_run_at', s.last_run_at,
      'last_run_status', s.last_run_status,
      'consecutive_failures', s.consecutive_failures
    ) order by s.service_id
  ), '[]'::jsonb)
  from public.subscription_price_sources s;
$$;

create or replace function public.admin_upsert_subscription_price_source(
  p_admin_email text,
  p_service_id text,
  p_source_url text,
  p_expected_currency text,
  p_enabled boolean
)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_admin text := btrim(coalesce(p_admin_email, ''));
begin
  if char_length(v_admin) not between 3 and 320 then
    raise exception 'invalid_admin' using errcode = '22023';
  end if;
  if p_service_id is null or p_service_id !~ '^[a-z0-9_-]{1,40}$' then
    raise exception 'invalid_service' using errcode = '22023';
  end if;
  if p_source_url is null or p_source_url !~ '^https://[^[:space:]]+$' or char_length(p_source_url) > 500 then
    raise exception 'invalid_source_url' using errcode = '22023';
  end if;
  if p_expected_currency is null or p_expected_currency not in ('ARS', 'USD') then
    raise exception 'invalid_currency' using errcode = '22023';
  end if;
  if p_enabled is null then
    raise exception 'invalid_enabled' using errcode = '22023';
  end if;

  insert into public.subscription_price_sources as s
    (service_id, source_url, expected_currency, enabled, updated_at, updated_by)
  values (p_service_id, p_source_url, p_expected_currency, p_enabled, now(), v_admin)
  on conflict (service_id) do update
    set source_url = excluded.source_url,
        expected_currency = excluded.expected_currency,
        enabled = excluded.enabled,
        consecutive_failures = case
          when s.source_url is distinct from excluded.source_url or excluded.enabled and not s.enabled then 0
          else s.consecutive_failures end,
        updated_at = now(),
        updated_by = excluded.updated_by;
end;
$$;

-- 9. Job RPCs ----------------------------------------------------------------------------------------------------

create or replace function public.job_start_price_run(p_trigger text)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if p_trigger is null or p_trigger not in ('cron', 'manual') then
    raise exception 'invalid_trigger' using errcode = '22023';
  end if;
  insert into public.subscription_price_runs (trigger) values (p_trigger) returning id into v_id;
  return v_id;
end;
$$;

-- Stores a validated price. Returns 'applied' (new or changed) or 'unchanged'. Origin becomes 'auto' when applied.
create or replace function public.job_apply_reference_price(
  p_run_id uuid,
  p_service_id text,
  p_plan text,
  p_amount numeric,
  p_tax_included boolean,
  p_input_tokens int,
  p_output_tokens int
)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_plan text := nullif(btrim(coalesce(p_plan, '')), '');
  v_src public.subscription_price_sources%rowtype;
  v_row public.subscription_reference_prices%rowtype;
  v_today date := (now() at time zone 'America/Argentina/Buenos_Aires')::date;
begin
  if p_amount is null or p_amount <= 0 then
    raise exception 'invalid_amount' using errcode = '22023';
  end if;
  select * into v_src from public.subscription_price_sources s where s.service_id = p_service_id and s.enabled;
  if not found then
    raise exception 'unknown_source' using errcode = '22023';
  end if;

  select * into v_row from public.subscription_reference_prices t
  where t.service_id = p_service_id and coalesce(t.plan, '') = coalesce(v_plan, '')
  for update;

  if not found then
    insert into public.subscription_reference_prices
      (service_id, plan, currency, monthly_amount, source_url, checked_on, tax_included, origin,
       last_checked_at, last_check_status)
    values (p_service_id, v_plan, v_src.expected_currency, p_amount, v_src.source_url, v_today, p_tax_included,
            'auto', now(), 'ok');
    insert into public.subscription_price_checks
      (run_id, service_id, plan, outcome, old_amount, new_amount, input_tokens, output_tokens)
    values (p_run_id, p_service_id, v_plan, 'applied', null, p_amount, p_input_tokens, p_output_tokens);
    return 'applied';
  end if;

  if v_row.monthly_amount is not distinct from p_amount then
    update public.subscription_reference_prices t
    set checked_on = v_today,
        last_checked_at = now(),
        last_check_status = 'unchanged',
        tax_included = coalesce(p_tax_included, t.tax_included),
        proposed_monthly_amount = null,
        proposed_yearly_amount = null,
        proposed_at = null,
        proposed_change_pct = null
    where t.id = v_row.id;
    insert into public.subscription_price_checks
      (run_id, service_id, plan, outcome, old_amount, new_amount, change_pct, input_tokens, output_tokens)
    values (p_run_id, p_service_id, v_plan, 'unchanged', v_row.monthly_amount, p_amount, 0, p_input_tokens,
            p_output_tokens);
    return 'unchanged';
  end if;

  update public.subscription_reference_prices t
  set monthly_amount = p_amount,
      source_url = v_src.source_url,
      checked_on = v_today,
      last_checked_at = now(),
      last_check_status = 'ok',
      tax_included = coalesce(p_tax_included, t.tax_included),
      origin = 'auto',
      updated_at = now(),
      updated_by = null,
      proposed_monthly_amount = null,
      proposed_yearly_amount = null,
      proposed_at = null,
      proposed_change_pct = null
  where t.id = v_row.id;
  insert into public.subscription_price_checks
    (run_id, service_id, plan, outcome, old_amount, new_amount, change_pct, input_tokens, output_tokens)
  values (p_run_id, p_service_id, v_plan, 'applied', v_row.monthly_amount, p_amount,
          round((p_amount - v_row.monthly_amount) * 100 / v_row.monthly_amount, 2), p_input_tokens, p_output_tokens);
  return 'applied';
end;
$$;

-- Parks a change the safety brake refused to apply. The stored price is untouched. False when there is no row.
create or replace function public.job_hold_reference_price(
  p_run_id uuid,
  p_service_id text,
  p_plan text,
  p_amount numeric,
  p_change_pct numeric,
  p_input_tokens int,
  p_output_tokens int
)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_plan text := nullif(btrim(coalesce(p_plan, '')), '');
  v_row public.subscription_reference_prices%rowtype;
begin
  if p_amount is null or p_amount <= 0 or p_change_pct is null then
    raise exception 'invalid_amount' using errcode = '22023';
  end if;
  select * into v_row from public.subscription_reference_prices t
  where t.service_id = p_service_id and coalesce(t.plan, '') = coalesce(v_plan, '')
  for update;
  if not found then
    return false;
  end if;

  update public.subscription_reference_prices t
  set proposed_monthly_amount = p_amount,
      proposed_yearly_amount = null,
      proposed_at = now(),
      proposed_change_pct = p_change_pct,
      last_checked_at = now(),
      last_check_status = 'held'
  where t.id = v_row.id;

  insert into public.subscription_price_checks
    (run_id, service_id, plan, outcome, old_amount, new_amount, change_pct, input_tokens, output_tokens)
  values (p_run_id, p_service_id, v_plan, 'held', v_row.monthly_amount, p_amount, p_change_pct, p_input_tokens,
          p_output_tokens);
  return true;
end;
$$;

-- An unreadable page, failed extraction or failed validation. The stored price is untouched; only the status and
-- the timestamp change. p_plan null = the whole source failed (every row of the service).
create or replace function public.job_record_price_failure(
  p_run_id uuid,
  p_service_id text,
  p_plan text,
  p_status text,
  p_reason text,
  p_input_tokens int,
  p_output_tokens int
)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_plan text := nullif(btrim(coalesce(p_plan, '')), '');
begin
  if p_status is null or p_status not in ('unreadable', 'error') then
    raise exception 'invalid_status' using errcode = '22023';
  end if;
  update public.subscription_reference_prices t
  set last_check_status = p_status, last_checked_at = now()
  where t.service_id = p_service_id and (v_plan is null or coalesce(t.plan, '') = v_plan);
  insert into public.subscription_price_checks
    (run_id, service_id, plan, outcome, reason, input_tokens, output_tokens)
  values (p_run_id, p_service_id, v_plan, p_status, left(p_reason, 80), p_input_tokens, p_output_tokens);
end;
$$;

-- Source-level bookkeeping. Returns the number of consecutive failed runs (0 after a success).
create or replace function public.job_record_source_result(p_service_id text, p_ok boolean, p_status text)
returns int
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_failures int;
begin
  update public.subscription_price_sources s
  set last_run_at = now(),
      last_run_status = left(p_status, 40),
      consecutive_failures = case when p_ok then 0 else s.consecutive_failures + 1 end
  where s.service_id = p_service_id
  returning s.consecutive_failures into v_failures;
  return coalesce(v_failures, 0);
end;
$$;

create or replace function public.job_finish_price_run(
  p_run_id uuid,
  p_status text,
  p_sources_total int,
  p_applied int,
  p_unchanged int,
  p_held int,
  p_failed int,
  p_input_tokens int,
  p_output_tokens int
)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  update public.subscription_price_runs r
  set finished_at = now(),
      status = p_status,
      sources_total = p_sources_total,
      applied_count = p_applied,
      unchanged_count = p_unchanged,
      held_count = p_held,
      failed_count = p_failed,
      input_tokens = p_input_tokens,
      output_tokens = p_output_tokens
  where r.id = p_run_id;
end;
$$;

-- 10. Grants for every function above ------------------------------------------------------------------------------

revoke all on function
  public.admin_list_subscription_reference_prices(),
  public.admin_upsert_subscription_reference_price(text, text, text, text, numeric, numeric, text, date, boolean),
  public.admin_confirm_reference_price_hold(text, text, text),
  public.admin_reject_reference_price_hold(text, text, text),
  public.admin_list_subscription_price_sources(),
  public.admin_upsert_subscription_price_source(text, text, text, text, boolean),
  public.job_start_price_run(text),
  public.job_apply_reference_price(uuid, text, text, numeric, boolean, int, int),
  public.job_hold_reference_price(uuid, text, text, numeric, numeric, int, int),
  public.job_record_price_failure(uuid, text, text, text, text, int, int),
  public.job_record_source_result(text, boolean, text),
  public.job_finish_price_run(uuid, text, int, int, int, int, int, int, int)
from public, anon, authenticated;
grant execute on function
  public.admin_list_subscription_reference_prices(),
  public.admin_upsert_subscription_reference_price(text, text, text, text, numeric, numeric, text, date, boolean),
  public.admin_confirm_reference_price_hold(text, text, text),
  public.admin_reject_reference_price_hold(text, text, text),
  public.admin_list_subscription_price_sources(),
  public.admin_upsert_subscription_price_source(text, text, text, text, boolean),
  public.job_start_price_run(text),
  public.job_apply_reference_price(uuid, text, text, numeric, boolean, int, int),
  public.job_hold_reference_price(uuid, text, text, numeric, numeric, int, int),
  public.job_record_price_failure(uuid, text, text, text, text, int, int),
  public.job_record_source_result(text, boolean, text),
  public.job_finish_price_run(uuid, text, int, int, int, int, int, int, int)
to service_role;

-- 11. Switch + scheduled call ---------------------------------------------------------------------------------------

insert into public.admin_settings (key, enabled) values ('price_refresh_enabled', true)
on conflict (key) do nothing;

-- Fires one async pg_net request to refresh-subscription-prices. Returns the request id, or NULL when it did
-- nothing: switch off, or the URL / secret is not stored yet. Same shape as private.run_insight_push_cron().
create or replace function private.run_price_refresh_cron()
returns bigint
language plpgsql
volatile
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_enabled boolean;
  v_url text;
  v_secret text;
begin
  select s.enabled into v_enabled from public.admin_settings s where s.key = 'price_refresh_enabled';
  if coalesce(v_enabled, true) is not true then
    return null;
  end if;
  select value into v_url from private.app_secrets where name = 'supabase_url';
  select value into v_secret from private.app_secrets where name = 'price_refresh_cron_secret';
  if v_url is null or v_secret is null then
    return null;
  end if;
  return net.http_post(
    url := rtrim(v_url, '/') || '/functions/v1/refresh-subscription-prices',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-moni-price-refresh-secret', v_secret),
    body := jsonb_build_object('job', 'refresh_prices'),
    timeout_milliseconds := 120000
  );
end;
$$;

revoke all on function private.run_price_refresh_cron() from public, anon, authenticated;

do $$
begin
  if to_regclass('cron.job') is not null then
    perform cron.unschedule(j.jobid) from cron.job j where j.jobname = 'moni-price-refresh';
    -- Days 1 and 16 at 07:00 UTC = 04:00 in Argentina (UTC-3, no daylight saving): outside business hours and
    -- clear of the other jobs (00:00, 12:00, 15:00, 16:00, 18:00, 23:00 UTC).
    perform cron.schedule('moni-price-refresh', '0 7 1,16 * *', $job$ select private.run_price_refresh_cron() $job$);
  end if;
end $$;

commit;
