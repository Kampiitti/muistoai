-- Run separately as the database administrator. Set the password interactively
-- with psql's \password muisto_backup after installation. Never commit a password.
begin;
do $$
begin
  if not exists(select from pg_roles where rolname='muisto_backup') then
    create role muisto_backup login noinherit nocreatedb nocreaterole noreplication bypassrls;
  end if;
  if not exists(select from pg_roles where rolname='muisto_backup' and rolcanlogin
    and rolbypassrls and not rolsuper and not rolcreatedb and not rolcreaterole and not rolinherit
    and not rolreplication) or exists(select from pg_auth_members where member='muisto_backup'::regrole)
  then raise exception 'Unexpected backup role privileges. Review the existing role before proceeding.'; end if;
end $$;
grant usage on schema public to muisto_backup;
revoke all on public.memories,public.receipts,public.moderation_events,public.reports,public.contact_messages,public.editors from muisto_backup;
grant select on public.memories,public.receipts,public.moderation_events,public.reports,public.contact_messages,public.editors to muisto_backup;
commit;
