#!/usr/bin/env bash
# No network or real credentials. Source and target are ephemeral, separate databases.
set -euo pipefail
tmp=$(mktemp -d)
image=$(sed -n "s/^image='\(.*\)'/\1/p" ops/backup.sh)
db=$(docker run --network none --rm -d -e POSTGRES_HOST_AUTH_METHOD=trust -v "$PWD/ops:/ops:ro" "$image")
trap 'docker rm -f "$db" >/dev/null; rm -rf "$tmp"' EXIT
export DB_TEST_CONTAINER="$db"
for i in {1..60}; do
  if docker exec "$db" pg_isready -U postgres -h 127.0.0.1 >/dev/null; then break; fi
  sleep 1
done
# Forward only arguments passed to each client. An implicit local database must fail.
for command in psql pg_restore; do
  cat > "$tmp/$command" <<'WRAP'
#!/usr/bin/env bash
exec docker exec -i "$DB_TEST_CONTAINER" "$(basename "$0")" "$@"
WRAP
  chmod +x "$tmp/$command"
done
export PATH="$tmp:$PATH"
source_url=postgresql://postgres@127.0.0.1/postgres
export RESTORE_URL=postgresql://postgres@127.0.0.1/recovered
psql -d "$source_url" -X -v ON_ERROR_STOP=1 <<'SQL'
create role anon;
create role authenticated;
create role service_role bypassrls;
create database recovered;
SQL
for url in "$source_url" "$RESTORE_URL"; do
  cat supabase/migrations/00{1,2}*.sql | psql -d "$url" -X -v ON_ERROR_STOP=1
done
psql -d "$source_url" -X -v ON_ERROR_STOP=1 < ops/backup-role.sql
psql -d "$source_url" -X -v ON_ERROR_STOP=1 <<'SQL'
select donate(repeat('a',64),'First private memory',null,null,false,true);
select donate(repeat('b',64),'Second public memory',null,null,false,true);
update memories set state='published' where body like 'Second%';
SQL
id=$(psql -d "$source_url" -XAt -c "select id from memories where state='published'")
export AGE_IDENTITY="$tmp/identity" CONFIRM_ISOLATED=YES
age-keygen -o "$AGE_IDENTITY"
dump(){ docker exec -e DATABASE_URL=postgresql://muisto_backup@127.0.0.1/postgres "$db" sh /ops/checked-dump.sh; }
dump | age -r "$(age-keygen -y "$AGE_IDENTITY")" -o "$tmp/test.age"
psql -d "$source_url" -X -v ON_ERROR_STOP=1 -c 'alter role muisto_backup nobypassrls'
if dump >/dev/null 2>&1; then echo 'Unexpected RLS-filtered backup' >&2; exit 1; fi
# Simulate only the remote marker listing. Run the actual reconciliation and SQL.
export PYTHONPATH="$tmp" R2_BUCKET=test R2_ENDPOINT=https://example.invalid MARKER="$id"
cat > "$tmp/boto3.py" <<'PY'
import os
class client:
 def __init__(self,*args,**kw): pass
 def head_object(self,**kw): pass
 def get_paginator(self,*args): return self
 def paginate(self,**kw): return [{"Contents":[{"Key":"removed/"+os.environ["MARKER"]}]}]
PY
bash ops/restore.sh "$tmp/test.age"
test "$(psql -d "$RESTORE_URL" -XAt -c "select count(*) from memories where state='pending' and body='First private memory'")" = 1
test "$(psql -d "$RESTORE_URL" -XAt -c "select count(*) from memories where state='removed' and body is null")" = 1
