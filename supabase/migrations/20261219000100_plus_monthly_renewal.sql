-- Moni Plus "mes a mes" codes (20261219000000_promo_codes.sql) auto-renew on their own: this is the cron job
-- that actually keeps extending them.
--
--   * private.run_plus_monthly_renewal_cron(): every plus_entitlements row with auto_renew = true, cancelled_at
--     is null and expires_at under one day away gets +30 days. Checked DAILY (not "on the day it expires") so
--     there is no gap between one 30-day period ending and the next one starting; an entitlement that was
--     somehow left stale for longer just catches up in 30-day jumps on the following days until it is caught up.
--     Excludes the 'infinite' sentinel (9999-12-31) defensively -- admin_generate_promo_code never sets
--     auto_renew = true for an 'infinite' code, so this should never matter, but there is nothing to renew on a
--     date that far out and no reason to ever touch that row from this job.
--   * Scheduled once a day at 06:00 UTC (03:00 Argentina): outside the two existing push crons (21:00 and 12:00
--     Argentina, see 20261119000000_push_always_on_schedules.sql) and in Moni's lowest-traffic hours.
--
-- The cron job is scheduled only when pg_cron exists (it does not on a bare local stack). Wrapped in one
-- transaction. Apply AFTER 20261219000000_promo_codes.sql.
-- Rollback:
--   select cron.unschedule(jobid) from cron.job where jobname = 'moni-plus-monthly-renewal';
--   drop function private.run_plus_monthly_renewal_cron();

begin;

create or replace function private.run_plus_monthly_renewal_cron()
returns int
language plpgsql
volatile
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_count int;
begin
  update public.plus_entitlements e
  set expires_at = e.expires_at + interval '30 days'
  where e.auto_renew = true
    and e.cancelled_at is null
    and e.expires_at < now() + interval '1 day'
    and e.expires_at < timestamptz '9999-12-31 00:00:00+00';
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function private.run_plus_monthly_renewal_cron() from public, anon, authenticated;

-- Exactly one job (any older copy is removed first). Skipped when pg_cron is not installed.
do $$
begin
  if to_regclass('cron.job') is not null then
    perform cron.unschedule(j.jobid) from cron.job j where j.jobname = 'moni-plus-monthly-renewal';
    -- 06:00 UTC = 03:00 in Argentina.
    perform cron.schedule('moni-plus-monthly-renewal', '0 6 * * *',
      $job$ select private.run_plus_monthly_renewal_cron() $job$);
  end if;
end $$;

commit;
