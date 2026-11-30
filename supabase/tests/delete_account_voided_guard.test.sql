-- pgTAP: reproduces the real production bug found by replaying an actual user's data locally (not inferred from
-- reading code): deleting an account with a VOIDED shared expense or settlement the person created/paid used to
-- fail with `voided_row_is_immutable`, because reassigning the row's owner to the "Ex integrante" ghost is an
-- UPDATE, and the guard_status_transition() trigger (20261026000000) blocks ANY update once status='voided',
-- not just changes to amount/status. See 20261218000100_delete_account_voided_guard.sql for the fix (same
-- disable/enable-trigger pattern already used for shared_expense_splits_immutable).
begin;
create extension if not exists pgtap with schema extensions;

select plan(4);

insert into auth.users (id, email) values
  ('11111111-1111-1111-1111-111111111111', 'a@example.com'),
  ('22222222-2222-2222-2222-222222222222', 'b@example.com');

insert into public.groups (id, name, kind, created_by) values
  ('90000000-0000-0000-0000-000000000021', 'Depto', 'hogar', '11111111-1111-1111-1111-111111111111');
insert into public.group_members (group_id, user_id, role) values
  ('90000000-0000-0000-0000-000000000021', '11111111-1111-1111-1111-111111111111', 'owner'),
  ('90000000-0000-0000-0000-000000000021', '22222222-2222-2222-2222-222222222222', 'member');

-- A shared expense A created, then voided.
insert into public.shared_expenses (id, group_id, created_by, paid_by, description, amount, occurred_on, split_method)
values ('91000000-0000-0000-0000-000000000001', '90000000-0000-0000-0000-000000000021',
        '11111111-1111-1111-1111-111111111111', '11111111-1111-1111-1111-111111111111', 'Super', 100, '2026-11-01', 'equal');
insert into public.shared_expense_splits (group_id, expense_id, user_id, share_amount) values
  ('90000000-0000-0000-0000-000000000021', '91000000-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111', 50),
  ('90000000-0000-0000-0000-000000000021', '91000000-0000-0000-0000-000000000001', '22222222-2222-2222-2222-222222222222', 50);
update public.shared_expenses set status = 'voided' where id = '91000000-0000-0000-0000-000000000001';

-- A settlement A created, then voided.
insert into public.settlements (id, group_id, created_by, from_user, to_user, amount, occurred_on)
values ('92000000-0000-0000-0000-000000000001', '90000000-0000-0000-0000-000000000021',
        '11111111-1111-1111-1111-111111111111', '22222222-2222-2222-2222-222222222222',
        '11111111-1111-1111-1111-111111111111', 50, '2026-11-02');
update public.settlements set status = 'voided' where id = '92000000-0000-0000-0000-000000000001';

-- Sanity: the voided rows really are frozen against an ordinary update (proves the guard is active, same as prod).
select throws_ok(
  $$update public.shared_expenses set description = 'x' where id = '91000000-0000-0000-0000-000000000001'$$,
  '23514', 'voided_row_is_immutable', 'voided shared_expenses are frozen against ordinary edits, as designed');

-- A deletes the account: must succeed despite the voided rows.
select lives_ok($$select private.delete_account_data('11111111-1111-1111-1111-111111111111')$$,
  'delete_account_data succeeds with a voided shared_expense and a voided settlement A created');

select is(
  (select created_by from public.shared_expenses where id = '91000000-0000-0000-0000-000000000001'),
  (select ghost_id from private.deleted_account_ghosts order by created_at desc limit 1),
  'the voided shared_expense is reassigned to the ghost, not left dangling or blocking deletion');

select is(
  (select created_by from public.settlements where id = '92000000-0000-0000-0000-000000000001'),
  (select ghost_id from private.deleted_account_ghosts order by created_at desc limit 1),
  'the voided settlement is reassigned to the ghost too');

select * from finish();
rollback;
