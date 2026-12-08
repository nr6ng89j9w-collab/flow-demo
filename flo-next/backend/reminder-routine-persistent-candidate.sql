-- DORMANT persistent routine reminders. Separate from expiring acceptance-test grants.
-- Applying this candidate alone must neither activate the service nor create any permission or reminder.
alter table flo_next_stage.reminder_control add column routine_release_enabled boolean not null default false;
alter table flo_next_stage.reminder_control add column routine_started_at timestamptz;
create table flo_next_stage.reminder_routine_grant(
 account_id uuid primary key references flo_next_stage.account_gate(account_id) on delete cascade,
 grant_id uuid not null unique,
 access_epoch bigint not null check(access_epoch>0),
 device_hash text not null check(device_hash ~ '^[a-f0-9]{64}$'),
 device_revision bigint not null check(device_revision>0),
 generation bigint not null check(generation>0),
 consent_version smallint not null default 1 check(consent_version=1),
 granted_at timestamptz not null,
 revoked_at timestamptz,
 foreign key(account_id,device_hash) references flo_next_stage.push_pilot_devices(account_id,endpoint_hash) on delete cascade,
 check(revoked_at is null or revoked_at>=granted_at)
);
alter table flo_next_stage.reminder_routine_grant enable row level security;
revoke all on flo_next_stage.reminder_routine_grant from public,anon,authenticated,service_role;
grant select,insert,update,delete on flo_next_stage.reminder_routine_grant to service_role;

-- Pure release and grant predicates. Neither can read secrets or perform a write.
create function flo_next_stage.routine_release_current(c flo_next_stage.reminder_control)
returns boolean language sql stable security invoker set search_path=pg_catalog,flo_next_stage as $$
 select coalesce(c.routine_release_enabled and c.enabled and c.pilot_until is null
 and c.pilot_kind='conversation' and c.routine_started_at is not null,false)
$$;
create function flo_next_stage.routine_grant_current(
 a flo_next_stage.reminder_routine_grant,g flo_next_stage.account_gate,
 d flo_next_stage.push_pilot_devices,c flo_next_stage.reminder_control)
returns boolean language sql stable security invoker set search_path=pg_catalog,flo_next_stage as $$
 select coalesce(a.grant_id is not null and a.revoked_at is null and a.consent_version=1
 and a.account_id=g.account_id and d.account_id=g.account_id and a.device_hash=d.endpoint_hash
 and g.enabled and g.background_enabled and g.scope#>'{sources,studio}'='true'::jsonb
 and g.scope#>'{backgroundSources,studio}'='true'::jsonb and a.access_epoch=g.epoch
 and d.enabled and d.access_epoch=g.epoch and a.device_revision=d.registration_revision
 and d.test_state='accepted' and d.last_test_at is not null and a.generation=c.generation
 and a.granted_at>=c.routine_started_at,false)
$$;
revoke all on function flo_next_stage.routine_release_current(flo_next_stage.reminder_control) from public,anon,authenticated;
grant execute on function flo_next_stage.routine_release_current(flo_next_stage.reminder_control) to service_role;
revoke all on function flo_next_stage.routine_grant_current(flo_next_stage.reminder_routine_grant,flo_next_stage.account_gate,flo_next_stage.push_pilot_devices,flo_next_stage.reminder_control) from public,anon,authenticated;
grant execute on function flo_next_stage.routine_grant_current(flo_next_stage.reminder_routine_grant,flo_next_stage.account_gate,flo_next_stage.push_pilot_devices,flo_next_stage.reminder_control) to service_role;

create function flo_next_stage.reminder_routine_permission(p_account uuid,p_action text,p_body jsonb)
returns jsonb language plpgsql security invoker set search_path=pg_catalog,flo_next_stage as $$
declare g flo_next_stage.account_gate%rowtype;c flo_next_stage.reminder_control%rowtype;
 d flo_next_stage.push_pilot_devices%rowtype;a flo_next_stage.reminder_routine_grant%rowtype;
 available boolean:=false;consented boolean:=false;t timestamptz;
begin
 if p_account is null or jsonb_typeof(p_body) is distinct from 'object' then raise exception 'invalid_reminder';end if;
 select * into g from flo_next_stage.account_gate where account_id=p_account for update;
 if not found or not g.enabled then raise exception 'reminder_not_authorized';end if;
 select * into c from flo_next_stage.reminder_control where singleton for share;
 t:=clock_timestamp();
 available:=flo_next_stage.routine_release_current(c) and flo_next_stage.reminder_ready()
 and c.autonomy_enabled and g.background_enabled and g.scope#>'{sources,studio}'='true'::jsonb
 and g.scope#>'{backgroundSources,studio}'='true'::jsonb and exists(
  select 1 from flo_next_stage.push_pilot_devices q where q.account_id=p_account and q.enabled
  and q.access_epoch=g.epoch and q.test_state='accepted' and q.last_test_at is not null);
 select * into a from flo_next_stage.reminder_routine_grant where account_id=p_account;
 if p_action='routine_enable' then
  if available is distinct from true or (select count(*) from jsonb_object_keys(p_body))<>3
   or p_body->'approved' is distinct from 'true'::jsonb or p_body->'consentVersion' is distinct from '1'::jsonb
   or coalesce(p_body->>'endpointHash','') !~ '^[a-f0-9]{64}$' then raise exception 'reminder_not_authorized';end if;
  select * into d from flo_next_stage.push_pilot_devices where account_id=p_account and endpoint_hash=p_body->>'endpointHash' for share;
  if not found or not d.enabled or d.access_epoch<>g.epoch or d.test_state<>'accepted' or d.last_test_at is null then raise exception 'reminder_device_unverified';end if;
  if not flo_next_stage.routine_grant_current(a,g,d,c) then
   -- Explicitly replacing an earlier grant cancels only its unsent automatic reminders.
   if a.grant_id is not null then
    update flo_next_stage.reminders set state='canceled',finished_at=t
     where account_id=p_account and standing_grant_id=a.grant_id and state='scheduled';
   end if;
   insert into flo_next_stage.reminder_routine_grant(account_id,grant_id,access_epoch,device_hash,device_revision,generation,consent_version,granted_at)
    values(p_account,gen_random_uuid(),g.epoch,d.endpoint_hash,d.registration_revision,c.generation,1,t)
    on conflict(account_id) do update set grant_id=excluded.grant_id,access_epoch=excluded.access_epoch,
     device_hash=excluded.device_hash,device_revision=excluded.device_revision,generation=excluded.generation,
     consent_version=excluded.consent_version,granted_at=excluded.granted_at,revoked_at=null returning * into a;
  end if;
 elsif p_action='routine_disable' and p_body='{"approved":true}'::jsonb then
  update flo_next_stage.reminder_routine_grant set revoked_at=t where account_id=p_account and revoked_at is null;
  update flo_next_stage.reminders set state='canceled',finished_at=t
    where account_id=p_account and standing_grant_id=a.grant_id and state='scheduled';
 elsif p_action<>'routine_status' or p_body<>'{}'::jsonb then raise exception 'invalid_reminder';end if;
 select exists(select 1 from flo_next_stage.reminder_routine_grant a2
  join flo_next_stage.push_pilot_devices d2 on d2.account_id=a2.account_id and d2.endpoint_hash=a2.device_hash
  where a2.account_id=p_account and flo_next_stage.routine_grant_current(a2,g,d2,c)) into consented;
 -- Permission can remain recorded while the service is temporarily unavailable. Never conflate the two.
 return jsonb_build_object('available',coalesce(available,false),'enabled',coalesce(available,false) and consented,'permissionGranted',consented,'consentVersion',1);
end $$;
revoke all on function flo_next_stage.reminder_routine_permission(uuid,text,jsonb) from public,anon,authenticated;
grant execute on function flo_next_stage.reminder_routine_permission(uuid,text,jsonb) to service_role;

CREATE OR REPLACE FUNCTION flo_next_stage.reminder_ready()
 RETURNS boolean
 LANGUAGE sql
 SET search_path TO 'pg_catalog', 'flo_next_stage'
AS $function$
 select coalesce((select enabled and (pilot_until>clock_timestamp() or flo_next_stage.routine_release_current(reminder_control)) and heartbeat_at between clock_timestamp()-interval '3 minutes' and clock_timestamp()+interval '5 seconds' from flo_next_stage.reminder_control where singleton),false);
$function$;

CREATE OR REPLACE FUNCTION flo_next_stage.reminder_schedule(p_account uuid, p_body jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'flo_next_stage'
AS $function$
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
 if c.pilot_until is not null then
  -- The validation window permits one fixed test per account and generation only.
  -- No conversational reminders are released in this mode.
  if c.pilot_kind='fixed' then
   if msg is distinct from 'Flo scheduled delivery test' then raise exception 'invalid_reminder';end if;
  elsif c.pilot_kind='conversation' then
   if c.pilot_started_at is null or not exists(
    select 1 from flo_next_stage.turns t where t.account_id=p_account and t.turn_id=rid::text
    and t.epoch=g.epoch and t.state='complete' and t.created_at>=c.pilot_started_at
    and t.expires_at>clock_timestamp() and t.result->'proposal'->>'kind'='reminder_create'
   ) then raise exception 'invalid_reminder';end if;
  else raise exception 'reminder_scheduler_offline';end if;
  if exists(select 1 from flo_next_stage.reminders where account_id=p_account and generation=c.generation) then raise exception 'reminder_limit';end if;
  if due>ts+(case when c.pilot_kind='conversation' then interval '30 minutes' else interval '15 minutes' end) or due>c.pilot_until-interval '5 minutes' then raise exception 'invalid_reminder_time';end if;
  if (select count(*) from flo_next_stage.reminders where account_id=p_account and state in ('scheduled','sending'))>=1 then raise exception 'reminder_limit';end if;
 else
  -- Persistent release still requires a real completed account-scoped proposal before manual or standing approval.
  if not flo_next_stage.routine_release_current(c) or not exists(
    select 1 from flo_next_stage.turns t where t.account_id=p_account and t.turn_id=rid::text
    and t.epoch=g.epoch and t.state='complete' and t.created_at>=c.routine_started_at
    and t.expires_at>clock_timestamp() and t.result->'proposal'->>'kind'='reminder_create'
  ) then raise exception 'invalid_reminder';end if;
 end if;
 if (select count(*) from flo_next_stage.reminders where account_id=p_account and state in ('scheduled','sending'))>=20 or
 (select count(*) from flo_next_stage.reminders where account_id=p_account)>=100 then raise exception 'reminder_limit';end if;
 if exists(select 1 from flo_next_stage.reminders where account_id=p_account and device_hash=h and run_at=due and state in ('scheduled','sending')) then raise exception 'reminder_conflict';end if;
 insert into flo_next_stage.reminders(account_id,reminder_id,access_epoch,device_hash,device_revision,generation,message,run_at,timezone)
 values(p_account,rid,g.epoch,h,d.registration_revision,c.generation,msg,due,zone) returning * into r;
 return flo_next_stage.reminder_projection(r);
end $function$;

CREATE OR REPLACE FUNCTION flo_next_stage.reminder_device_current(p_account uuid, p_id uuid)
 RETURNS boolean
 LANGUAGE sql
 SET search_path TO 'pg_catalog', 'flo_next_stage'
AS $function$
 select exists(select 1 from flo_next_stage.reminders r
 join flo_next_stage.account_gate g on g.account_id=r.account_id
 join flo_next_stage.push_pilot_devices d on d.account_id=r.account_id and d.endpoint_hash=r.device_hash
 join flo_next_stage.reminder_control c on c.singleton
 where r.account_id=p_account and r.reminder_id=p_id
 and g.enabled and g.background_enabled and g.epoch=r.access_epoch
 and d.enabled and d.access_epoch=g.epoch and d.registration_revision=r.device_revision
 and c.enabled and (c.pilot_until>clock_timestamp() or flo_next_stage.routine_release_current(c)) and c.generation=r.generation
 and (r.standing_grant_id is null or (c.autonomy_enabled and ((c.pilot_until is not null and exists(
  select 1 from flo_next_stage.reminder_autonomy_grant a
  where a.account_id=r.account_id and a.grant_id=r.standing_grant_id and a.revoked_at is null
  and a.access_epoch=g.epoch and a.device_hash=r.device_hash and a.device_revision=r.device_revision
  and a.generation=c.generation and a.expires_at>clock_timestamp()
 )) or (flo_next_stage.routine_release_current(c) and exists(
  select 1 from flo_next_stage.reminder_routine_grant a
  where a.account_id=r.account_id and a.grant_id=r.standing_grant_id
   and a.device_hash=r.device_hash and a.device_revision=r.device_revision
   and flo_next_stage.routine_grant_current(a,g,d,c)
 ))))));
$function$;

CREATE OR REPLACE FUNCTION public.flo_next_rpc_reminder_user(p_account uuid, p_action text, p_body jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'flo_next_stage'
AS $function$
declare g flo_next_stage.account_gate%rowtype; r jsonb;
begin
 if p_account is null or jsonb_typeof(p_body) is distinct from 'object' or octet_length(p_body::text)>4000 then raise exception 'invalid_reminder';end if;
 if p_action in ('routine_status','routine_enable','routine_disable') then return flo_next_stage.reminder_routine_permission(p_account,p_action,p_body);
 elsif p_action in ('auto_status','auto_enable','auto_disable') then return flo_next_stage.reminder_autonomy_permission(p_account,p_action,p_body);
 elsif p_action in ('list','capabilities') and p_body='{}'::jsonb then
  select * into g from flo_next_stage.account_gate where account_id=p_account for share;
  if not found or not g.enabled then raise exception 'reminder_not_authorized';end if;
  r:=case when p_action='list' then flo_next_stage.reminder_list(p_account) else jsonb_build_object('schedulerReady',flo_next_stage.reminder_ready()) end;
  if p_action='capabilities' then
   r:=r||jsonb_build_object('routineReady',flo_next_stage.reminder_ready() and exists(select 1 from flo_next_stage.reminder_control c where c.singleton and flo_next_stage.routine_release_current(c)),'conversationReady',exists(
     select 1 from flo_next_stage.reminder_control c where c.singleton and c.enabled
     and c.pilot_kind='conversation' and c.pilot_started_at is not null
     and c.pilot_until>clock_timestamp()+interval '6 minutes'
     and flo_next_stage.reminder_ready()
     and not exists(select 1 from flo_next_stage.reminders x where x.account_id=p_account and x.generation=c.generation)
   ));
  end if;
  return r||jsonb_build_object('verifiedDevice',g.background_enabled and exists(select 1 from flo_next_stage.push_pilot_devices d where d.account_id=p_account and d.enabled and d.access_epoch=g.epoch and d.test_state='accepted'));
 elsif p_action='schedule' then return flo_next_stage.reminder_schedule(p_account,p_body);
 elsif p_action='cancel' and (select count(*) from jsonb_object_keys(p_body))=2 and p_body->'approved'='true'::jsonb and coalesce(p_body->>'reminderId','') ~ '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$' then
  return flo_next_stage.reminder_cancel(p_account,(p_body->>'reminderId')::uuid,true);
 end if;
 raise exception 'invalid_reminder';
end $function$;
-- Same typed controller and same atomic receipt contract. Existing test path remains separate.
create function flo_next_stage.finish_turn_with_routine_reminder(p_account uuid,p_turn text,p_lease uuid,p_result jsonb)
returns jsonb language plpgsql security invoker set search_path=pg_catalog,flo_next_stage as $$
declare receipt jsonb; scheduled jsonb; proposal jsonb; stored_result jsonb;
 g flo_next_stage.account_gate%rowtype;j flo_next_stage.turns%rowtype;
 c flo_next_stage.reminder_control%rowtype;a flo_next_stage.reminder_routine_grant%rowtype;
 d flo_next_stage.push_pilot_devices%rowtype;wall timestamp;due timestamptz;
 utc_text text;zone text;msg text;zone_label text;t timestamptz;matches integer;
begin
 -- Existing path commits ordinary results and still handles the bounded test.
 receipt:=flo_next_stage.finish_turn_with_reminder_autonomy(p_account,p_turn,p_lease,p_result);
 if receipt->'committed' is distinct from 'true'::jsonb then return receipt;end if;
 stored_result:=p_result-'executionCandidate';
 if p_result#>>'{proposal,kind}' is distinct from 'reminder_create'
  or p_result->>'status' is distinct from 'answered'
  or p_result->>'executionCandidate' is distinct from 'routine_reminder_v1'
  or p_result->'sources' is distinct from '[]'::jsonb or p_result->'drafts' is distinct from '[]'::jsonb
  or p_turn !~ '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$' then return receipt;end if;
 begin
  select * into g from flo_next_stage.account_gate where account_id=p_account for update;
  select * into j from flo_next_stage.turns where account_id=p_account and turn_id=p_turn for update;
  select * into c from flo_next_stage.reminder_control where singleton for share;
  if not found or not c.autonomy_enabled or not flo_next_stage.routine_release_current(c)
   or not flo_next_stage.reminder_ready() or not g.enabled or not g.background_enabled
   or j.epoch<>g.epoch or j.state<>'complete' or j.created_at<c.routine_started_at
   or j.result is distinct from stored_result then return receipt;end if;
  select * into a from flo_next_stage.reminder_routine_grant where account_id=p_account for update;
  if not found or a.granted_at>j.created_at then return receipt;end if;
  select * into d from flo_next_stage.push_pilot_devices where account_id=p_account and endpoint_hash=a.device_hash for share;
  if not found or not flo_next_stage.routine_grant_current(a,g,d,c) then return receipt;end if;
  t:=clock_timestamp();
  -- Keep the existing 20 pending/100 retained bound. Extra standing-grant rate limits apply across grant changes.
  if (select count(*) from flo_next_stage.reminders where account_id=p_account and standing_grant_id is not null and created_at>t-interval '1 hour')>=5
   or (select count(*) from flo_next_stage.reminders where account_id=p_account and standing_grant_id is not null and created_at>t-interval '1 day')>=20
   then return receipt;end if;
  proposal:=j.result->'proposal'; zone:=proposal->>'timezone';msg:=btrim(proposal->>'message');
  wall:=((proposal->>'localDate')||'T'||(proposal->>'localTime')||':00')::timestamp;
  if to_char(wall,'YYYY-MM-DD"T"HH24:MI')<>(proposal->>'localDate')||'T'||(proposal->>'localTime') then return receipt;end if;
  select count(*) into matches from generate_series(-840,840,15) n
   where ((wall at time zone 'UTC')+make_interval(mins=>n)) at time zone zone=wall;
  if matches<>1 then return receipt;end if;
  due:=wall at time zone zone;
  if due<t+interval '30 seconds' or due>t+interval '30 days' then return receipt;end if;
  utc_text:=to_char(due at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:00"Z"');
  scheduled:=flo_next_stage.reminder_schedule(p_account,jsonb_build_object(
   'reminderId',p_turn,'endpointHash',a.device_hash,'message',msg,'runAt',utc_text,'timezone',zone,'approved',true));
  if scheduled->>'reminderId' is distinct from p_turn or scheduled->>'message' is distinct from msg
   or scheduled->>'timezone' is distinct from zone or scheduled->>'state' is distinct from 'scheduled'
   or (scheduled->>'runAt')::timestamptz is distinct from due then raise exception 'invalid_reminder_receipt';end if;
  update flo_next_stage.reminders set standing_grant_id=a.grant_id
   where account_id=p_account and reminder_id=p_turn::uuid and generation=c.generation and state='scheduled';
  if not found then raise exception 'invalid_reminder_receipt';end if;
  zone_label:=case zone when 'America/Chicago' then 'Central time' when 'America/Denver' then 'Mountain time'
   when 'America/New_York' then 'Eastern time' when 'America/Los_Angeles' then 'Pacific time'
   when 'America/Phoenix' then 'Arizona time' when 'America/Anchorage' then 'Alaska time'
   when 'Pacific/Honolulu' then 'Hawaii time' else 'UTC' end;
  update flo_next_stage.turns set result=(stored_result-'proposal')||jsonb_build_object(
   'answer','You got it. I’ll remind you '||to_char(wall,'FMMon FMDD, FMHH12:MI AM')||' '||zone_label||' — '||msg||'.')
   where account_id=p_account and turn_id=p_turn and state='complete' and epoch=g.epoch;
  if not found then raise exception 'invalid_reminder_receipt';end if;
 exception when others then
  -- Roll back only the attempted autonomous action and leave the validated manual proposal.
  return receipt;
 end;
 return receipt;
end $$;
revoke all on function flo_next_stage.finish_turn_with_routine_reminder(uuid,text,uuid,jsonb) from public,anon,authenticated;
grant execute on function flo_next_stage.finish_turn_with_routine_reminder(uuid,text,uuid,jsonb) to service_role;
create or replace function public.flo_next_rpc_finish_turn(p_account uuid,p_turn text,p_lease uuid,p_result jsonb)
returns jsonb language sql security invoker set search_path=pg_catalog,flo_next_stage as $$
 select flo_next_stage.finish_turn_with_routine_reminder(p_account,p_turn,p_lease,p_result)
$$;
-- No persistent authority is activated or copied from the acceptance pilot.
