CREATE OR REPLACE FUNCTION public.flo_next_school(p_account uuid, p_op text, p_args jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare g flo_next_stage.account_gate%rowtype; j flo_next_stage.turns%rowtype; prior flo_next_stage.turns%rowtype;
 event jsonb; events jsonb; item_index int; receipt_key text;
 sid uuid; permission_at timestamptz; receipt flo_next_stage.school_event_receipt%rowtype;
begin
 select * into strict g from flo_next_stage.account_gate where account_id=p_account for update;
 if not g.enabled then raise exception 'denied'; end if;
 select secret_id into sid from flo_next_stage.icloud_binding where account_id=p_account;
 select enabled_at into permission_at from flo_next_stage.school_permission where account_id=p_account and binding_id=sid and inbox_review;
 if p_op='status' then return jsonb_build_object('enabled',permission_at is not null); end if;
 if p_op in ('enable_inbox','disable') then
  if p_op='enable_inbox' then
   if sid is null then raise exception 'unlinked'; end if;
   insert into flo_next_stage.school_permission(account_id,binding_id,inbox_review) values(p_account,sid,true) on conflict (account_id) do update set inbox_review=true,enabled_at=clock_timestamp() where not school_permission.inbox_review;
  else delete from flo_next_stage.school_permission where account_id=p_account;
  end if;
  update flo_next_stage.account_gate set scope=jsonb_set(jsonb_set(jsonb_set(jsonb_set(scope,'{sources,email}',to_jsonb(p_op='enable_inbox')),'{sources,organizer}',to_jsonb(p_op='enable_inbox')),'{backgroundSources,email}',to_jsonb(p_op='enable_inbox')),'{backgroundSources,organizer}',to_jsonb(p_op='enable_inbox'))
  where account_id=p_account;
  return jsonb_build_object('enabled',p_op='enable_inbox');
 end if;
 if permission_at is null or g.scope#>'{sources,email}' is distinct from 'true'::jsonb then raise exception 'denied'; end if;
 if p_op='binding' then return public.flo_next_icloud(p_account,'read'); end if;
 if p_op not in ('items','claim','check','finish') then raise exception 'invalid_operation'; end if;
 select * into strict j from flo_next_stage.turns where account_id=p_account and turn_id=p_args->>'turn' for update;
 select * into strict prior from flo_next_stage.turns where account_id=p_account and turn_id=p_args->>'proposal' for update;
 if j.epoch<>g.epoch or prior.epoch<>g.epoch or j.state<>'running' or j.lease_id is distinct from (p_args->>'lease')::uuid
 or least(j.lease_until,j.deadline_at,prior.expires_at)<=clock_timestamp() or prior.created_at<permission_at
 or prior.turn_id=j.turn_id or prior.state<>'complete' or prior.result#>>'{proposal,kind}' is distinct from 'school_event'
 or g.scope#>'{sources,organizer}' is distinct from 'true'::jsonb or j.payload#>'{ceiling,emailApproved}' is distinct from 'true'::jsonb
 or j.payload#>>'{history,-1,role}' is distinct from 'assistant'
 or right(j.payload#>>'{history,-1,content}',length('[Home event proposal '||prior.turn_id||']')) is distinct from '[Home event proposal '||prior.turn_id||']'
 then raise exception 'approval_unavailable'; end if;
 events=coalesce(prior.result#>'{proposal,events}',jsonb_build_array(prior.result->'proposal'));
 if jsonb_typeof(events)<>'array' or jsonb_array_length(events) not between 1 and 8 then raise exception 'invalid_events'; end if;
 if p_op='items' then
  return jsonb_build_object('titles',(select jsonb_agg(value->'title' order by n) from jsonb_array_elements(events) with ordinality e(value,n)));
 end if;
 item_index=coalesce((p_args->>'index')::int,0);
 if item_index<0 or item_index>=jsonb_array_length(events) then raise exception 'invalid_item'; end if;
 event=events->item_index;
 receipt_key=prior.turn_id||case when jsonb_array_length(events)=1 then '' else '/'||item_index::text end;
 select * into receipt from flo_next_stage.school_event_receipt where account_id=p_account and proposal=receipt_key;
 if p_op='claim' then
  if receipt.state='created' then return jsonb_build_object('state','created','title',event->>'title');end if;
  if receipt.state is not null then raise exception 'creation_unconfirmed';end if;
  insert into flo_next_stage.school_event_receipt values(p_account,receipt_key,j.turn_id,'claimed');
  return jsonb_build_object('event',event);
 end if;
 if receipt.approval_turn is distinct from j.turn_id or receipt.state is distinct from 'claimed' then raise exception 'approval_unavailable'; end if;
 if p_op='finish' then update flo_next_stage.school_event_receipt set state='created' where account_id=p_account and proposal=receipt_key; end if;
 return '{"ready":true}'::jsonb;
end $function$;
CREATE OR REPLACE FUNCTION flo_next_stage.finish_turn(p_account uuid, p_turn text, p_lease uuid, p_result jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'flo_next_stage'
AS $function$
DECLARE g flo_next_stage.account_gate%ROWTYPE; j flo_next_stage.turns%ROWTYPE; t timestamptz:=clock_timestamp();
BEGIN
 IF p_result IS NULL OR jsonb_typeof(p_result)<>'object' OR octet_length(p_result::text)>16000 OR NOT (p_result ?& ARRAY['status','answer','sources','drafts'])
 OR EXISTS(SELECT 1 FROM jsonb_object_keys(p_result) k WHERE k NOT IN ('status','answer','sources','drafts','code','proposal','reaction'))
 OR coalesce(p_result->>'status','') NOT IN ('answered','partial','unavailable','clarify','handoff') OR jsonb_typeof(p_result->'answer') IS DISTINCT FROM 'string'
 OR length(btrim(p_result->>'answer')) NOT BETWEEN 1 AND 4000 OR jsonb_typeof(p_result->'sources') IS DISTINCT FROM 'array' OR jsonb_typeof(p_result->'drafts') IS DISTINCT FROM 'array'
 THEN RAISE EXCEPTION 'invalid_result'; END IF;
 IF jsonb_array_length(p_result->'sources')>4 OR jsonb_array_length(p_result->'drafts')>2 THEN RAISE EXCEPTION 'invalid_result'; END IF;
 IF p_result ? 'reaction' AND p_result IS DISTINCT FROM jsonb_build_object(
   'status','answered','answer','Flo reacted 👍 to your message.','sources','[]'::jsonb,'drafts','[]'::jsonb,
   'reaction',jsonb_build_object('author','flo','target','user','turnId',p_turn,'emoji','👍'))
 THEN RAISE EXCEPTION 'invalid_reaction'; END IF;
 IF p_result ? 'proposal' THEN
  IF jsonb_typeof(p_result->'proposal') IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'invalid_result'; END IF;
  IF octet_length((p_result->'proposal')::text)>(case when p_result#>>'{proposal,kind}'='school_event' and jsonb_typeof(p_result#>'{proposal,events}')='array' then 8000 else 2500 end) OR coalesce(p_result->'proposal'->>'kind','') NOT IN ('assignment_create','assignment_update','memory_save','reminder_create','reminder_cancel','school_event') OR p_result->>'status' NOT IN ('answered','partial') THEN RAISE EXCEPTION 'invalid_result'; END IF;
 END IF;
 IF p_result#>>'{proposal,kind}' IN ('reminder_create','reminder_cancel') THEN
  IF jsonb_typeof(p_result->'proposal'->'message') IS DISTINCT FROM 'string'
   OR char_length(btrim(coalesce(p_result#>>'{proposal,message}',''))) NOT BETWEEN 1 AND 400
   OR octet_length(coalesce(p_result#>>'{proposal,message}',''))>1600
   OR coalesce(p_result#>>'{proposal,message}','') ~ '[[:cntrl:]]'
   OR jsonb_typeof(p_result->'proposal'->'timezone') IS DISTINCT FROM 'string'
   OR coalesce(p_result#>>'{proposal,timezone}','') NOT IN ('America/Chicago','America/Denver','America/New_York','America/Los_Angeles','America/Phoenix','America/Anchorage','Pacific/Honolulu','UTC')
   OR (SELECT count(*) FROM jsonb_object_keys(p_result->'proposal'))<>5 THEN RAISE EXCEPTION 'invalid_result';END IF;
  IF p_result#>>'{proposal,kind}'='reminder_create' AND
   (NOT (p_result->'proposal' ?& ARRAY['kind','message','localDate','localTime','timezone'])
   OR jsonb_typeof(p_result->'proposal'->'localDate') IS DISTINCT FROM 'string'
   OR jsonb_typeof(p_result->'proposal'->'localTime') IS DISTINCT FROM 'string'
   OR coalesce(p_result#>>'{proposal,localDate}','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
   OR coalesce(p_result#>>'{proposal,localTime}','') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$')
   THEN RAISE EXCEPTION 'invalid_result';END IF;
  IF p_result#>>'{proposal,kind}'='reminder_cancel' AND
   (NOT (p_result->'proposal' ?& ARRAY['kind','message','reminderId','runAt','timezone'])
   OR jsonb_typeof(p_result->'proposal'->'reminderId') IS DISTINCT FROM 'string'
   OR jsonb_typeof(p_result->'proposal'->'runAt') IS DISTINCT FROM 'string'
   OR coalesce(p_result#>>'{proposal,reminderId}','') !~ '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$'
   OR coalesce(p_result#>>'{proposal,runAt}','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T')
   THEN RAISE EXCEPTION 'invalid_result';END IF;
 END IF;
 SELECT * INTO g FROM flo_next_stage.account_gate WHERE account_id=p_account FOR UPDATE;
 IF NOT FOUND OR NOT g.enabled OR NOT g.background_enabled THEN RETURN NULL; END IF;
 SELECT * INTO j FROM flo_next_stage.turns WHERE account_id=p_account AND turn_id=p_turn FOR UPDATE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 t:=clock_timestamp();
 IF j.epoch<>g.epoch OR j.state<>'running' OR j.lease_id IS DISTINCT FROM p_lease OR j.lease_until<=t OR j.deadline_at<=t THEN RETURN NULL; END IF;
 IF p_result#>>'{proposal,kind}' IN ('reminder_create','reminder_cancel') AND
  (g.scope#>'{sources,studio}' IS DISTINCT FROM 'true'::jsonb OR g.scope#>'{backgroundSources,studio}' IS DISTINCT FROM 'true'::jsonb
   OR j.payload#>'{ceiling,sources,studio}' IS DISTINCT FROM 'true'::jsonb OR j.payload#>'{ceiling,backgroundSources,studio}' IS DISTINCT FROM 'true'::jsonb) THEN RETURN NULL;END IF;
 IF p_result#>>'{proposal,kind}'='reminder_create' AND NOT flo_next_stage.reminder_ready() THEN RETURN NULL;END IF;
 IF p_result->'proposal'->>'kind'='memory_save' THEN
  IF g.scope#>'{sources,memory}' IS DISTINCT FROM 'true'::jsonb OR g.scope#>'{backgroundSources,memory}' IS DISTINCT FROM 'true'::jsonb OR j.payload#>'{ceiling,sources,memory}' IS DISTINCT FROM 'true'::jsonb OR j.payload#>'{ceiling,backgroundSources,memory}' IS DISTINCT FROM 'true'::jsonb THEN RETURN NULL; END IF;
 END IF;
 IF p_result#>>'{proposal,kind}'='school_event' OR p_result->'sources' @> '[{"tool":"email_review"}]'::jsonb THEN
  IF NOT EXISTS (SELECT 1 FROM flo_next_stage.school_permission WHERE account_id=p_account AND inbox_review AND enabled_at<=j.created_at) OR g.scope#>'{backgroundSources,email}' IS DISTINCT FROM 'true'::jsonb OR j.payload#>'{ceiling,emailApproved}' IS DISTINCT FROM 'true'::jsonb THEN RETURN NULL; END IF;
 END IF;
 UPDATE flo_next_stage.turns SET state='complete',payload=NULL,result=p_result,finished_at=t,lease_id=NULL,lease_until=NULL,
 notification_state=CASE WHEN g.notify_enabled AND NOT (p_result ? 'reaction') THEN 'pending' ELSE 'suppressed' END,notify_after=CASE WHEN g.notify_enabled AND NOT (p_result ? 'reaction') THEN t+interval '10 seconds' ELSE NULL END
 WHERE account_id=p_account AND turn_id=p_turn;
 RETURN jsonb_build_object('accountId',p_account,'turnId',p_turn,'committed',true);
END $function$;
