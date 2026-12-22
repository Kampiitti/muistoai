#!/usr/bin/env bash
set -euo pipefail
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
for t in memories receipts reports moderation_events editors contact_messages; do
  n=0
  if [[ "$t" == memories ]]; then n=1; fi
  echo "$t|$n" >> "$tmp/expected"
  echo "COPY public.$t (body) FROM stdin;" >> "$tmp/data"
  if [[ "$n" == 1 ]]; then echo 'hello\nworld' >> "$tmp/data"; fi
  echo '\.' >> "$tmp/data"
done
awk -f ops/check-counts.awk "$tmp/expected" "$tmp/data"
sed '/hello/d' "$tmp/data" > "$tmp/missing"
if awk -f ops/check-counts.awk "$tmp/expected" "$tmp/missing" 2>/dev/null; then exit 1; fi
echo 'PASS incomplete archive rejected'
