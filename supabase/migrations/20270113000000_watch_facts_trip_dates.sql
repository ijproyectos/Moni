-- Encargos: the trip_budget facts also carry the trip dates, so the push can say how many days are left and how much is left
-- to spend per day (supabase/functions/evaluate-watches/lib.ts).
--
-- Additive and small: the original private.assistant_watch_facts (20270111000000_assistant_watches.sql) is renamed untouched to
-- private.assistant_watch_facts_base, and a wrapper with the SAME name and signature calls it and, for a trip or a group trip
-- that was found, adds 'starts_on' and 'ends_on' to the JSON. Every caller (create_assistant_watch, assistant_watch_batch) keeps
-- calling private.assistant_watch_facts and gets the same keys plus those two; consumers that ignore them are unaffected.
--
-- Rollback notes (run in this order, in one transaction):
--   drop function private.assistant_watch_facts(uuid, text, jsonb, date);
--   alter function private.assistant_watch_facts_base(uuid, text, jsonb, date) rename to assistant_watch_facts;
-- Nothing else changes: no table, no data, no grant to anon/authenticated.

alter function private.assistant_watch_facts(uuid, text, jsonb, date) rename to assistant_watch_facts_base;

create or replace function private.assistant_watch_facts(p_owner uuid, p_kind text, p_params jsonb, p_today date)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_facts jsonb := private.assistant_watch_facts_base(p_owner, p_kind, p_params, p_today);
  v_target text := v_facts ->> 'target';
  v_id uuid;
  v_starts date;
  v_ends date;
begin
  if coalesce((v_facts ->> 'found')::boolean, false) is not true or v_target not in ('trip', 'group') then
    return v_facts;
  end if;
  v_id := (v_facts ->> 'target_id')::uuid;
  if v_target = 'trip' then
    select t.starts_on, t.ends_on into v_starts, v_ends
    from public.trips t
    where t.id = v_id and t.owner_id = p_owner;
  else
    select gt.starts_on, gt.ends_on into v_starts, v_ends
    from public.group_trips gt
    where gt.group_id = v_id;
  end if;
  if v_ends is null then
    return v_facts;
  end if;
  return v_facts || jsonb_build_object('starts_on', v_starts, 'ends_on', v_ends);
end;
$$;
revoke all on function private.assistant_watch_facts(uuid, text, jsonb, date) from public, anon, authenticated;
