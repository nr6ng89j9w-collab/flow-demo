\set ON_ERROR_STOP on
-- Disposable PostgreSQL CI only. No real subscriptions, secrets, cron or network delivery.
begin;
do $$begin
 if current_database()<>'flo_routine_ci'
 or exists(select 1 from pg_extension where extname in ('pg_net','pg_cron','http'))
 or exists(select 1 from flo_next_stage.account_gate)
 or exists(select 1 from flo_next_stage.push_pilot_keys)
 or exists(select 1 from flo_next_stage.reminders)
 or exists(select 1 from flo_next_stage.reminder_routine_grant)
 then raise exception 'requires clean disconnected CI database';end if;
 if (select routine_release_enabled from flo_next_stage.reminder_control where singleton)
 or has_column_privilege('service_role','flo_next_stage.reminder_control','routine_release_enabled','update')
 or has_function_privilege('authenticated','public.flo_next_rpc_finish_turn(uuid,text,uuid,jsonb)','execute')
 or has_function_privilege('authenticated','public.flo_next_rpc_reminder_user(uuid,text,jsonb)','execute')
 then raise exception 'unsafe default or privilege';end if;
end$$;
create schema ci_test;
grant usage on schema ci_test to service_role;
create function ci_test.assert_true(ok boolean,label text) returns void language plpgsql as $$
begin if ok is distinct from true then raise exception 'FAIL %',label;end if;raise notice 'PASS %',label;end$$;
create function ci_test.admit(a uuid,tid uuid) returns uuid language plpgsql as $$
declare g flo_next_stage.account_gate%rowtype; p jsonb; r jsonb;
begin
 select * into g from flo_next_stage.account_gate where account_id=a;
 p:=jsonb_build_object('version',1,'accountId',a,'turnId',tid::text,'question','Synthetic CI reminder request','history','[]'::jsonb,'background',true,'requestedAt',floor(extract(epoch from clock_timestamp())*1000)::bigint,'style','[]'::jsonb,'ceiling',g.scope||jsonb_build_object('accountId',a,'enabled',true,'background',true,'emailApproved',false));
 r:=flo_next_stage.claim_turn(a,tid::text,g.epoch,p);
 if r->>'state' is distinct from 'queued' then raise exception 'admission_failed';end if;
 r:=flo_next_stage.lease_turn(a,tid::text);
 if r->>'leaseId' is null then raise exception 'lease_failed';end if;
 return (r->>'leaseId')::uuid;
end$$;
create function ci_test.plan(due timestamptz,eligible boolean default true) returns jsonb language sql as $$
 select jsonb_build_object('status','answered','answer','Synthetic approval proposal','sources','[]'::jsonb,'drafts','[]'::jsonb,
 'proposal',jsonb_build_object('kind','reminder_create','message','Synthetic CI reminder','timezone','UTC',
 'localDate',to_char(due at time zone 'UTC','YYYY-MM-DD'),'localTime',to_char(due at time zone 'UTC','HH24:MI')))
 ||case when eligible then '{"executionCandidate":"routine_reminder_v1"}'::jsonb else '{}'::jsonb end
$$;
create function ci_test.finish(a uuid,tid uuid,lid uuid,due timestamptz,eligible boolean default true) returns jsonb language sql as $$
 select public.flo_next_rpc_finish_turn(a,tid::text,lid,ci_test.plan(due,eligible))
$$;
grant execute on all functions in schema ci_test to service_role;
do $setup$
declare a uuid:=gen_random_uuid();b uuid:=gen_random_uuid();s jsonb:='{"sources":{"studio":true,"organizer":false,"email":false,"memory":true},"backgroundSources":{"studio":true,"organizer":false,"email":false,"memory":true}}';
begin
 perform flo_next_stage.set_gate(a,true,true,false,s);
 perform flo_next_stage.set_gate(b,true,true,false,s);
 -- These rows are inert fixtures, not real device registrations or delivery receipts.
 -- No endpoint, encryption keys or push worker exists in this isolated database.
 insert into flo_next_stage.push_pilot_devices(account_id,endpoint_hash,access_epoch,subscription,enabled,last_test_at,test_state)
 values(a,repeat('a',64),1,'{"fixture":"inert device A"}',true,clock_timestamp(),'accepted'),
       (b,repeat('b',64),1,'{"fixture":"inert device B"}',true,clock_timestamp(),'accepted');
 perform set_config('flo_ci.a',a::text,true);
 perform set_config('flo_ci.b',b::text,true);
 perform ci_test.assert_true((public.flo_next_rpc_reminder_user(a,'routine_status','{}')->>'available')::boolean=false,'default release off');
end $setup$;
-- Activate ONLY this local disposable fixture. No live scheduler or actual transport exists.
update flo_next_stage.reminder_control set enabled=true,autonomy_enabled=true,routine_release_enabled=true,
 pilot_kind='conversation',pilot_until=null,routine_started_at=clock_timestamp(),heartbeat_at=clock_timestamp()
where singleton;
set local role service_role;
do $test$
declare a uuid:=current_setting('flo_ci.a')::uuid;b uuid:=current_setting('flo_ci.b')::uuid;
 t uuid; pre uuid:=gen_random_uuid(); prelease uuid; lid uuid; first_id uuid; second_id uuid; third_id uuid; rate_id uuid;
 g1 uuid; g2 uuid; gtime timestamptz; due timestamptz:=date_trunc('minute',clock_timestamp())+interval '1 day';
 p jsonb; response jsonb; stored jsonb; bad boolean; i integer;
begin
 p:=jsonb_build_object('endpointHash',repeat('a',64),'approved',true,'consentVersion',1);
 perform ci_test.assert_true(public.flo_next_rpc_reminder_user(a,'routine_status','{}')='{"available":true,"enabled":false,"permissionGranted":false,"consentVersion":1}'::jsonb,'available without permission');
 prelease:=ci_test.admit(a,pre);
 bad:=false;begin perform public.flo_next_rpc_reminder_user(a,'routine_enable',p||'{"approved":false}');exception when others then bad:=SQLERRM='reminder_not_authorized';end;
 perform ci_test.assert_true(bad,'unapproved grant denied');
 bad:=false;begin perform public.flo_next_rpc_reminder_user(a,'routine_enable',p||'{"consentVersion":2}');exception when others then bad:=SQLERRM='reminder_not_authorized';end;
 perform ci_test.assert_true(bad,'unknown consent version denied');
 bad:=false;begin perform public.flo_next_rpc_reminder_user(b,'routine_enable',p);exception when others then bad:=SQLERRM='reminder_device_unverified';end;
 perform ci_test.assert_true(bad,'cross-account device denied');
 bad:=false;begin perform public.flo_next_rpc_reminder_user(a,'auto_enable',p-'consentVersion');exception when others then bad:=SQLERRM='reminder_not_authorized';end;
 perform ci_test.assert_true(bad,'old pilot permission cannot promote itself');
 response:=public.flo_next_rpc_reminder_user(a,'routine_enable',p);
 perform ci_test.assert_true(response->'enabled'='true'::jsonb and response->'permissionGranted'='true'::jsonb,'explicit opt-in');
 select grant_id,granted_at into g1,gtime from flo_next_stage.reminder_routine_grant where account_id=a;
 perform public.flo_next_rpc_reminder_user(a,'routine_enable',p);
 perform ci_test.assert_true(exists(select 1 from flo_next_stage.reminder_routine_grant where account_id=a and grant_id=g1 and granted_at=gtime),'repeated opt-in idempotent');
 response:=ci_test.finish(a,pre,prelease,due);
 perform ci_test.assert_true(response->'committed'='true'::jsonb and exists(select 1 from flo_next_stage.turns where account_id=a and turn_id=pre::text and result?'proposal') and not exists(select 1 from flo_next_stage.reminders where account_id=a and reminder_id=pre),'permission must predate request');
 -- Separate, real transaction code path with an active synthetic grant.
 first_id:=gen_random_uuid();lid:=ci_test.admit(a,first_id);
 response:=ci_test.finish(a,first_id,lid,due+interval '1 minute');
 select result into stored from flo_next_stage.turns where account_id=a and turn_id=first_id::text;
 perform ci_test.assert_true(response->'committed'='true'::jsonb and not (stored?'proposal') and not (stored?'executionCandidate') and stored->>'answer' like 'You got it.%','atomic text-only receipt');
 perform ci_test.assert_true(exists(select 1 from flo_next_stage.reminders where account_id=a and reminder_id=first_id and standing_grant_id=g1 and run_at=due+interval '1 minute' and message='Synthetic CI reminder' and state='scheduled'),'exact persisted future reminder');
 perform ci_test.assert_true(flo_next_stage.reminder_device_current(a,first_id),'current grant and device authorize delivery eligibility');
 response:=ci_test.finish(a,first_id,lid,due+interval '1 minute');
 perform ci_test.assert_true(response is null and (select count(*) from flo_next_stage.reminders where account_id=a and reminder_id=first_id)=1,'duplicate completion does not create duplicate');
 response:=public.flo_next_rpc_reminder_user(b,'list','{}');
 perform ci_test.assert_true(response->'reminders'='[]'::jsonb,'cross-account listing isolated');
 response:=public.flo_next_rpc_reminder_user(b,'cancel',jsonb_build_object('reminderId',first_id,'approved',true));
 perform ci_test.assert_true(response is null and exists(select 1 from flo_next_stage.reminders where account_id=a and reminder_id=first_id and state='scheduled'),'cross-account cancellation denied');
 response:=public.flo_next_rpc_reminder_user(a,'cancel',jsonb_build_object('reminderId',first_id,'approved',true));
 perform ci_test.assert_true(response->>'state'='canceled','explicit cancellation succeeds');
 t:=gen_random_uuid();lid:=ci_test.admit(a,t);
 response:=ci_test.finish(a,t,lid,due+interval '2 minutes',false);
 perform ci_test.assert_true(response->'committed'='true'::jsonb and exists(select 1 from flo_next_stage.turns where account_id=a and turn_id=t::text and result?'proposal') and not exists(select 1 from flo_next_stage.reminders where account_id=a and reminder_id=t),'no execution without typed eligibility');
 second_id:=gen_random_uuid();lid:=ci_test.admit(a,second_id);
 response:=ci_test.finish(a,second_id,lid,due+interval '3 minutes');
 perform ci_test.assert_true(exists(select 1 from flo_next_stage.reminders where account_id=a and reminder_id=second_id and state='scheduled' and standing_grant_id=g1),'second automatic reminder without another opt-in');
 response:=public.flo_next_rpc_reminder_user(a,'routine_disable','{"approved":true}');
 perform ci_test.assert_true(response->'permissionGranted'='false'::jsonb and exists(select 1 from flo_next_stage.reminders where account_id=a and reminder_id=second_id and state='canceled') and not flo_next_stage.reminder_device_current(a,second_id),'revoke cancels unsent automatic reminder');
 t:=gen_random_uuid();lid:=ci_test.admit(a,t);response:=ci_test.finish(a,t,lid,due+interval '4 minutes');
 perform ci_test.assert_true(exists(select 1 from flo_next_stage.turns where account_id=a and turn_id=t::text and result?'proposal') and not exists(select 1 from flo_next_stage.reminders where account_id=a and reminder_id=t),'revoked grant falls back to manual');
 perform public.flo_next_rpc_reminder_user(a,'routine_enable',p);
 select grant_id into g2 from flo_next_stage.reminder_routine_grant where account_id=a;
 perform ci_test.assert_true(g2 is distinct from g1,'fresh consent creates fresh grant');
 third_id:=gen_random_uuid();lid:=ci_test.admit(a,third_id);response:=ci_test.finish(a,third_id,lid,due+interval '5 minutes');
 perform ci_test.assert_true(exists(select 1 from flo_next_stage.reminders where account_id=a and reminder_id=third_id and state='scheduled' and standing_grant_id=g2),'fresh grant schedules correctly');
 -- Simulate a device registration change, using the real registration-revision trigger.
 update flo_next_stage.push_pilot_devices set subscription='{"fixture":"inert device A replacement"}' where account_id=a;
 perform ci_test.assert_true(not flo_next_stage.reminder_device_current(a,third_id),'device revision invalidates old reminder');
 perform flo_next_stage.reminder_sweep();
 perform ci_test.assert_true(exists(select 1 from flo_next_stage.reminders where account_id=a and reminder_id=third_id and state='canceled'),'sweep cancels stale-device reminder');
 -- Second independent fixture for rate limiting and account-epoch revocation.
 perform public.flo_next_rpc_reminder_user(b,'routine_enable',p||jsonb_build_object('endpointHash',repeat('b',64)));
 for i in 1..5 loop
  rate_id:=gen_random_uuid();lid:=ci_test.admit(b,rate_id);response:=ci_test.finish(b,rate_id,lid,due+make_interval(mins=>i+10));
  perform ci_test.assert_true(exists(select 1 from flo_next_stage.reminders where account_id=b and reminder_id=rate_id and state='scheduled'),'automatic reminder within hourly allowance #'||i);
 end loop;
 t:=gen_random_uuid();lid:=ci_test.admit(b,t);response:=ci_test.finish(b,t,lid,due+interval '20 minutes');
 perform ci_test.assert_true(not exists(select 1 from flo_next_stage.reminders where account_id=b and reminder_id=t) and exists(select 1 from flo_next_stage.turns where account_id=b and turn_id=t::text and result?'proposal'),'sixth hourly automatic reminder remains manual');
 perform flo_next_stage.set_gate(b,true,true,false,'{"sources":{"studio":true,"organizer":false,"email":false,"memory":false},"backgroundSources":{"studio":true,"organizer":false,"email":false,"memory":false}}');
 perform ci_test.assert_true(not flo_next_stage.reminder_device_current(b,rate_id),'account epoch invalidates earlier grant');
 perform flo_next_stage.reminder_sweep();
 perform ci_test.assert_true(not exists(select 1 from flo_next_stage.reminders where account_id=b and state='scheduled'),'stale account reminders canceled');
end $test$;
reset role;
select ci_test.assert_true(not exists(select 1 from flo_next_stage.push_pilot_keys),'no provider credentials exist');
rollback;
select 'PASS isolated persistent reminder lifecycle; no real sends' as result;
