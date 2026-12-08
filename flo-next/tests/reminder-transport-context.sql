-- Execute after candidate migrations are applied, only on staging.
begin;

do $setup$
declare a uuid:=gen_random_uuid();b uuid:=gen_random_uuid();s jsonb:='{"sources":{"studio":true,"organizer":false,"email":false,"memory":true},"backgroundSources":{"studio":true,"organizer":false,"email":false,"memory":true}}';
begin
 perform flo_next_stage.set_gate(a,true,true,false,s);perform flo_next_stage.set_gate(b,true,true,false,s);
 perform set_config('flo_release.a',a::text,true);perform set_config('flo_release.b',b::text,true);
end $setup$;
set local role service_role;
do $test$
declare a uuid:=current_setting('flo_release.a')::uuid;b uuid:=current_setting('flo_release.b')::uuid;
 r jsonb;bad boolean;
begin
 if public.flo_next_rpc_reminder_worker(a,'heartbeat','{}') is distinct from 'false'::jsonb then raise exception 'disabled_heartbeat_returns_active';end if;
 if (select heartbeat_at from flo_next_stage.reminder_control where singleton) is null then raise exception 'probe_not_recorded';end if;
 r:=public.flo_next_rpc_reminder_user(a,'capabilities','{}');
 if r is distinct from '{"schedulerReady":false,"verifiedDevice":false}'::jsonb then raise exception 'capability_projection_failed';end if;
 r:=public.flo_next_rpc_reminder_user(a,'list','{}');
 if r is distinct from '{"schedulerReady":false,"verifiedDevice":false,"reminders":[]}'::jsonb then raise exception 'list_projection_failed';end if;
 if public.flo_next_rpc_reminder_worker(a,'scan','{"limit":2}') is distinct from '[]'::jsonb then raise exception 'disabled_scan_nonempty';end if;
 bad:=false;begin perform public.flo_next_rpc_reminder_worker(a,'claim',jsonb_build_object('accountId',b,'reminderId',gen_random_uuid()));exception when others then bad:=SQLERRM='invalid_reminder';end;
 if not bad then raise exception 'wrong_account_worker_accepted';end if;
 bad:=false;begin perform public.flo_next_rpc_reminder_user(a,'claim','{}');exception when others then bad:=SQLERRM='invalid_reminder';end;
 if not bad then raise exception 'user_worker_route_accepted';end if;
 if has_function_privilege('anon','public.flo_next_rpc_reminder_user(uuid,text,jsonb)','execute') or has_function_privilege('authenticated','public.flo_next_rpc_reminder_worker(uuid,text,jsonb)','execute') then raise exception 'client_rpc_exposed';end if;
end $test$;
reset role;
update flo_next_stage.reminder_control set enabled=true,heartbeat_at=clock_timestamp() where singleton;
set local role service_role;
do $context$
declare a uuid:=current_setting('flo_release.a')::uuid; b uuid:=current_setting('flo_release.b')::uuid;
 tid text:=gen_random_uuid()::text; rid uuid; t2 text:=gen_random_uuid()::text; g jsonb; rev bigint; payload jsonb; lease jsonb; lid uuid; result jsonb; r jsonb; bad boolean; due timestamptz; sub jsonb; h text; c uuid;
begin
 rid:=tid::uuid;g:=flo_next_stage.read_gate(a);rev:=(g->>'revision')::bigint;
 payload:=jsonb_build_object('version',1,'accountId',a,'turnId',tid,'question','Synthetic reminder proposal','history','[]'::jsonb,'background',true,'requestedAt',extract(epoch from clock_timestamp())*1000,'style','[]'::jsonb,'ceiling',jsonb_build_object('accountId',a,'enabled',true,'background',true,'sources',g->'sources','backgroundSources',g->'backgroundSources','emailApproved',false));
 r:=flo_next_stage.claim_context_turn(a,tid,1,jsonb_build_object('revision',rev,'payload',payload));
 if r->>'state' is distinct from 'queued' then raise exception 'claim_failed';end if;
 lease:=flo_next_stage.lease_turn(a,tid);lid:=(lease->>'leaseId')::uuid;
 if lid is null then raise exception 'lease_failed';end if;
 due:=date_trunc('minute',clock_timestamp()+interval '5 minutes');
 result:=jsonb_build_object('status','answered','answer','Synthetic approval proposal.','sources','[]'::jsonb,'drafts','[]'::jsonb,'proposal',jsonb_build_object('kind','reminder_create','message','Synthetic reminder','localDate',to_char(due at time zone 'UTC','YYYY-MM-DD'),'localTime',to_char(due at time zone 'UTC','HH24:MI'),'timezone','UTC'));
 bad:=false;begin perform flo_next_stage.finish_turn(a,tid,lid,jsonb_set(result,'{proposal,localTime}','"99:99"'));exception when others then bad:=SQLERRM='invalid_result';end;
 if not bad then raise exception 'invalid_time_result_accepted';end if;
 bad:=false;begin perform flo_next_stage.finish_turn(a,tid,lid,jsonb_set(result,'{proposal,timezone}','"invalid"'));exception when others then bad:=SQLERRM='invalid_result';end;
 if not bad then raise exception 'invalid_zone_result_accepted';end if;
 r:=flo_next_stage.finish_turn(a,tid,lid,result);
 if r->>'committed' is distinct from 'true' then raise exception 'typed_result_failed';end if;
 if flo_next_stage.ack_seen(a,tid) is distinct from true then raise exception 'ack_failed';end if;
 r:=flo_next_stage.read_context(a,jsonb_build_object('refs',jsonb_build_array(tid)));
 if r#>>'{0,proposalState,state}' is distinct from 'not_verified' then raise exception 'unapproved_proposal_confirmed';end if;
 sub:=jsonb_build_object('endpoint','https://web.push.apple.com/synthetic-'||gen_random_uuid()::text,'keys',jsonb_build_object('p256dh','B'||repeat('A',86),'auth',repeat('B',22)));
 h:=encode(sha256(convert_to(sub->>'endpoint','UTF8')),'hex');
 perform public.flo_next_rpc_push_pilot(a,'key',jsonb_build_object('publicKey','B'||repeat('A',86),'privateKey',repeat('C',43)));
 perform public.flo_next_rpc_push_pilot(a,'register',jsonb_build_object('endpointHash',h,'subscription',sub,'approved',true));
 r:=public.flo_next_rpc_push_pilot(a,'claim_test',jsonb_build_object('endpointHash',h));c:=(r->>'claimId')::uuid;
 perform public.flo_next_rpc_push_pilot(a,'finish_test',jsonb_build_object('endpointHash',h,'claimId',c,'outcome','accepted','providerStatus',201));
 r:=public.flo_next_rpc_reminder_user(a,'capabilities','{}');
 if r is distinct from '{"schedulerReady":true,"verifiedDevice":true}'::jsonb then raise exception 'verified_capability_failed';end if;
 r:=public.flo_next_rpc_reminder_user(a,'schedule',jsonb_build_object('reminderId',rid,'endpointHash',h,'message','Synthetic reminder','runAt',to_char(due at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:00"Z"'),'timezone','UTC','approved',true));
 if r->>'state' is distinct from 'scheduled' then raise exception 'schedule_transport_failed';end if;
 r:=flo_next_stage.read_context(a,jsonb_build_object('refs',jsonb_build_array(tid)));
 if r#>>'{0,proposalState,status}' is distinct from 'scheduled' or r#>>'{0,proposalState,kind}' is distinct from 'reminder' then raise exception 'saved_state_not_reconciled';end if;
 if flo_next_stage.read_context(b,jsonb_build_object('refs',jsonb_build_array(tid))) is not null then raise exception 'cross_account_context_leak';end if;
 r:=public.flo_next_rpc_reminder_user(a,'cancel',jsonb_build_object('reminderId',rid,'approved',true));
 if r->>'state' is distinct from 'canceled' then raise exception 'cancel_transport_failed';end if;
 r:=flo_next_stage.read_context(a,jsonb_build_object('refs',jsonb_build_array(tid)));
 if r#>>'{0,proposalState,status}' is distinct from 'canceled' then raise exception 'canceled_state_not_reconciled';end if;
end $context$;

rollback;
select '21 reminder transport/context assertions passed; all rolled back' as result;
