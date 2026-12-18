-- pgTAP: `supabase test db` against a local stack, after 20270109000000_delete_whatsapp_data_with_account.
begin;
create extension if not exists pgtap with schema extensions;

select plan(5);

insert into auth.users (id, email) values
  ('11111111-1111-1111-1111-111111111111', 'a@example.com'),
  ('22222222-2222-2222-2222-222222222222', 'b@example.com');

insert into public.whatsapp_links (user_id, wa_id) values
  ('11111111-1111-1111-1111-111111111111', '5491100000001'),
  ('22222222-2222-2222-2222-222222222222', '5491100000002');

insert into public.whatsapp_inbound_messages (wamid, wa_id, message_type, body, sent_at) values
  ('wamid.a1', '5491100000001', 'text', 'gasto 100', now()),
  ('wamid.a2', '5491100000001', 'text', 'gasto 200', now()),
  ('wamid.b1', '5491100000002', 'text', 'gasto 300', now()),
  ('wamid.x1', '5491100000009', 'text', 'nadie lo vinculó', now());
insert into public.whatsapp_link_attempts (wa_id) values ('5491100000001'), ('5491100000002');

delete from auth.users where id = '11111111-1111-1111-1111-111111111111';

select is((select count(*) from public.whatsapp_inbound_messages where wa_id = '5491100000001'), 0::bigint,
  'the deleted person''s messages are gone');
select is((select count(*) from public.whatsapp_link_attempts where wa_id = '5491100000001'), 0::bigint,
  'the deleted person''s link attempts are gone');
select is((select count(*) from public.whatsapp_inbound_messages where wa_id = '5491100000002'), 1::bigint,
  'another person''s messages stay');
select is((select count(*) from public.whatsapp_inbound_messages where wa_id = '5491100000009'), 1::bigint,
  'messages from a number nobody linked stay');

delete from auth.users where id = '22222222-2222-2222-2222-222222222222';
select is((select count(*) from public.whatsapp_inbound_messages where wa_id = '5491100000002'), 0::bigint,
  'a second deletion removes its own messages too');

select * from finish();
rollback;
