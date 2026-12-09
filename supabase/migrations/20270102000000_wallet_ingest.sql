-- Apple Wallet / Apple Pay import. An iOS Shortcuts personal automation ("Transacción" trigger) POSTs
-- {amount, merchant, card, name} to the wallet-ingest Edge Function with a per-user token in the
-- `x-moni-wallet-token` header. The function hashes the token and calls public.ingest_wallet_transaction().
--
--   * public.wallet_tokens: one row per user (PK user_id). Stores ONLY sha256(token) as lowercase hex; the plaintext is returned
--     once by create_wallet_token() and never stored or logged. Optional default_account_id for Apple Pay purchases.
--     RLS on, no policies, no client grants: only the SECURITY DEFINER RPCs below touch it.
--   * public.wallet_imports: one row per ingest attempt that reached an owner (except duplicates and rate-limited calls, which
--     write nothing). outcome in posted / duplicate / skipped_mp / rejected. The client may SELECT its own rows; no client writes.
--     transaction_id is set ONLY for 'posted' rows (the transaction created here; enforced by a check constraint).
--   * Authenticated RPCs (SECURITY DEFINER, auth.uid() required -> 'not_authenticated' 42501):
--       create_wallet_token() -> text            Plus required ('plus_required' 54000). Creates or rotates; keeps default_account_id.
--       revoke_wallet_token() -> void            Deletes the row. NOT Plus-gated: a lapsed user can always revoke.
--       get_wallet_import_status() -> jsonb      NOT Plus-gated. {enabled, plus, created_at, last_used_at, default_account_id,
--                                                imported_30d}.
--       set_wallet_default_account(uuid) -> void Plus required. Caller's non-archived account ('account_not_found' 23503,
--                                                'account_archived' 23514); null clears; no token row -> 'wallet_not_enabled' 55000.
--   * Service-role RPC: ingest_wallet_transaction(p_token_hash, p_amount, p_merchant, p_card, p_received_at) -> jsonb
--       {status: created|duplicate|skipped_mp|rejected, reason?, transaction_id? and account_name? (created only), amount,
--       merchant}. Order of checks:
--       1. token_hash unknown -> rejected invalid_token (nothing written).
--       2. per-owner advisory lock (concurrent fires of the Shortcut serialize here).
--       3. rate limit: 60 wallet_imports rows per owner in the last hour -> rejected rate_limited (nothing written, so a flood
--          cannot grow the table).
--       4. Plus -> else rejected plus_required (row recorded). last_used_at is bumped from here on.
--       5. amount rounded to 2 decimals must be > 0 and < 1e9, merchant non-empty after trim -> else rejected missing_data.
--       6. dedupe: key = sha256 hex of owner | lower(trim(card)) | amount | lower(trim(merchant)) | 2-minute bucket of
--          p_received_at (floor(epoch / 120)). A non-rejected row with the key of the current OR the previous bucket ->
--          duplicate (nothing written). Checking the previous bucket catches a double fire that straddles a bucket edge; the
--          cost is that two genuinely identical purchases (same card, amount and merchant) within ~2-4 minutes count as one.
--       7. Mercado Pago card: when the normalized card text contains the whole words 'mercado pago', 'mercadopago' or 'mp', the
--          purchase is left to the Mercado Pago import (which sees it whatever the order of arrival): row outcome skipped_mp,
--          reason mp_card, transaction_id null, nothing created. Any other card is NEVER skipped because of Mercado Pago (matching
--          by amount/date against MP rows would swallow a real bank-card purchase that happens to equal an MP transfer).
--       8. account: the owner's non-archived accounts whose normalized name (lowercase, accents stripped, punctuation -> space,
--          >= 3 chars) appears as whole words in the normalized card text. Exactly one match -> that account. Zero or several
--          (ambiguous) -> wallet_tokens.default_account_id (if still the owner's and non-archived); else profiles.default_account_id
--          (same check); else rejected no_account.
--          Credit-card accounts are allowed (assign_card_statement places the purchase in its statement).
--       9. category: same fallback as import_mp_payments ('Otros', else the oldest active expense category); none -> rejected
--          no_category.
--      10. insert the expense (kind expense, status posted, occurred_on = Argentina date, note = merchant <= 80) through the normal
--          table path, so validate_transaction and every other trigger runs; record the posted row.
--     EXECUTE: service_role only.
--   * No push: the Shortcut already shows the returned message as a notification.
--
-- Idempotent, additive, one transaction. Apply AFTER 20270101000000_delete_group_with_debts.sql. NOT applied in production.
-- Rollback:
--   drop function if exists public.ingest_wallet_transaction(text, numeric, text, text, timestamptz);
--   drop function if exists public.set_wallet_default_account(uuid);
--   drop function if exists public.get_wallet_import_status();
--   drop function if exists public.revoke_wallet_token();
--   drop function if exists public.create_wallet_token();
--   drop function if exists private.wallet_norm(text);
--   drop table if exists public.wallet_imports;
--   drop table if exists public.wallet_tokens;

begin;

-- Tables -------------------------------------------------------------------------------------------------------------------------

create table if not exists public.wallet_tokens (
  user_id uuid primary key references auth.users (id) on delete cascade,
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  default_account_id uuid null references public.accounts (id) on delete set null
);

comment on table public.wallet_tokens is 'Apple Wallet import token per user. Only sha256(token) hex is stored. No client access: SECURITY DEFINER RPCs only.';

create index if not exists wallet_tokens_default_account_idx
  on public.wallet_tokens (default_account_id)
  where default_account_id is not null;

create table if not exists public.wallet_imports (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  transaction_id uuid null references public.transactions (id) on delete set null,
  dedupe_key text not null,
  amount numeric(14, 2),
  merchant text check (char_length(merchant) <= 80),
  card text check (char_length(card) <= 80),
  outcome text not null check (outcome in ('posted', 'duplicate', 'skipped_mp', 'rejected')),
  reason text null check (char_length(reason) <= 40),
  received_at timestamptz not null default now(),
  constraint wallet_imports_transaction_only_posted check (transaction_id is null or outcome = 'posted'),
  unique (owner_id, dedupe_key)
);

comment on table public.wallet_imports is 'Apple Wallet ingest log. transaction_id is set only for posted rows.';

create index if not exists wallet_imports_owner_received_idx on public.wallet_imports (owner_id, received_at desc);
create index if not exists wallet_imports_transaction_idx on public.wallet_imports (transaction_id) where transaction_id is not null;

alter table public.wallet_tokens enable row level security;
alter table public.wallet_imports enable row level security;

revoke all on table public.wallet_tokens, public.wallet_imports from public, anon, authenticated;
grant select on table public.wallet_imports to authenticated;

drop policy if exists wallet_imports_select_own on public.wallet_imports;
create policy wallet_imports_select_own on public.wallet_imports
  for select to authenticated
  using (owner_id = (select auth.uid()));

-- Helpers ------------------------------------------------------------------------------------------------------------------------

-- Lowercase, strip Spanish/Portuguese accents, turn everything that is not a letter or digit into one space, pad with spaces so a
-- whole-word match is a plain position() check.
create or replace function private.wallet_norm(p_text text)
returns text
language sql
immutable
set search_path = ''
as $$
  select ' ' || btrim(regexp_replace(
    translate(lower(coalesce(p_text, '')), 'áàâäãéèêëíìîïóòôöõúùûüñç', 'aaaaaeeeeiiiiooooouuuunc'),
    '[^a-z0-9]+', ' ', 'g')) || ' ';
$$;

revoke execute on function private.wallet_norm(text) from public, anon, authenticated;

-- User RPCs ----------------------------------------------------------------------------------------------------------------------

create or replace function public.create_wallet_token()
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_token text;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;
  if not public.is_plus_user(v_uid) then
    raise exception 'plus_required' using errcode = '54000';
  end if;

  -- 24 random bytes -> 32 URL-safe base64 characters (no padding at this length).
  v_token := translate(encode(extensions.gen_random_bytes(24), 'base64'), '+/', '-_');

  insert into public.wallet_tokens as w (user_id, token_hash)
  values (v_uid, encode(sha256(convert_to(v_token, 'UTF8')), 'hex'))
  on conflict (user_id) do update
    set token_hash = excluded.token_hash, created_at = now(), last_used_at = null;

  return v_token;
end;
$$;

create or replace function public.revoke_wallet_token()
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
  delete from public.wallet_tokens where user_id = v_uid;
end;
$$;

create or replace function public.get_wallet_import_status()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_row public.wallet_tokens;
  v_count int;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;

  select * into v_row from public.wallet_tokens w where w.user_id = v_uid;

  select count(*)::int into v_count
  from public.wallet_imports i
  where i.owner_id = v_uid and i.outcome = 'posted' and i.received_at > now() - interval '30 days';

  return jsonb_build_object(
    'enabled', v_row.user_id is not null,
    'plus', public.is_plus_user(v_uid),
    'created_at', v_row.created_at,
    'last_used_at', v_row.last_used_at,
    'default_account_id', v_row.default_account_id,
    'imported_30d', v_count
  );
end;
$$;

create or replace function public.set_wallet_default_account(p_account_id uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_archived timestamptz;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;
  if not public.is_plus_user(v_uid) then
    raise exception 'plus_required' using errcode = '54000';
  end if;
  if not exists (select 1 from public.wallet_tokens w where w.user_id = v_uid) then
    raise exception 'wallet_not_enabled' using errcode = '55000';
  end if;

  if p_account_id is not null then
    select a.archived_at into v_archived
    from public.accounts a
    where a.id = p_account_id and a.owner_id = v_uid
    for share;
    if not found then
      raise exception 'account_not_found' using errcode = '23503';
    end if;
    if v_archived is not null then
      raise exception 'account_archived' using errcode = '23514';
    end if;
  end if;

  update public.wallet_tokens set default_account_id = p_account_id where user_id = v_uid;
end;
$$;

revoke execute on function public.create_wallet_token() from public, anon;
revoke execute on function public.revoke_wallet_token() from public, anon;
revoke execute on function public.get_wallet_import_status() from public, anon;
revoke execute on function public.set_wallet_default_account(uuid) from public, anon;
grant execute on function public.create_wallet_token() to authenticated;
grant execute on function public.revoke_wallet_token() to authenticated;
grant execute on function public.get_wallet_import_status() to authenticated;
grant execute on function public.set_wallet_default_account(uuid) to authenticated;

-- Service ingest -----------------------------------------------------------------------------------------------------------------

create or replace function public.ingest_wallet_transaction(
  p_token_hash text,
  p_amount numeric,
  p_merchant text,
  p_card text,
  p_received_at timestamptz
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  c_tz constant text := 'America/Argentina/Buenos_Aires';
  c_hourly_limit constant int := 60;
  v_owner uuid;
  v_default uuid;
  v_received timestamptz := coalesce(p_received_at, now());
  v_amount numeric(14, 2);
  v_merchant text := nullif(left(btrim(regexp_replace(coalesce(p_merchant, ''), '\s+', ' ', 'g')), 80), '');
  v_card text := nullif(left(btrim(regexp_replace(coalesce(p_card, ''), '\s+', ' ', 'g')), 80), '');
  v_date date;
  v_bucket bigint;
  v_key text;
  v_prev_key text;
  v_matches int := 0;
  v_account_name text;
  v_account uuid;
  v_category uuid;
  v_tx uuid;
begin
  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' then
    return jsonb_build_object('status', 'rejected', 'reason', 'invalid_token', 'amount', null, 'merchant', null);
  end if;

  select w.user_id, w.default_account_id into v_owner, v_default
  from public.wallet_tokens w
  where w.token_hash = p_token_hash;
  if v_owner is null then
    return jsonb_build_object('status', 'rejected', 'reason', 'invalid_token', 'amount', null, 'merchant', null);
  end if;

  perform pg_advisory_xact_lock(hashtextextended('wallet_ingest:' || v_owner::text, 0));

  -- Only a well-formed amount is kept (numeric(14,2) would overflow on garbage).
  if p_amount is not null and p_amount > 0 and p_amount < 1000000000 and round(p_amount, 2) > 0 then
    v_amount := round(p_amount, 2);
  end if;

  if (select count(*) from public.wallet_imports i
      where i.owner_id = v_owner and i.received_at > now() - interval '1 hour') >= c_hourly_limit then
    return jsonb_build_object('status', 'rejected', 'reason', 'rate_limited', 'amount', v_amount, 'merchant', v_merchant);
  end if;

  if not public.is_plus_user(v_owner) then
    insert into public.wallet_imports (owner_id, dedupe_key, amount, merchant, card, outcome, reason, received_at)
    values (v_owner, 'rejected:' || gen_random_uuid(), v_amount, v_merchant, v_card, 'rejected', 'plus_required', v_received);
    return jsonb_build_object('status', 'rejected', 'reason', 'plus_required', 'amount', v_amount, 'merchant', v_merchant);
  end if;

  update public.wallet_tokens set last_used_at = now() where user_id = v_owner;

  if v_amount is null or v_merchant is null then
    insert into public.wallet_imports (owner_id, dedupe_key, amount, merchant, card, outcome, reason, received_at)
    values (v_owner, 'rejected:' || gen_random_uuid(), v_amount, v_merchant, v_card, 'rejected', 'missing_data', v_received);
    return jsonb_build_object('status', 'rejected', 'reason', 'missing_data', 'amount', v_amount, 'merchant', v_merchant);
  end if;

  -- Dedupe (see header): current and previous 2-minute bucket.
  v_bucket := floor(extract(epoch from v_received) / 120)::bigint;
  v_key := encode(sha256(convert_to(concat_ws('|', v_owner::text, lower(coalesce(v_card, '')), v_amount::text,
                                               lower(v_merchant), v_bucket::text), 'UTF8')), 'hex');
  v_prev_key := encode(sha256(convert_to(concat_ws('|', v_owner::text, lower(coalesce(v_card, '')), v_amount::text,
                                                    lower(v_merchant), (v_bucket - 1)::text), 'UTF8')), 'hex');
  if exists (select 1 from public.wallet_imports i
             where i.owner_id = v_owner and i.dedupe_key in (v_key, v_prev_key) and i.outcome <> 'rejected') then
    return jsonb_build_object('status', 'duplicate', 'amount', v_amount, 'merchant', v_merchant);
  end if;

  v_date := (v_received at time zone c_tz)::date;

  -- Mercado Pago card (see header): the MP import owns it.
  if private.wallet_norm(v_card) ~ ' (mercado pago|mercadopago|mp) ' then
    insert into public.wallet_imports (owner_id, dedupe_key, amount, merchant, card, outcome, reason, received_at)
    values (v_owner, v_key, v_amount, v_merchant, v_card, 'skipped_mp', 'mp_card', v_received);
    return jsonb_build_object('status', 'skipped_mp', 'reason', 'mp_card', 'amount', v_amount, 'merchant', v_merchant);
  end if;

  -- Account: a unique card-name match, then the wallet default, then the profile default.
  if v_card is not null then
    select min(a.id::text)::uuid, count(*) into v_account, v_matches
    from public.accounts a
    where a.owner_id = v_owner and a.archived_at is null
      and char_length(btrim(private.wallet_norm(a.name))) >= 3
      and position(private.wallet_norm(a.name) in private.wallet_norm(v_card)) > 0;
    if v_matches <> 1 then
      v_account := null;
    end if;
  end if;
  if v_account is null and v_default is not null then
    select a.id into v_account
    from public.accounts a
    where a.id = v_default and a.owner_id = v_owner and a.archived_at is null;
  end if;
  if v_account is null then
    select a.id into v_account
    from public.profiles p
    join public.accounts a on a.id = p.default_account_id and a.owner_id = v_owner and a.archived_at is null
    where p.id = v_owner;
  end if;
  if v_account is null then
    insert into public.wallet_imports (owner_id, dedupe_key, amount, merchant, card, outcome, reason, received_at)
    values (v_owner, 'rejected:' || gen_random_uuid(), v_amount, v_merchant, v_card, 'rejected', 'no_account', v_received);
    return jsonb_build_object('status', 'rejected', 'reason', 'no_account', 'amount', v_amount, 'merchant', v_merchant);
  end if;

  -- Same fallback as import_mp_payments.
  select c.id into v_category
  from public.categories c
  where c.owner_id = v_owner and c.kind = 'expense' and c.archived_at is null
  order by (lower(c.name) = 'otros') desc, c.created_at, c.id
  limit 1;
  if v_category is null then
    insert into public.wallet_imports (owner_id, dedupe_key, amount, merchant, card, outcome, reason, received_at)
    values (v_owner, 'rejected:' || gen_random_uuid(), v_amount, v_merchant, v_card, 'rejected', 'no_category', v_received);
    return jsonb_build_object('status', 'rejected', 'reason', 'no_category', 'amount', v_amount, 'merchant', v_merchant);
  end if;

  insert into public.transactions (owner_id, account_id, category_id, kind, amount, occurred_on, note, status)
  values (v_owner, v_account, v_category, 'expense', v_amount, v_date, v_merchant, 'posted')
  returning id into v_tx;

  select a.name into v_account_name from public.accounts a where a.id = v_account;

  insert into public.wallet_imports (owner_id, transaction_id, dedupe_key, amount, merchant, card, outcome, received_at)
  values (v_owner, v_tx, v_key, v_amount, v_merchant, v_card, 'posted', v_received);

  return jsonb_build_object('status', 'created', 'transaction_id', v_tx, 'account_name', v_account_name, 'amount', v_amount,
                            'merchant', v_merchant);
end;
$$;

revoke execute on function public.ingest_wallet_transaction(text, numeric, text, text, timestamptz) from public, anon, authenticated;
grant execute on function public.ingest_wallet_transaction(text, numeric, text, text, timestamptz) to service_role;

commit;
