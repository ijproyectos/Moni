-- ============================================================================================================================
-- NOT APPLIED. The owner applies this file by hand after review (with a backup first, see CLAUDE.md). The scheduled job in
-- section 7 is registered OFF: admin_settings 'assistant_watches_enabled' is inserted as FALSE, so nothing is evaluated or sent
-- until the owner flips it. To not even register the cron job, delete section 7 before applying. See docs/AGENTE_ENCARGOS.md.
-- ============================================================================================================================
--
-- Assistant standing tasks ("encargos"): the person asks the assistant (insights-chat, app or WhatsApp) to keep an eye on
-- something ("seguime el presupuesto de Brasil y avisame si me paso") and Moni tells them on its own, with a push, when it
-- changes. Deterministic: no model call on the scheduled tick. The Edge Function evaluate-watches reads the active watches with
-- the facts already computed here, decides in TypeScript whether a threshold was newly crossed, composes a Spanish template
-- and sends it through push-send.
--
--   * public.assistant_watches: one row per encargo. kind is a closed set; params holds exactly ONE target id and is validated
--     by a CHECK (private.assistant_watch_params_ok):
--       - trip_budget           {"trip_id": uuid} (personal trip) or {"group_id": uuid} (group trip). Thresholds 50/80/100.
--       - category_month_limit  {"category_id": uuid}. Thresholds 80/100 of the category's monthly limit, every month.
--       - goal_reached          {"goal_id": uuid}. Fires once when the goal reaches its target, then the watch is done.
--     status active | done | cancelled. last_state is {"level": int} (plus "period": "YYYY-MM" for category limits) and is the
--     highest threshold already notified (or already true when the watch was created, so only NEW crossings notify).
--   * RLS on. The owner may only SELECT their rows. Rows are created / cancelled only by the RPCs below (caller's JWT).
--   * public.assistant_watch_limit(): per-person cap of ACTIVE watches (10), defined ONCE here; the Edge Functions mirror it
--     only to word messages (supabase/functions/_shared/assistantWatches.ts WATCH_LIMIT).
--   * public.create_assistant_watch(kind, target): resolves the target BY NAME among the caller's own trips / group trips /
--     expense categories / savings goals (case and accent insensitive, exact match first, then "contains"), so no id ever
--     reaches the model. Returns a status: created | already_watching | ambiguous | not_found | no_budget |
--     unsupported_currency | already_reached, with the current numbers so the assistant can confirm in one line.
--     At the cap raises 'watch_limit_reached' (errcode 22023). Serialized per user.
--   * public.list_assistant_watches() (SECURITY INVOKER) and public.cancel_assistant_watch(id).
--   * Same definitions as the app, computed for an explicit user (private.assistant_watch_facts):
--       - personal trip spent = src/features/trips/domain/tripFinance.ts spentCents: the trip's posted expense movements plus
--         its posted side expenses, each valued ONLY with what was recorded (trip_amount, else the amount in the trip's
--         currency, else skipped as "sin convertir"). Bookings' pending amounts are NOT spent (they are commitments).
--       - group trip spent = the group's posted shared_expenses total (GroupTripPanel / ledger.totalCents). Only ARS group trips
--         (the app cannot convert a USD group trip's ledger either): a USD one answers unsupported_currency.
--       - category limit = private.budget_status_for_user (twin of public.get_budget_status, 20261227000000).
--       - goal = public.savings_goal_reserved(goal) against target_amount (what get_savings_overview shows), or status completed.
--     Thresholds: level 100 means OVER (spent > amount), like get_budget_status 'over'; 80 and 50 mean spent >= 80% / 50%;
--     a goal is reached when reserved >= target. private.assistant_watch_level mirrors levelFor() in
--     supabase/functions/_shared/assistantWatches.ts (keep both in sync; it is only used for the baseline at creation).
--   * No double push with the daily budget reminders (moni-budget-reminders): the facts of a category watch carry the level
--     that runner already pushed this month, and recording a category notification also writes private.recurring_push_log
--     (budget_80 / budget_100), so the daily runner skips it.
--   * Service-role only: public.assistant_watch_batch(after, limit) (one page of active watches of Plus people with a push
--     device and no suspension, with facts, first-name source, hide_details and today's sent count) and
--     public.record_assistant_watch_check(...) (compare-and-set on last_state, so two overlapping runs never notify twice;
--     a notification also goes to private.assistant_watch_log, used for the per-person daily cap).
--   * private.run_assistant_watches_cron(): pg_net call to evaluate-watches with its OWN secret
--     (private.app_secrets 'assistant_watches_cron_secret', header x-moni-watch-secret). Off unless
--     admin_settings 'assistant_watches_enabled' is true (a missing row also means OFF, unlike older switches).
--
-- Account deletion needs no change: every row references auth.users ON DELETE CASCADE.
-- Idempotent and additive (no existing table, function or row is modified), one transaction. Apply AFTER 20270110000000.
-- Rollback:
--   do $$ begin if to_regclass('cron.job') is not null then
--     perform cron.unschedule(j.jobid) from cron.job j where j.jobname = 'moni-assistant-watches'; end if; end $$;
--   drop function private.run_assistant_watches_cron(), public.record_assistant_watch_check(uuid, jsonb, jsonb, text, int),
--     public.assistant_watch_batch(uuid, int), public.cancel_assistant_watch(uuid), public.list_assistant_watches(),
--     public.create_assistant_watch(text, text), private.assistant_watch_candidates(uuid, text),
--     private.assistant_watch_facts(uuid, text, jsonb, date), private.assistant_watch_level(text, numeric, numeric),
--     private.assistant_watch_norm(text), public.assistant_watch_limit();
--   drop table private.assistant_watch_log; drop table public.assistant_watches;
--   drop function private.assistant_watch_params_ok(text, jsonb);
--   delete from public.admin_settings where key = 'assistant_watches_enabled';

begin;

-- 1. Params validation (used by the table CHECK, so it comes first) ---------------------------------------------------------------
create or replace function private.assistant_watch_params_ok(p_kind text, p_params jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_keys text[];
  v_key text;
begin
  if p_params is null or jsonb_typeof(p_params) <> 'object' then
    return false;
  end if;
  select coalesce(array_agg(k), '{}'::text[]) into v_keys from jsonb_object_keys(p_params) as k;
  if coalesce(array_length(v_keys, 1), 0) <> 1 then
    return false;
  end if;
  v_key := v_keys[1];
  if not (
    (p_kind = 'trip_budget' and v_key in ('trip_id', 'group_id'))
    or (p_kind = 'category_month_limit' and v_key = 'category_id')
    or (p_kind = 'goal_reached' and v_key = 'goal_id')
  ) then
    return false;
  end if;
  return jsonb_typeof(p_params -> v_key) = 'string'
     and (p_params ->> v_key) ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
end;
$$;
revoke all on function private.assistant_watch_params_ok(text, jsonb) from public, anon, authenticated;

-- 2. Tables -------------------------------------------------------------------------------------------------------------------------
create table if not exists public.assistant_watches (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  kind text not null check (kind in ('trip_budget', 'category_month_limit', 'goal_reached')),
  params jsonb not null,
  status text not null default 'active' check (status in ('active', 'done', 'cancelled')),
  last_checked_at timestamptz,
  last_notified_at timestamptz,
  last_state jsonb not null default '{}'::jsonb check (jsonb_typeof(last_state) = 'object'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint assistant_watches_params_check check (private.assistant_watch_params_ok(kind, params))
);

-- One active watch per target; a cancelled or done one can be created again.
create unique index if not exists assistant_watches_active_target_idx
  on public.assistant_watches (owner_id, kind, params) where status = 'active';
create index if not exists assistant_watches_active_idx
  on public.assistant_watches (id) where status = 'active';

drop trigger if exists assistant_watches_set_updated_at on public.assistant_watches;
create trigger assistant_watches_set_updated_at
before update on public.assistant_watches
for each row execute function public.set_updated_at();

alter table public.assistant_watches enable row level security;
revoke all on table public.assistant_watches from public, anon, authenticated;
grant select on table public.assistant_watches to authenticated;

drop policy if exists "assistant_watches_select_own" on public.assistant_watches;
create policy "assistant_watches_select_own" on public.assistant_watches
for select to authenticated using (owner_id = (select auth.uid()));

comment on table public.assistant_watches is
  'Standing tasks the person gave the assistant (encargos). Owner can read; rows are written only by the assistant_watch RPCs.';

-- Notifications actually recorded (per-person daily cap, audit). Server only.
create table if not exists private.assistant_watch_log (
  id uuid primary key default gen_random_uuid(),
  watch_id uuid not null references public.assistant_watches (id) on delete cascade,
  owner_id uuid not null references auth.users (id) on delete cascade,
  threshold int not null check (threshold in (50, 80, 100)),
  sent_on date not null,
  created_at timestamptz not null default now()
);
create index if not exists assistant_watch_log_owner_day_idx on private.assistant_watch_log (owner_id, sent_on);
alter table private.assistant_watch_log enable row level security;
revoke all on table private.assistant_watch_log from public, anon, authenticated;

-- 3. The cap, defined once ------------------------------------------------------------------------------------------------------------
create or replace function public.assistant_watch_limit()
returns int
language sql
immutable
set search_path = ''
as $$ select 10 $$;

-- 4. Helpers: name normalization, level, facts, candidates -------------------------------------------------------------------------
create or replace function private.assistant_watch_norm(p_text text)
returns text
language sql
immutable
set search_path = ''
as $$
  select translate(lower(btrim(regexp_replace(coalesce(p_text, ''), '\s+', ' ', 'g'))), 'áéíóúüàèìòùâêîôû', 'aeiouuaeiouaeiou')
$$;

-- Mirror of levelFor() in supabase/functions/_shared/assistantWatches.ts. Highest threshold reached (0 = none).
create or replace function private.assistant_watch_level(p_kind text, p_spent numeric, p_amount numeric)
returns int
language sql
immutable
set search_path = ''
as $$
  select case
    when p_amount is null or p_amount <= 0 or p_spent is null then 0
    when p_kind = 'goal_reached' then case when p_spent >= p_amount then 100 else 0 end
    when p_spent > p_amount then 100
    when p_spent * 100 >= p_amount * 80 then 80
    when p_kind = 'trip_budget' and p_spent * 100 >= p_amount * 50 then 50
    else 0
  end
$$;

-- The numbers of one watch for an explicit owner, with the SAME definitions the app uses (see the header). Never raises for a
-- missing target: it answers {"found": false, "reason": ...}.
create or replace function private.assistant_watch_facts(p_owner uuid, p_kind text, p_params jsonb, p_today date)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_id uuid;
  v_name text;
  v_currency text;
  v_amount numeric;
  v_spent numeric;
  v_status text;
  v_budget_id uuid;
  v_pushed int;
  v_month date := date_trunc('month', p_today)::date;
begin
  if not private.assistant_watch_params_ok(p_kind, p_params) then
    return jsonb_build_object('found', false, 'reason', 'missing');
  end if;

  if p_kind = 'trip_budget' and p_params ? 'trip_id' then
    v_id := (p_params ->> 'trip_id')::uuid;
    select t.name, t.currency, t.budget into v_name, v_currency, v_amount
    from public.trips t
    where t.id = v_id and t.owner_id = p_owner and t.archived_at is null;
    if not found then
      return jsonb_build_object('found', false, 'reason', 'missing');
    end if;
    if v_amount is null then
      return jsonb_build_object('found', false, 'reason', 'no_budget', 'name', v_name);
    end if;
    -- tripFinance.ts valueIn(): the value fixed in the trip's currency, else the amount recorded in that currency, else skipped.
    select coalesce(sum(x.v), 0) into v_spent
    from (
      select case
               when tx.trip_amount is not null then tx.trip_amount
               when v_currency = 'USD' then case when tx.original_currency = 'USD' and tx.original_amount > 0 then tx.original_amount end
               else tx.amount
             end as v
      from public.transactions tx
      where tx.owner_id = p_owner and tx.trip_id = v_id and tx.kind = 'expense' and tx.status = 'posted'
      union all
      select case
               when s.trip_amount is not null then s.trip_amount
               when v_currency = 'USD' then case when s.currency = 'USD' then s.amount end
               when s.currency = 'ARS' then s.amount
               when s.fx_rate is not null then round(s.amount * s.fx_rate, 2)
             end
      from public.trip_side_expenses s
      where s.owner_id = p_owner and s.trip_id = v_id and s.status = 'posted'
    ) x
    where x.v is not null;
    return jsonb_build_object('found', true, 'target', 'trip', 'target_id', v_id, 'name', v_name, 'currency', v_currency,
                              'spent', v_spent, 'amount', v_amount);
  end if;

  if p_kind = 'trip_budget' then
    v_id := (p_params ->> 'group_id')::uuid;
    select g.name, gt.currency, gt.budget into v_name, v_currency, v_amount
    from public.group_trips gt
    join public.groups g on g.id = gt.group_id
    join public.group_members m on m.group_id = g.id and m.user_id = p_owner and m.left_at is null
    where gt.group_id = v_id and g.archived_at is null;
    if not found then
      return jsonb_build_object('found', false, 'reason', 'missing');
    end if;
    if v_amount is null then
      return jsonb_build_object('found', false, 'reason', 'no_budget', 'name', v_name);
    end if;
    if v_currency <> 'ARS' then
      return jsonb_build_object('found', false, 'reason', 'unsupported_currency', 'name', v_name);
    end if;
    select coalesce(sum(e.amount), 0) into v_spent
    from public.shared_expenses e
    where e.group_id = v_id and e.status = 'posted';
    return jsonb_build_object('found', true, 'target', 'group', 'target_id', v_id, 'name', v_name, 'currency', 'ARS',
                              'spent', v_spent, 'amount', v_amount);
  end if;

  if p_kind = 'category_month_limit' then
    v_id := (p_params ->> 'category_id')::uuid;
    select s.budget_id, s.category_name, s.amount, s.spent into v_budget_id, v_name, v_amount, v_spent
    from private.budget_status_for_user(p_owner, v_month) s
    where s.category_id = v_id
    limit 1;
    if v_budget_id is null then
      select c.name into v_name from public.categories c where c.id = v_id and c.owner_id = p_owner and c.archived_at is null;
      return jsonb_build_object('found', false, 'reason', case when v_name is null then 'missing' else 'no_budget' end, 'name', v_name);
    end if;
    -- What the daily budget reminder already pushed this month for this budget (so the person never gets it twice).
    select max(case l.kind when 'budget_100' then 100 when 'budget_80' then 80 end) into v_pushed
    from private.recurring_push_log l
    where l.ref_id = v_budget_id and l.due_on = v_month and l.user_id = p_owner and l.kind in ('budget_80', 'budget_100');
    return jsonb_build_object('found', true, 'target', 'category', 'target_id', v_id, 'name', v_name, 'currency', 'ARS',
                              'spent', v_spent, 'amount', v_amount, 'period', to_char(v_month, 'YYYY-MM'),
                              'already_pushed_level', coalesce(v_pushed, 0));
  end if;

  -- goal_reached
  v_id := (p_params ->> 'goal_id')::uuid;
  select g.name, g.currency, g.target_amount, g.status into v_name, v_currency, v_amount, v_status
  from public.savings_goals g
  where g.id = v_id and g.owner_id = p_owner;
  if not found or v_status = 'archived' then
    return jsonb_build_object('found', false, 'reason', 'missing');
  end if;
  v_spent := public.savings_goal_reserved(v_id);
  return jsonb_build_object('found', true, 'target', 'goal', 'target_id', v_id, 'name', v_name,
                            'currency', coalesce(v_currency, 'ARS'), 'spent', v_spent, 'amount', v_amount,
                            'completed', v_status = 'completed');
end;
$$;
revoke all on function private.assistant_watch_facts(uuid, text, jsonb, date) from public, anon, authenticated;

-- Everything the caller could watch for a kind, with the label the person would use (and a second one, e.g. a destination).
create or replace function private.assistant_watch_candidates(p_user uuid, p_kind text)
returns table (params jsonb, label text, alt text)
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object('trip_id', t.id), t.name, t.destination
  from public.trips t
  where p_kind = 'trip_budget' and t.owner_id = p_user and t.archived_at is null
  union all
  select jsonb_build_object('group_id', g.id), g.name, gt.destination
  from public.group_trips gt
  join public.groups g on g.id = gt.group_id
  join public.group_members m on m.group_id = g.id and m.user_id = p_user and m.left_at is null
  where p_kind = 'trip_budget' and g.archived_at is null
  union all
  select jsonb_build_object('category_id', c.id), c.name, null::text
  from public.categories c
  where p_kind = 'category_month_limit' and c.owner_id = p_user and c.kind = 'expense' and c.archived_at is null
  union all
  select jsonb_build_object('goal_id', g.id), g.name, null::text
  from public.savings_goals g
  where p_kind = 'goal_reached' and g.owner_id = p_user and g.status in ('active', 'paused')
$$;
revoke all on function private.assistant_watch_candidates(uuid, text) from public, anon, authenticated;

-- 5. Caller RPCs ------------------------------------------------------------------------------------------------------------------------
create or replace function public.create_assistant_watch(p_kind text, p_target text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_today date := (now() at time zone 'America/Argentina/Buenos_Aires')::date;
  v_target text;
  v_count int;
  v_params jsonb;
  v_label text;
  v_facts jsonb;
  v_level int;
  v_state jsonb;
  v_existing public.assistant_watches;
  v_row public.assistant_watches;
  v_push boolean;
begin
  if v_user is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;
  if p_kind is null or p_kind not in ('trip_budget', 'category_month_limit', 'goal_reached') then
    raise exception 'invalid_kind' using errcode = '22023';
  end if;
  v_target := private.assistant_watch_norm(p_target);
  if char_length(v_target) not between 1 and 60 then
    raise exception 'invalid_target' using errcode = '22023';
  end if;

  -- Exact name first; only when nothing matches exactly, "contains".
  select count(*) into v_count
  from private.assistant_watch_candidates(v_user, p_kind) c
  where private.assistant_watch_norm(c.label) = v_target or private.assistant_watch_norm(c.alt) = v_target;
  if v_count = 1 then
    select c.params, c.label into v_params, v_label
    from private.assistant_watch_candidates(v_user, p_kind) c
    where private.assistant_watch_norm(c.label) = v_target or private.assistant_watch_norm(c.alt) = v_target;
  elsif v_count = 0 then
    select count(*) into v_count
    from private.assistant_watch_candidates(v_user, p_kind) c
    where strpos(private.assistant_watch_norm(c.label), v_target) > 0
       or strpos(private.assistant_watch_norm(c.alt), v_target) > 0;
    if v_count = 1 then
      select c.params, c.label into v_params, v_label
      from private.assistant_watch_candidates(v_user, p_kind) c
      where strpos(private.assistant_watch_norm(c.label), v_target) > 0
         or strpos(private.assistant_watch_norm(c.alt), v_target) > 0;
    elsif v_count > 1 then
      return jsonb_build_object('status', 'ambiguous', 'options', (
        select coalesce(jsonb_agg(x.label), '[]'::jsonb) from (
          select c.label from private.assistant_watch_candidates(v_user, p_kind) c
          where strpos(private.assistant_watch_norm(c.label), v_target) > 0
             or strpos(private.assistant_watch_norm(c.alt), v_target) > 0
          order by c.label limit 8
        ) x));
    else
      return jsonb_build_object('status', 'not_found', 'options', (
        select coalesce(jsonb_agg(x.label), '[]'::jsonb) from (
          select c.label from private.assistant_watch_candidates(v_user, p_kind) c order by c.label limit 8
        ) x));
    end if;
  else
    return jsonb_build_object('status', 'ambiguous', 'options', (
      select coalesce(jsonb_agg(x.label), '[]'::jsonb) from (
        select c.label from private.assistant_watch_candidates(v_user, p_kind) c
        where private.assistant_watch_norm(c.label) = v_target or private.assistant_watch_norm(c.alt) = v_target
        order by c.label limit 8
      ) x));
  end if;

  v_facts := private.assistant_watch_facts(v_user, p_kind, v_params, v_today);
  if (v_facts ->> 'found')::boolean is not true then
    return jsonb_build_object('status', coalesce(v_facts ->> 'reason', 'not_found'), 'target_name', v_label);
  end if;
  v_level := case
    when p_kind = 'goal_reached' and (v_facts ->> 'completed')::boolean then 100
    else private.assistant_watch_level(p_kind, (v_facts ->> 'spent')::numeric, (v_facts ->> 'amount')::numeric)
  end;
  v_push := exists (select 1 from public.push_subscriptions ps where ps.user_id = v_user);
  v_facts := v_facts - 'target_id' - 'already_pushed_level' - 'target';
  if p_kind = 'goal_reached' and v_level = 100 then
    return jsonb_build_object('status', 'already_reached', 'target_name', v_label, 'facts', v_facts);
  end if;

  -- One change at a time per person: the duplicate check and the cap check below must see a stable table.
  perform pg_advisory_xact_lock(hashtextextended('assistant_watch:' || v_user::text, 0));

  select * into v_existing
  from public.assistant_watches w
  where w.owner_id = v_user and w.kind = p_kind and w.params = v_params and w.status = 'active'
  limit 1;
  if found then
    return jsonb_build_object('status', 'already_watching', 'watch_id', v_existing.id, 'target_name', v_label,
                              'facts', v_facts, 'level', v_level, 'push_enabled', v_push);
  end if;

  if (select count(*) from public.assistant_watches w where w.owner_id = v_user and w.status = 'active')
     >= public.assistant_watch_limit() then
    raise exception 'watch_limit_reached' using errcode = '22023';
  end if;

  -- Baseline: what is already true now is not news; only a NEW crossing notifies.
  v_state := jsonb_build_object('level', v_level);
  if p_kind = 'category_month_limit' then
    v_state := v_state || jsonb_build_object('period', v_facts ->> 'period');
  end if;

  insert into public.assistant_watches (owner_id, kind, params, last_state, last_checked_at)
  values (v_user, p_kind, v_params, v_state, now())
  returning * into v_row;

  return jsonb_build_object('status', 'created', 'watch_id', v_row.id, 'target_name', v_label, 'facts', v_facts,
                            'level', v_level, 'push_enabled', v_push);
end;
$$;

-- Active watches of the caller with the CURRENT name of their target (RLS applies to every table read).
create or replace function public.list_assistant_watches()
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', w.id,
    'kind', w.kind,
    'target_name', coalesce(
      (select t.name from public.trips t where t.id = (w.params ->> 'trip_id')::uuid),
      (select g.name from public.groups g where g.id = (w.params ->> 'group_id')::uuid),
      (select c.name from public.categories c where c.id = (w.params ->> 'category_id')::uuid),
      (select sg.name from public.savings_goals sg where sg.id = (w.params ->> 'goal_id')::uuid)
    ),
    'level', coalesce((w.last_state ->> 'level')::int, 0),
    'created_on', (w.created_at at time zone 'America/Argentina/Buenos_Aires')::date
  ) order by w.created_at), '[]'::jsonb)
  from public.assistant_watches w
  where w.owner_id = (select auth.uid()) and w.status = 'active'
$$;

create or replace function public.cancel_assistant_watch(p_id uuid)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_rows int;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;
  update public.assistant_watches w
  set status = 'cancelled'
  where w.id = p_id and w.owner_id = auth.uid() and w.status = 'active';
  get diagnostics v_rows = row_count;
  return v_rows > 0;
end;
$$;

-- 6. Service-role RPCs for evaluate-watches -------------------------------------------------------------------------------------------
-- One page (ordered by id, after p_after) of active watches whose owner can get a push right now. The page is chosen FIRST
-- (materialized) so the facts are only computed for the rows returned.
create or replace function public.assistant_watch_batch(p_after uuid, p_limit int)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_today date := (now() at time zone 'America/Argentina/Buenos_Aires')::date;
  v_result jsonb;
begin
  with page as materialized (
    select w.id, w.owner_id, w.kind, w.params, w.last_state, w.last_notified_at
    from public.assistant_watches w
    where w.status = 'active'
      and (p_after is null or w.id > p_after)
      and public.is_plus_user(w.owner_id)
      and exists (select 1 from public.push_subscriptions ps where ps.user_id = w.owner_id)
      and not exists (select 1 from public.account_suspensions s where s.user_id = w.owner_id)
    order by w.id
    limit least(greatest(coalesce(p_limit, 100), 1), 200)
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', p.id,
    'owner_id', p.owner_id,
    'kind', p.kind,
    'last_state', p.last_state,
    'last_notified_at', p.last_notified_at,
    'display_name', pr.display_name,
    'hide_details', coalesce(np.hide_details, false),
    'sent_today', (select count(*) from private.assistant_watch_log l where l.owner_id = p.owner_id and l.sent_on = v_today),
    'facts', private.assistant_watch_facts(p.owner_id, p.kind, p.params, v_today)
  ) order by p.id), '[]'::jsonb) into v_result
  from page p
  left join public.profiles pr on pr.id = p.owner_id
  left join public.notification_prefs np on np.user_id = p.owner_id;
  return v_result;
end;
$$;

-- Compare-and-set: only applies when last_state is still p_prev_state (an overlapping run already handled it otherwise).
-- p_threshold not null = a notification is being sent now: it is logged (daily cap) and, for a category limit, mirrored into the
-- daily budget reminder's log so that runner does not push the same thing again.
create or replace function public.record_assistant_watch_check(
  p_watch uuid,
  p_prev_state jsonb,
  p_state jsonb,
  p_status text,
  p_threshold int
)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_today date := (now() at time zone 'America/Argentina/Buenos_Aires')::date;
  v_row public.assistant_watches;
  v_budget_id uuid;
begin
  if p_status is null or p_status not in ('active', 'done') then
    raise exception 'invalid_status' using errcode = '22023';
  end if;
  if p_threshold is not null and p_threshold not in (50, 80, 100) then
    raise exception 'invalid_threshold' using errcode = '22023';
  end if;
  if p_state is null or jsonb_typeof(p_state) <> 'object' or p_prev_state is null then
    raise exception 'invalid_state' using errcode = '22023';
  end if;

  update public.assistant_watches w
  set last_checked_at = now(),
      last_state = p_state,
      status = p_status,
      last_notified_at = case when p_threshold is not null then now() else w.last_notified_at end
  where w.id = p_watch and w.status = 'active' and w.last_state = p_prev_state
  returning * into v_row;
  if not found then
    return false;
  end if;

  if p_threshold is not null then
    insert into private.assistant_watch_log (watch_id, owner_id, threshold, sent_on)
    values (v_row.id, v_row.owner_id, p_threshold, v_today);
    if v_row.kind = 'category_month_limit' then
      select bg.id into v_budget_id
      from public.budgets bg
      where bg.owner_id = v_row.owner_id and bg.category_id = (v_row.params ->> 'category_id')::uuid and bg.archived_at is null
      limit 1;
      if v_budget_id is not null then
        insert into private.recurring_push_log (kind, ref_id, due_on, user_id)
        values ('budget_80', v_budget_id, date_trunc('month', v_today)::date, v_row.owner_id)
        on conflict do nothing;
        if p_threshold = 100 then
          insert into private.recurring_push_log (kind, ref_id, due_on, user_id)
          values ('budget_100', v_budget_id, date_trunc('month', v_today)::date, v_row.owner_id)
          on conflict do nothing;
        end if;
      end if;
    end if;
  end if;
  return true;
end;
$$;

-- Grants --------------------------------------------------------------------------------------------------------------------------------
revoke all on function
  public.assistant_watch_limit(),
  public.create_assistant_watch(text, text),
  public.list_assistant_watches(),
  public.cancel_assistant_watch(uuid),
  public.assistant_watch_batch(uuid, int),
  public.record_assistant_watch_check(uuid, jsonb, jsonb, text, int),
  private.assistant_watch_norm(text),
  private.assistant_watch_level(text, numeric, numeric)
from public, anon, authenticated;
grant execute on function
  public.assistant_watch_limit(),
  public.create_assistant_watch(text, text),
  public.list_assistant_watches(),
  public.cancel_assistant_watch(uuid)
to authenticated;
grant execute on function
  public.assistant_watch_batch(uuid, int),
  public.record_assistant_watch_check(uuid, jsonb, jsonb, text, int)
to service_role;

-- 7. Scheduled call into evaluate-watches (registered OFF, see the top of this file) ---------------------------------------------------
insert into public.admin_settings (key, enabled) values ('assistant_watches_enabled', false)
on conflict (key) do nothing;

-- Fires one async pg_net request. Returns the request id, or NULL when it did nothing: switch off (or missing row), or the URL /
-- secret is not stored yet. Its own secret and header: never push-send's or generate-insight-push's.
create or replace function private.run_assistant_watches_cron()
returns bigint
language plpgsql
volatile
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_enabled boolean;
  v_url text;
  v_secret text;
begin
  select s.enabled into v_enabled from public.admin_settings s where s.key = 'assistant_watches_enabled';
  if coalesce(v_enabled, false) is not true then
    return null;
  end if;
  select value into v_url from private.app_secrets where name = 'supabase_url';
  select value into v_secret from private.app_secrets where name = 'assistant_watches_cron_secret';
  if v_url is null or v_secret is null then
    return null;
  end if;
  return net.http_post(
    url := rtrim(v_url, '/') || '/functions/v1/evaluate-watches',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-moni-watch-secret', v_secret),
    body := jsonb_build_object('job', 'evaluate_watches'),
    timeout_milliseconds := 55000
  );
end;
$$;
revoke all on function private.run_assistant_watches_cron() from public, anon, authenticated;

-- Every 30 minutes between 08:00 and 21:30 Argentina (11:00-00:30 UTC; Argentina is UTC-3 all year). The function also enforces
-- quiet hours (22:00-08:00) itself. Skipped when pg_cron is not installed; any older copy is removed first.
do $$
begin
  if to_regclass('cron.job') is not null then
    perform cron.unschedule(j.jobid) from cron.job j where j.jobname = 'moni-assistant-watches';
    perform cron.schedule(
      'moni-assistant-watches', '*/30 0,11-23 * * *', $job$ select private.run_assistant_watches_cron() $job$
    );
  end if;
end $$;

commit;
