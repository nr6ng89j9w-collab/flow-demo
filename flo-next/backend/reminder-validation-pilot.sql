-- Test-only control; no automatic activation, no secret changes.
alter table flo_next_stage.reminder_control add column pilot_until timestamptz;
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
  if due>ts+interval '15 minutes' or due>c.pilot_until-interval '5 minutes' then raise exception 'invalid_reminder_time';end if;
  if (select count(*) from flo_next_stage.reminders where account_id=p_account and state in ('scheduled','sending'))>=1 then raise exception 'reminder_limit';end if;
 end if;
 if (select count(*) from flo_next_stage.reminders where account_id=p_account and state in ('scheduled','sending'))>=20 or
 (select count(*) from flo_next_stage.reminders where account_id=p_account)>=100 then raise exception 'reminder_limit';end if;
 if exists(select 1 from flo_next_stage.reminders where account_id=p_account and device_hash=h and run_at=due and state in ('scheduled','sending')) then raise exception 'reminder_conflict';end if;
 insert into flo_next_stage.reminders(account_id,reminder_id,access_epoch,device_hash,device_revision,generation,message,run_at,timezone)
 values(p_account,rid,g.epoch,h,d.registration_revision,c.generation,msg,due,zone) returning * into r;
 return flo_next_stage.reminder_projection(r);
end $function$;

CREATE OR REPLACE FUNCTION flo_next_stage.reminder_ready()
 RETURNS boolean
 LANGUAGE sql
 SET search_path TO 'pg_catalog', 'flo_next_stage'
AS $function$
 select coalesce((select enabled and (pilot_until is null or pilot_until>clock_timestamp()) and heartbeat_at between clock_timestamp()-interval '3 minutes' and clock_timestamp()+interval '5 seconds' from flo_next_stage.reminder_control where singleton),false);
$function$;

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
 and c.enabled and (c.pilot_until is null or c.pilot_until>clock_timestamp()) and c.generation=r.generation);
$function$;
