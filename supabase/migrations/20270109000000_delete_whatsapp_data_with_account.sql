-- Account deletion: also remove the WhatsApp inbox of the person.
--
-- public.whatsapp_inbound_messages (phone number + message text) and public.whatsapp_link_attempts are keyed by the
-- sender's wa_id, not by user, so deleting the Auth user does not cascade to them. The link between a person and a
-- number lives in public.whatsapp_links (user_id -> wa_id), which is itself removed by the cascade.
--
-- A BEFORE DELETE trigger on auth.users runs while the link still exists, finds the person's number and removes
-- everything stored for it. It covers every way an Auth user gets deleted (the delete-account function, the dashboard),
-- leaves private.delete_account_data untouched, and does nothing for people who never linked WhatsApp.
-- Messages from a number nobody linked cannot be tied to an account and stay (they are removable on request).
--
-- No existing data is touched by this migration. Apply with a backup first.
-- Rollback: drop trigger delete_whatsapp_data_with_account on auth.users; drop function private.delete_whatsapp_data_for_user().

begin;

create or replace function private.delete_whatsapp_data_for_user()
returns trigger
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_wa text;
begin
  select l.wa_id into v_wa from public.whatsapp_links l where l.user_id = old.id;
  if v_wa is not null then
    delete from public.whatsapp_inbound_messages where wa_id = v_wa;
    delete from public.whatsapp_link_attempts where wa_id = v_wa;
  end if;
  return old;
end;
$$;

revoke all on function private.delete_whatsapp_data_for_user() from public, anon, authenticated;

drop trigger if exists delete_whatsapp_data_with_account on auth.users;
create trigger delete_whatsapp_data_with_account
  before delete on auth.users
  for each row execute function private.delete_whatsapp_data_for_user();

commit;
