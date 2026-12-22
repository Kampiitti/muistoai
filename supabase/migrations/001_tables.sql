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
