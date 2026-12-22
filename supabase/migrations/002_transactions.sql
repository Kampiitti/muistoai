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
