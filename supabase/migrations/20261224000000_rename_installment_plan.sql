-- Rename an installment plan (cuotas). The plan's name is installment_plans.description (1..80 chars, trimmed). When the purchase is
-- created, create_installment_purchase copies that same text into the note of every installment row (transactions.note), which is
-- what the person sees as the title of each cuota. Plan rows are out of reach of the client UPDATE policy, so the rename goes
-- through one RPC that keeps both in step:
--
--   * public.rename_installment_plan(p_plan_id, p_description): SECURITY DEFINER. Requires auth.uid() and that the plan is the
--     caller's. Same rule as creation: trimmed, 1..80 characters (invalid_description, errcode 22023). A voided plan is rejected
--     (plan_voided, 23514); a plan that is not the caller's or does not exist raises plan_not_found (23503), like void_installment_plan.
--     It updates the plan and, in the same statement flow, the note of the plan's posted installment rows. Nothing else changes
--     (amount, dates, statement, account and category are untouched). Returns the stored (trimmed) name.
--   * EXECUTE: authenticated only; revoked from public and anon.
--
-- Idempotent and wrapped in one transaction. Additive: it does not alter any table.
-- Apply AFTER 20261223000000_insight_push_personalization.sql.
-- Rollback:
--   drop function public.rename_installment_plan(uuid, text);

begin;

create or replace function public.rename_installment_plan(p_plan_id uuid, p_description text)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_status text;
  v_name text;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;
  if p_description is null or char_length(btrim(p_description)) not between 1 and 80 then
    raise exception 'invalid_description' using errcode = '22023';
  end if;
  v_name := btrim(p_description);

  -- Lock the plan so a rename cannot interleave with a void of the same plan.
  select ip.status into v_status
  from public.installment_plans ip
  where ip.id = p_plan_id and ip.owner_id = v_uid
  for update;
  if not found then
    raise exception 'plan_not_found' using errcode = '23503';
  end if;
  if v_status = 'voided' then
    raise exception 'plan_voided' using errcode = '23514';
  end if;

  update public.installment_plans set description = v_name where id = p_plan_id;
  update public.transactions
  set note = v_name
  where installment_plan_id = p_plan_id and owner_id = v_uid and status = 'posted';

  return v_name;
end;
$$;

revoke all on function public.rename_installment_plan(uuid, text) from public, anon, authenticated;
grant execute on function public.rename_installment_plan(uuid, text) to authenticated;

commit;
