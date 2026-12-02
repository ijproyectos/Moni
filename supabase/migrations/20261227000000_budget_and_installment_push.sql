-- Two new push kinds in the recurring-reminders pipeline: category budget thresholds and «cuota lista para confirmar».
--
--   * budget_80 / budget_100: when the spend of a category budget reaches 80% («warning») or goes over the budget («over») in the current
--     Argentina month, ONE push per budget per month per threshold. Same semantics as public.get_budget_status (warning from 80%, over only
--     when spent > amount) and the same spend source (public.personal_movements, shares included) computed by SQL for an explicit user:
--     private.budget_status_for_user(uuid, date). If the spend jumps straight past 100%, only budget_100 is sent and budget_80 is marked
--     as sent too, so it never arrives late. Archived budgets / categories are ignored. Gate: Moni Plus + push device + not suspended
--     (private.recurring_push_base_ok) AND notice_prefs_extra.center_budgets not false; hide_details = generic text without category/amounts.
--     NOTE: recurring_push_ok() is NOT used here because it also requires center_payments_due, which is unrelated to budgets.
--   * installment_ready: installments (transactions status = 'scheduled', plan rows) on credit cards whose statement_closing_on is today
--     or earlier (Argentina date) are ready to confirm. At most ONE push per user per day with the count and the SQL-computed total.
--     Repeat policy (kept simple): never twice on the same day (log PK); on a later day only if still unconfirmed AND (count or total
--     changed vs. the last push, OR the last push is 3+ days old). Gate: recurring_push_ok (Plus, device, not suspended,
--     center_payments_due not false); hide_details = generic text.
--   * recurring_push_log.kind CHECK extended; new nullable column meta jsonb (count/total of the last installment push).
--   * ISOLATION: private.run_recurring_reminders() and its cron job (moni-recurring-reminders, 12:00 UTC) are NOT touched. The new runners
--     have their OWN pg_cron jobs, so a timeout or cancel in one never rolls back the others: moni-budget-reminders and
--     moni-installment-reminders, both at 12:05 UTC (09:05 Argentina). Kill switch: admin_settings 'recurring_push_enabled' (as the rest).
--   * aviso keys equal the in-app notice-center keys, so tapping the push marks the matching notice as read:
--     budget:<categoryId>:<YYYY-MM>:<warning|over> and installments_due:<count>:<totalCents>. The push log dedup ref_id stays the budget id.
--   * KNOWN LIMIT: the runner only evaluates the CURRENT Argentina month. A crossing that happens after 09:05 on the last day of a month
--     is evaluated on the 1st against the NEW month and is not pushed (the previous month is deliberately not re-evaluated).
-- Months and days use America/Argentina/Buenos_Aires. Additive and idempotent, one transaction. Apply AFTER 20261226000000. NOT applied in production.
-- Rollback: select cron.unschedule(jobid) from cron.job where jobname in ('moni-budget-reminders', 'moni-installment-reminders');
--   drop function private.run_budget_reminders(), private.run_installment_reminders(), private.budget_status_for_user(uuid, date),
--     private.recurring_push_base_ok(uuid);
--   delete from private.recurring_push_log where kind in ('budget_80', 'budget_100', 'installment_ready');
--   alter table private.recurring_push_log drop column meta, drop constraint recurring_push_log_kind_check,
--     add constraint recurring_push_log_kind_check check (kind in ('sub_reminder', 'fixed_reminder', 'fixed_due', 'sub_charged'));

begin;

-- 1. Log table ------------------------------------------------------------------------------------------------------------------------
-- The kind CHECK was created inline: find it by definition instead of assuming its name.
do $$
declare
  c record;
begin
  for c in
    select con.conname from pg_constraint con
    where con.conrelid = 'private.recurring_push_log'::regclass and con.contype = 'c'
      and pg_get_constraintdef(con.oid) like '%sub_reminder%'
  loop
    execute format('alter table private.recurring_push_log drop constraint %I', c.conname);
  end loop;
end $$;
alter table private.recurring_push_log add constraint recurring_push_log_kind_check
  check (kind in ('sub_reminder', 'fixed_reminder', 'fixed_due', 'sub_charged', 'budget_80', 'budget_100', 'installment_ready'));
alter table private.recurring_push_log add column if not exists meta jsonb;

-- 2. Gate without the payments-due preference ------------------------------------------------------------------------------------------
create or replace function private.recurring_push_base_ok(p_user uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.is_plus_user(p_user)
     and exists (select 1 from public.push_subscriptions ps where ps.user_id = p_user)
     and not exists (select 1 from public.account_suspensions s where s.user_id = p_user);
$$;
revoke all on function private.recurring_push_base_ok(uuid) from public, anon, authenticated;

-- 3. Budget status for an explicit user -----------------------------------------------------------------------------------------------
-- Twin of public.get_budget_status (same rows, same spend source, same states) that takes the user instead of auth.uid(). The shared
-- spend source (personal_movements / my_shared_shares) reads auth.uid(), so the claim is set for this transaction and restored after.
drop function if exists private.budget_status_for_user(uuid, date);
create or replace function private.budget_status_for_user(p_user uuid, p_month date)
returns table (budget_id uuid, category_id uuid, category_name text, amount numeric, spent numeric, state text)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_prev_sub text := coalesce(current_setting('request.jwt.claim.sub', true), '');
  v_from date := date_trunc('month', p_month)::date;
  v_to date := (date_trunc('month', p_month) + interval '1 month')::date;
begin
  perform set_config('request.jwt.claim.sub', p_user::text, true);
  return query
    with spent as (
      select m.category_id as cat, sum(m.amount) as total
      from public.personal_movements(v_from, v_to) m
      where m.kind = 'expense'
      group by m.category_id
    )
    select bg.id, c.id, c.name, bg.amount, coalesce(s.total, 0),
           case
             when coalesce(s.total, 0) > bg.amount then 'over'
             when coalesce(s.total, 0) * 100 >= bg.amount * 80 then 'warning'
             else 'ok'
           end
    from public.budgets bg
    join public.categories c on c.id = bg.category_id
    left join spent s on s.cat = c.id::text
    where bg.owner_id = p_user and bg.archived_at is null and c.archived_at is null;
  perform set_config('request.jwt.claim.sub', v_prev_sub, true);
  return;
end;
$$;
revoke all on function private.budget_status_for_user(uuid, date) from public, anon, authenticated;

-- 4. Budget thresholds ------------------------------------------------------------------------------------------------------------------
create or replace function private.run_budget_reminders()
returns int
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_today date := (now() at time zone 'America/Argentina/Buenos_Aires')::date;
  v_month date := date_trunc('month', v_today)::date;
  u record;
  r record;
  v_kind text;
  v_title text;
  v_body text;
  v_hide boolean;
  v_sent int := 0;
begin
  for u in
    select distinct bg.owner_id from public.budgets bg where bg.archived_at is null
  loop
    begin
      if not private.recurring_push_base_ok(u.owner_id)
         or not coalesce((select e.center_budgets from public.notice_prefs_extra e where e.user_id = u.owner_id), true) then
        continue;
      end if;
      v_hide := private.recurring_hide_details(u.owner_id);
      for r in
        select * from private.budget_status_for_user(u.owner_id, v_month) s where s.state in ('warning', 'over')
      loop
        v_kind := case when r.state = 'over' then 'budget_100' else 'budget_80' end;
        insert into private.recurring_push_log (kind, ref_id, due_on, user_id)
        values (v_kind, r.budget_id, v_month, u.owner_id)
        on conflict do nothing;
        if not found then
          continue;
        end if;
        if v_kind = 'budget_100' then
          -- Jumped past 100%: the 80% notice would only arrive late, so it is marked as sent.
          insert into private.recurring_push_log (kind, ref_id, due_on, user_id)
          values ('budget_80', r.budget_id, v_month, u.owner_id)
          on conflict do nothing;
        end if;
        if v_hide then
          v_title := 'Aviso de presupuesto';
          v_body := 'Abrí Moni para ver el detalle.';
        elsif v_kind = 'budget_100' then
          v_title := 'Te pasaste del presupuesto';
          v_body := 'Superaste tu presupuesto de ' || private.clean_push_text(r.category_name) || ': gastaste '
                    || private.format_ars(r.spent) || ' de ' || private.format_ars(r.amount) || '.';
        else
          v_title := 'Presupuesto al ' || floor(r.spent * 100 / r.amount)::int || '%';
          v_body := 'Llegaste al ' || floor(r.spent * 100 / r.amount)::int || '% de tu presupuesto de '
                    || private.clean_push_text(r.category_name) || ': gastaste ' || private.format_ars(r.spent) || ' de '
                    || private.format_ars(r.amount) || '.';
        end if;
        perform private.run_push_cron(
          jsonb_build_object(
            'kind', 'reminder',
            'title', v_title,
            'body', v_body,
            'audience', 'user',
            'user_id', u.owner_id,
            'url', '/presupuesto?aviso=budget:' || r.category_id || ':' || to_char(v_month, 'YYYY-MM') || ':' || r.state
          ),
          'recurring_push_enabled'
        );
        v_sent := v_sent + 1;
      end loop;
    exception when others then
      null;
    end;
  end loop;
  return v_sent;
end;
$$;
revoke all on function private.run_budget_reminders() from public, anon, authenticated;

-- 5. Installments ready to confirm ----------------------------------------------------------------------------------------------------
create or replace function private.run_installment_reminders()
returns int
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_today date := (now() at time zone 'America/Argentina/Buenos_Aires')::date;
  r record;
  v_last record;
  v_title text;
  v_body text;
  v_sent int := 0;
begin
  for r in
    select t.owner_id, count(*)::int as n, sum(t.amount) as total
    from public.transactions t
    join public.accounts a on a.id = t.account_id
    where t.status = 'scheduled' and t.installment_plan_id is not null and a.kind = 'credit_card'
      and t.statement_closing_on <= v_today
    group by t.owner_id
  loop
    begin
      if not private.recurring_push_ok(r.owner_id) then
        continue;
      end if;
      select l.due_on, l.meta into v_last
      from private.recurring_push_log l
      where l.kind = 'installment_ready' and l.ref_id = r.owner_id
      order by l.due_on desc limit 1;
      if found and v_last.due_on >= v_today - 2
         and (v_last.meta ->> 'n')::int is not distinct from r.n
         and (v_last.meta ->> 'total')::numeric is not distinct from r.total then
        -- Same count and total as the last push, less than 3 days ago (also covers the same day).
        continue;
      end if;
      insert into private.recurring_push_log (kind, ref_id, due_on, user_id, meta)
      values ('installment_ready', r.owner_id, v_today, r.owner_id, jsonb_build_object('n', r.n, 'total', r.total))
      on conflict do nothing;
      if not found then
        continue;
      end if;
      if private.recurring_hide_details(r.owner_id) then
        v_title := 'Tenés cuotas para confirmar';
        v_body := 'Abrí Moni para ver el detalle.';
      else
        v_title := case when r.n = 1 then 'Cuota lista para confirmar' else 'Cuotas listas para confirmar' end;
        v_body := case when r.n = 1 then 'Tenés 1 cuota lista para confirmar por ' else 'Tenés ' || r.n || ' cuotas listas para confirmar por ' end
                  || private.format_ars(r.total) || '.';
      end if;
      perform private.run_push_cron(
        jsonb_build_object(
          'kind', 'reminder',
          'title', v_title,
          'body', v_body,
          'audience', 'user',
          'user_id', r.owner_id,
          'url', '/cuentas?tab=cuotas&aviso=installments_due:' || r.n || ':' || round(r.total * 100)::bigint
        ),
        'recurring_push_enabled'
      );
      v_sent := v_sent + 1;
    exception when others then
      null;
    end;
  end loop;
  return v_sent;
end;
$$;
revoke all on function private.run_installment_reminders() from public, anon, authenticated;

-- 6. Own cron jobs (separate transactions from moni-recurring-reminders, which is left untouched) ------------------------------------------
do $$
begin
  if to_regclass('cron.job') is not null then
    perform cron.unschedule(j.jobid) from cron.job j where j.jobname in ('moni-budget-reminders', 'moni-installment-reminders');
    -- 12:05 UTC = 09:05 in Argentina.
    perform cron.schedule('moni-budget-reminders', '5 12 * * *', $job$ select private.run_budget_reminders() $job$);
    perform cron.schedule('moni-installment-reminders', '5 12 * * *', $job$ select private.run_installment_reminders() $job$);
  end if;
end $$;

commit;
