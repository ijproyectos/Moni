-- pgTAP: what an imported Mercado Pago expense stores as its name (note), and that renaming it works and is marked as an edit.
-- Run with `supabase test db`.
begin;
create extension if not exists pgtap with schema extensions;

select plan(7);

insert into auth.users (id, email) values ('77777777-7777-7777-7777-777777777777', 'g@example.com');
insert into public.plus_entitlements (user_id, source, granted_at, expires_at)
  values ('77777777-7777-7777-7777-777777777777', 'promo', now() - interval '1 day', now() + interval '30 days');
insert into public.accounts (id, owner_id, name, kind)
  values ('a7000000-0000-0000-0000-000000000001', '77777777-7777-7777-7777-777777777777', 'Mercado Pago', 'wallet');
insert into public.mp_connections (user_id, mp_user_id, account_id)
  values ('77777777-7777-7777-7777-777777777777', 'mp-7', 'a7000000-0000-0000-0000-000000000001');
insert into public.categories (id, owner_id, kind, name, icon, color)
  values ('c7000000-0000-0000-0000-000000000001', '77777777-7777-7777-7777-777777777777', 'expense', 'Otros', 'Utensils', '#E5533D');

select is(public.import_mp_payments('77777777-7777-7777-7777-777777777777', $j$[
  {"payment_id": "n1", "status": "approved", "operation_type": "regular_payment", "amount": 700,
   "date_approved": "2026-03-01T15:00:00Z", "merchant": "Kiosco"},
  {"payment_id": "n2", "status": "approved", "operation_type": "regular_payment", "amount": 900,
   "date_approved": "2026-03-02T15:00:00Z", "merchant": ""}]$j$::jsonb)->>'posted', '2', 'both payments are posted');
select is((select t.note from public.transactions t join public.mp_imported_payments m on m.transaction_id = t.id where m.payment_id = 'n1'),
  'Kiosco', 'the note is the merchant');
select is((select t.note from public.transactions t join public.mp_imported_payments m on m.transaction_id = t.id where m.payment_id = 'n2'),
  null, 'without a merchant the note is empty (the title falls back to the category)');
select is((select edited_at is null from public.mp_imported_payments where payment_id = 'n1'), true, 'not edited yet');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub": "77777777-7777-7777-7777-777777777777", "role": "authenticated"}', true);
select lives_ok($$update public.transactions set note = 'Kiosco de la esquina' where id = (select transaction_id from public.mp_imported_payments where payment_id = 'n1')$$,
  'the owner renames an imported expense');
select is((select note from public.transactions where id = (select transaction_id from public.mp_imported_payments where payment_id = 'n1')),
  'Kiosco de la esquina', 'the new name is stored');
set local role postgres;
select is((select edited_at is not null from public.mp_imported_payments where payment_id = 'n1'), true, 'the rename marks the import as edited');

select * from finish();
rollback;
