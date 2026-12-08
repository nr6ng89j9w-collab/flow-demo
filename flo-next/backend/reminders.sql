-- Flo Next one-time reminders. Inactive staging release candidate.
-- Scheduling and delivery fail closed until a trusted periodic worker is enabled and healthy.
-- No scheduled invocation or notification is created by this migration.
create table flo_next_stage.reminder_control(
 singleton boolean primary key default true check(singleton),
 enabled boolean not null default false,
 generation bigint not null default 1 check(generation>0),
 heartbeat_at timestamptz
);
insert into flo_next_stage.reminder_control(singleton) values(true);
alter table flo_next_stage.reminder_control enable row level security;
revoke all on flo_next_stage.reminder_control from public,anon,authenticated,service_role;
grant select on flo_next_stage.reminder_control to service_role;
grant update(heartbeat_at) on flo_next_stage.reminder_control to service_role;

-- Rotating a device grant prevents old reminders from reviving after opt-out/re-enrollment.
alter table flo_next_stage.push_pilot_devices add column registration_revision bigint not null default 1 check(registration_revision>0);
create function flo_next_stage.reminder_device_revision()
returns trigger language plpgsql security invoker
set search_path=pg_catalog,flo_next_stage as $$
begin
 if (new.enabled,new.access_epoch,new.subscription) is distinct from (old.enabled,old.access_epoch,old.subscription) then
  new.registration_revision:=old.registration_revision+1;
  -- An old test receipt cannot authorize a new subscription or a re-enabled device.
  new.test_id:=null;
  if new.enabled or new.test_state<>'rejected' then new.test_state:='none';end if;
 else new.registration_revision:=old.registration_revision; end if;
 return new;
end $$;
revoke all on function flo_next_stage.reminder_device_revision() from public,anon,authenticated;
grant execute on function flo_next_stage.reminder_device_revision() to service_role;
create trigger reminder_device_revision before update on flo_next_stage.push_pilot_devices
for each row execute function flo_next_stage.reminder_device_revision();

create table flo_next_stage.reminders(
 account_id uuid not null references flo_next_stage.account_gate(account_id) on delete cascade,
 reminder_id uuid not null,
 access_epoch bigint not null check(access_epoch>0),
 device_hash text not null check(device_hash ~ '^[a-f0-9]{64}$'),
 device_revision bigint not null check(device_revision>0),
 generation bigint not null check(generation>0),
 message text not null check(char_length(btrim(message)) between 1 and 400 and octet_length(message)<=1600 and message !~ '[[:cntrl:]]'),
 run_at timestamptz not null,
 timezone text not null check(timezone in ('America/Chicago','America/Denver','America/New_York','America/Los_Angeles','America/Phoenix','America/Anchorage','Pacific/Honolulu','UTC')),
 state text not null default 'scheduled' check(state in ('scheduled','sending','provider_accepted','rejected','uncertain','canceled','expired')),
 claim_id uuid,
 claim_until timestamptz,
 provider_status integer,
 created_at timestamptz not null default clock_timestamp(),
 finished_at timestamptz,
 primary key(account_id,reminder_id),
 foreign key(account_id,device_hash) references flo_next_stage.push_pilot_devices(account_id,endpoint_hash) on delete cascade,
 check((state='sending')=(claim_id is not null and claim_until is not null)),
 check((state not in ('scheduled','sending'))=(finished_at is not null)),
 check(provider_status is null or provider_status between 100 and 599)
);
alter table flo_next_stage.reminders enable row level security;
revoke all on flo_next_stage.reminders from public,anon,authenticated;
grant select,insert,update,delete on flo_next_stage.reminders to service_role;
create index flo_next_reminders_due on flo_next_stage.reminders(run_at) where state='scheduled';
create unique index flo_next_reminders_active_minute on flo_next_stage.reminders(account_id,device_hash,run_at) where state in ('scheduled','sending');

create function flo_next_stage.reminder_ready()
returns boolean language sql security invoker set search_path=pg_catalog,flo_next_stage as $$
 select coalesce((select enabled and heartbeat_at between clock_timestamp()-interval '3 minutes' and clock_timestamp()+interval '5 seconds' from flo_next_stage.reminder_control where singleton),false);
$$;
create function flo_next_stage.reminder_heartbeat()
returns boolean language plpgsql security invoker set search_path=pg_catalog,flo_next_stage as $$
begin
 update flo_next_stage.reminder_control set heartbeat_at=clock_timestamp() where singleton and enabled;
 return found;
end $$;
create function flo_next_stage.reminder_device_current(p_account uuid,p_id uuid)
returns boolean language sql security invoker set search_path=pg_catalog,flo_next_stage as $$
 select exists(select 1 from flo_next_stage.reminders r
 join flo_next_stage.account_gate g on g.account_id=r.account_id
 join flo_next_stage.push_pilot_devices d on d.account_id=r.account_id and d.endpoint_hash=r.device_hash
 join flo_next_stage.reminder_control c on c.singleton
 where r.account_id=p_account and r.reminder_id=p_id
 and g.enabled and g.background_enabled and g.epoch=r.access_epoch
 and d.enabled and d.access_epoch=g.epoch and d.registration_revision=r.device_revision
 and c.enabled and c.generation=r.generation);
$$;
create function flo_next_stage.reminder_projection(r flo_next_stage.reminders)
returns jsonb language sql security invoker set search_path=pg_catalog,flo_next_stage as $$
 select jsonb_build_object('reminderId',r.reminder_id,'message',r.message,'runAt',r.run_at,'timezone',r.timezone,'state',r.state,'finishedAt',r.finished_at);
$$;

create function flo_next_stage.reminder_schedule(p_account uuid,p_body jsonb)
returns jsonb language plpgsql security invoker set search_path=pg_catalog,flo_next_stage as $$
declare g flo_next_stage.account_gate%rowtype;d flo_next_stage.push_pilot_devices%rowtype;
 c flo_next_stage.reminder_control%rowtype;r flo_next_stage.reminders%rowtype;
 rid uuid;h text;msg text;zone text;due timestamptz;ts timestamptz;keys text[];
begin
 if p_account is null or jsonb_typeof(p_body) is distinct from 'object' or octet_length(p_body::text)>3000 then raise exception 'invalid_reminder';end if;
 select array_agg(k order by k) into keys from jsonb_object_keys(p_body) k;
 if keys is distinct from array['approved','endpointHash','message','reminderId','runAt','timezone']
 or p_body->'approved' is distinct from 'true'::jsonb
 or jsonb_typeof(p_body->'reminderId') is distinct from 'string' or coalesce(p_body->>'reminderId','') !~ '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$'
 or jsonb_typeof(p_body->'endpointHash') is distinct from 'string' or coalesce(p_body->>'endpointHash','') !~ '^[a-f0-9]{64}$'
 or jsonb_typeof(p_body->'message') is distinct from 'string' or char_length(btrim(coalesce(p_body->>'message',''))) not between 1 and 400 or octet_length(p_body->>'message')>1600 or (p_body->>'message') ~ '[[:cntrl:]]'
 or jsonb_typeof(p_body->'timezone') is distinct from 'string' or coalesce(p_body->>'timezone','') not in ('America/Chicago','America/Denver','America/New_York','America/Los_Angeles','America/Phoenix','America/Anchorage','Pacific/Honolulu','UTC')
 or jsonb_typeof(p_body->'runAt') is distinct from 'string' or coalesce(p_body->>'runAt','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:00([.]000)?Z$'
 then raise exception 'invalid_reminder';end if;
 rid:=(p_body->>'reminderId')::uuid;h:=p_body->>'endpointHash';msg:=btrim(p_body->>'message');zone:=p_body->>'timezone';
 begin due:=(p_body->>'runAt')::timestamptz;exception when others then raise exception 'invalid_reminder';end;
 select * into g from flo_next_stage.account_gate where account_id=p_account for update;
 if not found or not g.enabled or not g.background_enabled then raise exception 'reminder_not_authorized';end if;
 select * into r from flo_next_stage.reminders where account_id=p_account and reminder_id=rid;
 if found then
  if r.access_epoch<>g.epoch or (r.device_hash,r.message,r.run_at,r.timezone) is distinct from (h,msg,due,zone) then raise exception 'reminder_conflict';end if;
  return flo_next_stage.reminder_projection(r);
 end if;
 select * into c from flo_next_stage.reminder_control where singleton for share;
 if not found or not flo_next_stage.reminder_ready() then raise exception 'reminder_scheduler_offline';end if;
 select * into d from flo_next_stage.push_pilot_devices where account_id=p_account and endpoint_hash=h;
 if not found or not d.enabled or d.access_epoch<>g.epoch or d.test_state<>'accepted' or d.last_test_at is null then raise exception 'reminder_device_unverified';end if;
 ts:=clock_timestamp();
 if due<ts+interval '30 seconds' or due>ts+interval '30 days' then raise exception 'invalid_reminder_time';end if;
 if (select count(*) from flo_next_stage.reminders where account_id=p_account and state in ('scheduled','sending'))>=20 or
 (select count(*) from flo_next_stage.reminders where account_id=p_account)>=100 then raise exception 'reminder_limit';end if;
 if exists(select 1 from flo_next_stage.reminders where account_id=p_account and device_hash=h and run_at=due and state in ('scheduled','sending')) then raise exception 'reminder_conflict';end if;
 insert into flo_next_stage.reminders(account_id,reminder_id,access_epoch,device_hash,device_revision,generation,message,run_at,timezone)
 values(p_account,rid,g.epoch,h,d.registration_revision,c.generation,msg,due,zone) returning * into r;
 return flo_next_stage.reminder_projection(r);
end $$;
create function flo_next_stage.reminder_list(p_account uuid)
returns jsonb language plpgsql security invoker set search_path=pg_catalog,flo_next_stage as $$
declare g flo_next_stage.account_gate%rowtype;out jsonb;
begin
 select * into g from flo_next_stage.account_gate where account_id=p_account for share;
 if not found or not g.enabled then return null;end if;
 select coalesce(jsonb_agg(flo_next_stage.reminder_projection(r) order by case when r.state in ('scheduled','sending') then 0 else 1 end,r.run_at desc),'[]'::jsonb)
 into out from (select * from flo_next_stage.reminders where account_id=p_account and access_epoch=g.epoch order by case when state in ('scheduled','sending') then 0 else 1 end,run_at desc limit 50) r;
 return jsonb_build_object('schedulerReady',flo_next_stage.reminder_ready(),'reminders',out);
end $$;
create function flo_next_stage.reminder_cancel(p_account uuid,p_id uuid,p_approved boolean)
returns jsonb language plpgsql security invoker set search_path=pg_catalog,flo_next_stage as $$
declare g flo_next_stage.account_gate%rowtype;r flo_next_stage.reminders%rowtype;
begin
 if p_approved is distinct from true then raise exception 'invalid_reminder';end if;
 select * into g from flo_next_stage.account_gate where account_id=p_account for update;
 if not found or not g.enabled then raise exception 'reminder_not_authorized';end if;
 select * into r from flo_next_stage.reminders where account_id=p_account and reminder_id=p_id and access_epoch=g.epoch for update;
 if not found then return null;end if;
 if r.state='scheduled' then
  update flo_next_stage.reminders set state='canceled',finished_at=clock_timestamp() where account_id=p_account and reminder_id=p_id returning * into r;
 end if;
 return flo_next_stage.reminder_projection(r);
end $$;

create function flo_next_stage.reminder_scan(p_limit integer)
returns table(account_id uuid,reminder_id uuid) language sql security invoker set search_path=pg_catalog,flo_next_stage as $$
 select r.account_id,r.reminder_id from flo_next_stage.reminders r
 where p_limit between 1 and 5 and flo_next_stage.reminder_ready() and r.state='scheduled'
 and r.run_at<=clock_timestamp() and r.run_at>clock_timestamp()-interval '5 minutes'
 and flo_next_stage.reminder_device_current(r.account_id,r.reminder_id)
 order by r.run_at,r.reminder_id limit greatest(0,least(coalesce(p_limit,0),5));
$$;
create function flo_next_stage.reminder_claim(p_account uuid,p_id uuid)
returns jsonb language plpgsql security invoker set search_path=pg_catalog,flo_next_stage as $$
declare r flo_next_stage.reminders%rowtype;d flo_next_stage.push_pilot_devices%rowtype;k flo_next_stage.push_pilot_keys%rowtype;ts timestamptz;
begin
 perform 1 from flo_next_stage.account_gate where account_id=p_account for update;
 perform 1 from flo_next_stage.reminder_control where singleton for share;
 select * into r from flo_next_stage.reminders where account_id=p_account and reminder_id=p_id for update;
 if not found or r.state<>'scheduled' or not flo_next_stage.reminder_ready() or not flo_next_stage.reminder_device_current(p_account,p_id) then return null;end if;
 ts:=clock_timestamp();
 if r.run_at>ts or r.run_at<=ts-interval '5 minutes' then return null;end if;
 select * into d from flo_next_stage.push_pilot_devices where account_id=p_account and endpoint_hash=r.device_hash;
 select * into k from flo_next_stage.push_pilot_keys where account_id=p_account;
 if not found then return null;end if;
 update flo_next_stage.reminders set state='sending',claim_id=gen_random_uuid(),claim_until=ts+interval '45 seconds' where account_id=p_account and reminder_id=p_id returning * into r;
 -- Internal service-role response only. Never return it to a client or model.
 return jsonb_build_object('accountId',r.account_id,'reminderId',r.reminder_id,'claimId',r.claim_id,'claimUntil',r.claim_until,'runAt',r.run_at,'subscription',d.subscription,'endpointHash',r.device_hash,'publicKey',k.public_key,'privateKey',k.private_key);
end $$;
create function flo_next_stage.reminder_allow(p_account uuid,p_id uuid,p_claim uuid)
returns boolean language plpgsql security invoker set search_path=pg_catalog,flo_next_stage as $$
begin
 perform 1 from flo_next_stage.account_gate where account_id=p_account for update;
 perform 1 from flo_next_stage.reminder_control where singleton for share;
 return flo_next_stage.reminder_ready() and flo_next_stage.reminder_device_current(p_account,p_id) and exists(
 select 1 from flo_next_stage.reminders where account_id=p_account and reminder_id=p_id and state='sending' and claim_id=p_claim
 and claim_until>clock_timestamp() and run_at<=clock_timestamp() and run_at>clock_timestamp()-interval '5 minutes');
end $$;
create function flo_next_stage.reminder_finish(p_account uuid,p_id uuid,p_claim uuid,p_outcome text,p_code integer)
returns boolean language plpgsql security invoker set search_path=pg_catalog,flo_next_stage as $$
declare r flo_next_stage.reminders%rowtype;
begin
 if p_outcome is null or p_code is null or not (
 (p_outcome='provider_accepted' and p_code=201) or
 (p_outcome='rejected' and p_code between 100 and 599 and p_code<>201) or
 (p_outcome in ('uncertain','canceled') and p_code=0)) then raise exception 'invalid_reminder_receipt';end if;
 perform 1 from flo_next_stage.account_gate where account_id=p_account for update;
 select * into r from flo_next_stage.reminders where account_id=p_account and reminder_id=p_id for update;
 if not found or r.state<>'sending' or r.claim_id is distinct from p_claim or r.claim_until<=clock_timestamp() then return false;end if;
 update flo_next_stage.reminders set state=p_outcome,provider_status=nullif(p_code,0),claim_id=null,claim_until=null,finished_at=clock_timestamp()
 where account_id=p_account and reminder_id=p_id;
 if p_code in (404,410) then
  update flo_next_stage.push_pilot_devices set enabled=false where account_id=p_account and endpoint_hash=r.device_hash and registration_revision=r.device_revision;
 end if;
 return true;
end $$;
create function flo_next_stage.reminder_sweep()
returns integer language plpgsql security invoker set search_path=pg_catalog,flo_next_stage as $$
declare n integer;
begin
 update flo_next_stage.reminders set state='uncertain',claim_id=null,claim_until=null,finished_at=clock_timestamp() where state='sending' and claim_until<=clock_timestamp();
 get diagnostics n=row_count;
 update flo_next_stage.reminders r set state='canceled',finished_at=clock_timestamp()
 where state='scheduled' and not flo_next_stage.reminder_device_current(r.account_id,r.reminder_id);
 update flo_next_stage.reminders set state='expired',finished_at=clock_timestamp() where state='scheduled' and run_at<=clock_timestamp()-interval '5 minutes';
 delete from flo_next_stage.reminders where finished_at<clock_timestamp()-interval '30 days';
 return n;
end $$;

revoke all on function flo_next_stage.reminder_ready(),flo_next_stage.reminder_heartbeat(),flo_next_stage.reminder_device_current(uuid,uuid),flo_next_stage.reminder_projection(flo_next_stage.reminders),flo_next_stage.reminder_schedule(uuid,jsonb),flo_next_stage.reminder_list(uuid),flo_next_stage.reminder_cancel(uuid,uuid,boolean),flo_next_stage.reminder_scan(integer),flo_next_stage.reminder_claim(uuid,uuid),flo_next_stage.reminder_allow(uuid,uuid,uuid),flo_next_stage.reminder_finish(uuid,uuid,uuid,text,integer),flo_next_stage.reminder_sweep() from public,anon,authenticated;
grant execute on function flo_next_stage.reminder_ready(),flo_next_stage.reminder_heartbeat(),flo_next_stage.reminder_device_current(uuid,uuid),flo_next_stage.reminder_projection(flo_next_stage.reminders),flo_next_stage.reminder_schedule(uuid,jsonb),flo_next_stage.reminder_list(uuid),flo_next_stage.reminder_cancel(uuid,uuid,boolean),flo_next_stage.reminder_scan(integer),flo_next_stage.reminder_claim(uuid,uuid),flo_next_stage.reminder_allow(uuid,uuid,uuid),flo_next_stage.reminder_finish(uuid,uuid,uuid,text,integer),flo_next_stage.reminder_sweep() to service_role;
-- No public RPCs, no cron, no activation. The existing push pilot remains manual-only.
