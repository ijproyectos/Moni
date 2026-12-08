-- Grupos: «Eliminar para todos» se permite aunque queden deudas pendientes, avisándole a cada integrante cuánto le quedó.
--
-- Pedido del producto: «No me deja eliminar grupos si tengo una deuda. Se le tiene que AVISAR al grupo, pero se tiene que poder
-- eliminar igual». Mismo criterio que el borrado de cuenta (20261217000100: «inmediato + notificación, sin bloqueo»).
--
-- Decisión de integridad del dinero: «eliminar para todos» sigue siendo un ARCHIVADO (groups.archived_at), nunca un borrado.
-- No se borra ni se modifica ningún gasto, división, pago, invitado ni movimiento personal: las deudas quedan registradas tal cual
-- en el historial del grupo, que cada integrante sigue pudiendo leer (get_my_hidden_and_archived_groups devuelve su saldo en my_net,
-- y el detalle del grupo archivado se sigue viendo). Además, cada otro integrante recibe UN aviso 'group_archived' con SU saldo neto
-- en el grupo (las dos libretas juntas: integrantes e invitados, la misma cuenta que group_open_balance_count): positivo = le deben,
-- negativo = debe, null = no le quedó nada pendiente. Un grupo archivado no admite pagos nuevos (como hasta ahora): las deudas
-- quedan como pendientes fuera de Moni, documentadas en el aviso y en el historial.
--
-- Cambios:
--   1. notifications.amount: 'group_archived' admite null o un monto distinto de cero (el signo es la dirección), igual que
--      'member_left'. Los demás tipos no cambian.
--   2. private.push_group_notice (desde 20261217000100, la última): el push de 'group_archived' dice el saldo cuando lo hay.
--      Con «ocultar detalles» sigue saliendo el texto genérico.
--   3. public.delete_group_for_all(p_group, p_name_confirmation, p_accept_open_balances): mismas reglas que archive_group_for_all
--      (solo administradores, nombre del grupo, no se puede con pagos informados sin confirmar), salvo que con
--      p_accept_open_balances = true las deudas pendientes ya no bloquean. Sin esa confirmación explícita sigue rechazándose con
--      'group_has_open_balances' (la app la manda solo después de mostrar las deudas y que la persona confirme).
--      Los pagos informados sin confirmar SIGUEN bloqueando: archivar congelaría un pago que alguien dice haber hecho y nadie podría
--      confirmarlo ni rechazarlo (las funciones de pagos rechazan grupos archivados).
--   public.archive_group_for_all NO cambia (la versión publicada de la app la sigue usando con su regla de siempre).
--
-- Aplicar DESPUÉS de 20261231000000, con respaldo previo. NO aplicada en producción.
-- Rollback: drop function public.delete_group_for_all(uuid, text, boolean); volver a crear private.push_group_notice desde
--   20261217000100; update public.notifications set amount = null where kind = 'group_archived'; y volver a crear
--   notifications_amount_check como en 20261217000100.

begin;

-- 1. notifications.amount ------------------------------------------------------------------------------------------------------
alter table public.notifications drop constraint notifications_amount_check;
alter table public.notifications add constraint notifications_amount_check check (
  (kind in ('join_request', 'join_approved', 'join_rejected', 'group_invitation', 'invitation_accepted', 'recurring_due',
            'expense_added') and amount is null)
  or (kind in ('member_left', 'group_archived') and (amount is null or amount <> 0))
  or (kind not in ('join_request', 'join_approved', 'join_rejected', 'group_invitation', 'invitation_accepted', 'recurring_due',
                   'group_archived', 'expense_added', 'member_left') and amount is not null and amount > 0));

-- 2. Push text ------------------------------------------------------------------------------------------------------------------
create or replace function private.push_group_notice()
returns trigger
language plpgsql
volatile
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_hide boolean;
  v_expense_push boolean;
  v_group text := private.clean_push_text(new.group_name);
  v_actor text := private.clean_push_text(new.actor_name);
  v_body text;
begin
  select coalesce(p.hide_details, false) into v_hide
  from (select 1) x left join public.notification_prefs p on p.user_id = new.user_id;
  if new.kind = 'expense_added' then
    select coalesce(e.expense_added_push, true) into v_expense_push
    from (select 1) x left join public.notice_prefs_extra e on e.user_id = new.user_id;
    if not v_expense_push then
      return new;
    end if;
  end if;
  if v_hide then
    v_body := case when new.kind = 'recurring_due' then 'Tenés un gasto recurrente para registrar' else 'Tenés un aviso de grupo' end;
  elsif new.kind = 'recurring_due' then
    v_body := 'Tenés un gasto recurrente para registrar: ' || private.clean_push_text(new.subject) || ' (' || v_group || ')';
  elsif new.kind = 'expense_added' then
    v_body := v_actor || ' te incluyó en un gasto de ' || v_group || ': ' || private.clean_push_text(new.subject);
  elsif new.kind = 'join_request' then
    v_body := v_actor || ' quiere entrar a ' || v_group;
  elsif new.kind = 'join_approved' then
    v_body := 'Ya sos parte de ' || v_group;
  elsif new.kind = 'group_invitation' then
    v_body := v_actor || ' te invitó a ' || v_group;
  elsif new.kind = 'invitation_accepted' then
    v_body := v_actor || ' aceptó entrar a ' || v_group;
  elsif new.kind = 'group_archived' then
    v_body := v_actor || ' eliminó el grupo ' || v_group || ' para todos';
    -- The amount is the recipient's own net in the group (see delete_group_for_all): positive = they are owed, negative = they owe.
    if new.amount is not null and new.amount <> 0 then
      v_body := v_body || '. Quedaron deudas pendientes: '
                || case when new.amount > 0 then 'te deben ' else 'debés ' end
                || private.push_amount(abs(new.amount)) || '.';
    end if;
  elsif new.kind = 'member_left' then
    v_body := v_actor || ' dejó de formar parte del ' || case when new.group_kind = 'viaje' then 'viaje ' else 'grupo ' end || v_group;
    -- v_hide is already false here (the "hide_details" branch above short-circuits before this one is reached).
    if new.amount is not null and new.amount <> 0 then
      -- El signo es la dirección: positivo (la persona que se fue tenía saldo a favor) = ahora se lo deben a "Ex integrante";
      -- negativo = "Ex integrante" se lo debe a quien recibe el aviso. Monto neto del grupo, no el saldo puntual con esta persona
      -- (ver cabecera de 20261217000100).
      v_body := v_body || '. Quedó ' || private.push_amount(abs(new.amount)) || ' pendiente: '
                || case when new.amount > 0 then 'se lo debés a Ex integrante.' else 'te lo debe Ex integrante.' end;
    end if;
  else
    v_body := 'Tu solicitud para entrar a ' || v_group || ' no fue aceptada';
  end if;
  begin
    perform private.run_push_cron(
      jsonb_build_object(
        'kind', 'reminder', 'title', 'Moni', 'body', v_body, 'audience', 'user', 'user_id', new.user_id,
        'url', case when new.kind = 'recurring_due' then '/grupos/' || new.group_id::text || '/recurrentes?aviso=' || new.id::text
                    when new.kind = 'expense_added' then '/grupos/' || new.group_id::text || '?aviso=' || new.id::text
                    else '/grupos/avisos?aviso=' || new.id::text end
      ),
      'group_notice_push_enabled'
    );
  exception when others then
    null;
  end;
  return new;
end;
$$;

-- 3. Delete (archive) for everybody, even with open balances once they were explicitly accepted ---------------------------------
create or replace function public.delete_group_for_all(
  p_group uuid,
  p_name_confirmation text,
  p_accept_open_balances boolean
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_name text;
  v_kind text;
  v_open int;
  v_notified int;
begin
  -- Locks the group (serializes with balance-changing writes) and requires an active membership.
  if public.lock_group_as_member(p_group) is not null then
    raise exception 'group_archived' using errcode = '55000';
  end if;
  if not public.is_group_owner(p_group) then
    raise exception 'not_group_admin' using errcode = '42501';
  end if;

  select g.name, g.kind into v_name, v_kind from public.groups g where g.id = p_group;
  if lower(btrim(coalesce(p_name_confirmation, ''))) <> lower(btrim(v_name)) then
    raise exception 'name_mismatch' using errcode = '22023';
  end if;

  -- Open balances no longer block, but only when the person saw them and confirmed (the app sends true after that).
  v_open := public.group_open_balance_count(p_group);
  if v_open > 0 and not coalesce(p_accept_open_balances, false) then
    raise exception 'group_has_open_balances' using errcode = '23514';
  end if;
  -- A payment somebody reported and nobody answered yet still blocks: archiving would freeze it (see the header).
  if exists (
    select 1 from public.payment_reports r where r.group_id = p_group and r.status = 'reported'
  ) then
    raise exception 'open_payment_reports' using errcode = '23514';
  end if;

  -- Archive, never delete: every expense, split, payment and guest record stays, so what people owe each other stays readable.
  update public.groups set archived_at = now() where id = p_group;
  update public.group_invites set revoked_at = now() where group_id = p_group and revoked_at is null;

  -- One notice for every OTHER active member, with their own net in the group (both ledgers, same lines as
  -- group_open_balance_count). Null when nothing is pending for them.
  with lines as (
    select r.user_id as person, r.net as amount
    from public.group_balance_rows(p_group) r
    union all
    select p.person_id, case p.role when 'payer' then p.amount else -p.amount end
    from public.group_guest_expense_parts p
    join public.group_guest_expenses e on e.id = p.expense_id
    where e.group_id = p_group and e.status = 'posted'
    union all
    select s.from_person, s.amount
    from public.group_guest_settlements s
    where s.group_id = p_group and s.status = 'posted'
    union all
    select s.to_person, -s.amount
    from public.group_guest_settlements s
    where s.group_id = p_group and s.status = 'posted'
  ),
  nets as (
    select l.person, round(sum(l.amount), 2) as net from lines l group by l.person
  )
  insert into public.notifications (user_id, kind, group_id, group_name, actor_id, actor_name, group_kind, amount)
  select m.user_id, 'group_archived', p_group, v_name, v_user, public.display_name_of(v_user), v_kind,
         nullif(coalesce(n.net, 0), 0)
  from public.group_members m
  left join nets n on n.person = m.user_id
  where m.group_id = p_group and m.left_at is null and m.user_id <> v_user;
  get diagnostics v_notified = row_count;

  return jsonb_build_object('status', 'archived', 'open_balances', v_open, 'notified', v_notified);
end;
$$;

revoke execute on function public.delete_group_for_all(uuid, text, boolean) from public, anon;
grant execute on function public.delete_group_for_all(uuid, text, boolean) to authenticated;

commit;
