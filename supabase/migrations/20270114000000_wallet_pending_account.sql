-- Apple Wallet import: a payment with no account to put it in is kept PENDING instead of being discarded.
--
-- Until now, when the card name matched no account and neither the wallet default nor the profile default existed,
-- wallet_ingest_core recorded a rejected 'no_account' row and the payment was lost (real case: card "Cocos", no account called
-- Cocos). Now the payment is kept and the person decides from the app. Nothing is created silently.
--
--   * public.wallet_pending_payments: one row per Apple Pay payment waiting for an account (owner, pesos amount, merchant,
--     optional movement note, card, received_at, dedupe_key, status pending | resolved | dismissed, resolved transaction_id).
--     The owner may SELECT their rows (RLS); no client writes: rows are created only by the ingest below and changed only by
--     resolve_wallet_pending_payment(). unique (owner_id, dedupe_key) makes the insert idempotent.
--   * private.wallet_ingest_core(...): same signature and grants as in 20270112000000. Only the no-account branch changes:
--       - it inserts the pending row (nothing else: no wallet_imports row yet, no movement) and returns
--         {status: 'pending_account', pending_id, amount, merchant, card}. Instead of 'rejected' / 'no_account'.
--       - dedupe: the same 2-minute-bucket key as posted payments (owner, card, amount key, merchant, bucket) is checked against
--         wallet_pending_payments too (any status, current and previous bucket), so the same Apple Pay event posted twice
--         is 'duplicate' and keeps a single pending row. Foreign charges use the same key as before ('<CUR>:<amount>').
--       - a foreign charge with no account is kept as its pesos amount and note ('Padaria · R$ 42,50'); no dollar prompt is
--         created for it (the pesos movement is the source of truth, it can be edited by hand).
--       - every other branch (invalid token, rate limit, plus, missing data, duplicate, Mercado Pago card, no_category) is
--         untouched.
--   * public.list_wallet_pending_payments() -> table. Authenticated, SECURITY DEFINER, own pending rows, newest first, max 20.
--   * public.resolve_wallet_pending_payment(p_id uuid, p_action text, p_account_id uuid default null) -> jsonb. Authenticated,
--     SECURITY DEFINER, owner only ('not_authenticated' 42501, 'invalid_action' 22023, 'pending_payment_not_found' P0002).
--       - 'dismiss': marks it dismissed; nothing is created.
--       - 'use_account': posts the expense on p_account_id ('account_required' 22023, 'account_not_found' P0002 when it does
--         not exist or is not the caller's, 'account_archived' 23514 when it is archived).
--       - 'create_account': needs a card ('card_required' 22023). Creates an account named after the card (whitespace collapsed,
--         cut to 40 characters, kind 'wallet', ARS, opening balance 0) unless a non-archived account with the same normalized name
--         (accents / case / punctuation ignored) already exists, which is reused. Then posts like use_account.
--       - posting is exactly what wallet_ingest_core does: same expense category fallback ('Otros' first, else the oldest; none ->
--         'no_category' 55000 and everything, including a just-created account, rolls back), note, Buenos Aires date, and a
--         wallet_imports row 'posted' with the pending dedupe_key. If a posted row with that key already exists, no second
--         movement is created: the pending row just links to it.
--       - idempotent: the row is locked FOR UPDATE and an already resolved / dismissed one is returned as it is, so calling twice
--         never creates a second movement or a second account. An advisory lock per owner (same key as the ingest) serializes
--         concurrent calls.
--
-- Idempotent, additive, one transaction. Apply AFTER 20270112000000_wallet_foreign_currency.sql. Apply with a backup first.
-- Rollback (pending payments are lost; resolved movements stay):
--   drop function if exists public.resolve_wallet_pending_payment(uuid, text, uuid);
--   drop function if exists public.list_wallet_pending_payments();
--   re-run the private.wallet_ingest_core definition of 20270112000000;
--   drop table if exists public.wallet_pending_payments;

begin;

-- Table --------------------------------------------------------------------------------------------------------------------------

create table if not exists public.wallet_pending_payments (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  amount numeric(14, 2) not null check (amount > 0 and amount < 1000000000),
  merchant text not null check (char_length(merchant) between 1 and 80),
  note text null check (char_length(note) between 1 and 200),
  card text null check (char_length(card) between 1 and 80),
  dedupe_key text not null,
  received_at timestamptz not null,
  status text not null default 'pending' check (status in ('pending', 'resolved', 'dismissed')),
  transaction_id uuid null references public.transactions (id) on delete set null,
  created_at timestamptz not null default now(),
  resolved_at timestamptz null,
  constraint wallet_pending_payments_resolution check (
    (status = 'pending' and resolved_at is null and transaction_id is null)
    or (status = 'resolved' and resolved_at is not null)
    or (status = 'dismissed' and resolved_at is not null and transaction_id is null)
  ),
  unique (owner_id, dedupe_key)
);

comment on table public.wallet_pending_payments is
  'Apple Pay payment with no account to post it on: pending until the person creates an account, picks one or dismisses it.';

create index if not exists wallet_pending_payments_pending_idx
  on public.wallet_pending_payments (owner_id, received_at desc)
  where status = 'pending';

create index if not exists wallet_pending_payments_transaction_idx
  on public.wallet_pending_payments (transaction_id)
  where transaction_id is not null;

alter table public.wallet_pending_payments enable row level security;

revoke all on table public.wallet_pending_payments from public, anon, authenticated;
grant select on table public.wallet_pending_payments to authenticated;

drop policy if exists wallet_pending_payments_select_own on public.wallet_pending_payments;
create policy wallet_pending_payments_select_own on public.wallet_pending_payments
  for select to authenticated
  using (owner_id = (select auth.uid()));

-- Core ingest --------------------------------------------------------------------------------------------------------------------
-- Body of 20270112000000 with two changes, both marked: the duplicate check also looks at pending payments, and the no-account
-- branch keeps the payment as pending.

create or replace function private.wallet_ingest_core(
  p_token_hash text,
  p_amount numeric,
  p_merchant text,
  p_card text,
  p_received_at timestamptz,
  p_original_currency text,
  p_original_amount numeric,
  p_usd_amount numeric,
  p_fx_rate numeric,
  p_original_label text
)
returns jsonb
language plpgsql
volatile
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
  v_foreign boolean := p_original_currency is not null;
  v_currency text;
  v_original numeric(14, 2);
  v_usd numeric(14, 2);
  v_fx numeric(12, 4);
  v_label text := btrim(coalesce(p_original_label, ''));
  v_symbol text;
  v_valid boolean := true;
  v_amount_key text;
  v_note text;
  v_suffix text;
  v_choice uuid;
  v_date date;
  v_bucket bigint;
  v_key text;
  v_prev_key text;
  v_matches int := 0;
  v_account_name text;
  v_account uuid;
  v_category uuid;
  v_tx uuid;
  v_pending uuid;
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

  -- Foreign charge (see 20270112000000): everything the Edge Function computed is checked again here.
  v_amount_key := v_amount::text;
  v_note := v_merchant;
  if v_foreign then
    v_currency := upper(btrim(p_original_currency));
    v_symbol := case v_currency when 'USD' then 'US$' when 'EUR' then '€' when 'GBP' then '£' when 'BRL' then 'R$' end;
    if v_symbol is null
       or p_original_amount is null or p_original_amount <= 0 or p_original_amount >= 1000000000
       or p_usd_amount is null or p_usd_amount <= 0 or p_usd_amount >= 1000000000
       or p_fx_rate is null or p_fx_rate <= 0 or p_fx_rate >= 100000000 then
      v_valid := false;
    else
      v_original := round(p_original_amount, 2);
      v_usd := round(p_usd_amount, 2);
      v_fx := round(p_fx_rate, 4);
      if v_original <= 0 or v_usd <= 0 or v_fx <= 0
         or (v_currency = 'USD' and v_usd <> v_original)
         or abs(v_amount - v_usd * v_fx) > v_fx * 0.006 + 0.01
         or char_length(v_label) > 24
         or v_label !~ '^(US\$|€|£|R\$) [0-9]{1,3}(\.[0-9]{3})*(,[0-9]{2})?$'
         or split_part(v_label, ' ', 1) <> v_symbol then
        v_valid := false;
      -- Cast only once the label is known to be well formed (OR does not guarantee evaluation order).
      elsif replace(replace(split_part(v_label, ' ', 2), '.', ''), ',', '.')::numeric <> v_original then
        v_valid := false;
      end if;
    end if;
    if not v_valid then
      insert into public.wallet_imports (owner_id, dedupe_key, amount, merchant, card, outcome, reason, received_at)
      values (v_owner, 'rejected:' || gen_random_uuid(), v_amount, v_merchant, v_card, 'rejected', 'invalid_fx', v_received);
      return jsonb_build_object('status', 'rejected', 'reason', 'invalid_fx', 'amount', v_amount, 'merchant', v_merchant);
    end if;
    v_amount_key := v_currency || ':' || v_original::text;
    v_suffix := ' · ' || v_label;
    v_note := btrim(left(v_merchant, 80 - char_length(v_suffix))) || v_suffix;
  end if;

  -- Dedupe (see 20270102000000): current and previous 2-minute bucket.
  v_bucket := floor(extract(epoch from v_received) / 120)::bigint;
  v_key := encode(sha256(convert_to(concat_ws('|', v_owner::text, lower(coalesce(v_card, '')), v_amount_key,
                                               lower(v_merchant), v_bucket::text), 'UTF8')), 'hex');
  v_prev_key := encode(sha256(convert_to(concat_ws('|', v_owner::text, lower(coalesce(v_card, '')), v_amount_key,
                                                    lower(v_merchant), (v_bucket - 1)::text), 'UTF8')), 'hex');
  if exists (select 1 from public.wallet_imports i
             where i.owner_id = v_owner and i.dedupe_key in (v_key, v_prev_key) and i.outcome <> 'rejected')
     -- New: a payment already kept as pending (or resolved / dismissed from pending) is the same event.
     or exists (select 1 from public.wallet_pending_payments p
                where p.owner_id = v_owner and p.dedupe_key in (v_key, v_prev_key)) then
    return jsonb_build_object('status', 'duplicate', 'amount', v_amount, 'merchant', v_merchant);
  end if;

  v_date := (v_received at time zone c_tz)::date;

  -- Mercado Pago card: the MP import owns it.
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
    -- Changed: keep the payment as pending (the person chooses in the app) instead of discarding it.
    insert into public.wallet_pending_payments (owner_id, amount, merchant, note, card, dedupe_key, received_at)
    values (v_owner, v_amount, v_merchant, v_note, v_card, v_key, v_received)
    on conflict (owner_id, dedupe_key) do nothing
    returning id into v_pending;
    if v_pending is null then
      return jsonb_build_object('status', 'duplicate', 'amount', v_amount, 'merchant', v_merchant);
    end if;
    return jsonb_build_object('status', 'pending_account', 'pending_id', v_pending, 'amount', v_amount,
                              'merchant', v_merchant, 'card', v_card);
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
  values (v_owner, v_account, v_category, 'expense', v_amount, v_date, v_note, 'posted')
  returning id into v_tx;

  select a.name into v_account_name from public.accounts a where a.id = v_account;

  insert into public.wallet_imports (owner_id, transaction_id, dedupe_key, amount, merchant, card, outcome, received_at)
  values (v_owner, v_tx, v_key, v_amount, v_merchant, v_card, 'posted', v_received);

  if not v_foreign then
    return jsonb_build_object('status', 'created', 'transaction_id', v_tx, 'account_name', v_account_name, 'amount', v_amount,
                              'merchant', v_merchant);
  end if;

  insert into public.wallet_fx_choices (user_id, transaction_id, merchant, original_currency, original_amount, usd_amount,
                                        fx_rate_ars_per_usd, ars_amount)
  values (v_owner, v_tx, v_merchant, v_currency, v_original, v_usd, v_fx, v_amount)
  returning id into v_choice;

  return jsonb_build_object('status', 'created', 'transaction_id', v_tx, 'account_name', v_account_name, 'amount', v_amount,
                            'merchant', v_merchant, 'choice_id', v_choice, 'original_currency', v_currency,
                            'original_amount', v_original, 'usd_amount', v_usd, 'fx_rate', v_fx);
end;
$$;

revoke execute on function private.wallet_ingest_core(text, numeric, text, text, timestamptz, text, numeric, numeric, numeric, text)
  from public, anon, authenticated;

-- User RPCs ----------------------------------------------------------------------------------------------------------------------

create or replace function public.list_wallet_pending_payments()
returns table (id uuid, amount numeric, merchant text, card text, received_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;
  return query
  select p.id, p.amount, p.merchant, p.card, p.received_at
  from public.wallet_pending_payments p
  where p.owner_id = v_uid and p.status = 'pending'
  order by p.received_at desc, p.id
  limit 20;
end;
$$;

revoke execute on function public.list_wallet_pending_payments() from public, anon;
grant execute on function public.list_wallet_pending_payments() to authenticated;

create or replace function public.resolve_wallet_pending_payment(p_id uuid, p_action text, p_account_id uuid default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  c_tz constant text := 'America/Argentina/Buenos_Aires';
  v_uid uuid := (select auth.uid());
  v_row public.wallet_pending_payments;
  v_account uuid;
  v_archived timestamptz;
  v_name text;
  v_category uuid;
  v_tx uuid;
  v_logged boolean;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;
  if p_action is null or p_action not in ('create_account', 'use_account', 'dismiss') then
    raise exception 'invalid_action' using errcode = '22023';
  end if;

  -- Same lock the ingest takes: no interleaving with a new payment or another resolve of this person.
  perform pg_advisory_xact_lock(hashtextextended('wallet_ingest:' || v_uid::text, 0));

  select * into v_row
  from public.wallet_pending_payments p
  where p.id = p_id and p.owner_id = v_uid
  for update;
  if not found then
    raise exception 'pending_payment_not_found' using errcode = 'P0002';
  end if;

  -- Idempotent: an already resolved or dismissed payment is returned as it is (no second movement, no second account).
  if v_row.status <> 'pending' then
    return jsonb_build_object('id', v_row.id, 'status', v_row.status, 'transaction_id', v_row.transaction_id);
  end if;

  if p_action = 'dismiss' then
    update public.wallet_pending_payments set status = 'dismissed', resolved_at = now() where id = v_row.id;
    return jsonb_build_object('id', v_row.id, 'status', 'dismissed', 'transaction_id', null);
  end if;

  if p_action = 'use_account' then
    if p_account_id is null then
      raise exception 'account_required' using errcode = '22023';
    end if;
    select a.id, a.archived_at into v_account, v_archived
    from public.accounts a
    where a.id = p_account_id and a.owner_id = v_uid
    for share;
    if v_account is null then
      raise exception 'account_not_found' using errcode = 'P0002';
    end if;
    if v_archived is not null then
      raise exception 'account_archived' using errcode = '23514';
    end if;
  else
    if v_row.card is null then
      raise exception 'card_required' using errcode = '22023';
    end if;
    v_name := left(btrim(regexp_replace(v_row.card, '\s+', ' ', 'g')), 40);
    -- An account that already carries this name (normalized) is reused, never duplicated.
    select a.id into v_account
    from public.accounts a
    where a.owner_id = v_uid and a.archived_at is null
      and private.wallet_norm(a.name) = private.wallet_norm(v_name)
    order by a.created_at, a.id
    limit 1;
    if v_account is null then
      insert into public.accounts (owner_id, name, kind, currency, opening_balance)
      values (v_uid, v_name, 'wallet', 'ARS', 0)
      returning id into v_account;
    end if;
  end if;

  -- A posted import with the same key already exists: the payment is already in Moni, so only link it (no second movement).
  select true, i.transaction_id into v_logged, v_tx
  from public.wallet_imports i
  where i.owner_id = v_uid and i.dedupe_key = v_row.dedupe_key and i.outcome = 'posted';

  if v_logged is null then
    -- Same fallback as wallet_ingest_core / import_mp_payments.
    select c.id into v_category
    from public.categories c
    where c.owner_id = v_uid and c.kind = 'expense' and c.archived_at is null
    order by (lower(c.name) = 'otros') desc, c.created_at, c.id
    limit 1;
    if v_category is null then
      raise exception 'no_category' using errcode = '55000';
    end if;

    insert into public.transactions (owner_id, account_id, category_id, kind, amount, occurred_on, note, status)
    values (v_uid, v_account, v_category, 'expense', v_row.amount, (v_row.received_at at time zone c_tz)::date,
            coalesce(v_row.note, v_row.merchant), 'posted')
    returning id into v_tx;

    insert into public.wallet_imports (owner_id, transaction_id, dedupe_key, amount, merchant, card, outcome, received_at)
    values (v_uid, v_tx, v_row.dedupe_key, v_row.amount, v_row.merchant, v_row.card, 'posted', v_row.received_at);
  end if;

  update public.wallet_pending_payments
  set status = 'resolved', transaction_id = v_tx, resolved_at = now()
  where id = v_row.id;

  return jsonb_build_object('id', v_row.id, 'status', 'resolved', 'transaction_id', v_tx, 'account_id', v_account);
end;
$$;

revoke execute on function public.resolve_wallet_pending_payment(uuid, text, uuid) from public, anon;
grant execute on function public.resolve_wallet_pending_payment(uuid, text, uuid) to authenticated;

commit;
