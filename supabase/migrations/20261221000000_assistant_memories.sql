-- Assistant memory: short notes about the person (a goal, a worry, how to be spoken to, stable context) that the assistant
-- (insights-chat) may save when the person tells it something about themself that matters for future conversations, and tells
-- them in the same reply. They are loaded at the start of each request. The person sees every note in Configuración > Lo que Moni
-- sabe de vos and can delete it. No conversation is stored; the model decides what to save, within the rules of its prompt.
--
--   * public.assistant_memories: one row per note. kind is goal | concern | preference | context. content is one short
--     sentence, 1..200 chars, already trimmed, no control characters.
--   * RLS on. The owner may SELECT and DELETE their own rows (the client deletes one or all straight through RLS).
--     Nobody gets INSERT / UPDATE: rows are created only by save_assistant_memory(), which is SECURITY DEFINER.
--   * public.assistant_memory_limit(): the per-user cap (30), defined ONCE here. The Edge Function mirrors it in
--     MEMORY_LIMIT (supabase/functions/insights-chat/lib.ts) only to bound its read and to word the "full" message; the
--     database is the one that enforces it.
--   * public.save_assistant_memory(kind, content): trims and validates, de-duplicates (same normalized text, case and
--     whitespace insensitive, returns the existing row with already_saved = true), and at the cap raises
--     'memory_limit_reached' (errcode 22023) instead of silently deleting an old note. Serialized per user so two
--     concurrent saves cannot overshoot the cap.
--   * public.delete_assistant_memory(id): SECURITY INVOKER (RLS applies), returns whether a row was deleted. Used by the
--     assistant tool "forget_memory", which runs with the caller's JWT.
--
-- Account deletion needs no change: private.delete_account_data ends with `delete from auth.users`, and the foreign key
-- below is ON DELETE CASCADE (proved in supabase/tests/assistant_memories.test.sql).
--
-- Idempotent and wrapped in one transaction. Additive: it does not alter any existing table.
-- Apply AFTER 20261220000000_subscription_reference_prices.sql.
-- Rollback:
--   drop function public.save_assistant_memory(text, text), public.delete_assistant_memory(uuid),
--     public.assistant_memory_limit();
--   drop table public.assistant_memories;

begin;

create table if not exists public.assistant_memories (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  kind text not null check (kind in ('goal', 'concern', 'preference', 'context')),
  content text not null check (
    char_length(btrim(content)) between 1 and 200
    and content = btrim(content)
    and content !~ '[[:cntrl:]]'
  ),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists assistant_memories_user_created_idx
  on public.assistant_memories (user_id, created_at desc);

alter table public.assistant_memories enable row level security;

revoke all on table public.assistant_memories from public, anon, authenticated;
grant select, delete on table public.assistant_memories to authenticated;

drop policy if exists "assistant_memories_select_own" on public.assistant_memories;
create policy "assistant_memories_select_own" on public.assistant_memories
for select to authenticated using (user_id = (select auth.uid()));

drop policy if exists "assistant_memories_delete_own" on public.assistant_memories;
create policy "assistant_memories_delete_own" on public.assistant_memories
for delete to authenticated using (user_id = (select auth.uid()));

comment on table public.assistant_memories is
  'Short notes the person told the assistant to remember. Owner can read and delete; rows are created only by save_assistant_memory().';

-- The cap, defined once -----------------------------------------------------------------------------------------

create or replace function public.assistant_memory_limit()
returns int
language sql
immutable
set search_path = ''
as $$ select 30 $$;

-- Save ------------------------------------------------------------------------------------------------------------

create or replace function public.save_assistant_memory(p_kind text, p_content text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_content text;
  v_existing public.assistant_memories;
  v_row public.assistant_memories;
begin
  if v_user is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;
  if p_kind is null or p_kind not in ('goal', 'concern', 'preference', 'context') then
    raise exception 'invalid_kind' using errcode = '22023';
  end if;
  -- Trim and collapse any run of whitespace (newlines and tabs included) into one space.
  v_content := btrim(regexp_replace(coalesce(p_content, ''), '\s+', ' ', 'g'));
  if char_length(v_content) not between 1 and 200 or v_content ~ '[[:cntrl:]]' then
    raise exception 'invalid_content' using errcode = '22023';
  end if;

  -- One save at a time per person: the duplicate check and the cap check below must see a stable table.
  perform pg_advisory_xact_lock(hashtextextended('assistant_memory:' || v_user::text, 0));

  select * into v_existing
  from public.assistant_memories m
  where m.user_id = v_user and lower(m.content) = lower(v_content)
  order by m.created_at
  limit 1;
  if found then
    return to_jsonb(v_existing) || jsonb_build_object('already_saved', true);
  end if;

  if (select count(*) from public.assistant_memories m where m.user_id = v_user) >= public.assistant_memory_limit() then
    raise exception 'memory_limit_reached' using errcode = '22023';
  end if;

  insert into public.assistant_memories (user_id, kind, content)
  values (v_user, p_kind, v_content)
  returning * into v_row;

  return to_jsonb(v_row) || jsonb_build_object('already_saved', false);
end;
$$;

-- Delete one (RLS applies) --------------------------------------------------------------------------------------

create or replace function public.delete_assistant_memory(p_id uuid)
returns boolean
language plpgsql
volatile
security invoker
set search_path = ''
as $$
declare
  v_rows int;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;
  delete from public.assistant_memories m where m.id = p_id and m.user_id = auth.uid();
  get diagnostics v_rows = row_count;
  return v_rows > 0;
end;
$$;

-- Grants ----------------------------------------------------------------------------------------------------------

revoke all on function
  public.assistant_memory_limit(),
  public.save_assistant_memory(text, text),
  public.delete_assistant_memory(uuid)
from public, anon, authenticated;
grant execute on function
  public.assistant_memory_limit(),
  public.save_assistant_memory(text, text),
  public.delete_assistant_memory(uuid)
to authenticated;

commit;
