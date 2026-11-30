-- Fase 3 of the AI-push effort: a server-computed, deduplicated, frequency-capped push the person actually
-- wants to read, built from supabase/functions/_shared/finSnapshot.ts's pure functions (payday risk, unusual
-- spending, subscription price increases, ant expenses, suggested actions) instead of a fixed daily text.
--
--   * public.insight_push_log: one row per insight push actually sent (plus the weekly value summary), used by
--     the edge function generate-insight-push to dedupe the same signal within its rolling window, enforce its
--     own send-frequency caps (independent of the other scheduled pushes' limits), and rotate copy templates
--     (template_index remembers which phrasing was used last for a given insight_kind, so the next send picks
--     a different one). Service role only — internal bookkeeping, never shown to the person directly.
--   * public.get_ant_expenses_for_user(p_user, p_month, p_max_amount): a SECURITY DEFINER twin of the existing
--     public.get_ant_expenses(p_month, p_max_amount) (20261028000000_insights_budgets.sql), parameterized by an
--     explicit p_user instead of relying on auth.uid(). get_ant_expenses is SECURITY INVOKER and reads
--     auth.uid() through personal_movements(), so it only ever works for the signed-in person calling it
--     themselves (exactly how insights-chat/tools.ts uses it) — never for a service-role cron job iterating
--     over every user. This is the one signal generate-insight-push needs with genuinely non-trivial SQL (the
--     median-based "ant" grouping finSnapshot.ts's module header says must stay in Postgres, not be re-derived
--     in TypeScript); everything else it needs (income, category totals, subscriptions) comes from plain table
--     selects filtered by an explicit user id, which the service role can already do directly, or from the
--     existing public.get_weekly_digest(p_owner) (20261125000000_weekly_digest_push.sql), already a SECURITY
--     DEFINER, explicit-p_owner, service_role-only function with exactly the balance/this-week-spend numbers
--     assessPaydayRisk() needs. share_of_expenses here is computed against the user's OWN posted transactions
--     only (not public.personal_movements(), which also folds in shared group expenses under auth.uid() and
--     cannot be called for an arbitrary user) — a small, documented approximation for this batch variant only.
--   * Two new cron jobs, both skipped when pg_cron is unavailable (same guard every other cron migration uses):
--       - moni-insight-push: daily at 18:00 UTC (15:00 Argentina) — clear of moni-nightly-push (00:00 UTC),
--         moni-recurring-reminders (12:00 UTC), moni-plus-expiry (15:00 UTC) and moni-weekly-digest (16:00 UTC).
--       - moni-insight-weekly-summary: Sundays at 23:00 UTC (20:00 Argentina) — a true weekly cadence (unlike
--         moni-weekly-digest, which actually runs daily), since "esta semana Moni te ayudó a..." only makes
--         sense once, at the end of the week it describes.
--     Both call the NEW edge function generate-insight-push (never push-send directly), via a NEW helper
--     private.run_insight_push_cron() that mirrors private.run_push_cron()'s pg_net pattern exactly, but with
--     its own secret (private.app_secrets 'insight_push_cron_secret') and its own header
--     (x-moni-insight-secret), since this is a different endpoint than push-send and must never share its
--     secret. generate-insight-push itself calls push-send over HTTP once it decides what to send (same
--     x-moni-push-secret / PUSH_CRON_SECRET push-send already accepts) — push-send is not modified here.
--   * Apagable sin tocar código: admin_settings.key = 'insight_push_enabled' / 'insight_weekly_summary_enabled'
--     (sin fila = encendido), same convention as every other scheduled push's switch.
--
-- Additive only: no existing table, function, cron job or admin_settings row is modified. One transaction.
-- Rollback:
--   do $$ begin
--     if to_regclass('cron.job') is not null then
--       perform cron.unschedule(j.jobid) from cron.job j
--       where j.jobname in ('moni-insight-push', 'moni-insight-weekly-summary');
--     end if;
--   end $$;
--   drop function private.run_weekly_insight_summary_cron(), private.run_daily_insight_push_cron(),
--     private.run_insight_push_cron(text, text), public.get_ant_expenses_for_user(uuid, date, numeric);
--   delete from public.admin_settings where key in ('insight_push_enabled', 'insight_weekly_summary_enabled');
--   drop table public.insight_push_log;

begin;

-- 1. Dedup / frequency-cap / template-rotation bookkeeping ---------------------------------------------------

create table public.insight_push_log (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  insight_kind text not null check (insight_kind in (
    'payday_risk', 'unusual_category', 'subscription_increase', 'ant_expenses', 'savings_opportunity',
    'weekly_summary'
  )),
  dedup_key text not null check (char_length(dedup_key) between 1 and 200),
  -- Which template variant was used, so the next send for the same (user, kind) rotates to a different one.
  template_index int not null default 0 check (template_index >= 0),
  sent_at timestamptz not null default now()
);

create index insight_push_log_user_kind_sent_idx
  on public.insight_push_log (user_id, insight_kind, sent_at desc);

alter table public.insight_push_log enable row level security;
revoke all on table public.insight_push_log from public, anon, authenticated;
grant select, insert on table public.insight_push_log to service_role;

comment on table public.insight_push_log is
  'Dedup/frequency-cap/template-rotation bookkeeping for generate-insight-push. Service role only.';

-- 2. Ant-expense grouping for an explicit, arbitrary user (batch-safe twin of get_ant_expenses) --------------

create or replace function public.get_ant_expenses_for_user(
  p_user uuid,
  p_month date,
  p_max_amount numeric default null
)
returns json
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_from date;
  v_to date;
  v_median numeric;
  v_threshold numeric;
  v_total_expense numeric;
  v_result json;
begin
  if p_user is null or p_month is null then
    raise exception 'invalid_arguments' using errcode = '22023';
  end if;
  if p_max_amount is not null and p_max_amount <= 0 then
    raise exception 'invalid_amount' using errcode = '22023';
  end if;

  v_from := date_trunc('month', p_month)::date;
  v_to := (date_trunc('month', p_month) + interval '1 month')::date;

  if p_max_amount is not null then
    v_threshold := round(p_max_amount, 2);
  else
    select round((percentile_cont(0.5) within group (order by t.amount))::numeric, 2)
    into v_median
    from public.transactions t
    where t.owner_id = p_user and t.status = 'posted' and t.kind = 'expense'
      and t.occurred_on >= v_from and t.occurred_on < v_to;
    v_threshold := least(10000, coalesce(v_median, 10000));
  end if;

  -- Approximation (see migration header): the user's own posted expenses only, not personal_movements().
  select coalesce(sum(t.amount), 0) into v_total_expense
  from public.transactions t
  where t.owner_id = p_user and t.status = 'posted' and t.kind = 'expense'
    and t.occurred_on >= v_from and t.occurred_on < v_to;

  with tx as (
    select c.id as category_id, c.name, c.color, c.icon, t.amount,
           lower(btrim(coalesce(nullif(btrim(t.note), ''), c.name))) as norm_key
    from public.transactions t
    join public.categories c on c.id = t.category_id
    where t.owner_id = p_user and t.status = 'posted' and t.kind = 'expense'
      and t.occurred_on >= v_from and t.occurred_on < v_to
      and t.amount <= v_threshold
  ),
  grp as (
    select x.category_id, x.name, x.color, x.icon, x.norm_key,
           upper(left(x.norm_key, 1)) || substr(x.norm_key, 2) as label,
           count(*) as occurrences,
           sum(x.amount) as total
    from tx x
    group by x.category_id, x.name, x.color, x.icon, x.norm_key
    having count(*) >= 3
  )
  select json_build_object(
    'month', v_from,
    'threshold', v_threshold,
    'month_total', coalesce((select sum(g.total) from grp g), 0),
    'share_of_expenses', round((select sum(g.total) from grp g) * 100 / nullif(v_total_expense, 0), 1),
    'groups', coalesce((
      select json_agg(json_build_object(
        'category_id', g.category_id, 'category_name', g.name, 'color', g.color, 'icon', g.icon,
        'label', g.label, 'count', g.occurrences, 'total', g.total,
        'average', round(g.total / g.occurrences, 2),
        'yearly_projection', g.total * 12
      ) order by g.total desc, g.label, g.category_id)
      from grp g
    ), '[]'::json)
  ) into v_result;

  return v_result;
end;
$$;

revoke all on function public.get_ant_expenses_for_user(uuid, date, numeric) from public, anon, authenticated;
grant execute on function public.get_ant_expenses_for_user(uuid, date, numeric) to service_role;

-- 3. Admin switches (same convention as admin_settings in 20261119000000_push_always_on_schedules.sql) -------

insert into public.admin_settings (key, enabled) values
  ('insight_push_enabled', true),
  ('insight_weekly_summary_enabled', true)
on conflict (key) do nothing;

-- 4. Scheduled calls into generate-insight-push ---------------------------------------------------------------

-- Fires one async pg_net request to generate-insight-push. Returns the request id, or NULL when it did
-- nothing: switch off, or the URL / secret is not stored yet. Deliberately NOT private.run_push_cron(): that
-- helper is hardcoded to push-send's URL and secret, and this is a different endpoint with its own secret.
create or replace function private.run_insight_push_cron(p_job text, p_setting text)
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
  select s.enabled into v_enabled from public.admin_settings s where s.key = p_setting;
  if coalesce(v_enabled, true) is not true then
    return null;
  end if;
  select value into v_url from private.app_secrets where name = 'supabase_url';
  select value into v_secret from private.app_secrets where name = 'insight_push_cron_secret';
  if v_url is null or v_secret is null then
    return null;
  end if;
  return net.http_post(
    url := rtrim(v_url, '/') || '/functions/v1/generate-insight-push',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-moni-insight-secret', v_secret),
    body := jsonb_build_object('job', p_job),
    timeout_milliseconds := 45000
  );
end;
$$;

create or replace function private.run_daily_insight_push_cron()
returns bigint
language plpgsql
volatile
security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  return private.run_insight_push_cron('daily_insight', 'insight_push_enabled');
end;
$$;

create or replace function private.run_weekly_insight_summary_cron()
returns bigint
language plpgsql
volatile
security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  return private.run_insight_push_cron('weekly_summary', 'insight_weekly_summary_enabled');
end;
$$;

revoke all on function
  private.run_insight_push_cron(text, text),
  private.run_daily_insight_push_cron(),
  private.run_weekly_insight_summary_cron()
from public, anon, authenticated;

-- Exactly one job each (any older copy is removed first). Skipped when pg_cron is not installed.
do $$
begin
  if to_regclass('cron.job') is not null then
    perform cron.unschedule(j.jobid) from cron.job j
    where j.jobname in ('moni-insight-push', 'moni-insight-weekly-summary');
    -- 18:00 UTC = 15:00 in Argentina (UTC-3, no daylight saving).
    perform cron.schedule(
      'moni-insight-push', '0 18 * * *', $job$ select private.run_daily_insight_push_cron() $job$
    );
    -- Sundays 23:00 UTC = 20:00 in Argentina, the end of the week being summarized.
    perform cron.schedule(
      'moni-insight-weekly-summary', '0 23 * * 0', $job$ select private.run_weekly_insight_summary_cron() $job$
    );
  end if;
end $$;

commit;
