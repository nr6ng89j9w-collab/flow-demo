-- Inactive/no-grant runtime check only. No push subscription, credential, grant, or notification is created.
begin;
-- candidate migration is supplied by the test harness before this block
do $test$
declare a uuid:=gen_random_uuid(); tid text:=gen_random_uuid()::text; scope jsonb; ep bigint;
  admission jsonb; lease jsonb; response jsonb; persisted jsonb; permission jsonb;
  local_due timestamp; result jsonb; denied boolean:=false;
begin
 scope:='{"sources":{"studio":true,"organizer":false,"email":false,"memory":true},"backgroundSources":{"studio":true,"organizer":false,"email":false,"memory":true}}'::jsonb;
 ep:=flo_next_stage.set_gate(a,true,true,false,scope);
 permission:=flo_next_stage.reminder_autonomy_permission(a,'auto_status','{}');
 if permission is distinct from '{"available":false,"enabled":false,"expiresAt":null}'::jsonb then raise exception 'inactive_permission_status';end if;
 begin
  perform flo_next_stage.reminder_autonomy_permission(a,'auto_enable',jsonb_build_object('approved',false));
 exception when others then denied:=SQLERRM='reminder_not_authorized';
 end;
 if not denied then raise exception 'inactive_grant_not_denied';end if;
 admission:=flo_next_stage.claim_turn(a,tid,ep,jsonb_build_object('version',1,'accountId',a,'turnId',tid,'question','Synthetic inactive permission check','history','[]'::jsonb,'background',true,'requestedAt',floor(extract(epoch from clock_timestamp())*1000)::bigint,'style','[]'::jsonb,'ceiling',scope||jsonb_build_object('accountId',a,'enabled',true,'background',true,'emailApproved',false)));
 if admission->>'state' is distinct from 'queued' then raise exception 'admission_failed';end if;
 lease:=flo_next_stage.lease_turn(a,tid);
 local_due:=(date_trunc('minute',clock_timestamp())+interval '7 minutes') at time zone 'UTC';
 result:=jsonb_build_object('status','answered','answer','Synthetic approval text','sources','[]'::jsonb,'drafts','[]'::jsonb,'executionCandidate','routine_reminder_v1','proposal',jsonb_build_object('kind','reminder_create','message','Synthetic inactive test','localDate',to_char(local_due,'YYYY-MM-DD'),'localTime',to_char(local_due,'HH24:MI'),'timezone','UTC'));
 response:=public.flo_next_rpc_finish_turn(a,tid,(lease->>'leaseId')::uuid,result);
 if response->'committed' is distinct from 'true'::jsonb then raise exception 'ordinary_turn_not_committed';end if;
 select t.result into persisted from flo_next_stage.turns t where t.account_id=a and t.turn_id=tid;
 if persisted is distinct from result-'executionCandidate' then raise exception 'marker_or_proposal_storage_wrong';end if;
 if exists(select 1 from flo_next_stage.reminders where account_id=a) or exists(select 1 from flo_next_stage.reminder_autonomy_grant where account_id=a) then raise exception 'unexpected_side_effect';end if;
 response:=public.flo_next_rpc_finish_turn(a,tid,(lease->>'leaseId')::uuid,result);
 if response is not null then raise exception 'duplicate_finish_accepted';end if;
 permission:=flo_next_stage.reminder_autonomy_permission(a,'auto_disable','{"approved":true}');
 if permission->'enabled' is distinct from 'false'::jsonb then raise exception 'revoke_failed';end if;
end $test$;
rollback;
select '8 inactive and no-grant runtime checks passed; all fixtures rolled back' as result;