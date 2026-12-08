-- DORMANT CANDIDATE: a single explicitly opted-in autonomous reminder in a future bounded private validation window.
-- Does NOT activate delivery, create a grant, alter the current pilot generation, or schedule anything.
-- Never expose these private tables or the privileged control to browser roles.
alter table flo_next_stage.reminder_control add column autonomy_enabled boolean not null default false;
create table flo_next_stage.reminder_autonomy_grant(
 account_id uuid primary key references flo_next_stage.account_gate(account_id) on delete cascade,
 grant_id uuid not null unique,
 access_epoch bigint not null check(access_epoch>0),
 device_hash text not null check(device_hash ~ '^[a-f0-9]{64}$'),
 device_revision bigint not null check(device_revision>0),
 generation bigint not null check(generation>0),
 granted_at timestamptz not null,
 revoked_at timestamptz,
 expires_at timestamptz not null,
 foreign key(account_id,device_hash) references flo_next_stage.push_pilot_devices(account_id,endpoint_hash) on delete cascade,
 check(expires_at>granted_at and (revoked_at is null or revoked_at>=granted_at))
);
alter table flo_next_stage.reminder_autonomy_grant enable row level security;
revoke all on flo_next_stage.reminder_autonomy_grant from public,anon,authenticated,service_role;
grant select,insert,update,delete on flo_next_stage.reminder_autonomy_grant to service_role;
alter table flo_next_stage.reminders add column standing_grant_id uuid;
comment on column flo_next_stage.reminders.standing_grant_id is 'Null for individually approved reminders; opaque grant identifier for standing-authorized creation.';

create function flo_next_stage.reminder_autonomy_permission(p_account uuid,p_action text,p_body jsonb)
returns jsonb language plpgsql security invoker set search_path=pg_catalog,flo_next_stage as $$
declare g flo_next_stage.account_gate%rowtype;
 c flo_next_stage.reminder_control%rowtype;
 d flo_next_stage.push_pilot_devices%rowtype;
 a flo_next_stage.reminder_autonomy_grant%rowtype;
 available boolean:=false; opted_in boolean:=false; t timestamptz;
begin
 if p_account is null or jsonb_typeof(p_body) is distinct from 'object' then raise exception 'invalid_reminder';end if;
 -- Serializes permission changes and autonomous turn completion for this account.
 select * into g from flo_next_stage.account_gate where account_id=p_account for update;
 if not found or not g.enabled then raise exception 'reminder_not_authorized';end if;
 select * into c from flo_next_stage.reminder_control where singleton for share;
 t:=clock_timestamp();
 available:=coalesce(c.autonomy_enabled and c.enabled and c.pilot_kind='conversation'
  and c.pilot_until>t+interval '6 minutes' and flo_next_stage.reminder_ready()
  and g.background_enabled and g.scope#>'{sources,studio}'='true'::jsonb
  and g.scope#>'{backgroundSources,studio}'='true'::jsonb,false);
 select * into a from flo_next_stage.reminder_autonomy_grant where account_id=p_account;
 if p_action='auto_enable' then
  if not available or (select count(*) from jsonb_object_keys(p_body))<>2 or
   p_body->'approved' is distinct from 'true'::jsonb or
   coalesce(p_body->>'endpointHash','') !~ '^[a-f0-9]{64}$' then raise exception 'reminder_not_authorized';end if;
  select * into d from flo_next_stage.push_pilot_devices where account_id=p_account and endpoint_hash=p_body->>'endpointHash' for share;
  if not found or not d.enabled or d.access_epoch<>g.epoch or d.test_state<>'accepted' or d.last_test_at is null then raise exception 'reminder_device_unverified';end if;
  -- An exact repeated opt-in is idempotent; do not silently change the grant timestamp.
  if a.grant_id is null or a.revoked_at is not null or a.access_epoch<>g.epoch or a.device_hash<>d.endpoint_hash or
   a.device_revision<>d.registration_revision or a.generation<>c.generation or a.expires_at<>c.pilot_until then
   insert into flo_next_stage.reminder_autonomy_grant(account_id,grant_id,access_epoch,device_hash,device_revision,generation,granted_at,expires_at)
   values(p_account,gen_random_uuid(),g.epoch,d.endpoint_hash,d.registration_revision,c.generation,t,c.pilot_until)
   on conflict(account_id) do update set grant_id=excluded.grant_id,access_epoch=excluded.access_epoch,device_hash=excluded.device_hash,
    device_revision=excluded.device_revision,generation=excluded.generation,granted_at=excluded.granted_at,expires_at=excluded.expires_at,revoked_at=null;
  end if;
 elsif p_action='auto_disable' and p_body='{"approved":true}'::jsonb then
  update flo_next_stage.reminder_autonomy_grant set revoked_at=t where account_id=p_account and revoked_at is null;
  -- Already accepted or in-flight provider messages cannot be recalled.
  update flo_next_stage.reminders set state='canceled',finished_at=t where account_id=p_account and standing_grant_id is not null and state='scheduled';
 elsif p_action<>'auto_status' or p_body<>'{}'::jsonb then raise exception 'invalid_reminder';end if;
 select exists(select 1 from flo_next_stage.reminder_autonomy_grant a2
  join flo_next_stage.push_pilot_devices d2 on d2.account_id=a2.account_id and d2.endpoint_hash=a2.device_hash
  where a2.account_id=p_account and a2.revoked_at is null and a2.access_epoch=g.epoch
   and a2.generation=c.generation and a2.expires_at>clock_timestamp() and d2.enabled
   and d2.access_epoch=g.epoch and d2.registration_revision=a2.device_revision and d2.test_state='accepted') into opted_in;
 return jsonb_build_object('available',available,'enabled',available and opted_in,
  'expiresAt',case when available then c.pilot_until else null end);
end $$;
revoke all on function flo_next_stage.reminder_autonomy_permission(uuid,text,jsonb) from public,anon,authenticated;
grant execute on function flo_next_stage.reminder_autonomy_permission(uuid,text,jsonb) to service_role;

-- The existing controller's validated proposal stays the sole intent-selection path.
-- Commit the ordinary turn, then optionally create an exact standing-authorized record
-- and replace the approval sentence in the SAME database transaction.
-- If anything in that inner operation fails, roll it back and retain the ordinary manual proposal.
create function flo_next_stage.finish_turn_with_reminder_autonomy(p_account uuid,p_turn text,p_lease uuid,p_result jsonb)
returns jsonb language plpgsql security invoker set search_path=pg_catalog,flo_next_stage as $$
declare receipt jsonb; scheduled jsonb; proposal jsonb; stored_result jsonb;
 g flo_next_stage.account_gate%rowtype; j flo_next_stage.turns%rowtype;
 c flo_next_stage.reminder_control%rowtype; a flo_next_stage.reminder_autonomy_grant%rowtype;
 d flo_next_stage.push_pilot_devices%rowtype; wall timestamp; due timestamptz;
 utc_text text; zone text; msg text; zone_label text; t timestamptz; matches integer;
begin
 -- The server controller generates this internal marker after validating a single action plan.
 -- It is not a model field, not a browser input, and never stored in or returned with chat history.
 stored_result:=p_result-'executionCandidate';
 receipt:=flo_next_stage.finish_turn(p_account,p_turn,p_lease,stored_result);
 if receipt->'committed' is distinct from 'true'::jsonb then return receipt;end if;
 -- The first private test handles only a simple creation, not ambiguous/mixed writes.
 if p_result#>>'{proposal,kind}' is distinct from 'reminder_create'
  or p_result->>'status' is distinct from 'answered'
  or p_result->>'executionCandidate' is distinct from 'routine_reminder_v1'
  or p_result->'sources' is distinct from '[]'::jsonb or p_result->'drafts' is distinct from '[]'::jsonb
  or p_turn !~ '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$' then return receipt;end if;
 begin
  select * into g from flo_next_stage.account_gate where account_id=p_account for update;
  select * into j from flo_next_stage.turns where account_id=p_account and turn_id=p_turn for update;
  select * into c from flo_next_stage.reminder_control where singleton for share;
  if not found or not c.autonomy_enabled or not c.enabled or c.pilot_kind<>'conversation'
   or c.pilot_until is null or c.pilot_started_at is null or not flo_next_stage.reminder_ready()
   or not g.enabled or not g.background_enabled or j.epoch<>g.epoch or j.state<>'complete'
   or j.created_at<c.pilot_started_at or j.result is distinct from stored_result
   or g.scope#>'{sources,studio}' is distinct from 'true'::jsonb
   or g.scope#>'{backgroundSources,studio}' is distinct from 'true'::jsonb then return receipt;end if;
  select * into a from flo_next_stage.reminder_autonomy_grant where account_id=p_account for update;
  t:=clock_timestamp();
  if not found or a.revoked_at is not null or a.access_epoch<>g.epoch or a.generation<>c.generation
   or a.granted_at>j.created_at or a.expires_at<=t or a.expires_at<>c.pilot_until then return receipt;end if;
  select * into d from flo_next_stage.push_pilot_devices where account_id=p_account and endpoint_hash=a.device_hash for share;
  if not found or not d.enabled or d.access_epoch<>g.epoch or d.registration_revision<>a.device_revision
   or d.test_state<>'accepted' or d.last_test_at is null then return receipt;end if;
  proposal:=j.result->'proposal'; zone:=proposal->>'timezone'; msg:=btrim(proposal->>'message');
  wall:=((proposal->>'localDate')||'T'||(proposal->>'localTime')||':00')::timestamp;
  if to_char(wall,'YYYY-MM-DD"T"HH24:MI')<>(proposal->>'localDate')||'T'||(proposal->>'localTime') then return receipt;end if;
  -- Independently reject gaps and DST overlaps; supported US/UTC offsets are multiples of 15 minutes.
  select count(*) into matches from generate_series(-840,840,15) n
   where ((wall at time zone 'UTC')+make_interval(mins=>n)) at time zone zone = wall;
  if matches<>1 then return receipt;end if;
  due:=wall at time zone zone;
  if due<t+interval '30 seconds' or due>t+interval '30 minutes' or due>a.expires_at-interval '5 minutes' then return receipt;end if;
  utc_text:=to_char(due at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:00"Z"');
  -- The server constructs the approval flag only AFTER validating the separately
  -- stored, unrevoked, device-bound standing permission. It does not trust model approval.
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
    'answer','You got it. Set for '||to_char(wall,'FMMon FMDD, FMHH12:MI AM')||' '||zone_label||': '||msg)
   where account_id=p_account and turn_id=p_turn and state='complete' and epoch=g.epoch;
  if not found then raise exception 'invalid_reminder_receipt';end if;
 exception when others then
  -- A nested transaction rollback removes any partial reminder or receipt update.
  -- Never claim successful execution from an unverified model plan.
  return receipt;
 end;
 return receipt;
end $$;
revoke all on function flo_next_stage.finish_turn_with_reminder_autonomy(uuid,text,uuid,jsonb) from public,anon,authenticated;
grant execute on function flo_next_stage.finish_turn_with_reminder_autonomy(uuid,text,uuid,jsonb) to service_role;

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
 and c.enabled and (c.pilot_until is null or c.pilot_until>clock_timestamp()) and c.generation=r.generation
 and (r.standing_grant_id is null or (c.autonomy_enabled and exists(
  select 1 from flo_next_stage.reminder_autonomy_grant a
  where a.account_id=r.account_id and a.grant_id=r.standing_grant_id and a.revoked_at is null
  and a.access_epoch=g.epoch and a.device_hash=r.device_hash and a.device_revision=r.device_revision
  and a.generation=c.generation and a.expires_at>clock_timestamp()
 ))));
$function$;
CREATE OR REPLACE FUNCTION public.flo_next_rpc_reminder_user(p_account uuid, p_action text, p_body jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'flo_next_stage'
AS $function$
declare g flo_next_stage.account_gate%rowtype; r jsonb;
begin
 if p_account is null or jsonb_typeof(p_body) is distinct from 'object' or octet_length(p_body::text)>4000 then raise exception 'invalid_reminder';end if;
 if p_action in ('auto_status','auto_enable','auto_disable') then return flo_next_stage.reminder_autonomy_permission(p_account,p_action,p_body);
 elsif p_action in ('list','capabilities') and p_body='{}'::jsonb then
  select * into g from flo_next_stage.account_gate where account_id=p_account for share;
  if not found or not g.enabled then raise exception 'reminder_not_authorized';end if;
  r:=case when p_action='list' then flo_next_stage.reminder_list(p_account) else jsonb_build_object('schedulerReady',flo_next_stage.reminder_ready()) end;
  if p_action='capabilities' then
   r:=r||jsonb_build_object('conversationReady',exists(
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
CREATE OR REPLACE FUNCTION public.flo_next_rpc_finish_turn(p_account uuid,p_turn text,p_lease uuid,p_result jsonb)
returns jsonb language sql security invoker set search_path=pg_catalog,flo_next_stage as $$
 select flo_next_stage.finish_turn_with_reminder_autonomy(p_account,p_turn,p_lease,p_result)
$$;
-- No grant is created. No control is enabled. Existing client roles remain denied.
