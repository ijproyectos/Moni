-- pgTAP: a movement paid from savings keeps amount and account locked, but its name (note) can change.
begin;
create extension if not exists pgtap with schema extensions;

select plan(6);

insert into auth.users (id, email) values ('11111111-1111-1111-1111-111111111111', 'a@example.com');
insert into public.categories (id, owner_id, kind, name, icon, color) values
  ('ca000000-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111', 'expense', 'Viajes', 'Plane', '#064735');
insert into public.ahorro_entries (id, owner_id, currency, kind, amount, occurred_on)
  values ('e0000000-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111', 'ARS', 'withdrawal', 50000, current_date);
insert into public.transactions (id, owner_id, account_id, category_id, kind, amount, occurred_on, note, funding, ahorro_entry_id)
  values ('f0000000-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111', null, 'ca000000-0000-0000-0000-000000000001',
    'expense', 50000, current_date, 'Pasaje', 'savings', 'e0000000-0000-0000-0000-000000000001');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub": "11111111-1111-1111-1111-111111111111", "role": "authenticated"}', true);

select lives_ok($$update public.transactions set note = 'Pasaje a Salta' where id = 'f0000000-0000-0000-0000-000000000001'$$, 'a note-only update is accepted');
select is((select note from public.transactions where id = 'f0000000-0000-0000-0000-000000000001'), 'Pasaje a Salta', 'the name changed');
select lives_ok($$update public.transactions set note = null where id = 'f0000000-0000-0000-0000-000000000001'$$, 'the name can be cleared');
select throws_ok($$update public.transactions set amount = 1 where id = 'f0000000-0000-0000-0000-000000000001'$$, '23514', 'savings_funded_locked', 'the amount stays locked');
select is((select amount from public.transactions where id = 'f0000000-0000-0000-0000-000000000001'), 50000.00, 'the amount did not change');
select is((select status from public.ahorro_entries where id = 'e0000000-0000-0000-0000-000000000001'), 'posted', 'the withdrawal is untouched by the rename');

select * from finish();
rollback;
