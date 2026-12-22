create table if not exists public.request_limits (bucket text primary key, hits int not null, expires timestamptz not null);
alter table public.request_limits enable row level security;
revoke all on public.request_limits from public,anon,authenticated,service_role;
create index if not exists limit_expiry on public.request_limits(expires);
create or replace function public.consume_limit(p_bucket text,p_max integer) returns boolean
language plpgsql security definer set search_path='' as $$
declare n integer;
begin
 delete from public.request_limits where expires<now();
 insert into public.request_limits values(p_bucket,1,now()+interval '10 minutes')
 on conflict(bucket) do update set hits=public.request_limits.hits+1
 returning hits into n;
 return n<=p_max;
end $$;
revoke all on function public.consume_limit(text,integer) from public,anon,authenticated;
grant execute on function public.consume_limit(text,integer) to service_role;
