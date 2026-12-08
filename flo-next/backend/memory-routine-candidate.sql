-- Dormant explicit memory-save autonomy. Does not change any existing grant or note.
create table flo_next_stage.memory_routine_control(
 singleton boolean primary key default true check(singleton),
 enabled boolean not null default false,
 release_started_at timestamptz
);
insert into flo_next_stage.memory_routine_control(singleton) values(true);
alter table flo_next_stage.memory_routine_control enable row level security;
revoke all on flo_next_stage.memory_routine_control from public,anon,authenticated,service_role;
grant select on flo_next_stage.memory_routine_control to service_role;
-- Serialize release changes with a save without granting the service role UPDATE.
create function flo_next_stage.lock_memory_routine_control()
returns setof flo_next_stage.memory_routine_control language sql volatile security definer
set search_path=pg_catalog as $$
 select * from flo_next_stage.memory_routine_control where singleton for share
$$;
revoke all on function flo_next_stage.lock_memory_routine_control() from public,anon,authenticated;
grant execute on function flo_next_stage.lock_memory_routine_control() to service_role;
create table flo_next_stage.memory_routine_grant(
 account_id uuid primary key references flo_next_stage.account_gate(account_id) on delete cascade,
 grant_id uuid not null unique,
 access_epoch bigint not null check(access_epoch>0),
 consent_version smallint not null check(consent_version=1),
 granted_at timestamptz not null,
 revoked_at timestamptz,
 check(revoked_at is null or revoked_at>=granted_at)
);
alter table flo_next_stage.memory_routine_grant enable row level security;
revoke all on flo_next_stage.memory_routine_grant from public,anon,authenticated,service_role;
grant select,insert,update,delete on flo_next_stage.memory_routine_grant to service_role;

create function flo_next_stage.memory_routine_current(a flo_next_stage.memory_routine_grant,g flo_next_stage.account_gate,c flo_next_stage.memory_routine_control)
returns boolean language sql stable security invoker set search_path=pg_catalog,flo_next_stage as $$
 select coalesce(a.grant_id is not null and a.account_id=g.account_id and a.access_epoch=g.epoch
  and a.consent_version=1 and a.revoked_at is null and a.granted_at>=c.release_started_at
  and g.enabled and g.background_enabled and g.scope#>'{sources,memory}'='true'::jsonb
  and g.scope#>'{backgroundSources,memory}'='true'::jsonb,false)
$$;
revoke all on function flo_next_stage.memory_routine_current(flo_next_stage.memory_routine_grant,flo_next_stage.account_gate,flo_next_stage.memory_routine_control) from public,anon,authenticated;
grant execute on function flo_next_stage.memory_routine_current(flo_next_stage.memory_routine_grant,flo_next_stage.account_gate,flo_next_stage.memory_routine_control) to service_role;

create function public.flo_next_rpc_memory_routine(p_account uuid,p_action text,p_body jsonb)
returns jsonb language plpgsql security invoker set search_path=pg_catalog,flo_next_stage as $$
declare g flo_next_stage.account_gate%rowtype;c flo_next_stage.memory_routine_control%rowtype;
 a flo_next_stage.memory_routine_grant%rowtype;available boolean;consented boolean;t timestamptz;
begin
 if p_account is null or jsonb_typeof(p_body) is distinct from 'object' then raise exception 'invalid_memory_request';end if;
 select * into g from flo_next_stage.account_gate where account_id=p_account for update;
 if not found or not g.enabled then raise exception 'memory_not_authorized';end if;
 select * into c from flo_next_stage.lock_memory_routine_control();
 t:=clock_timestamp();
 available:=coalesce(c.enabled and c.release_started_at is not null and g.background_enabled
  and g.scope#>'{sources,memory}'='true'::jsonb and g.scope#>'{backgroundSources,memory}'='true'::jsonb,false);
 select * into a from flo_next_stage.memory_routine_grant where account_id=p_account;
 if p_action='enable' then
  if not available or p_body is distinct from '{"approved":true,"consentVersion":1}'::jsonb then raise exception 'memory_not_authorized';end if;
  if not flo_next_stage.memory_routine_current(a,g,c) then
   insert into flo_next_stage.memory_routine_grant(account_id,grant_id,access_epoch,consent_version,granted_at)
    values(p_account,gen_random_uuid(),g.epoch,1,t) on conflict(account_id) do update set
    grant_id=excluded.grant_id,access_epoch=excluded.access_epoch,consent_version=1,granted_at=excluded.granted_at,revoked_at=null
    returning * into a;
  end if;
 elsif p_action='disable' and p_body='{"approved":true}'::jsonb then
  update flo_next_stage.memory_routine_grant set revoked_at=t where account_id=p_account and revoked_at is null returning * into a;
 elsif p_action<>'status' or p_body<>'{}'::jsonb then raise exception 'invalid_memory_request';end if;
 consented:=flo_next_stage.memory_routine_current(a,g,c);
 return jsonb_build_object('available',available,'enabled',available and consented,'permissionGranted',consented,'consentVersion',1);
end$$;
revoke all on function public.flo_next_rpc_memory_routine(uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.flo_next_rpc_memory_routine(uuid,text,jsonb) to service_role;

-- Preserve the existing reminder path. Only the direct typed memory candidate is eligible.
-- Save and replace proposal with receipt in the same transaction. All failure paths retain manual review.
create function flo_next_stage.finish_turn_with_memory_routine(p_account uuid,p_turn text,p_lease uuid,p_result jsonb)
returns jsonb language plpgsql security invoker set search_path=pg_catalog,flo_next_stage as $$
declare receipt jsonb;stored jsonb;proposal jsonb;saved jsonb;id uuid;
 g flo_next_stage.account_gate%rowtype;j flo_next_stage.turns%rowtype;c flo_next_stage.memory_routine_control%rowtype;
 a flo_next_stage.memory_routine_grant%rowtype;n flo_next_stage.memory_notes%rowtype;cat text;msg text;
begin
 receipt:=flo_next_stage.finish_turn_with_routine_reminder(p_account,p_turn,p_lease,p_result);
 if receipt->'committed' is distinct from 'true'::jsonb then return receipt;end if;
 if p_result#>>'{proposal,kind}' is distinct from 'memory_save'
  or p_result->>'status' is distinct from 'answered'
  or p_result->>'executionCandidate' is distinct from 'routine_memory_v1'
  or p_result->'sources' is distinct from '[]'::jsonb or p_result->'drafts' is distinct from '[]'::jsonb
  or p_turn !~ '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$' then return receipt;end if;
 stored:=p_result-'executionCandidate';
 begin
  select * into g from flo_next_stage.account_gate where account_id=p_account for update;
  select * into j from flo_next_stage.turns where account_id=p_account and turn_id=p_turn for update;
  select * into c from flo_next_stage.lock_memory_routine_control();
  if not found or not c.enabled or c.release_started_at is null or j.epoch<>g.epoch or j.state<>'complete'
   or j.created_at<c.release_started_at or j.result is distinct from stored then return receipt;end if;
  select * into a from flo_next_stage.memory_routine_grant where account_id=p_account for update;
  if not found or a.granted_at>j.created_at or not flo_next_stage.memory_routine_current(a,g,c) then return receipt;end if;
  proposal:=stored->'proposal';cat:=proposal->>'category';msg:=btrim(proposal->>'content');id:=p_turn::uuid;
  if jsonb_typeof(proposal) is distinct from 'object' or (select count(*) from jsonb_object_keys(proposal))<>3
   or not(proposal?&array['kind','category','content']) or jsonb_typeof(proposal->'category') is distinct from 'string'
   or cat not in ('preference','personality','business') or jsonb_typeof(proposal->'content') is distinct from 'string'
   or char_length(msg) not between 1 and 400 or octet_length(msg)>1600 or msg~'[[:cntrl:]]' then return receipt;end if;
  -- Preserve existing notes; never overwrite or delete on an inferred correction.
  select * into n from flo_next_stage.memory_notes where account_id=p_account and category=cat and content=msg order by note_id limit 1;
  if found then
   update flo_next_stage.turns set result=(stored-'proposal')||jsonb_build_object('answer','I already have that saved: '||msg)
    where account_id=p_account and turn_id=p_turn and epoch=g.epoch and state='complete';
   if not found then raise exception 'invalid_memory_receipt';end if;
   return receipt;
  end if;
  saved:=flo_next_stage.confirm_memory_write(p_account,g.epoch,jsonb_build_object('revision',g.context_revision,'action','save','note',jsonb_build_object('noteId',id,'category',cat,'content',msg)));
  if saved->'saved' is distinct from 'true'::jsonb or saved->>'noteId' is distinct from id::text
   or not exists(select 1 from flo_next_stage.memory_notes where account_id=p_account and note_id=id and category=cat and content=msg)
   then raise exception 'invalid_memory_receipt';end if;
  update flo_next_stage.turns set result=(stored-'proposal')||jsonb_build_object('answer','Got it. I’ll remember: '||msg)
   where account_id=p_account and turn_id=p_turn and epoch=g.epoch and state='complete';
  if not found then raise exception 'invalid_memory_receipt';end if;
 exception when others then
  return receipt;
 end;
 return receipt;
end$$;
revoke all on function flo_next_stage.finish_turn_with_memory_routine(uuid,text,uuid,jsonb) from public,anon,authenticated;
grant execute on function flo_next_stage.finish_turn_with_memory_routine(uuid,text,uuid,jsonb) to service_role;
create or replace function public.flo_next_rpc_finish_turn(p_account uuid,p_turn text,p_lease uuid,p_result jsonb)
returns jsonb language sql security invoker set search_path=pg_catalog,flo_next_stage as $$
 select flo_next_stage.finish_turn_with_memory_routine(p_account,p_turn,p_lease,p_result)
$$;
-- Release remains OFF. Existing reminder grants and current memory notes untouched.
