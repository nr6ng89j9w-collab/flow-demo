-- Candidate transport. Do not apply until release review; no activation/cron here.
create function public.flo_next_rpc_reminder_user(p_account uuid,p_action text,p_body jsonb)
returns jsonb language plpgsql security invoker set search_path=pg_catalog,flo_next_stage as $$
declare g flo_next_stage.account_gate%rowtype; r jsonb;
begin
 if p_account is null or jsonb_typeof(p_body) is distinct from 'object' or octet_length(p_body::text)>4000 then raise exception 'invalid_reminder';end if;
 if p_action in ('list','capabilities') and p_body='{}'::jsonb then
  select * into g from flo_next_stage.account_gate where account_id=p_account for share;
  if not found or not g.enabled then raise exception 'reminder_not_authorized';end if;
  r:=case when p_action='list' then flo_next_stage.reminder_list(p_account) else jsonb_build_object('schedulerReady',flo_next_stage.reminder_ready()) end;
  return r||jsonb_build_object('verifiedDevice',g.background_enabled and exists(select 1 from flo_next_stage.push_pilot_devices d where d.account_id=p_account and d.enabled and d.access_epoch=g.epoch and d.test_state='accepted'));
 elsif p_action='schedule' then return flo_next_stage.reminder_schedule(p_account,p_body);
 elsif p_action='cancel' and (select count(*) from jsonb_object_keys(p_body))=2 and p_body->'approved'='true'::jsonb and coalesce(p_body->>'reminderId','') ~ '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$' then
  return flo_next_stage.reminder_cancel(p_account,(p_body->>'reminderId')::uuid,true);
 end if;
 raise exception 'invalid_reminder';
end $$;
create function public.flo_next_rpc_reminder_worker(p_account uuid,p_action text,p_body jsonb)
returns jsonb language plpgsql security invoker set search_path=pg_catalog,flo_next_stage as $$
declare rid uuid; cid uuid; n integer; r jsonb;
begin
 if p_account is null or jsonb_typeof(p_body) is distinct from 'object' or octet_length(p_body::text)>1000 then raise exception 'invalid_reminder';end if;
 if p_action='heartbeat' and p_body='{}'::jsonb then return to_jsonb(flo_next_stage.reminder_heartbeat());end if;
 if p_action='sweep' and p_body='{}'::jsonb then return to_jsonb(flo_next_stage.reminder_sweep());end if;
 if p_action='scan' and (select count(*) from jsonb_object_keys(p_body))=1 and jsonb_typeof(p_body->'limit')='number' and coalesce(p_body->>'limit','') in ('1','2') then
  n:=(p_body->>'limit')::integer;
  select coalesce(jsonb_agg(jsonb_build_object('accountId',x.account_id,'reminderId',x.reminder_id)),'[]'::jsonb) into r from (select account_id,reminder_id from flo_next_stage.reminder_scan(5) where account_id=p_account limit n) x;
  return r;
 end if;
 if p_body->>'accountId' is distinct from p_account::text or coalesce(p_body->>'reminderId','') !~ '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$' then raise exception 'invalid_reminder';end if;
 rid:=(p_body->>'reminderId')::uuid;
 if p_action='claim' and (select count(*) from jsonb_object_keys(p_body))=2 then return flo_next_stage.reminder_claim(p_account,rid);end if;
 if coalesce(p_body->>'claimId','') !~ '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$' then raise exception 'invalid_reminder';end if;
 cid:=(p_body->>'claimId')::uuid;
 if p_action='allow' and (select count(*) from jsonb_object_keys(p_body))=3 then return to_jsonb(flo_next_stage.reminder_allow(p_account,rid,cid));end if;
 if p_action='finish' and (select count(*) from jsonb_object_keys(p_body))=5 and jsonb_typeof(p_body->'providerStatus')='number' and coalesce(p_body->>'providerStatus','') ~ '^[0-9]{1,3}$' then
  return to_jsonb(flo_next_stage.reminder_finish(p_account,rid,cid,p_body->>'outcome',(p_body->>'providerStatus')::integer));
 end if;
 raise exception 'invalid_reminder';
end $$;
revoke all on function public.flo_next_rpc_reminder_user(uuid,text,jsonb),public.flo_next_rpc_reminder_worker(uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.flo_next_rpc_reminder_user(uuid,text,jsonb),public.flo_next_rpc_reminder_worker(uuid,text,jsonb) to service_role;
