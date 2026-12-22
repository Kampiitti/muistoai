"""Emit SQL only after reading all markers from the private R2 bucket."""
import os, uuid, sys
import boto3

client=boto3.client("s3",endpoint_url=os.environ["R2_ENDPOINT"],region_name="auto")
bucket=os.environ["R2_BUCKET"]
client.head_object(Bucket=bucket,Key="ledger-ready")
ids=set()
for page in client.get_paginator("list_objects_v2").paginate(Bucket=bucket,Prefix="removed/"):
    for item in page.get("Contents",[]):
        ids.add(uuid.UUID(item["Key"].split("/",1)[1]))
print("begin;")
for memory in sorted(ids):
    print(f"select public.erase_memory('{memory}'::uuid,null,'recovery');")
# Older backups may also contain entries hidden since the snapshot. Hold all for review.
print("""update public.memories set state='hidden',version=version+1,updated_at=now() where state='published';
select public.purge_expired();
commit;""")
print(f"Replayed {len(ids)} withdrawal markers. Review all hidden entries before publication.",file=sys.stderr)
