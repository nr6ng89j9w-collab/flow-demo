-- Flo Next staging candidate. Inactive until the semantic release gate passes.
-- No cron, network, frontend route or model-write access is enabled by this migration.
create table flo_next_stage.preparations (
 account_id uuid not null references flo_next_stage.account_gate(account_id) on delete cascade,
 job_id uuid not null,
 task_id uuid not null,
 task_revision integer not null check(task_revision>0),
 access_epoch bigint not null check(access_epoch>0),
 context_revision bigint not null check(context_revision>0),
 kind text not null check(kind in ('studio_check','studio_draft')),
 scope_window text not null check(scope_window in ('today','tomorrow','rest_of_week','next_seven_days')),
 objective text not null check(char_length(btrim(objective)) between 1 and 400 and objective !~ '[[:cntrl:]]'),
 include_memory boolean not null default false,
 run_at timestamptz not null,
 deadline_at timestamptz not null check(deadline_at>run_at),
 state text not null default 'scheduled' check(state in ('scheduled','running','prepared','failed','canceled')),
 attempts integer not null default 0 check(attempts between 0 and 3),
 lease_id uuid,
 lease_until timestamptz,
 result jsonb,
 failure_code text,
 created_at timestamptz not null default clock_timestamp(),
 finished_at timestamptz,
 seen_at timestamptz,
 primary key(account_id,job_id),
 foreign key(account_id,task_id) references flo_next_stage.assignments(account_id,task_id) on delete cascade,
 check((state='running')=(lease_id is not null and lease_until is not null)),
 check((state='prepared')=(result is not null)),
 check((state in ('prepared','failed','canceled'))=(finished_at is not null))
);
alter table flo_next_stage.preparations enable row level security;
revoke all on flo_next_stage.preparations from public,anon,authenticated;
grant select,insert,update,delete on flo_next_stage.preparations to service_role;
create unique index flo_next_preparation_active_task on flo_next_stage.preparations(account_id,task_id) where state in ('scheduled','running');
create index flo_next_preparation_due on flo_next_stage.preparations(state,run_at,lease_until);

-- The approved assignment, revision, consent epoch and memory revision are the scope ceiling.
create function flo_next_stage.prep_current(p_account uuid,p_job uuid)
returns boolean language sql security invoker
set search_path=pg_catalog,flo_next_stage as $$
 select exists(
  select 1 from flo_next_stage.preparations j
  join flo_next_stage.account_gate g using(account_id)
  join flo_next_stage.assignments a on a.account_id=j.account_id and a.task_id=j.task_id
  where j.account_id=p_account and j.job_id=p_job and g.enabled and g.background_enabled
    and g.scope#>'{sources,studio}'='true'::jsonb and g.scope#>'{backgroundSources,studio}'='true'::jsonb
    and g.epoch=j.access_epoch and g.context_revision=j.context_revision
    and (not j.include_memory or (g.scope#>'{sources,memory}'='true'::jsonb and g.scope#>'{backgroundSources,memory}'='true'::jsonb))
    and a.access_epoch=j.access_epoch and a.revision=j.task_revision and a.owner_name='flo' and a.status in ('open','in_progress','waiting')
 );
$$;

create function flo_next_stage.prep_schedule(p_account uuid,p_request jsonb)
returns jsonb language plpgsql security invoker
set search_path=pg_catalog,flo_next_stage as $$
declare g flo_next_stage.account_gate%rowtype; a flo_next_stage.assignments%rowtype; j flo_next_stage.preparations%rowtype;
 jid uuid; tid uuid; rev integer; k text; w text; obj text; m boolean; due timestamptz; ts timestamptz; keys text[];
begin
 if p_account is null or jsonb_typeof(p_request) is distinct from 'object' then raise exception 'invalid_preparation'; end if;
 select array_agg(x order by x) into keys from jsonb_object_keys(p_request) x;
 if keys is distinct from array['confirmed','includeMemory','jobId','kind','objective','runAt','taskId','taskRevision','window']
 or p_request->'confirmed' is distinct from 'true'::jsonb
 or jsonb_typeof(p_request->'jobId') is distinct from 'string'
 or jsonb_typeof(p_request->'taskId') is distinct from 'string'
 or coalesce(p_request->>'jobId','') !~ '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$'
 or coalesce(p_request->>'taskId','') !~ '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$'
 or jsonb_typeof(p_request->'taskRevision') is distinct from 'number'
 or coalesce(p_request->>'taskRevision','') !~ '^[1-9][0-9]{0,8}$'
 or jsonb_typeof(p_request->'includeMemory') is distinct from 'boolean'
 or coalesce(p_request->>'kind','') not in ('studio_check','studio_draft')
 or coalesce(p_request->>'window','') not in ('today','tomorrow','rest_of_week','next_seven_days')
 or jsonb_typeof(p_request->'objective') is distinct from 'string'
 or char_length(btrim(coalesce(p_request->>'objective',''))) not between 1 and 400
 or (p_request->>'objective') ~ '[[:cntrl:]]'
 or jsonb_typeof(p_request->'runAt') is distinct from 'string'
 or coalesce(p_request->>'runAt','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}([.][0-9]{1,6})?(Z|[+-][0-9]{2}:[0-9]{2})$'
 then raise exception 'invalid_preparation'; end if;
 jid:=(p_request->>'jobId')::uuid;tid:=(p_request->>'taskId')::uuid;rev:=(p_request->>'taskRevision')::integer;
 k:=p_request->>'kind';w:=p_request->>'window';obj:=btrim(p_request->>'objective');m:=(p_request->>'includeMemory')::boolean;
 begin due:=(p_request->>'runAt')::timestamptz;exception when others then raise exception 'invalid_preparation';end;
 perform pg_advisory_xact_lock(hashtextextended('flo_next_assignments:'||p_account::text,0));
 select * into g from flo_next_stage.account_gate where account_id=p_account for share;
 if not found or not g.enabled or not g.background_enabled or g.scope#>'{sources,studio}' is distinct from 'true'::jsonb or g.scope#>'{backgroundSources,studio}' is distinct from 'true'::jsonb
 or (m and (g.scope#>'{sources,memory}' is distinct from 'true'::jsonb or g.scope#>'{backgroundSources,memory}' is distinct from 'true'::jsonb)) then raise exception 'preparation_not_authorized';end if;
 select * into j from flo_next_stage.preparations where account_id=p_account and job_id=jid for update;
 if found then
  if (j.task_id,j.task_revision,j.access_epoch,j.context_revision,j.kind,j.scope_window,j.objective,j.include_memory,j.run_at)
    is distinct from (tid,rev,g.epoch,g.context_revision,k,w,obj,m,due) then raise exception 'preparation_conflict';end if;
  return jsonb_build_object('jobId',j.job_id,'state',j.state,'runAt',j.run_at,'taskId',j.task_id);
 end if;
 select * into a from flo_next_stage.assignments where account_id=p_account and task_id=tid;
 if not found or a.access_epoch<>g.epoch or a.revision<>rev or a.owner_name<>'flo' or a.status not in ('open','in_progress','waiting') then raise exception 'preparation_assignment_changed';end if;
 ts:=clock_timestamp();
 if due<ts-interval '1 minute' or due>ts+interval '30 days' or (a.due_date is not null and (due at time zone 'America/Chicago')::date>a.due_date) then raise exception 'invalid_preparation_time';end if;
 if (select count(*) from flo_next_stage.preparations where account_id=p_account and state in ('scheduled','running'))>=10 or
 (select count(*) from flo_next_stage.preparations where account_id=p_account)>=100 then raise exception 'preparation_limit';end if;
 if exists(select 1 from flo_next_stage.preparations where account_id=p_account and task_id=tid and state in ('scheduled','running')) then raise exception 'preparation_conflict';end if;
 insert into flo_next_stage.preparations(account_id,job_id,task_id,task_revision,access_epoch,context_revision,kind,scope_window,objective,include_memory,run_at,deadline_at)
 values(p_account,jid,tid,rev,g.epoch,g.context_revision,k,w,obj,m,due,due+interval '2 hours') returning * into j;
 return jsonb_build_object('jobId',j.job_id,'state',j.state,'runAt',j.run_at,'taskId',j.task_id);
end $$;

create function flo_next_stage.prep_scan(p_limit integer)
returns table(account_id uuid,job_id uuid) language sql security invoker
set search_path=pg_catalog,flo_next_stage as $$
 select j.account_id,j.job_id from flo_next_stage.preparations j
 where p_limit between 1 and 20 and j.run_at<=clock_timestamp() and j.deadline_at>clock_timestamp()
 and (j.state='scheduled' or (j.state='running' and j.lease_until<=clock_timestamp()))
 order by j.run_at,j.job_id limit greatest(0,least(coalesce(p_limit,0),20));
$$;

create function flo_next_stage.prep_lease(p_account uuid,p_job uuid)
returns jsonb language plpgsql security invoker
set search_path=pg_catalog,flo_next_stage as $$
declare j flo_next_stage.preparations%rowtype; ts timestamptz;
begin
 perform pg_advisory_xact_lock(hashtextextended('flo_next_assignments:'||p_account::text,0));
 perform 1 from flo_next_stage.account_gate where account_id=p_account for share;
 select * into j from flo_next_stage.preparations where account_id=p_account and job_id=p_job for update;
 if not found or j.state not in ('scheduled','running') then return null;end if;
 ts:=clock_timestamp();
 if not flo_next_stage.prep_current(p_account,p_job) then
  update flo_next_stage.preparations set state='canceled',lease_id=null,lease_until=null,finished_at=ts,failure_code='approval_changed' where account_id=p_account and job_id=p_job;return null;
 end if;
 if j.run_at>ts or (j.state='running' and j.lease_until>ts) then return null;end if;
 if j.deadline_at<=ts or (j.run_at at time zone 'America/Chicago')::date<>(ts at time zone 'America/Chicago')::date or j.attempts>=3 then
  update flo_next_stage.preparations set state='failed',lease_id=null,lease_until=null,finished_at=ts,failure_code='work_expired' where account_id=p_account and job_id=p_job;return null;
 end if;
 update flo_next_stage.preparations set state='running',attempts=attempts+1,lease_id=gen_random_uuid(),lease_until=ts+interval '2 minutes'
 where account_id=p_account and job_id=p_job returning * into j;
 return jsonb_build_object('accountId',j.account_id,'jobId',j.job_id,'taskId',j.task_id,'taskRevision',j.task_revision,'epoch',j.access_epoch,'contextRevision',j.context_revision,'kind',j.kind,'window',j.scope_window,'objective',j.objective,'includeMemory',j.include_memory,'runAt',j.run_at,'leaseId',j.lease_id,'leaseUntil',j.lease_until,'attempt',j.attempts);
end $$;

create function flo_next_stage.prep_authorize(p_account uuid,p_job uuid,p_lease uuid)
returns jsonb language plpgsql security invoker
set search_path=pg_catalog,flo_next_stage as $
declare j flo_next_stage.preparations%rowtype;
begin
 perform pg_advisory_xact_lock(hashtextextended('flo_next_assignments:'||p_account::text,0));
 perform 1 from flo_next_stage.account_gate where account_id=p_account for share;
 select * into j from flo_next_stage.preparations where account_id=p_account and job_id=p_job;
 if not found or j.state<>'running' or j.lease_id is distinct from p_lease or j.lease_until<=clock_timestamp() or j.deadline_at<=clock_timestamp() or not flo_next_stage.prep_current(p_account,p_job) then return null;end if;
 return jsonb_build_object('accountId',p_account,'epoch',j.access_epoch,'contextRevision',j.context_revision,'kind',j.kind,'window',j.scope_window,'enabled',true,'background',true,'sources',jsonb_build_object('studio',true,'organizer',false,'email',false,'memory',j.include_memory),'backgroundSources',jsonb_build_object('studio',true,'organizer',false,'email',false,'memory',j.include_memory),'emailApproved',false);
end $;

create function flo_next_stage.prep_finish(p_account uuid,p_job uuid,p_lease uuid,p_out jsonb)
returns jsonb language plpgsql security invoker
set search_path=pg_catalog,flo_next_stage as $$
declare j flo_next_stage.preparations%rowtype; expected text; ts timestamptz;
begin
 perform pg_advisory_xact_lock(hashtextextended('flo_next_assignments:'||p_account::text,0));
 perform 1 from flo_next_stage.account_gate where account_id=p_account for share;
 select * into j from flo_next_stage.preparations where account_id=p_account and job_id=p_job for update;
 if not found or j.state<>'running' or j.lease_id is distinct from p_lease or j.lease_until<=clock_timestamp() or j.deadline_at<=clock_timestamp() or not flo_next_stage.prep_current(p_account,p_job) then return null;end if;
 if jsonb_typeof(p_out) is distinct from 'object' or octet_length(p_out::text)>16000 or p_out ? 'proposal'
 or not(p_out ?& array['status','answer','sources','drafts']) or (select count(*) from jsonb_object_keys(p_out))<>4
 or coalesce(p_out->>'status','') not in ('answered','partial')
 or jsonb_typeof(p_out->'answer') is distinct from 'string' or char_length(btrim(coalesce(p_out->>'answer',''))) not between 1 and 4000
 or jsonb_typeof(p_out->'sources') is distinct from 'array' or jsonb_typeof(p_out->'drafts') is distinct from 'array' then raise exception 'invalid_preparation_result';end if;
 expected:=case when j.kind='studio_draft' then 'studio_promotion' else 'studio_bookings' end;
 if jsonb_array_length(p_out->'sources') not between 1 and 2 or jsonb_array_length(p_out->'drafts')>1 or (j.kind='studio_check' and jsonb_array_length(p_out->'drafts')<>0) then raise exception 'invalid_preparation_result';end if;
 if exists(select 1 from jsonb_array_elements(p_out->'sources') x where jsonb_typeof(x) is distinct from 'object' or not(x ?& array['tool','window','status']) or coalesce(x->>'status','') not in ('available','partial','unavailable') or not coalesce(
    (x->>'tool'=expected and x->>'window'=j.scope_window) or
    (j.include_memory and x->>'tool'='memory' and x->>'window'='decision_preferences'),false
  )) or (select count(distinct x->>'tool') from jsonb_array_elements(p_out->'sources') x)<>jsonb_array_length(p_out->'sources') then raise exception 'invalid_preparation_result';end if;
 if not exists(select 1 from jsonb_array_elements(p_out->'sources') x where x->>'tool'=expected and x->>'window'=j.scope_window and x->>'status' in ('available','partial')) then raise exception 'invalid_preparation_result';end if;
 if exists(select 1 from jsonb_array_elements(p_out->'drafts') x where jsonb_typeof(x) is distinct from 'object' or not(x ?& array['title','body','note']) or jsonb_typeof(x->'title') is distinct from 'string' or jsonb_typeof(x->'body') is distinct from 'string' or jsonb_typeof(x->'note') is distinct from 'string' or char_length(x->>'title') not between 1 and 100 or char_length(x->>'body') not between 1 and 700 or char_length(x->>'note')>240) then raise exception 'invalid_preparation_result';end if;
 ts:=clock_timestamp();
 update flo_next_stage.preparations set state='prepared',lease_id=null,lease_until=null,result=p_out,finished_at=ts where account_id=p_account and job_id=p_job;
 return jsonb_build_object('jobId',p_job,'committed',true,'state','prepared');
end $$;

create function flo_next_stage.prep_release(p_account uuid,p_job uuid,p_lease uuid,p_retry boolean)
returns boolean language plpgsql security invoker
set search_path=pg_catalog,flo_next_stage as $$
declare j flo_next_stage.preparations%rowtype; retry boolean; ts timestamptz;
begin
 perform pg_advisory_xact_lock(hashtextextended('flo_next_assignments:'||p_account::text,0));
 perform 1 from flo_next_stage.account_gate where account_id=p_account for share;
 select * into j from flo_next_stage.preparations where account_id=p_account and job_id=p_job for update;
 ts:=clock_timestamp();
 if not found or j.state<>'running' or j.lease_id is distinct from p_lease or j.lease_until<=ts then return false;end if;
 retry:=p_retry is true and j.attempts<3 and j.deadline_at>ts and flo_next_stage.prep_current(p_account,p_job);
 update flo_next_stage.preparations set state=case when retry then 'scheduled' else 'failed' end,lease_id=null,lease_until=null,finished_at=case when retry then null else ts end,failure_code=case when retry then null else 'preparation_unavailable' end where account_id=p_account and job_id=p_job;
 return true;
end $$;

create function flo_next_stage.prep_list(p_account uuid)
returns jsonb language plpgsql security invoker
set search_path=pg_catalog,flo_next_stage as $$
declare g flo_next_stage.account_gate%rowtype; out jsonb;
begin
 select * into g from flo_next_stage.account_gate where account_id=p_account for share;
 if not found or not g.enabled or g.scope#>'{sources,studio}' is distinct from 'true'::jsonb then return null;end if;
 select coalesce(jsonb_agg(to_jsonb(x) order by x.run_at desc),'[]'::jsonb) into out
 from (select j.job_id,j.task_id,j.kind,j.scope_window,j.run_at,j.state,j.finished_at,j.seen_at,case when flo_next_stage.prep_current(j.account_id,j.job_id) then j.result else null end as result
       from flo_next_stage.preparations j where j.account_id=p_account and j.access_epoch=g.epoch and j.context_revision=g.context_revision and flo_next_stage.prep_current(j.account_id,j.job_id)
       order by j.run_at desc limit 30) x;
 return out;
end $$;

create function flo_next_stage.prep_ack(p_account uuid,p_job uuid)
returns boolean language plpgsql security invoker
set search_path=pg_catalog,flo_next_stage as $$
begin
 perform pg_advisory_xact_lock(hashtextextended('flo_next_assignments:'||p_account::text,0));
 perform 1 from flo_next_stage.account_gate where account_id=p_account for share;
 update flo_next_stage.preparations set seen_at=coalesce(seen_at,clock_timestamp()) where account_id=p_account and job_id=p_job and state='prepared' and flo_next_stage.prep_current(p_account,p_job);
 return found;
end $$;

create function flo_next_stage.prep_cancel(p_account uuid,p_job uuid,p_confirmed boolean)
returns boolean language plpgsql security invoker
set search_path=pg_catalog,flo_next_stage as $$
declare g flo_next_stage.account_gate%rowtype;
begin
 if p_confirmed is distinct from true then return false;end if;
 perform pg_advisory_xact_lock(hashtextextended('flo_next_assignments:'||p_account::text,0));
 select * into g from flo_next_stage.account_gate where account_id=p_account for share;
 if not found or not g.enabled or g.scope#>'{sources,studio}' is distinct from 'true'::jsonb then return false;end if;
 update flo_next_stage.preparations set state='canceled',lease_id=null,lease_until=null,finished_at=clock_timestamp(),failure_code='user_canceled' where account_id=p_account and job_id=p_job and access_epoch=g.epoch and state in ('scheduled','running');
 return found;
end $$;

-- A future bounded trusted worker may call this; not registered with cron.
create function flo_next_stage.prep_sweep()
returns integer language plpgsql security invoker
set search_path=pg_catalog,flo_next_stage as $$
declare affected integer;
begin
 update flo_next_stage.preparations j set state='canceled',result=null,lease_id=null,lease_until=null,finished_at=clock_timestamp(),seen_at=null,failure_code='approval_changed'
 where state in ('scheduled','running','prepared') and not flo_next_stage.prep_current(j.account_id,j.job_id);
 update flo_next_stage.preparations j set state='failed',lease_id=null,lease_until=null,finished_at=clock_timestamp(),failure_code='work_expired'
 where state in ('scheduled','running') and (deadline_at<=clock_timestamp() or (state='running' and attempts>=3 and lease_until<=clock_timestamp()));
 delete from flo_next_stage.preparations where finished_at<clock_timestamp()-interval '7 days';
 get diagnostics affected=row_count;
 return affected;
end $$;
-- No public RPC wrappers: these private functions are not reachable by the running app.
revoke all on function flo_next_stage.prep_current(uuid,uuid),flo_next_stage.prep_schedule(uuid,jsonb),flo_next_stage.prep_scan(integer),flo_next_stage.prep_lease(uuid,uuid),flo_next_stage.prep_authorize(uuid,uuid,uuid),flo_next_stage.prep_finish(uuid,uuid,uuid,jsonb),flo_next_stage.prep_release(uuid,uuid,uuid,boolean),flo_next_stage.prep_list(uuid),flo_next_stage.prep_ack(uuid,uuid),flo_next_stage.prep_cancel(uuid,uuid,boolean),flo_next_stage.prep_sweep() from public,anon,authenticated;
grant execute on function flo_next_stage.prep_current(uuid,uuid),flo_next_stage.prep_schedule(uuid,jsonb),flo_next_stage.prep_scan(integer),flo_next_stage.prep_lease(uuid,uuid),flo_next_stage.prep_authorize(uuid,uuid,uuid),flo_next_stage.prep_finish(uuid,uuid,uuid,jsonb),flo_next_stage.prep_release(uuid,uuid,uuid,boolean),flo_next_stage.prep_list(uuid),flo_next_stage.prep_ack(uuid,uuid),flo_next_stage.prep_cancel(uuid,uuid,boolean),flo_next_stage.prep_sweep() to service_role;

-- Worker memory is bound to the approved preparation lease, not a foreground read.
-- Return only the explicit decision-preference categories; no note IDs or unrelated private data.
create function flo_next_stage.prep_memory(p_account uuid,p_job uuid,p_lease uuid)
returns jsonb language plpgsql security invoker
set search_path=pg_catalog,flo_next_stage as $$
declare g jsonb; out jsonb;
begin
 g:=flo_next_stage.prep_authorize(p_account,p_job,p_lease);
 if g is null or g#>'{sources,memory}' is distinct from 'true'::jsonb or g#>'{backgroundSources,memory}' is distinct from 'true'::jsonb then return null;end if;
 select coalesce(jsonb_agg(jsonb_build_object('category',n.category,'content',n.content,'updated_at',n.updated_at) order by n.updated_at,n.note_id),'[]'::jsonb) into out
 from flo_next_stage.memory_notes n where n.account_id=p_account and n.category in ('business','preference');
 return out;
end $$;
revoke all on function flo_next_stage.prep_memory(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function flo_next_stage.prep_memory(uuid,uuid,uuid) to service_role;
