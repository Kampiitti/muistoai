#!/usr/bin/env bash
set -euo pipefail
: "${DATABASE_URL:?Missing database URL}" "${AGE_PUBLIC_KEY:?Missing public key}"
umask 077
file="muisto-$(date -u +%Y%m%dT%H%M%SZ).dump.age"
# Docker Hub official postgres:18-alpine multi-platform image, pinned for review.
image='postgres:18-alpine@sha256:8b91ad9fee480dd9c050dd82285299bd6922db2a7cf19afb00fdb936ec561ce5'
trap 'rm -f "$file.part"' EXIT
docker run --rm --read-only --tmpfs /tmp:rw,noexec,nosuid,size=512m \
  -v "$PWD/ops:/ops:ro" -e DATABASE_URL -e PGSSLMODE=require \
  "$image" sh /ops/checked-dump.sh | age -r "$AGE_PUBLIC_KEY" -o "$file.part"
test -s "$file.part"
mv "$file.part" "$file"
