-- Flo Next isolated, explicit-user-gesture Web Push test pilot.
-- No scheduler, model capability, original-app keys, or automatic notifications.
create table flo_next_stage.push_pilot_keys(
 account_id uuid primary key references flo_next_stage.account_gate(account_id) on delete cascade,
 public_key text not null check(public_key ~ '^B[A-Za-z0-9_-]{86}$'),
 private_key text not null check(private_key ~ '^[A-Za-z0-9_-]{43}$'),
 created_at timestamptz not null default clock_timestamp()
);
create table flo_next_stage.push_pilot_devices(
 account_id uuid not null references flo_next_stage.account_gate(account_id) on delete cascade,
 endpoint_hash text not null unique check(endpoint_hash ~ '^[a-f0-9]{64}$'),
 access_epoch bigint not null check(access_epoch>0),
 subscription jsonb not null check(jsonb_typeof(subscription)='object' and octet_length(subscription::text)<=3000),
 enabled boolean not null default false,
 last_test_at timestamptz,
 test_id uuid,
 test_state text not null default 'none' check(test_state in ('none','sending','accepted','rejected','uncertain')),
 primary key(account_id,endpoint_hash)
);
alter table flo_next_stage.push_pilot_keys enable row level security;
alter table flo_next_stage.push_pilot_devices enable row level security;
revoke all on flo_next_stage.push_pilot_keys,flo_next_stage.push_pilot_devices from public,anon,authenticated;
grant select,insert,update,delete on flo_next_stage.push_pilot_keys,flo_next_stage.push_pilot_devices to service_role;
create function public.flo_next_rpc_push_pilot(p_account uuid,p_action text,p_body jsonb)
returns jsonb language plpgsql security invoker
set search_path=pg_catalog,flo_next_stage as $$
declare g flo_next_stage.account_gate%rowtype; d flo_next_stage.push_pilot_devices%rowtype; k flo_next_stage.push_pilot_keys%rowtype;
 h text; sub jsonb; claim uuid; outcome text; code integer; ts timestamptz;
begin
 if p_account is null or coalesce(p_action,'') not in ('key','register','status','disable','claim_test','allow_test','finish_test') or jsonb_typeof(p_body) is distinct from 'object' or octet_length(p_body::text)>5000 then raise exception 'invalid_push_request';end if;
 select * into g from flo_next_stage.account_gate where account_id=p_account for update;
 if not found or not g.enabled then raise exception 'push_not_authorized';end if;
 if p_action='key' then
  if (select count(*) from jsonb_object_keys(p_body))<>2 or coalesce(p_body->>'publicKey','') !~ '^B[A-Za-z0-9_-]{86}$' or coalesce(p_body->>'privateKey','') !~ '^[A-Za-z0-9_-]{43}$' then raise exception 'invalid_push_request';end if;
  insert into flo_next_stage.push_pilot_keys(account_id,public_key,private_key) values(p_account,p_body->>'publicKey',p_body->>'privateKey') on conflict(account_id) do nothing;
  select * into k from flo_next_stage.push_pilot_keys where account_id=p_account;
  return jsonb_build_object('publicKey',k.public_key);
 end if;
 h:=p_body->>'endpointHash';
 if coalesce(h,'') !~ '^[a-f0-9]{64}$' then raise exception 'invalid_push_request';end if;
 select * into d from flo_next_stage.push_pilot_devices where account_id=p_account and endpoint_hash=h;
 if p_action='register' then
  sub:=p_body->'subscription';
  if (select count(*) from jsonb_object_keys(p_body))<>3 or p_body->'approved' is distinct from 'true'::jsonb or jsonb_typeof(sub) is distinct from 'object' or octet_length(sub::text)>3000
    or coalesce(sub->>'endpoint','') !~ '^https://([a-z0-9-]+[.])*push[.]apple[.]com/[^?#]+$'
    or coalesce(sub#>>'{keys,p256dh}','') !~ '^B[A-Za-z0-9_-]{86}$'
    or coalesce(sub#>>'{keys,auth}','') !~ '^[A-Za-z0-9_-]{22}$'
    or h is distinct from encode(sha256(convert_to(sub->>'endpoint','UTF8')),'hex') then raise exception 'invalid_push_request';end if;
  if not exists(select 1 from flo_next_stage.push_pilot_keys where account_id=p_account) then raise exception 'push_key_missing';end if;
  if exists(select 1 from flo_next_stage.push_pilot_devices where endpoint_hash=h and account_id<>p_account) then raise exception 'push_not_authorized';end if;
  if d.endpoint_hash is null and (select count(*) from flo_next_stage.push_pilot_devices where account_id=p_account)>=10 then raise exception 'push_device_limit';end if;
  insert into flo_next_stage.push_pilot_devices(account_id,endpoint_hash,access_epoch,subscription,enabled) values(p_account,h,g.epoch,sub,true)
  on conflict(account_id,endpoint_hash) do update set access_epoch=excluded.access_epoch,subscription=excluded.subscription,enabled=true;
  return jsonb_build_object('status','registered');
 end if;
 if p_action in ('status','disable','claim_test') and (select count(*) from jsonb_object_keys(p_body))<>1 then raise exception 'invalid_push_request';end if;
 if p_action='status' then
  return jsonb_build_object('status',case when d.enabled is true and d.access_epoch=g.epoch then 'registered' else 'not_registered' end);
 end if;
 if p_action='disable' then
  update flo_next_stage.push_pilot_devices set enabled=false where account_id=p_account and endpoint_hash=h;
  return jsonb_build_object('status','disabled');
 end if;
 if p_action='claim_test' then
  if d.enabled is distinct from true or d.access_epoch is distinct from g.epoch then return jsonb_build_object('status','not_registered');end if;
  ts:=clock_timestamp();
  if exists(select 1 from flo_next_stage.push_pilot_devices where account_id=p_account and last_test_at>ts-interval '60 seconds') then return jsonb_build_object('status','rate_limited');end if;
  select * into k from flo_next_stage.push_pilot_keys where account_id=p_account;
  if not found then raise exception 'push_key_missing';end if;
  claim:=gen_random_uuid();
  update flo_next_stage.push_pilot_devices set test_id=claim,last_test_at=ts,test_state='sending' where account_id=p_account and endpoint_hash=h;
  return jsonb_build_object('status','claimed','claimId',claim,'subscription',d.subscription,'publicKey',k.public_key,'privateKey',k.private_key);
 end if;
 if coalesce(p_body->>'claimId','') !~ '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$' then raise exception 'invalid_push_request';end if;
 claim:=(p_body->>'claimId')::uuid;
 if p_action='allow_test' then
  if (select count(*) from jsonb_object_keys(p_body))<>2 then raise exception 'invalid_push_request';end if;
  return jsonb_build_object('allowed',coalesce(d.enabled and d.access_epoch=g.epoch and d.test_id=claim and d.test_state='sending' and d.last_test_at>clock_timestamp()-interval '60 seconds',false));
 end if;
 if (select count(*) from jsonb_object_keys(p_body))<>4 or coalesce(p_body->>'outcome','') not in ('accepted','rejected','uncertain') or coalesce(p_body->>'providerStatus','') !~ '^[0-9]{1,3}$' then raise exception 'invalid_push_request';end if;
 outcome:=p_body->>'outcome';code:=(p_body->>'providerStatus')::integer;
 if (outcome='accepted' and code<>201) or (outcome='uncertain' and code<>0) or (outcome='rejected' and (code<100 or code>599 or code=201)) then raise exception 'invalid_push_request';end if;
 update flo_next_stage.push_pilot_devices set test_state=outcome,enabled=case when code in (404,410) then false else enabled end
 where account_id=p_account and endpoint_hash=h and access_epoch=g.epoch and test_id=claim and test_state='sending';
 return jsonb_build_object('recorded',found);
end $$;
revoke all on function public.flo_next_rpc_push_pilot(uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.flo_next_rpc_push_pilot(uuid,text,jsonb) to service_role;
