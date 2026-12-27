-- Apple Wallet import: purchases charged in a foreign currency (USD, EUR, GBP, BRL).
--
-- Until now wallet-ingest rejected any amount that was not in pesos. Now the Edge Function detects the currency, converts the
-- charge to pesos with the owner's policy (dólar tarjeta venta; EUR/GBP/BRL go through the reference USD rate) and records the
-- movement in pesos right away. Afterwards the person can choose, from the app, to keep it in pesos or annotate it in dollars.
--
--   * public.wallet_fx_choices: one row per foreign Apple Pay movement (unique transaction_id, cascades with it and with the user).
--     status pending -> resolved (choice 'pesos' | 'usd'). The owner may SELECT their rows (RLS); no client writes: rows are
--     created only by the ingest below and changed only by resolve_wallet_fx_choice().
--   * private.wallet_ingest_core(...): the body of public.ingest_wallet_transaction (20270102000000), unchanged for pesos, plus
--     optional foreign data. For a foreign charge:
--       - validated server side: currency in USD/EUR/GBP/BRL; original amount and USD equivalent > 0 and < 1e9; fx rate (ARS per
--         USD) > 0 and < 1e8; for USD the USD equivalent equals the original amount; the pesos amount matches usd x rate (within
--         0.6 % + 1 cent, the rounding of the reference conversion); the label (e.g. 'R$ 42,50') has the currency's symbol and the
--         same number as the original amount. Anything else -> rejected invalid_fx (row recorded, nothing created).
--       - dedupe key uses '<CUR>:<original amount>' instead of the pesos amount, so the same Apple Pay event posted twice is a
--         duplicate even if the exchange rate moved between the two posts (no second movement, no second prompt).
--       - note = merchant (cut to fit) || ' · ' || label, e.g. 'Padaria · R$ 42,50'. wallet_imports keeps the plain merchant.
--       - creates the wallet_fx_choices row in the same transaction; the result also carries choice_id, original_currency,
--         original_amount, usd_amount and fx_rate.
--   * public.ingest_wallet_transaction(text, numeric, text, text, timestamptz): same signature, grants and result; now a thin
--     wrapper over the core with no foreign data (pesos behavior unchanged).
--   * public.ingest_wallet_foreign_transaction(... + p_original_currency, p_original_amount, p_usd_amount, p_fx_rate,
--     p_original_label) -> jsonb. service_role only.
--   * public.resolve_wallet_fx_choice(p_choice_id uuid, p_choice text) -> jsonb. Authenticated, SECURITY DEFINER, owner only
--     ('not_authenticated' 42501, 'invalid_choice' 22023, 'fx_choice_not_found' P0002). Idempotent: an already resolved choice
--     is returned as it is. 'pesos' only resolves. 'usd' sets transactions.original_currency = 'USD', original_amount =
--     usd_amount, fx_rate = fx_rate_ars_per_usd (amount in pesos untouched) when the movement is still posted, in pesos and with
--     the same amount; otherwise 'fx_movement_changed' 55000 and nothing changes.
--
-- Idempotent, additive, one transaction. Apply AFTER 20270102000000_wallet_ingest.sql. Apply with a backup first.
-- Rollback (the foreign movements stay as normal peso movements):
--   drop function if exists public.resolve_wallet_fx_choice(uuid, text);
--   drop function if exists public.ingest_wallet_foreign_transaction(text, numeric, text, text, timestamptz, text, numeric,
--     numeric, numeric, text);
--   re-run the public.ingest_wallet_transaction definition of 20270102000000;
--   drop function if exists private.wallet_ingest_core(text, numeric, text, text, timestamptz, text, numeric, numeric, numeric,
--     text);
--   drop table if exists public.wallet_fx_choices;

begin;

-- Table --------------------------------------------------------------------------------------------------------------------------

create table if not exists public.wallet_fx_choices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  transaction_id uuid not null unique references public.transactions (id) on delete cascade,
  merchant text not null check (char_length(merchant) between 1 and 80),
  original_currency text not null check (original_currency in ('USD', 'EUR', 'GBP', 'BRL')),
  original_amount numeric(14, 2) not null check (original_amount > 0),
  usd_amount numeric(14, 2) not null check (usd_amount > 0),
  fx_rate_ars_per_usd numeric(12, 4) not null check (fx_rate_ars_per_usd > 0),
  ars_amount numeric(14, 2) not null check (ars_amount > 0),
  status text not null default 'pending' check (status in ('pending', 'resolved')),
  choice text null check (choice in ('pesos', 'usd')),
  created_at timestamptz not null default now(),
  resolved_at timestamptz null,
  constraint wallet_fx_choices_resolution check (
    (status = 'pending' and choice is null and resolved_at is null)
    or (status = 'resolved' and choice is not null and resolved_at is not null)
  )
);

comment on table public.wallet_fx_choices is
  'Apple Pay purchase charged in a foreign currency, recorded in pesos: pending choice to keep it in pesos or annotate it in USD.';

create index if not exists wallet_fx_choices_pending_idx
  on public.wallet_fx_choices (user_id, created_at desc)
  where status = 'pending';

alter table public.wallet_fx_choices enable row level security;

revoke all on table public.wallet_fx_choices from public, anon, authenticated;
grant select on table public.wallet_fx_choices to authenticated;

drop policy if exists wallet_fx_choices_select_own on public.wallet_fx_choices;
create policy wallet_fx_choices_select_own on public.wallet_fx_choices
  for select to authenticated
  using (user_id = (select auth.uid()));

-- Core ingest --------------------------------------------------------------------------------------------------------------------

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

  -- Foreign charge (see header): everything the Edge Function computed is checked again here.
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
             where i.owner_id = v_owner and i.dedupe_key in (v_key, v_prev_key) and i.outcome <> 'rejected') then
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

-- Service ingest (pesos): same signature, grants and result as 20270102000000 ----------------------------------------------------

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
begin
  return private.wallet_ingest_core(p_token_hash, p_amount, p_merchant, p_card, p_received_at, null, null, null, null, null);
end;
$$;

revoke execute on function public.ingest_wallet_transaction(text, numeric, text, text, timestamptz) from public, anon, authenticated;
grant execute on function public.ingest_wallet_transaction(text, numeric, text, text, timestamptz) to service_role;

-- Service ingest (foreign currency) ----------------------------------------------------------------------------------------------

create or replace function public.ingest_wallet_foreign_transaction(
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
security definer
set search_path = ''
as $$
begin
  -- A missing currency is never read as pesos here: '' fails the foreign validation (rejected invalid_fx).
  return private.wallet_ingest_core(p_token_hash, p_amount, p_merchant, p_card, p_received_at,
                                    coalesce(p_original_currency, ''), p_original_amount, p_usd_amount, p_fx_rate,
                                    p_original_label);
end;
$$;

revoke execute on function public.ingest_wallet_foreign_transaction(text, numeric, text, text, timestamptz, text, numeric, numeric,
  numeric, text) from public, anon, authenticated;
grant execute on function public.ingest_wallet_foreign_transaction(text, numeric, text, text, timestamptz, text, numeric, numeric,
  numeric, text) to service_role;

-- User RPC -----------------------------------------------------------------------------------------------------------------------

create or replace function public.resolve_wallet_fx_choice(p_choice_id uuid, p_choice text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_row public.wallet_fx_choices;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;
  if p_choice is null or p_choice not in ('pesos', 'usd') then
    raise exception 'invalid_choice' using errcode = '22023';
  end if;

  select * into v_row
  from public.wallet_fx_choices f
  where f.id = p_choice_id and f.user_id = v_uid
  for update;
  if not found then
    raise exception 'fx_choice_not_found' using errcode = 'P0002';
  end if;

  -- Idempotent: a second call (same or other choice) changes nothing.
  if v_row.status = 'resolved' then
    return jsonb_build_object('id', v_row.id, 'status', v_row.status, 'choice', v_row.choice,
                              'transaction_id', v_row.transaction_id);
  end if;

  if p_choice = 'usd' then
    -- Only the movement as it was recorded: still posted, in pesos, same amount. An edited or voided one is left alone.
    update public.transactions t
    set original_amount = v_row.usd_amount,
        original_currency = 'USD',
        fx_rate = v_row.fx_rate_ars_per_usd
    where t.id = v_row.transaction_id
      and t.owner_id = v_uid
      and t.status = 'posted'
      and t.original_currency is null
      and t.amount = v_row.ars_amount;
    if not found then
      raise exception 'fx_movement_changed' using errcode = '55000';
    end if;
  end if;

  update public.wallet_fx_choices
  set status = 'resolved', choice = p_choice, resolved_at = now()
  where id = v_row.id;

  return jsonb_build_object('id', v_row.id, 'status', 'resolved', 'choice', p_choice, 'transaction_id', v_row.transaction_id);
end;
$$;

revoke execute on function public.resolve_wallet_fx_choice(uuid, text) from public, anon;
grant execute on function public.resolve_wallet_fx_choice(uuid, text) to authenticated;

commit;
