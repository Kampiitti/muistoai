#!/usr/bin/env bash
# Use an offline, EMPTY database with the matching schema already installed.
set -euo pipefail
: "${RESTORE_URL:?Missing isolated database URL}" "${AGE_IDENTITY:?Missing private key path}"
test "${CONFIRM_ISOLATED:-}" = YES
test "$(psql -d "$RESTORE_URL" -XAt -v ON_ERROR_STOP=1 -c 'select (select count(*) from memories)+(select count(*) from receipts)+(select count(*) from reports)+(select count(*) from contact_messages)+(select count(*) from moderation_events)+(select count(*) from editors)')" = 0
# Keep the entire destination disconnected until recovery completes.
age -d -i "$AGE_IDENTITY" "${1:?Encrypted dump path}" | pg_restore --single-transaction --exit-on-error --no-owner --no-acl -d "$RESTORE_URL"
python3 ops/reconcile.py | psql -d "$RESTORE_URL" -X -v ON_ERROR_STOP=1
psql -d "$RESTORE_URL" -X -v ON_ERROR_STOP=1 -c 'select state,count(*) from public.memories group by state'
