-- WhatsApp: recurring items behind an explicit confirmation (create a fixed expense / subscription, mark a fixed
-- expense as paid). Moni never writes on the first message: the Edge Function stores ONE pending action here, sends
-- "Confirmar / Cancelar" buttons, and only the tap on "Confirmar" runs the existing RPC as the linked user.
--
--   * public.whatsapp_pending_actions: one row per proposed action. kind + validated payload (the Edge Function
--     validates it; the table only bounds shape and size), status pending|confirmed|cancelled|expired, expires_at
--     10 minutes after creation. RLS on, no policies, every privilege revoked: service_role only.
--   * create_whatsapp_pending_action(user, kind, payload): service_role only. A new proposal cancels the user's
--     previous pending ones (one open question at a time) and prunes rows older than 7 days.
--   * claim_whatsapp_pending_action(id, user, decision): service_role only. The ONLY transition out of 'pending':
--     a single UPDATE ... RETURNING guarded by owner, status and expiry, so a button pressed twice (or a redelivered
--     webhook) executes once. Returns the kind + payload on success, no row otherwise (unknown id, foreign id,
--     already used, expired: all indistinguishable to the caller). Expired rows are flipped to 'expired' lazily.
--
-- Additive. Apply with a backup first. NOT applied in production.
-- Rollback: drop function public.create_whatsapp_pending_action(uuid, text, jsonb),
--   public.claim_whatsapp_pending_action(uuid, uuid, text); drop table public.whatsapp_pending_actions;

begin;

create table public.whatsapp_pending_actions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  kind text not null check (kind in ('fixed_create', 'subscription_create', 'fixed_pay')),
  payload jsonb not null check (jsonb_typeof(payload) = 'object' and pg_column_size(payload) <= 4000),
  status text not null default 'pending' check (status in ('pending', 'confirmed', 'cancelled', 'expired')),
  expires_at timestamptz not null default now() + interval '10 minutes',
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  check ((status = 'pending') = (resolved_at is null))
);

create index whatsapp_pending_actions_user_idx on public.whatsapp_pending_actions (user_id, status, created_at desc);

alter table public.whatsapp_pending_actions enable row level security;
revoke all on table public.whatsapp_pending_actions from public, anon, authenticated;
grant select, insert, update, delete on table public.whatsapp_pending_actions to service_role;

create or replace function public.create_whatsapp_pending_action(p_user uuid, p_kind text, p_payload jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  delete from public.whatsapp_pending_actions where created_at < now() - interval '7 days';
  update public.whatsapp_pending_actions
     set status = 'cancelled', resolved_at = now()
   where user_id = p_user and status = 'pending';
  insert into public.whatsapp_pending_actions (user_id, kind, payload)
  values (p_user, p_kind, p_payload)
  returning id into v_id;
  return v_id;
end;
$$;

create or replace function public.claim_whatsapp_pending_action(p_id uuid, p_user uuid, p_decision text)
returns table (kind text, payload jsonb)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_decision not in ('confirmed', 'cancelled') then
    raise exception 'invalid_decision' using errcode = '22023';
  end if;
  -- Lazy expiry: an old pending row is closed, never executed.
  update public.whatsapp_pending_actions a
     set status = 'expired', resolved_at = now()
   where a.id = p_id and a.user_id = p_user and a.status = 'pending' and a.expires_at <= now();
  return query
    update public.whatsapp_pending_actions a
       set status = p_decision, resolved_at = now()
     where a.id = p_id and a.user_id = p_user and a.status = 'pending' and a.expires_at > now()
    returning a.kind, a.payload;
end;
$$;

revoke execute on function public.create_whatsapp_pending_action(uuid, text, jsonb) from public, anon, authenticated;
revoke execute on function public.claim_whatsapp_pending_action(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.create_whatsapp_pending_action(uuid, text, jsonb) to service_role;
grant execute on function public.claim_whatsapp_pending_action(uuid, uuid, text) to service_role;

commit;
