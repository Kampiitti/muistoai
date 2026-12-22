#!/bin/sh
# The container keeps the temporary plaintext archive in an ephemeral RAM filesystem.
set -eu
umask 077
ops=$(cd "$(dirname "$0")" && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
cd "$work"
# Keep the exporting transaction open while pg_dump imports its snapshot.
psql -XqAt -d "$DATABASE_URL" -v ON_ERROR_STOP=1 >counts <<'SQL'
begin isolation level repeatable read read only;
set local row_security=off;
select current_user='muisto_backup' and rolbypassrls and not rolsuper as valid
 from pg_roles where rolname=current_user \gset
\if :valid
\else
  \echo 'Invalid backup role' 
  select 1/0;
\endif
select pg_export_snapshot() as snap \gset
\setenv SNAP :snap
select 'memories',count(*) from public.memories
union all select 'receipts',count(*) from public.receipts
union all select 'moderation_events',count(*) from public.moderation_events
union all select 'reports',count(*) from public.reports
union all select 'contact_messages',count(*) from public.contact_messages
union all select 'editors',count(*) from public.editors;
\! pg_dump -d "$DATABASE_URL" --snapshot="$SNAP" -Fc --data-only --no-owner --no-acl -t public.memories -t public.receipts -t public.moderation_events -t public.reports -t public.contact_messages -t public.editors -f snapshot.dump && touch complete
commit;
SQL
test -f complete
# Check the actual data, including zero-row tables. Do not pipe any records into logs.
mkfifo records
pg_restore --data-only --no-owner --no-acl -f - snapshot.dump >records &
pid=$!
rc=0
awk -f "$ops/check-counts.awk" counts records || rc=1
wait "$pid"
test "$rc" = 0
cat snapshot.dump
