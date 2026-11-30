-- Eliminar cuenta: el aviso 'member_left' dice cuánto queda pendiente, y se arregla un FK que podía trabar el borrado.
--
-- 1. Aviso con el saldo. La decisión del producto es que el borrado sigue siendo inmediato e incondicional (no se bloquea por saldo
--    sin saldar): lo único que cambia es que el aviso a quienes se quedan en el grupo deje de ser un «X dejó de formar parte» genérico
--    cuando esa persona tenía plata de por medio. Ahora dice el monto y quién se lo debe a quién (en términos de «Ex integrante», el
--    estando a nombre de quien queda la deuda tal como ya se ve en get_group_balances/group_balance_rows).
--    El monto que se usa es el saldo neto de la persona en TODO el grupo (public.group_balance_rows(...).net: pagó - debía +
--    liquidado_saliente - liquidado_entrante), NO el saldo puntual entre esa persona y quien recibe el aviso. En un grupo de dos
--    integrantes da lo mismo (es el mismo número); en uno de tres o más es una aproximación: el aviso puede nombrar un monto distinto
--    al que esa persona en particular tenía con quien se fue. No se calculó el saldo par a par porque group_balance_rows ya resuelve
--    el neto por grupo y reutilizarlo es más seguro que inventar una fórmula nueva; separar el saldo par a par queda para otra vuelta
--    si hace falta más precisión.
--    notifications.amount ya admitía null para 'member_left' (y los demás avisos de grupo); ahora además admite un valor distinto de
--    cero (puede ser negativo: el signo es la dirección) solo para 'member_left'. Los demás tipos de aviso no cambian.
--
-- 2. trip_booking_participants.user_id (references auth.users(id) on delete no action) nunca se reapuntaba a "Ex integrante": a quien
--    quedó anotado como participante de una reserva de otra persona (sin ser su dueño) el borrado le fallaba con una violación de
--    clave foránea en el `delete from auth.users` final, y la transacción entera se revertía dejándolo sin poder borrar la cuenta
--    nunca. Se agrega la misma reasignación que ya existe para created_by/paid_by/from_user/etc. No se tocó trip_bookings.owner_id
--    (ese es "on delete cascade", no rompe el borrado; si hace falta conservar esas reservas compartidas en vez de perderlas al borrar
--    la cuenta de quien las creó, es un cambio aparte).
--
-- Mismo cuerpo que 20261216000000 con esos dos cambios. No toca datos existentes.
-- Aplicar con respaldo previo. Rollback: volver a crear private.delete_account_data y private.push_group_notice desde 20261216000000
--   y 20261210000000 respectivamente, y volver a crear notifications_amount_check sin el caso de 'member_left' con monto distinto de 0.

begin;

-- 1a. notifications.amount: 'member_left' ahora puede llevar un monto (positivo o negativo; el signo es la dirección) además de null.
alter table public.notifications drop constraint notifications_amount_check;
alter table public.notifications add constraint notifications_amount_check check (
  (kind in ('join_request', 'join_approved', 'join_rejected', 'group_invitation', 'invitation_accepted', 'recurring_due',
            'group_archived', 'expense_added') and amount is null)
  or (kind = 'member_left' and (amount is null or amount <> 0))
  or (kind not in ('join_request', 'join_approved', 'join_rejected', 'group_invitation', 'invitation_accepted', 'recurring_due',
                   'group_archived', 'expense_added', 'member_left') and amount is not null and amount > 0));

-- 1b. El texto del push de 'member_left' nombra el monto y la dirección cuando el aviso trae uno.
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
  elsif new.kind = 'member_left' then
    v_body := v_actor || ' dejó de formar parte del ' || case when new.group_kind = 'viaje' then 'viaje ' else 'grupo ' end || v_group;
    -- v_hide is already false here (the "hide_details" branch above short-circuits before this one is reached).
    if new.amount is not null and new.amount <> 0 then
      -- El signo es la dirección: positivo (la persona que se fue tenía saldo a favor) = ahora se lo deben a "Ex integrante";
      -- negativo = "Ex integrante" se lo debe a quien recibe el aviso. Monto neto del grupo, no el saldo puntual con esta persona
      -- (ver cabecera de esta migración).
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

-- 2. Borrado de cuenta: el aviso 'member_left' lleva el saldo neto de quien se fue, y se reasigna trip_booking_participants.user_id.
create or replace function private.delete_account_data(p_user uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_ghost uuid;
  v_first text;
  g record;
  v_next uuid;
  v_dead uuid[] := '{}';
  v_gid uuid;
  v_files jsonb := '[]'::jsonb;
  v_left int := 0;
  v_deleted int := 0;
  v_dead_files jsonb;
  v_archived int := 0;
  v_net numeric;
begin
  -- One deletion per person at a time (a double tap or a retry waits for the first one).
  perform pg_advisory_xact_lock(hashtextextended('delete_account:' || p_user::text, 0));

  -- Idempotent: nothing left to do if the account is already gone.
  if not exists (select 1 from auth.users u where u.id = p_user) then
    return jsonb_build_object('status', 'already_deleted', 'storage', '[]'::jsonb);
  end if;

  select nullif(btrim(split_part(coalesce(p.display_name, ''), ' ', 1)), '') into v_first
  from public.profiles p where p.id = p_user;
  v_first := left(regexp_replace(coalesce(v_first, 'Alguien'), '[[:cntrl:]]', '', 'g'), 40);

  v_ghost := gen_random_uuid();
  insert into auth.users (id, raw_user_meta_data)
  values (v_ghost, jsonb_build_object('full_name', 'Ex integrante'));
  update public.profiles set display_name = 'Ex integrante', avatar_url = null where id = v_ghost;
  insert into private.deleted_account_ghosts (ghost_id) values (v_ghost);

  -- Invitations and requests that involve the person are not financial history: they go (with the notices that point at them).
  delete from public.notifications n
  where n.invitation_id in (select i.id from public.group_invitations i where i.invited_user = p_user or i.invited_by = p_user)
     or n.request_id in (select r.id from public.group_join_requests r where r.user_id = p_user);
  delete from public.group_invitations where invited_user = p_user or invited_by = p_user;
  delete from public.group_join_requests where user_id = p_user;

  -- Leave every group and trip: hand the administration over, tell whoever stays (with the balance they are left holding, if any).
  for g in
    select m.group_id, m.role, gr.name, gr.kind
    from public.group_members m
    join public.groups gr on gr.id = m.group_id
    where m.user_id = p_user and m.left_at is null
    order by m.group_id
    for update of m
  loop
    if not exists (
      select 1 from public.group_members o where o.group_id = g.group_id and o.user_id <> p_user and o.left_at is null
    ) then
      v_dead := v_dead || g.group_id;
      continue;
    end if;
    if g.role = 'owner' and not exists (
      select 1 from public.group_members o
      where o.group_id = g.group_id and o.user_id <> p_user and o.left_at is null and o.role = 'owner'
    ) then
      -- Deterministic and safe: the member who has been in the group the longest; the id breaks a tie.
      select o.user_id into v_next
      from public.group_members o
      where o.group_id = g.group_id and o.user_id <> p_user and o.left_at is null
      order by o.joined_at asc, o.user_id asc
      limit 1;
      update public.group_members set role = 'owner' where group_id = g.group_id and user_id = v_next;
    end if;
    -- Net balance of the person in THIS group (paid - owed + settled_out - settled_in), computed before anything is re-pointed to
    -- the ghost. Group-wide, not pairwise with each recipient (see the migration header for why).
    select r.net into v_net from public.group_balance_rows(g.group_id) r where r.user_id = p_user;
    insert into public.notifications (user_id, kind, group_id, group_name, actor_id, actor_name, group_kind, amount)
    select o.user_id, 'member_left', g.group_id, g.name, v_ghost, v_first, g.kind,
           case when coalesce(v_net, 0) = 0 then null else v_net end
    from public.group_members o
    where o.group_id = g.group_id and o.user_id <> p_user and o.left_at is null;
    v_left := v_left + 1;
  end loop;

  -- The person is out of every group before anything is re-pointed.
  update public.group_members set left_at = now() where user_id = p_user and left_at is null;

  -- The split rows are immutable on purpose (no app or user can edit them). This one transaction, which keeps every amount exactly as
  -- it was and only changes WHO the row names, lifts the guard on that table and puts it back before it ends.
  alter table public.shared_expense_splits disable trigger shared_expense_splits_immutable;

  -- Everything the person did in shared spaces now belongs to "Ex integrante": ledger, debts and history stay exactly as they were.
  update public.group_guest_expenses set created_by = v_ghost where created_by = p_user;
  update public.group_guest_settlements set created_by = v_ghost where created_by = p_user;
  update public.group_guests set created_by = v_ghost where created_by = p_user;
  update public.group_guests set linked_user_id = v_ghost where linked_user_id = p_user;
  update public.group_invites set created_by = v_ghost where created_by = p_user;
  update public.group_join_requests set resolved_by = v_ghost where resolved_by = p_user;
  update public.group_members set user_id = v_ghost where user_id = p_user;
  update public.group_recurring_expenses set created_by = v_ghost where created_by = p_user;
  update public.group_recurring_expenses set paid_by = v_ghost where paid_by = p_user;
  update public.group_recurring_occurrences set resolved_by = v_ghost where resolved_by = p_user;
  update public.group_recurring_participants set user_id = v_ghost where user_id = p_user;
  update public.group_trips set updated_by = v_ghost where updated_by = p_user;
  update public.groups set created_by = v_ghost where created_by = p_user;
  update public.payment_reports set from_user = v_ghost where from_user = p_user;
  update public.payment_reports set to_user = v_ghost where to_user = p_user;
  update public.settlements set created_by = v_ghost where created_by = p_user;
  update public.settlements set from_user = v_ghost where from_user = p_user;
  update public.settlements set to_user = v_ghost where to_user = p_user;
  update public.shared_expense_splits set user_id = v_ghost where user_id = p_user;
  update public.shared_expenses set created_by = v_ghost where created_by = p_user;
  update public.shared_expenses set paid_by = v_ghost where paid_by = p_user;
  -- A trip-booking seat (references auth.users with ON DELETE NO ACTION): without this, the final delete from auth.users below
  -- would fail with a foreign-key violation for anyone added as a participant on someone else's shared booking, rolling back the
  -- whole deletion. Same pattern as the other shared-table columns above.
  update public.trip_booking_participants set user_id = v_ghost where user_id = p_user;
  -- Notices other people already have that were caused by this person keep their meaning but not the name.
  update public.notifications set actor_id = v_ghost, actor_name = 'Ex integrante' where actor_id = p_user;

  -- Files in Storage: anything personal the person uploaded (any bucket except the shared group photos) is returned to be removed; the
  -- group photos they uploaded to groups that stay keep existing (they belong to the group) but no longer name them as the owner.
  if to_regclass('storage.objects') is not null
     and exists (select 1 from information_schema.columns c where c.table_schema = 'storage' and c.table_name = 'objects' and c.column_name = 'owner_id') then
    execute 'select coalesce(jsonb_agg(jsonb_build_object(''bucket'', o.bucket_id, ''name'', o.name)), ''[]''::jsonb)
             from storage.objects o where o.owner_id = $1 and o.bucket_id <> ''group-photos'''
      into v_files using p_user::text;
    execute 'update storage.objects set owner_id = null where owner_id = $1 and bucket_id = ''group-photos''' using p_user::text;
  end if;
  if to_regclass('storage.objects') is not null
     and exists (select 1 from information_schema.columns c where c.table_schema = 'storage' and c.table_name = 'objects' and c.column_name = 'owner') then
    execute 'update storage.objects set owner = null where owner = $1 and bucket_id = ''group-photos''' using p_user;
  end if;

  -- The account itself: Auth user and, by cascade, every personal row (profile, movements, payment methods, savings, goals,
  -- trips, categories, notices, preferences, push tokens, linked services, Plus, support…).
  delete from auth.users where id = p_user;

  -- Groups left without members: delete them whole, unless somebody who left earlier still has personal movements tied to them
  -- (then they are only archived: other people's movements are never touched).
  foreach v_gid in array v_dead loop
    if exists (
      select 1 from public.transactions t
      where t.shared_expense_id in (select e.id from public.shared_expenses e where e.group_id = v_gid)
         or t.settlement_id in (select s.id from public.settlements s where s.group_id = v_gid)
         or t.payment_report_id in (select r.id from public.payment_reports r where r.group_id = v_gid)
    ) then
      update public.groups set archived_at = coalesce(archived_at, now()) where id = v_gid;
      v_archived := v_archived + 1;
      continue;
    end if;
    if to_regclass('storage.objects') is not null then
      execute 'select coalesce(jsonb_agg(jsonb_build_object(''bucket'', o.bucket_id, ''name'', o.name)), ''[]''::jsonb)
               from storage.objects o where o.bucket_id = ''group-photos'' and split_part(o.name, ''/'', 1) = $1'
        into v_dead_files using v_gid::text;
      v_files := v_files || v_dead_files;
    end if;
    delete from public.notifications n
    where n.group_id = v_gid
       or n.expense_id in (select e.id from public.shared_expenses e where e.group_id = v_gid)
       or n.report_id in (select r.id from public.payment_reports r where r.group_id = v_gid)
       or n.occurrence_id in (select o.id from public.group_recurring_occurrences o where o.group_id = v_gid)
       or n.invitation_id in (select i.id from public.group_invitations i where i.group_id = v_gid)
       or n.request_id in (select r.id from public.group_join_requests r where r.group_id = v_gid);
    delete from public.payment_reports where group_id = v_gid;
    delete from public.settlements where group_id = v_gid;
    delete from public.shared_expense_splits where group_id = v_gid;
    delete from public.group_recurring_occurrences where group_id = v_gid;
    delete from public.group_recurring_participants where group_id = v_gid;
    delete from public.group_recurring_expenses where group_id = v_gid;
    delete from public.shared_expenses where group_id = v_gid;
    delete from public.group_guest_expenses where group_id = v_gid;
    delete from public.group_guest_settlements where group_id = v_gid;
    delete from public.group_guests where group_id = v_gid;
    delete from public.group_invitations where group_id = v_gid;
    -- A join request points at the invite (code) it used: requests go BEFORE the invites.
    delete from public.group_join_requests where group_id = v_gid;
    delete from public.group_invites where group_id = v_gid;
    delete from public.group_trips where group_id = v_gid;
    -- Shared expenses are already gone, so these bookings have no payments left to protect.
    delete from public.trip_booking_participants where booking_id in (select b.id from public.trip_bookings b where b.group_id = v_gid);
    delete from public.trip_bookings where group_id = v_gid;
    delete from public.group_members where group_id = v_gid;
    delete from public.groups where id = v_gid;
    v_deleted := v_deleted + 1;
  end loop;

  alter table public.shared_expense_splits enable trigger shared_expense_splits_immutable;

  -- A stand-in nobody ended up needing (no groups, or every group was deleted) is removed too.
  begin
    delete from auth.users where id = v_ghost;
    delete from private.deleted_account_ghosts where ghost_id = v_ghost;
  exception when foreign_key_violation then
    null;
  end;

  return jsonb_build_object(
    'status', 'deleted',
    'storage', v_files,
    'groups_left', v_left,
    'groups_deleted', v_deleted,
    'groups_archived', v_archived
  );
end;
$$;

commit;
