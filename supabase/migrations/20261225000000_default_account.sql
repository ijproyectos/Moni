-- Default account ("medio de pago predeterminado"). The person picks the account that new movements start on; it lives in the profile so
-- it follows them across devices.
--
--   * public.profiles.default_account_id: uuid, references public.accounts(id) on delete set null. Readable through the existing
--     profile SELECT. Not writable by the client: the UPDATE grant on profiles is per column and this column is not in it. A foreign
--     key alone would not prove the account is the person's, so the only write path is the RPC below.
--   * public.set_default_account(p_account_id): SECURITY DEFINER. Requires auth.uid(); the account must be the caller's (account_not_found,
--     23503) and not archived (account_archived, 23514). null clears the default. EXECUTE: authenticated only.
--   * Archiving an account clears the default if it pointed at it (trigger), so an archived account is never left selected.
--
-- Idempotent, one transaction, additive. Apply AFTER 20261224000000_rename_installment_plan.sql.
-- Rollback:
--   drop trigger if exists accounts_clear_default_on_archive on public.accounts;
--   drop function if exists public.clear_default_account_on_archive();
--   drop function if exists public.set_default_account(uuid);
--   alter table public.profiles drop column if exists default_account_id;

begin;

alter table public.profiles
  add column if not exists default_account_id uuid references public.accounts (id) on delete set null;

comment on column public.profiles.default_account_id is 'Account new movements start on. Written only through set_default_account (never by a direct client update).';

-- Supports the ON DELETE SET NULL lookup when an account is deleted.
create index if not exists profiles_default_account_idx
  on public.profiles (default_account_id)
  where default_account_id is not null;

-- The column is deliberately NOT added to the client UPDATE grant. Make that explicit in case a table-wide grant ever appears.
revoke update (default_account_id) on table public.profiles from anon, authenticated;

create or replace function public.set_default_account(p_account_id uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_archived timestamptz;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;

  if p_account_id is not null then
    -- Share-lock the row so an archive cannot interleave between the check and the write.
    select a.archived_at into v_archived
    from public.accounts a
    where a.id = p_account_id and a.owner_id = v_uid
    for share;
    if not found then
      raise exception 'account_not_found' using errcode = '23503';
    end if;
    if v_archived is not null then
      raise exception 'account_archived' using errcode = '23514';
    end if;
  end if;

  update public.profiles set default_account_id = p_account_id where id = v_uid;
end;
$$;

revoke execute on function public.set_default_account(uuid) from public, anon;
grant execute on function public.set_default_account(uuid) to authenticated;

-- Archiving the default account clears the default.
create or replace function public.clear_default_account_on_archive()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.profiles set default_account_id = null where default_account_id = new.id;
  return new;
end;
$$;

revoke execute on function public.clear_default_account_on_archive() from public, anon, authenticated;

drop trigger if exists accounts_clear_default_on_archive on public.accounts;
create trigger accounts_clear_default_on_archive
after update of archived_at on public.accounts
for each row
when (new.archived_at is not null and old.archived_at is null)
execute function public.clear_default_account_on_archive();

commit;
