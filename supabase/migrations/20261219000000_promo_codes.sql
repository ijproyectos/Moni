-- Real promo codes for Moni Plus: generated one at a time by an admin, single-use, locked to whoever redeems
-- them first. Replaces "every code is the same hardcoded word" with per-code rows, while keeping that old
-- hardcoded code working forever as a fallback (it may already be shared with people).
--
--   * public.promo_codes: one row per generated code. code_hash is the sha256 of the normalized code (same
--     normalization public.redeem_promo_code already used: lowercase, strip everything but [a-z0-9]) -- the
--     plaintext is NEVER stored. A code is redeemable while redeemed_by is null and revoked_at is null; once
--     redeemed (by anyone) or revoked, public.redeem_promo_code's new lookup stops matching it, for good -- unlike
--     the old hardcoded code, there is no idempotent retry here. RLS on, no grants at all: only SECURITY DEFINER
--     functions touch this table (same lockdown as promo_redemptions).
--   * public.plus_entitlements gains two columns: auto_renew (true while a 'monthly' code keeps extending itself)
--     and cancelled_at (set together with auto_renew = false the moment an admin cuts it, or the person's own
--     Mercado Pago subscription is cancelled -- plumbing for that is NOT part of this migration). expires_at stays
--     NOT NULL; "infinite" Plus is a far-future sentinel (c_infinite below, year 9999), never an actual NULL, so
--     every existing `expires_at > now()` / `is_plus()` check keeps working unmodified. Treat that exact timestamp
--     as "this is the infinite marker", not as a real expiry date, anywhere new code reads this column.
--   * public.redeem_promo_code(p_code): unchanged signature and contract. It now tries public.promo_codes FIRST
--     (by the same code hash); on a match it grants Plus according to that row's duration_kind:
--       - 'temporal': duration_days (admin-chosen, 1-365) added on top of any time left, like the old code did.
--       - 'monthly' : 30 days, and auto_renew = true (see the renewal cron shipped in the next migration).
--       - 'infinite': expires_at jumps straight to c_infinite, auto_renew stays false (nothing to renew).
--     Redeeming any of these also clears cancelled_at (a fresh grant un-cancels a previous cut). If no row in
--     promo_codes matches, it falls through to the ORIGINAL hardcoded-hash logic, copied verbatim below -- same
--     30-day flat grant, same "redeeming the same code twice just returns the current expiry" behavior. The
--     10-failures-per-hour throttle (promo_redeem_attempts) is shared by both paths and recorded at most ONCE per
--     call: a miss in promo_codes is not an attempt by itself, only falling all the way through to a failed
--     legacy comparison is.
--   * public.admin_generate_promo_code(p_admin_email, p_duration_kind, p_duration_days): generates a random
--     human-shareable code (12 characters from a 31-symbol alphabet that drops 0/O/1/I/L to avoid misreads,
--     formatted XXXX-XXXX-XXXX), stores only its hash, and returns the PLAINTEXT once -- the admin must copy it
--     immediately, Moni never shows it again. Lives in `public` (not `private`, despite that being the more
--     locked-down schema this repo otherwise prefers for admin-only helpers) because PostgREST only exposes the
--     `public` schema in this project (supabase/config.toml: schemas = ["public"]) and the admin-panel Edge
--     Function reaches every admin RPC through `admin.rpc(...)`, exactly like admin_apply_suspension and the rest
--     of the admin_* functions already do. It is locked down the same way they are: SECURITY DEFINER, EXECUTE
--     revoked from public/anon/authenticated, granted to service_role only -- unreachable from the client.
--   * public.admin_cut_plus(p_user): "cortar Plus" right now, whatever granted it (promo, mercadopago, any
--     duration kind). Sets expires_at = now(), auto_renew = false, cancelled_at = now() in one update. Returns
--     false (no-op) when the user never had an entitlement row, so the caller can tell "nothing to cut" apart
--     from "cut".
--
-- Wrapped in one transaction. Apply AFTER 20261218000100_delete_account_voided_guard.sql.
-- Rollback:
--   drop function public.admin_cut_plus(uuid), public.admin_generate_promo_code(text, text, int);
--   -- then restore public.redeem_promo_code(text) to the body in 20261106000000_moni_plus.sql;
--   alter table public.plus_entitlements drop column cancelled_at, drop column auto_renew;
--   drop table public.promo_codes;

begin;

-- promo_codes ---------------------------------------------------------------------------------------

create table public.promo_codes (
  id uuid primary key default gen_random_uuid(),
  code_hash text not null unique,
  duration_kind text not null check (duration_kind in ('temporal', 'monthly', 'infinite')),
  -- Required and bounded for 'temporal', and only for 'temporal': the other two kinds carry a fixed duration
  -- rule (30 days renewing, or the infinite sentinel), so duration_days must stay null for them.
  duration_days int check (
    (duration_kind = 'temporal' and duration_days between 1 and 365) or
    (duration_kind <> 'temporal' and duration_days is null)
  ),
  created_by_admin_email text not null check (char_length(created_by_admin_email) between 3 and 320),
  created_at timestamptz not null default now(),
  redeemed_by uuid references auth.users (id) on delete set null,
  redeemed_at timestamptz,
  revoked_at timestamptz,
  check ((redeemed_by is null) = (redeemed_at is null))
);

create index promo_codes_redeemed_by_idx on public.promo_codes (redeemed_by) where redeemed_by is not null;

alter table public.promo_codes enable row level security;
revoke all on table public.promo_codes from public, anon, authenticated;

comment on table public.promo_codes is
  'Single-use Moni Plus codes generated by an admin. Plaintext is never stored. Service role / SECURITY DEFINER only.';

-- plus_entitlements: auto-renew + cut ----------------------------------------------------------------

alter table public.plus_entitlements
  add column auto_renew boolean not null default false,
  add column cancelled_at timestamptz;

comment on column public.plus_entitlements.auto_renew is
  'True while a ''monthly'' promo code keeps extending this entitlement 30 days at a time (see the renewal cron).';
comment on column public.plus_entitlements.cancelled_at is
  'Set together with auto_renew = false the moment an admin cuts this entitlement (admin_cut_plus).';

-- Redeem (rewritten) ----------------------------------------------------------------------------------

-- Returns the new expiry on success, the existing expiry when a legacy-path code was already redeemed by this
-- user, and NULL for an unknown/already-redeemed/revoked code (the failure is recorded, at most once per call).
-- Raises 'too_many_attempts' (54000) after 10 failures in an hour, same as before.
create or replace function public.redeem_promo_code(p_code text)
returns timestamptz
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_norm text := regexp_replace(lower(coalesce(p_code, '')), '[^a-z0-9]', '', 'g');
  v_hash text;
  -- sha256('moniplus'): the legacy hardcoded fallback, unchanged from 20261106000000_moni_plus.sql.
  c_hash constant text := '964346036a2ce4e3c80b8207be5822c647af819b1ae26884daee400918272026';
  -- Sentinel for "infinite" Plus. expires_at stays NOT NULL on purpose: every existing `expires_at > now()`
  -- check keeps working unmodified. Treat this exact value as the infinite marker, never as a real date.
  c_infinite constant timestamptz := '9999-12-31 00:00:00+00';
  v_rows int;
  v_expires timestamptz;
  v_promo_id uuid;
  v_duration_kind text;
  v_duration_days int;
begin
  if v_user is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('promo:' || v_user::text, 0));

  if (select count(*) from public.promo_redeem_attempts a
      where a.user_id = v_user and a.attempted_at > now() - interval '1 hour') >= 10 then
    raise exception 'too_many_attempts' using errcode = '54000';
  end if;

  v_hash := encode(sha256(convert_to(v_norm, 'utf8')), 'hex');

  -- New path: a generated code, redeemable once, locked to whoever gets here first. The UPDATE's row lock plus
  -- re-checking `redeemed_by is null` after it is what makes two people racing for the same code safe: only one
  -- of them can ever see v_promo_id come back non-null.
  update public.promo_codes pc
  set redeemed_by = v_user, redeemed_at = now()
  where pc.code_hash = v_hash and pc.redeemed_by is null and pc.revoked_at is null
  returning pc.id, pc.duration_kind, pc.duration_days
  into v_promo_id, v_duration_kind, v_duration_days;

  if v_promo_id is not null then
    if v_duration_kind = 'temporal' then
      insert into public.plus_entitlements as e (user_id, source, granted_at, expires_at, auto_renew, cancelled_at)
      values (v_user, 'promo', now(), now() + make_interval(days => v_duration_days), false, null)
      on conflict (user_id) do update
        set source = 'promo',
            granted_at = now(),
            expires_at = greatest(e.expires_at, now()) + make_interval(days => v_duration_days),
            auto_renew = false,
            cancelled_at = null
      returning e.expires_at into v_expires;
    elsif v_duration_kind = 'monthly' then
      insert into public.plus_entitlements as e (user_id, source, granted_at, expires_at, auto_renew, cancelled_at)
      values (v_user, 'promo', now(), now() + interval '30 days', true, null)
      on conflict (user_id) do update
        set source = 'promo',
            granted_at = now(),
            expires_at = greatest(e.expires_at, now()) + interval '30 days',
            auto_renew = true,
            cancelled_at = null
      returning e.expires_at into v_expires;
    else -- 'infinite'
      insert into public.plus_entitlements as e (user_id, source, granted_at, expires_at, auto_renew, cancelled_at)
      values (v_user, 'promo', now(), c_infinite, false, null)
      on conflict (user_id) do update
        set source = 'promo',
            granted_at = now(),
            expires_at = c_infinite,
            auto_renew = false,
            cancelled_at = null
      returning e.expires_at into v_expires;
    end if;
    return v_expires;
  end if;

  -- Legacy fallback, copied verbatim from 20261106000000_moni_plus.sql ------------------------------------------

  if char_length(v_norm) not between 1 and 64 or v_hash <> c_hash then
    -- RETURN NULL (an exception would roll the record back); the client maps NULL to 'promo_invalid'.
    delete from public.promo_redeem_attempts a
    where a.user_id = v_user and a.attempted_at < now() - interval '1 day';
    insert into public.promo_redeem_attempts (user_id) values (v_user);
    return null;
  end if;

  insert into public.promo_redemptions (user_id, code_hash) values (v_user, v_hash)
  on conflict (user_id, code_hash) do nothing;
  get diagnostics v_rows = row_count;

  if v_rows = 0 then
    -- Already redeemed this code: nothing is extended.
    select e.expires_at into v_expires from public.plus_entitlements e where e.user_id = v_user;
    return v_expires;
  end if;

  -- 30 days from now; if the user still has time left from another source, it is added on top of it.
  insert into public.plus_entitlements as e (user_id, source, granted_at, expires_at)
  values (v_user, 'promo', now(), now() + interval '30 days')
  on conflict (user_id) do update
    set source = 'promo',
        granted_at = now(),
        expires_at = greatest(e.expires_at, now()) + interval '30 days'
  returning e.expires_at into v_expires;

  return v_expires;
end;
$$;

-- Admin: generate a code -------------------------------------------------------------------------------

-- Generates a random 12-character code (XXXX-XXXX-XXXX) from an alphabet that drops 0/O/1/I/L, stores only its
-- hash, and returns the PLAINTEXT -- the one and only time Moni ever has it. p_duration_days is required (1-365)
-- for 'temporal' and must be omitted for 'monthly' / 'infinite' (mirrors the promo_codes check constraint).
create or replace function public.admin_generate_promo_code(
  p_admin_email text,
  p_duration_kind text,
  p_duration_days int default null
)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  -- 31 symbols: digits 2-9 and uppercase letters minus I, L, O (too easy to misread over the phone / a screenshot).
  v_charset constant text := '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
  v_charset_len constant int := length(v_charset);
  v_admin text := btrim(coalesce(p_admin_email, ''));
  v_raw text;
  v_code text;
  v_norm text;
  v_hash text;
  v_attempt int := 0;
  i int;
begin
  if char_length(v_admin) not between 3 and 320 then
    raise exception 'invalid_admin' using errcode = '22023';
  end if;
  if p_duration_kind is null or p_duration_kind not in ('temporal', 'monthly', 'infinite') then
    raise exception 'invalid_duration_kind' using errcode = '22023';
  end if;
  if p_duration_kind = 'temporal' then
    if p_duration_days is null or p_duration_days not between 1 and 365 then
      raise exception 'invalid_duration_days' using errcode = '22023';
    end if;
  elsif p_duration_days is not null then
    raise exception 'invalid_duration_days' using errcode = '22023';
  end if;

  loop
    v_attempt := v_attempt + 1;
    if v_attempt > 20 then
      -- Practically unreachable (31^12 possibilities): fail loudly instead of looping forever.
      raise exception 'code_generation_failed' using errcode = '55000';
    end if;

    -- random(), not gen_random_bytes(): this project has no pgcrypto extension installed and does not need one
    -- here -- a human-shareable code handed to one person is not a cryptographic key, and it is still protected
    -- by the unique hash plus the per-user throttle on guessing, same as the legacy hardcoded code.
    v_raw := '';
    for i in 1..12 loop
      v_raw := v_raw || substr(v_charset, floor(random() * v_charset_len)::int + 1, 1);
    end loop;
    v_code := substr(v_raw, 1, 4) || '-' || substr(v_raw, 5, 4) || '-' || substr(v_raw, 9, 4);
    v_norm := regexp_replace(lower(v_code), '[^a-z0-9]', '', 'g');
    v_hash := encode(sha256(convert_to(v_norm, 'utf8')), 'hex');

    begin
      insert into public.promo_codes (code_hash, duration_kind, duration_days, created_by_admin_email)
      values (v_hash, p_duration_kind, p_duration_days, v_admin);
      exit;
    exception when unique_violation then
      -- An actual hash collision: vanishingly unlikely, just mint another code.
    end;
  end loop;

  return v_code;
end;
$$;

-- Admin: cut Plus now -----------------------------------------------------------------------------------

-- Ends access immediately and stops any future auto-renewal, no matter what granted it. Returns false (no-op)
-- when the user never had an entitlement row.
create or replace function public.admin_cut_plus(p_user uuid)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_rows int;
begin
  if p_user is null then
    raise exception 'invalid_user' using errcode = '22023';
  end if;

  update public.plus_entitlements e
  set expires_at = now(), auto_renew = false, cancelled_at = now()
  where e.user_id = p_user;
  get diagnostics v_rows = row_count;

  return v_rows > 0;
end;
$$;

-- Grants --------------------------------------------------------------------------------------------------

-- redeem_promo_code keeps its existing grant (authenticated); only re-asserted here for clarity.
revoke all on function public.redeem_promo_code(text) from public, anon;
grant execute on function public.redeem_promo_code(text) to authenticated;

revoke all on function public.admin_generate_promo_code(text, text, int), public.admin_cut_plus(uuid)
from public, anon, authenticated;
grant execute on function public.admin_generate_promo_code(text, text, int), public.admin_cut_plus(uuid)
to service_role;

commit;
