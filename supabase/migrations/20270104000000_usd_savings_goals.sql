-- Metas de ahorro EN DÓLARES (USD), con el modelo recomendado: una meta en dólares reserva dentro de «Ahorros en dólares».
--
--   * Cada meta tiene su propia moneda (savings_goals.currency): ARS (como hasta ahora) o USD. Sin conversiones: una meta vive en su moneda
--     sin importar la moneda de visualización de la persona.
--   * Meta ARS: NO cambia (cuenta en pesos, egreso real al aportar). Ninguna de sus funciones se toca.
--   * Meta USD: sin cuenta. Su saldo es una parte de los ahorros en dólares (ahorro_entries USD): dólares libres para metas = ahorros en
--     dólares - lo asignado a metas USD activas, pausadas o cumplidas. Aportar solo ASIGNA (no mueve plata ni crea movimientos
--     personales); retirar libera. Si faltan dólares libres el aporte (o el monto inicial) puede sumarlos a Ahorros en el mismo paso
--     (p_add_to_savings), atómico.
--   * Funciones nuevas e independientes para USD (create/update/add/withdraw/void/set status), todas con el mismo bloqueo por persona y moneda
--     que Ahorros USD, así dos operaciones simultáneas no usan los mismos dólares.
--   * Un retiro de dólares de Ahorros (o gastar de ahorros en un viaje) y anular un aporte o saldo inicial en dólares no pueden dejar menos
--     que lo asignado a metas: disparador ahorro_entries_usd_guard (usd_assigned_to_goals).
--   * get_savings_overview y get_savings_plan_data devuelven la moneda de cada meta (y la overview, los dólares libres para metas).
--   * Los logros e insignias no se modifican: una meta en dólares cuenta como meta lograda; ningún cálculo en pesos las mezcla (la app
--     separa los totales por moneda).
--
-- Aditiva: las metas existentes quedan en ARS sin cambiar ningún dato. Aplicar DESPUÉS de 20270103000000, con respaldo previo.
-- NO aplicada en producción.
-- Rollback (solo válido sin metas USD): drop function public.create_usd_savings_goal(...), public.update_usd_savings_goal(...),
--   public.add_usd_goal_deposit(...), public.withdraw_usd_goal(...), public.void_usd_goal_movement(uuid), public.set_usd_goal_status(...),
--   public.usd_goals_assigned(uuid), public.usd_goals_free(uuid); drop trigger ahorro_entries_usd_guard on public.ahorro_entries;
--   drop function private.ahorro_usd_guard(); alter table public.savings_goals drop constraint savings_goals_currency_account_check,
--   alter column account_id set not null, drop column currency; y volver a crear get_savings_overview / get_savings_plan_data.

begin;

alter table public.savings_goals
  add column currency text not null default 'ARS' check (currency in ('ARS', 'USD')),
  alter column account_id drop not null,
  add constraint savings_goals_currency_account_check check ((currency = 'ARS') = (account_id is not null));

-- What the USD goals hold, and what is left of the dollar savings for them ------------------------------------------------------------
create or replace function public.usd_goals_assigned(p_owner uuid)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(sum(public.savings_goal_reserved(g.id)), 0)
  from public.savings_goals g
  where g.owner_id = p_owner and p_owner = (select auth.uid()) -- only ever about the caller
    and g.currency = 'USD' and g.status in ('active', 'paused', 'completed')
$$;

create or replace function public.usd_goals_free(p_owner uuid)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select public.ahorro_balance(p_owner, 'USD') - public.usd_goals_assigned(p_owner)
$$;
revoke execute on function public.usd_goals_assigned(uuid), public.usd_goals_free(uuid) from public, anon;
grant execute on function public.usd_goals_assigned(uuid), public.usd_goals_free(uuid) to authenticated;

-- Dollar savings cannot go below what the goals hold ------------------------------------------------------------------------------------
create or replace function private.ahorro_usd_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_assigned numeric;
  v_balance numeric;
  v_leaves numeric := 0;
begin
  if tg_op = 'INSERT' then
    if new.status = 'posted' and new.kind = 'withdrawal' then
      v_leaves := new.amount;
    end if;
  elsif old.status = 'posted' and new.status = 'voided' and old.kind in ('deposit', 'opening') then
    v_leaves := old.amount;
  end if;
  if v_leaves = 0 then
    return new;
  end if;
  v_assigned := public.usd_goals_assigned(new.owner_id);
  if v_assigned = 0 then
    return new;
  end if;
  v_balance := public.ahorro_balance(new.owner_id, 'USD');
  if v_balance - v_leaves < v_assigned then
    raise exception 'usd_assigned_to_goals' using errcode = '23514', detail = greatest(v_balance - v_assigned, 0)::text,
      hint = 'Esos dólares están asignados a tus metas.';
  end if;
  return new;
end;
$$;
revoke all on function private.ahorro_usd_guard() from public, anon, authenticated;
drop trigger if exists ahorro_entries_usd_guard on public.ahorro_entries;
create trigger ahorro_entries_usd_guard
before insert or update on public.ahorro_entries
for each row when (new.currency = 'USD')
execute function private.ahorro_usd_guard();

-- Create ------------------------------------------------------------------------------------------------------------------------------------
create or replace function public.create_usd_savings_goal(
  p_name text,
  p_icon text,
  p_target numeric,
  p_target_date date default null,
  p_initial numeric default null,
  p_frequency text default 'free',
  p_suggested numeric default null,
  p_remind boolean default false,
  p_first_reminder_on date default null,
  p_add_to_savings boolean default false,
  p_request_key uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner uuid := (select auth.uid());
  v_id uuid;
  v_today date := public.subscription_today();
  v_remind boolean := coalesce(p_remind, false) and coalesce(p_frequency, 'free') <> 'free';
  v_free numeric;
begin
  if v_owner is null then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if p_request_key is not null then
    select id into v_id from public.savings_goals where owner_id = v_owner and request_key = p_request_key;
    if found then
      return v_id;
    end if;
  end if;
  if p_target is null or p_target <= 0 or p_target >= 1000000000000 then
    raise exception 'invalid_amount' using errcode = '22023';
  end if;
  if p_frequency is null or p_frequency not in ('weekly', 'biweekly', 'monthly', 'free') then
    raise exception 'invalid_frequency' using errcode = '22023';
  end if;
  if p_suggested is not null and (p_suggested <= 0 or p_suggested >= 1000000000000) then
    raise exception 'invalid_amount' using errcode = '22023';
  end if;
  if p_initial is not null and (p_initial < 0 or p_initial >= 1000000000000) then
    raise exception 'invalid_amount' using errcode = '22023';
  end if;
  if p_target_date is not null and (p_target_date < v_today or p_target_date > v_today + 3650) then
    raise exception 'invalid_date' using errcode = '22023';
  end if;
  if v_remind and (p_first_reminder_on is null or p_first_reminder_on < v_today or p_first_reminder_on > v_today + 400) then
    raise exception 'invalid_date' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtext('ahorro:' || v_owner::text || ':USD'));

  insert into public.savings_goals (owner_id, name, icon, target_amount, currency, account_id, target_date, frequency,
                                    suggested_amount, remind, anchor_on, cycle, next_reminder_on, request_key)
  values (v_owner, btrim(p_name), p_icon, round(p_target, 2), 'USD', null, p_target_date, p_frequency,
          round(p_suggested, 2), v_remind, case when v_remind then p_first_reminder_on end, 0,
          case when v_remind then p_first_reminder_on end, p_request_key)
  returning id into v_id;

  if coalesce(p_initial, 0) > 0 then
    v_free := public.usd_goals_free(v_owner);
    if round(p_initial, 2) > v_free then
      if not coalesce(p_add_to_savings, false) then
        raise exception 'not_enough_free_usd' using errcode = '23514', detail = v_free::text;
      end if;
      -- The missing dollars are added to the dollar savings in the same step.
      perform public.create_ahorro_entry('USD', 'deposit', round(p_initial, 2) - greatest(v_free, 0), null,
                                         'Para la meta ' || btrim(p_name), null, null);
    end if;
    insert into public.savings_movements (owner_id, goal_id, kind, amount, occurred_on, note)
    values (v_owner, v_id, 'deposit', round(p_initial, 2), v_today, 'Monto inicial');
  end if;
  return v_id;
end;
$$;

-- Edit (the currency never changes) -----------------------------------------------------------------------------------------------------
create or replace function public.update_usd_savings_goal(
  p_goal uuid,
  p_name text,
  p_icon text,
  p_target numeric,
  p_target_date date,
  p_frequency text,
  p_suggested numeric,
  p_remind boolean,
  p_first_reminder_on date
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner uuid := (select auth.uid());
  g public.savings_goals%rowtype;
  v_today date := public.subscription_today();
  v_remind boolean := coalesce(p_remind, false) and coalesce(p_frequency, 'free') <> 'free';
  v_schedule_changed boolean;
begin
  if v_owner is null then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  select * into g from public.savings_goals where id = p_goal and owner_id = v_owner and currency = 'USD' for update;
  if not found then
    raise exception 'goal_not_found' using errcode = '23503';
  end if;
  if g.status = 'archived' then
    raise exception 'goal_archived' using errcode = '23514';
  end if;
  if p_target is null or p_target <= 0 or p_target >= 1000000000000 then
    raise exception 'invalid_amount' using errcode = '22023';
  end if;
  if p_frequency is null or p_frequency not in ('weekly', 'biweekly', 'monthly', 'free') then
    raise exception 'invalid_frequency' using errcode = '22023';
  end if;
  if p_suggested is not null and (p_suggested <= 0 or p_suggested >= 1000000000000) then
    raise exception 'invalid_amount' using errcode = '22023';
  end if;
  if p_target_date is not null and p_target_date < v_today - 3650 then
    raise exception 'invalid_date' using errcode = '22023';
  end if;
  v_schedule_changed := (v_remind <> g.remind) or (p_frequency <> g.frequency)
                        or (v_remind and p_first_reminder_on is not null
                            and p_first_reminder_on is distinct from g.next_reminder_on);
  if v_remind and v_schedule_changed and (p_first_reminder_on is null or p_first_reminder_on < v_today or p_first_reminder_on > v_today + 400) then
    raise exception 'invalid_date' using errcode = '22023';
  end if;
  update public.savings_goals
  set name = btrim(p_name), icon = p_icon, target_amount = round(p_target, 2),
      target_date = p_target_date, frequency = p_frequency, suggested_amount = round(p_suggested, 2),
      remind = v_remind,
      anchor_on = case when not v_remind then null when v_schedule_changed then p_first_reminder_on else anchor_on end,
      cycle = case when not v_remind or v_schedule_changed then 0 else cycle end,
      next_reminder_on = case when not v_remind then null
                              when v_schedule_changed then p_first_reminder_on
                              else next_reminder_on end,
      snoozed_until = case when not v_remind or v_schedule_changed then null else snoozed_until end
  where id = g.id;
end;
$$;

-- Add / withdraw / void ---------------------------------------------------------------------------------------------------------------------
create or replace function public.add_usd_goal_deposit(
  p_goal uuid,
  p_amount numeric,
  p_on date default null,
  p_note text default null,
  p_request_key uuid default null,
  p_add_to_savings boolean default false
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner uuid := (select auth.uid());
  g public.savings_goals%rowtype;
  v_today date := public.subscription_today();
  v_free numeric;
  v_id uuid;
begin
  if v_owner is null then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if p_request_key is not null then
    select id into v_id from public.savings_movements where owner_id = v_owner and request_key = p_request_key;
    if found then
      return v_id;
    end if;
  end if;
  select * into g from public.savings_goals where id = p_goal and owner_id = v_owner and currency = 'USD';
  if not found then
    raise exception 'goal_not_found' using errcode = '23503';
  end if;
  if p_amount is null or p_amount <= 0 or p_amount >= 1000000000000 then
    raise exception 'invalid_amount' using errcode = '22023';
  end if;
  if p_on is not null and (p_on > v_today or p_on < v_today - 400) then
    raise exception 'invalid_date' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtext('ahorro:' || v_owner::text || ':USD'));
  select * into g from public.savings_goals where id = p_goal for update;
  if g.status <> 'active' then
    raise exception 'goal_not_active' using errcode = '23514';
  end if;
  v_free := public.usd_goals_free(v_owner);
  if round(p_amount, 2) > v_free then
    if not coalesce(p_add_to_savings, false) then
      raise exception 'not_enough_free_usd' using errcode = '23514', detail = v_free::text;
    end if;
    perform public.create_ahorro_entry('USD', 'deposit', round(p_amount, 2) - greatest(v_free, 0), p_on,
                                       'Para la meta ' || g.name, null, null);
  end if;
  insert into public.savings_movements (owner_id, goal_id, kind, amount, occurred_on, note, request_key)
  values (v_owner, g.id, 'deposit', round(p_amount, 2), coalesce(p_on, v_today), nullif(btrim(p_note), ''), p_request_key)
  returning id into v_id;
  if g.remind and coalesce(g.snoozed_until, g.next_reminder_on) <= v_today then
    perform public.advance_goal_reminder(g.id);
  end if;
  return v_id;
end;
$$;

create or replace function public.withdraw_usd_goal(
  p_goal uuid,
  p_amount numeric,
  p_on date default null,
  p_note text default null,
  p_request_key uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner uuid := (select auth.uid());
  g public.savings_goals%rowtype;
  v_today date := public.subscription_today();
  v_id uuid;
begin
  if v_owner is null then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if p_request_key is not null then
    select id into v_id from public.savings_movements where owner_id = v_owner and request_key = p_request_key;
    if found then
      return v_id;
    end if;
  end if;
  select * into g from public.savings_goals where id = p_goal and owner_id = v_owner and currency = 'USD';
  if not found then
    raise exception 'goal_not_found' using errcode = '23503';
  end if;
  perform pg_advisory_xact_lock(hashtext('ahorro:' || v_owner::text || ':USD'));
  select * into g from public.savings_goals where id = p_goal for update;
  if g.status = 'archived' then
    raise exception 'goal_archived' using errcode = '23514';
  end if;
  if p_amount is null or p_amount <= 0 or p_amount >= 1000000000000 then
    raise exception 'invalid_amount' using errcode = '22023';
  end if;
  if p_on is not null and (p_on > v_today or p_on < v_today - 400) then
    raise exception 'invalid_date' using errcode = '22023';
  end if;
  if round(p_amount, 2) > public.savings_goal_reserved(g.id) then
    raise exception 'withdraw_exceeds_reserve' using errcode = '23514', detail = public.savings_goal_reserved(g.id)::text;
  end if;
  -- The dollars stay in Ahorros: the goal only lets them go.
  insert into public.savings_movements (owner_id, goal_id, kind, amount, occurred_on, note, request_key)
  values (v_owner, g.id, 'withdrawal', round(p_amount, 2), coalesce(p_on, v_today), nullif(btrim(p_note), ''), p_request_key)
  returning id into v_id;
  return v_id;
end;
$$;

create or replace function public.void_usd_goal_movement(p_movement uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner uuid := (select auth.uid());
  m public.savings_movements%rowtype;
  g public.savings_goals%rowtype;
  v_free numeric;
begin
  if v_owner is null then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  select * into m from public.savings_movements where id = p_movement and owner_id = v_owner;
  if not found then
    raise exception 'movement_not_found' using errcode = '23503';
  end if;
  select * into g from public.savings_goals where id = m.goal_id and currency = 'USD';
  if not found then
    raise exception 'movement_not_found' using errcode = '23503';
  end if;
  perform pg_advisory_xact_lock(hashtext('ahorro:' || v_owner::text || ':USD'));
  select * into g from public.savings_goals where id = m.goal_id for update;
  select * into m from public.savings_movements where id = p_movement for update;
  if m.status <> 'posted' then
    raise exception 'already_resolved' using errcode = '23514';
  end if;
  if g.status = 'archived' then
    raise exception 'goal_archived' using errcode = '23514';
  end if;
  if m.kind = 'deposit' then
    if m.amount > public.savings_goal_reserved(g.id) then
      raise exception 'reserve_would_be_negative' using errcode = '23514';
    end if;
  else
    -- Cancelling a withdrawal assigns those dollars to the goal again: they must be free.
    v_free := public.usd_goals_free(v_owner);
    if m.amount > v_free then
      raise exception 'not_enough_free_usd' using errcode = '23514', detail = v_free::text;
    end if;
  end if;
  update public.savings_movements set status = 'voided', voided_at = now() where id = m.id;
end;
$$;

create or replace function public.set_usd_goal_status(p_goal uuid, p_status text, p_release boolean default false)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner uuid := (select auth.uid());
  g public.savings_goals%rowtype;
  v_reserved numeric;
begin
  if v_owner is null then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if p_status is null or p_status not in ('active', 'paused', 'completed', 'archived') then
    raise exception 'invalid_status' using errcode = '22023';
  end if;
  select * into g from public.savings_goals where id = p_goal and owner_id = v_owner and currency = 'USD';
  if not found then
    raise exception 'goal_not_found' using errcode = '23503';
  end if;
  perform pg_advisory_xact_lock(hashtext('ahorro:' || v_owner::text || ':USD'));
  select * into g from public.savings_goals where id = p_goal for update;
  if g.status = p_status then
    return;
  end if;
  v_reserved := public.savings_goal_reserved(g.id);

  if p_status = 'active' then
    update public.savings_goals
    set status = 'active', paused_at = null, completed_at = null, archived_at = null,
        cycle = case when remind then public.savings_next_reminder_cycle(anchor_on, frequency, cycle, public.subscription_today() - 1) else cycle end,
        next_reminder_on = case when remind then public.savings_reminder_due_on(anchor_on, frequency,
                                  public.savings_next_reminder_cycle(anchor_on, frequency, cycle, public.subscription_today() - 1)) end,
        snoozed_until = null
    where id = g.id;
  elsif p_status = 'paused' then
    if g.status <> 'active' then
      raise exception 'invalid_transition' using errcode = '23514';
    end if;
    update public.savings_goals set status = 'paused', paused_at = now() where id = g.id;
  elsif p_status = 'completed' then
    if g.status = 'archived' then
      raise exception 'invalid_transition' using errcode = '23514';
    end if;
    if p_release and v_reserved > 0 then
      insert into public.savings_movements (owner_id, goal_id, kind, amount, occurred_on, note)
      values (v_owner, g.id, 'withdrawal', v_reserved, public.subscription_today(), 'Meta completada: reserva liberada');
    end if;
    update public.savings_goals set status = 'completed', completed_at = now(), snoozed_until = null where id = g.id;
  else
    if v_reserved > 0 then
      if not coalesce(p_release, false) then
        raise exception 'release_required' using errcode = '23514', detail = v_reserved::text;
      end if;
      insert into public.savings_movements (owner_id, goal_id, kind, amount, occurred_on, note)
      values (v_owner, g.id, 'withdrawal', v_reserved, public.subscription_today(), 'Meta archivada: reserva liberada');
    end if;
    update public.savings_goals set status = 'archived', archived_at = now(), snoozed_until = null where id = g.id;
  end if;
end;
$$;

revoke execute on function public.create_usd_savings_goal(text, text, numeric, date, numeric, text, numeric, boolean, date, boolean, uuid) from public, anon;
revoke execute on function public.update_usd_savings_goal(uuid, text, text, numeric, date, text, numeric, boolean, date) from public, anon;
revoke execute on function public.add_usd_goal_deposit(uuid, numeric, date, text, uuid, boolean) from public, anon;
revoke execute on function public.withdraw_usd_goal(uuid, numeric, date, text, uuid) from public, anon;
revoke execute on function public.void_usd_goal_movement(uuid) from public, anon;
revoke execute on function public.set_usd_goal_status(uuid, text, boolean) from public, anon;
grant execute on function public.create_usd_savings_goal(text, text, numeric, date, numeric, text, numeric, boolean, date, boolean, uuid) to authenticated;
grant execute on function public.update_usd_savings_goal(uuid, text, text, numeric, date, text, numeric, boolean, date) to authenticated;
grant execute on function public.add_usd_goal_deposit(uuid, numeric, date, text, uuid, boolean) to authenticated;
grant execute on function public.withdraw_usd_goal(uuid, numeric, date, text, uuid) to authenticated;
grant execute on function public.void_usd_goal_movement(uuid) to authenticated;
grant execute on function public.set_usd_goal_status(uuid, text, boolean) to authenticated;

-- Reads: each goal says its currency; the overview also gives the dollars still free for goals ------------------------------------------------
create or replace function public.get_savings_overview(p_today date default null)
returns json
language sql
stable
set search_path = ''
as $$
  with params as (select coalesce(p_today, public.subscription_today()) as today)
  select json_build_object(
    'today', (select today from params),
    'goals', coalesce((
      select json_agg(json_build_object(
        'id', g.id, 'name', g.name, 'icon', g.icon, 'target_amount', g.target_amount, 'currency', g.currency,
        'account_id', g.account_id, 'account_name', a.name, 'account_kind', a.kind,
        'account_usable', case when g.currency = 'USD' then true else (a.archived_at is null and a.kind <> 'credit_card') end,
        'target_date', g.target_date, 'frequency', g.frequency, 'suggested_amount', g.suggested_amount,
        'remind', g.remind, 'anchor_on', g.anchor_on, 'next_reminder_on', g.next_reminder_on,
        'snoozed_until', g.snoozed_until,
        'reminder_on', case when g.remind and g.status = 'active' then coalesce(g.snoozed_until, g.next_reminder_on) end,
        'status', g.status, 'reserved', public.savings_goal_reserved(g.id), 'created_at', g.created_at
      ) order by g.created_at)
      from public.savings_goals g
      left join public.accounts a on a.id = g.account_id
    ), '[]'::json),
    'accounts', coalesce((
      select json_agg(json_build_object(
        'id', a.id, 'name', a.name, 'kind', a.kind, 'archived', a.archived_at is not null,
        'balance', ab.balance, 'reserved', public.savings_account_reserved(a.id),
        'free', ab.balance - public.savings_account_reserved(a.id)
      ) order by a.created_at)
      from public.accounts a
      join public.account_balances ab on ab.account_id = a.id
      where a.kind <> 'credit_card'
        and (a.archived_at is null or exists (select 1 from public.savings_goals g where g.account_id = a.id))
    ), '[]'::json),
    'usd_savings', json_build_object(
      'balance', public.ahorro_balance((select auth.uid()), 'USD'),
      'assigned', public.usd_goals_assigned((select auth.uid())),
      'free', public.usd_goals_free((select auth.uid()))
    ),
    'movements', coalesce((
      select json_agg(x order by x.created_at desc) from (
        select m.id, m.goal_id, m.kind, m.amount, m.occurred_on, m.note, m.status, m.created_at
        from public.savings_movements m
        order by m.created_at desc
        limit 300
      ) x
    ), '[]'::json)
  );
$$;
revoke execute on function public.get_savings_overview(date) from public, anon;
grant execute on function public.get_savings_overview(date) to authenticated;

create or replace function public.get_savings_plan_data()
returns json
language sql
stable
set search_path = ''
as $$
  select json_build_object(
    'months', coalesce((
      select json_agg(json_build_object(
        'goal_id', x.goal_id, 'month', x.month,
        'deposited', x.deposited, 'withdrawn', x.withdrawn, 'released', x.released
      ) order by x.month, x.goal_id)
      from (
        select m.goal_id,
               date_trunc('month', m.occurred_on)::date as month,
               sum(case when m.kind = 'deposit' then m.amount else 0 end) as deposited,
               sum(case when m.kind = 'withdrawal'
                         and coalesce(m.note, '') not like 'Meta completada:%'
                         and coalesce(m.note, '') not like 'Meta archivada:%' then m.amount else 0 end) as withdrawn,
               sum(case when m.kind = 'withdrawal'
                         and (coalesce(m.note, '') like 'Meta completada:%'
                              or coalesce(m.note, '') like 'Meta archivada:%') then m.amount else 0 end) as released
        from public.savings_movements m
        where m.status = 'posted'
        group by m.goal_id, date_trunc('month', m.occurred_on)
      ) x
    ), '[]'::json),
    'goals', coalesce((
      select json_agg(json_build_object(
        'id', g.id, 'created_at', g.created_at, 'completed_at', g.completed_at,
        'archived_at', g.archived_at, 'paused_at', g.paused_at, 'currency', g.currency
      ) order by g.created_at)
      from public.savings_goals g
    ), '[]'::json)
  );
$$;

revoke execute on function public.get_savings_plan_data() from public, anon;
grant execute on function public.get_savings_plan_data() to authenticated;

commit;
