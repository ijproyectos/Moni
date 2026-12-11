-- Third slice of the WhatsApp integration: self-service linking of a phone number to a Moni account (Plus).
--
-- Flow: the signed-in Plus user asks for a short code in the app (request_whatsapp_link_code), then texts
-- "VINCULAR <code>" to Moni's WhatsApp number. Whichever transport receives it (Meta or Twilio) hands the message to
-- supabase/functions/_shared/whatsappExpense.ts, which calls consume_whatsapp_link_code (service_role only) with the
-- sender's wa_id. Proof of ownership of the number is "this number sent a code that only this signed-in user was
-- shown".
--
--   * public.whatsapp_link_codes: at most ONE row per user (user_id is the primary key), so asking for a new code
--     replaces the previous one (invalidates it). Only the sha256 hash of the code is stored. 10 minute expiry,
--     single use (used_at). RLS on, no policies, every privilege revoked: reachable only through the RPCs below.
--   * public.whatsapp_link_attempts: one row per FAILED "VINCULAR" attempt per sender number; the Edge Function counts
--     them (max 5 per hour) before even looking at the code, so the 8-character code cannot be brute-forced.
--     service_role only. Old rows are pruned by consume_whatsapp_link_code.
--   * request_whatsapp_link_code(): authenticated + active Plus. Refuses when the caller is already linked
--     ('already_linked'). Returns the plain code and its expiry; the code is never readable again.
--   * whatsapp_link_status(): { linked, phone_last4, linked_at } of the caller only.
--   * unlink_whatsapp(): deletes the caller's own whatsapp_links row (and any pending code). Idempotent.
--   * consume_whatsapp_link_code(code, wa_id): service_role only. Atomic: validates (unused, not expired), refuses
--     a number already linked to anyone ('wa_taken') or a user already linked to a number ('user_linked'), inserts
--     whatsapp_links and marks the code used. Returns one of 'linked' | 'invalid' | 'wa_taken' | 'user_linked'.
--     Unknown / expired / used codes are all 'invalid' so nothing leaks about which codes exist.
--
-- whatsapp_links itself is unchanged (still service_role only for direct access; deleting a user cascades to all
-- the tables here). One transaction.
-- Apply AFTER 20261128000000_whatsapp_expense_loading.sql and 20261106000000_moni_plus.sql
-- (needs is_plus_user from 20261112000000_mp_expense_autoimport.sql).
-- Rollback:
--   drop function public.request_whatsapp_link_code(), public.whatsapp_link_status(), public.unlink_whatsapp(),
--     public.consume_whatsapp_link_code(text, text);
--   drop table public.whatsapp_link_attempts, public.whatsapp_link_codes;

begin;

create table public.whatsapp_link_codes (
  user_id uuid primary key references auth.users (id) on delete cascade,
  code_hash text not null unique check (char_length(code_hash) = 64),
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);

alter table public.whatsapp_link_codes enable row level security;
revoke all on table public.whatsapp_link_codes from public, anon, authenticated;

create table public.whatsapp_link_attempts (
  id bigint generated always as identity primary key,
  wa_id text not null check (char_length(wa_id) between 1 and 20),
  attempted_at timestamptz not null default now()
);

create index whatsapp_link_attempts_wa_idx on public.whatsapp_link_attempts (wa_id, attempted_at desc);

alter table public.whatsapp_link_attempts enable row level security;
revoke all on table public.whatsapp_link_attempts from public, anon, authenticated;
grant select, insert, delete on table public.whatsapp_link_attempts to service_role;

-- User RPCs ----------------------------------------------------------------------------------------------------------

create or replace function public.request_whatsapp_link_code()
returns table (code text, expires_at timestamptz)
language plpgsql
volatile
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  -- No 0/O/1/I/L: easy to read and to type on a phone.
  v_alphabet constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  v_uid uuid := (select auth.uid());
  v_code text;
  v_bytes bytea;
  v_expires timestamptz := now() + interval '10 minutes';
  v_attempt int;
  i int;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;
  if not public.is_plus_user(v_uid) then
    raise exception 'plus_required' using errcode = '54000';
  end if;
  if exists (select 1 from public.whatsapp_links l where l.user_id = v_uid) then
    raise exception 'already_linked' using errcode = '23505';
  end if;

  for v_attempt in 1..5 loop
    v_bytes := extensions.gen_random_bytes(8);
    v_code := '';
    for i in 0..7 loop
      v_code := v_code || substr(v_alphabet, (get_byte(v_bytes, i) % 31) + 1, 1);
    end loop;
    begin
      -- One row per user: a new code replaces (invalidates) the previous one, used or not.
      insert into public.whatsapp_link_codes as c (user_id, code_hash, expires_at, used_at, created_at)
      values (v_uid, encode(sha256(convert_to(v_code, 'UTF8')), 'hex'), v_expires, null, now())
      on conflict (user_id) do update
        set code_hash = excluded.code_hash, expires_at = excluded.expires_at, used_at = null, created_at = now();
      return query select v_code, v_expires;
      return;
    exception when unique_violation then
      null; -- hash collision with another user's code: practically impossible, draw again
    end;
  end loop;

  raise exception 'code_unavailable' using errcode = '55000';
end;
$$;

create or replace function public.whatsapp_link_status()
returns table (linked boolean, phone_last4 text, linked_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_uid uuid := (select auth.uid());
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;
  return query
    select true, right(l.wa_id, 4), l.linked_at
    from public.whatsapp_links l
    where l.user_id = v_uid;
  if not found then
    return query select false, null::text, null::timestamptz;
  end if;
end;
$$;

create or replace function public.unlink_whatsapp()
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;
  delete from public.whatsapp_links where user_id = v_uid;
  delete from public.whatsapp_link_codes where user_id = v_uid;
end;
$$;

-- Service RPC (called by the WhatsApp Edge Functions with the service role) ----------------------------------------

create or replace function public.consume_whatsapp_link_code(p_code text, p_wa_id text)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_hash text := encode(sha256(convert_to(coalesce(p_code, ''), 'UTF8')), 'hex');
  v_user uuid;
begin
  delete from public.whatsapp_link_attempts where attempted_at < now() - interval '1 day';

  -- Row lock: two numbers racing for the same code cannot both win.
  select c.user_id into v_user
  from public.whatsapp_link_codes c
  where c.code_hash = v_hash and c.used_at is null and c.expires_at > now()
  for update;
  if v_user is null then
    return 'invalid';
  end if;

  if exists (select 1 from public.whatsapp_links l where l.wa_id = p_wa_id) then
    return 'wa_taken';
  end if;
  if exists (select 1 from public.whatsapp_links l where l.user_id = v_user) then
    return 'user_linked';
  end if;

  begin
    insert into public.whatsapp_links (user_id, wa_id) values (v_user, p_wa_id);
  exception when unique_violation then
    return 'wa_taken';
  end;
  update public.whatsapp_link_codes set used_at = now() where user_id = v_user;
  return 'linked';
end;
$$;

revoke execute on function public.request_whatsapp_link_code() from public, anon;
revoke execute on function public.whatsapp_link_status() from public, anon;
revoke execute on function public.unlink_whatsapp() from public, anon;
revoke execute on function public.consume_whatsapp_link_code(text, text) from public, anon, authenticated;
grant execute on function public.request_whatsapp_link_code() to authenticated;
grant execute on function public.whatsapp_link_status() to authenticated;
grant execute on function public.unlink_whatsapp() to authenticated;
grant execute on function public.consume_whatsapp_link_code(text, text) to service_role;

commit;
