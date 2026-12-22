begin;
-- Run this and 002 together using the bundled schema.sql. Targets fresh, v2 and v2.1 installations.
create table if not exists public.memories(
 id uuid primary key default gen_random_uuid(), public_id text unique not null,
 body text, pen_name varchar(40), remembered_year int, language text default 'en' not null,
 state text not null default 'pending' check(state in ('pending','published','hidden','removed','rejected')),
 consent_version text not null default 'v3', consent_at timestamptz not null default now(),
 submitted_at timestamptz not null default now(), published_at timestamptz,
 updated_at timestamptz not null default now(), purge_at timestamptz, version int not null default 1,
 check(state='removed' or (body is not null and char_length(body) between 10 and 3000))
);
alter table public.memories add column if not exists consent_ai_export boolean not null default false;
alter table public.memories add column if not exists submission_key uuid;
create unique index if not exists memories_submission_key_key on public.memories(submission_key);
create index if not exists archive_order on public.memories(published_at desc,public_id desc) where state='published';
create index if not exists studio_order on public.memories(state,submitted_at,id);
create table if not exists public.receipts(
 id uuid primary key default gen_random_uuid(), memory_id uuid not null references public.memories on delete cascade,
 code_digest text not null, created_at timestamptz not null default now(), last_checked_at timestamptz
);
-- Duplicates abort installation rather than discarding ownership.
create unique index if not exists receipts_digest_unique on public.receipts(code_digest);
create unique index if not exists receipts_memory_unique on public.receipts(memory_id);
create table if not exists public.moderation_events(
 id uuid primary key default gen_random_uuid(),memory_id uuid,event text not null,detail text,created_at timestamptz not null default now());
create table if not exists public.reports(
 id uuid primary key default gen_random_uuid(),memory_id uuid,reason text not null check(char_length(reason) between 2 and 500),
 reporter_email text,created_at timestamptz not null default now(),resolved boolean default false not null);
create table if not exists public.contact_messages(
 id uuid primary key default gen_random_uuid(),name text,email text not null,body text not null check(char_length(body) between 1 and 5000),
 created_at timestamptz default now() not null,read boolean not null default false);
create table if not exists public.editors(id uuid primary key default gen_random_uuid(),email text unique not null,created_at timestamptz default now() not null);
do $$
declare t text;
begin
 foreach t in array array['reports','moderation_events'] loop
  execute format('alter table public.%I add column if not exists public_id text',t);
  execute format('update public.%I x set public_id=m.public_id from public.memories m where m.id=x.memory_id and x.public_id is null',t);
  execute format('alter table public.%I alter column memory_id drop not null',t);
  execute format('alter table public.%I drop constraint if exists %I',t,t||'_memory_id_fkey');
  execute format('alter table public.%I add foreign key(memory_id) references public.memories(id) on delete set null',t);
 end loop;
 foreach t in array array['memories','receipts','moderation_events','reports','contact_messages','editors'] loop
  execute format('alter table public.%I enable row level security',t);
  execute format('revoke all on public.%I from public,anon,authenticated,service_role',t);
 end loop;
end $$;
alter table public.moderation_events add column if not exists actor text;
-- v2 wrote free-form reports into audit detail. Remove these copies.
update public.moderation_events set detail=null where event='reported' and detail is not null;
drop policy if exists "public reads published memories" on public.memories;
create policy "public reads published memories" on public.memories for select to anon using(state='published');
grant usage on schema public to anon,service_role;
grant select(public_id,body,pen_name,remembered_year,published_at) on public.memories to anon;
grant select on public.memories,public.receipts,public.reports,public.contact_messages to service_role;
grant insert(name,email,body) on public.contact_messages to service_role;
grant update(read) on public.contact_messages to service_role;
grant update(resolved) on public.reports to service_role;
-- Retire the v2.1 receipt rotation path.
drop function if exists public.submit_memory(text,text,text,integer,text,text,boolean,uuid);
create or replace function public.donate(p_digest text,p_body text,p_name text,p_year integer,p_ai boolean,p_permission boolean)
returns text language plpgsql security definer set search_path='' as $$
declare m public.memories; k uuid := left(p_digest,32)::uuid;
begin
 if p_permission is not true or p_digest is null or p_digest !~ '^[a-f0-9]{64}$' or
 p_body is null or char_length(trim(p_body)) not between 10 and 3000 or char_length(p_name)>40 or
 p_year not between 1900 and extract(year from now()) or p_ai is null then raise exception 'invalid donation'; end if;
 insert into public.memories(public_id,body,pen_name,remembered_year,consent_version,consent_ai_export,submission_key)
 values(gen_random_uuid()::text,p_body,p_name,p_year,'v3',p_ai,k)
 on conflict(submission_key) do nothing returning * into m;
 if not found then
  select a.* into m from public.memories a join public.receipts r on r.memory_id=a.id
   where a.submission_key=k and r.code_digest=p_digest for update of a;
  if not found or m.state='removed' or
    row(m.body,m.pen_name,m.remembered_year,m.consent_ai_export,m.consent_version)
    is distinct from row(p_body,p_name,p_year,p_ai,'v3') then return 'conflict'; end if;
  return 'duplicate';
 end if;
 insert into public.receipts(memory_id,code_digest) values(m.id,p_digest);
 insert into public.moderation_events(memory_id,public_id,event) values(m.id,m.public_id,'submitted');
 return 'created';
end $$;

create or replace function public.moderate(p_id uuid,p_version integer,p_action text,p_actor text)
returns boolean language plpgsql security definer set search_path='' as $$
declare m public.memories; target text; ev text;
begin
 select * into m from public.memories where id=p_id and version=p_version for update;
 if not found then return false; end if;
 case
 when p_action='approve' and m.state='pending' then target:='published'; ev:='approved';
 when p_action='reject' and m.state='pending' then target:='rejected'; ev:='rejected';
 when p_action='hide' and m.state='published' then target:='hidden'; ev:='hidden';
 when p_action='restore' and m.state='hidden' then target:='published'; ev:='unhidden';
 else return false;
 end case;
 update public.memories set state=target, version=version+1,updated_at=now(),
 published_at=case when p_action='approve' then now() else published_at end,
 purge_at=case when target='rejected' then now()+interval '30 days' end where id=m.id;
 insert into public.moderation_events(memory_id,public_id,event,actor) values(m.id,m.public_id,ev,p_actor);
 return true;
end $$;

-- Called after writing the immutable withdrawal marker. Withdrawal wins over concurrent edits.
create or replace function public.erase_memory(p_id uuid,p_digest text,p_actor text)
returns boolean language plpgsql security definer set search_path='' as $$
declare m public.memories;
begin
 select * into m from public.memories where id=p_id for update;
 if not found then return false; end if;
 if p_digest is not null and not exists(select 1 from public.receipts where memory_id=m.id and code_digest=p_digest) then return false; end if;
 if m.state='removed' and m.body is null then return true; end if;
 update public.memories set state='removed',body=null,pen_name=null,remembered_year=null,consent_ai_export=false,
 updated_at=now(),version=version+1,purge_at=now()+interval '35 days' where id=m.id;
 delete from public.reports where memory_id=m.id;
 insert into public.moderation_events(memory_id,public_id,event,actor) values(m.id,m.public_id,'withdrawn',p_actor);
 return true;
end $$;

create or replace function public.file_report(p_public text,p_reason text)
returns boolean language plpgsql security definer set search_path='' as $$
declare m public.memories;
begin
 select * into m from public.memories where public_id=p_public and state='published' for update;
 if not found then return false; end if;
 if exists(select 1 from public.reports where memory_id=m.id and not resolved and reason=p_reason) then return true; end if;
 insert into public.reports(memory_id,public_id,reason) values(m.id,m.public_id,p_reason);
 insert into public.moderation_events(memory_id,public_id,event) values(m.id,m.public_id,'reported');
 return true;
end $$;

create or replace function public.purge_expired() returns integer language plpgsql security definer set search_path='' as $$
declare n int;
begin
 delete from public.reports where created_at<now()-interval '90 days' or memory_id is null;
 delete from public.contact_messages where created_at<now()-interval '90 days';
 delete from public.moderation_events where created_at<now()-interval '1 year';
 delete from public.memories where (state in ('removed','rejected') and purge_at<=now())
 or (state='pending' and submitted_at<now()-interval '90 days');
 get diagnostics n = row_count;
 insert into public.moderation_events(event,detail) values('purged',n::text);
 return n;
end $$;
do $$
declare f regprocedure;
begin
 foreach f in array array['public.donate(text,text,text,integer,boolean,boolean)'::regprocedure,
 'public.moderate(uuid,integer,text,text)'::regprocedure,'public.erase_memory(uuid,text,text)'::regprocedure,
 'public.file_report(text,text)'::regprocedure,'public.purge_expired()'::regprocedure] loop
 execute format('revoke all on function %s from public,anon,authenticated',f);
 execute format('grant execute on function %s to service_role',f);
 end loop;
end $$;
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
create extension if not exists pg_cron;
select cron.schedule('muisto-purge-expired','23 2 * * *','select public.purge_expired()');
commit;
