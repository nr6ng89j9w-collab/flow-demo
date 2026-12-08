-- Candidate result/history contract. Apply with the reviewed reminder transport only; no scheduling activation.
CREATE OR REPLACE FUNCTION flo_next_stage.finish_turn(p_account uuid, p_turn text, p_lease uuid, p_result jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'flo_next_stage'
AS $function$
DECLARE g flo_next_stage.account_gate%ROWTYPE; j flo_next_stage.turns%ROWTYPE; t timestamptz:=clock_timestamp();
BEGIN
 IF p_result IS NULL OR jsonb_typeof(p_result)<>'object' OR octet_length(p_result::text)>16000 OR NOT (p_result ?& ARRAY['status','answer','sources','drafts'])
 OR EXISTS(SELECT 1 FROM jsonb_object_keys(p_result) k WHERE k NOT IN ('status','answer','sources','drafts','code','proposal'))
 OR coalesce(p_result->>'status','') NOT IN ('answered','partial','unavailable','clarify','handoff') OR jsonb_typeof(p_result->'answer') IS DISTINCT FROM 'string'
 OR length(btrim(p_result->>'answer')) NOT BETWEEN 1 AND 4000 OR jsonb_typeof(p_result->'sources') IS DISTINCT FROM 'array' OR jsonb_typeof(p_result->'drafts') IS DISTINCT FROM 'array'
 THEN RAISE EXCEPTION 'invalid_result'; END IF;
 IF jsonb_array_length(p_result->'sources')>4 OR jsonb_array_length(p_result->'drafts')>2 THEN RAISE EXCEPTION 'invalid_result'; END IF;
 IF p_result ? 'proposal' THEN
  IF jsonb_typeof(p_result->'proposal') IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'invalid_result'; END IF;
  IF octet_length((p_result->'proposal')::text)>2500 OR coalesce(p_result->'proposal'->>'kind','') NOT IN ('assignment_create','assignment_update','memory_save','reminder_create','reminder_cancel') OR p_result->>'status' NOT IN ('answered','partial') THEN RAISE EXCEPTION 'invalid_result'; END IF;
 END IF;
 IF p_result#>>'{proposal,kind}' IN ('reminder_create','reminder_cancel') THEN
  IF jsonb_typeof(p_result->'proposal'->'message') IS DISTINCT FROM 'string'
   OR char_length(btrim(coalesce(p_result#>>'{proposal,message}',''))) NOT BETWEEN 1 AND 400
   OR coalesce(p_result#>>'{proposal,message}','') ~ '[[:cntrl:]]'
   OR coalesce(p_result#>>'{proposal,timezone}','') NOT IN ('America/Chicago','America/Denver','America/New_York','America/Los_Angeles','America/Phoenix','America/Anchorage','Pacific/Honolulu','UTC')
   OR (SELECT count(*) FROM jsonb_object_keys(p_result->'proposal'))<>5 THEN RAISE EXCEPTION 'invalid_result';END IF;
  IF p_result#>>'{proposal,kind}'='reminder_create' AND
   (coalesce(p_result#>>'{proposal,localDate}','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2} WHERE account_id=p_account FOR UPDATE;
 IF NOT FOUND OR NOT g.enabled OR NOT g.background_enabled THEN RETURN NULL; END IF;
 SELECT * INTO j FROM flo_next_stage.turns WHERE account_id=p_account AND turn_id=p_turn FOR UPDATE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 t:=clock_timestamp();
 IF j.epoch<>g.epoch OR j.state<>'running' OR j.lease_id IS DISTINCT FROM p_lease OR j.lease_until<=t OR j.deadline_at<=t THEN RETURN NULL; END IF;
 IF p_result->'proposal'->>'kind'='memory_save' THEN
  IF g.scope#>'{sources,memory}' IS DISTINCT FROM 'true'::jsonb OR g.scope#>'{backgroundSources,memory}' IS DISTINCT FROM 'true'::jsonb OR j.payload#>'{ceiling,sources,memory}' IS DISTINCT FROM 'true'::jsonb OR j.payload#>'{ceiling,backgroundSources,memory}' IS DISTINCT FROM 'true'::jsonb THEN RETURN NULL; END IF;
 END IF;
 UPDATE flo_next_stage.turns SET state='complete',payload=NULL,result=p_result,finished_at=t,lease_id=NULL,lease_until=NULL,
 notification_state=CASE WHEN g.notify_enabled THEN 'pending' ELSE 'suppressed' END,notify_after=CASE WHEN g.notify_enabled THEN t+interval '10 seconds' ELSE NULL END
 WHERE account_id=p_account AND turn_id=p_turn;
 RETURN jsonb_build_object('accountId',p_account,'turnId',p_turn,'committed',true);
END $function$
 OR coalesce(p_result#>>'{proposal,localTime}','') !~ '^([01][0-9]|2[0-3]):[0-5][0-9] WHERE account_id=p_account FOR UPDATE;
 IF NOT FOUND OR NOT g.enabled OR NOT g.background_enabled THEN RETURN NULL; END IF;
 SELECT * INTO j FROM flo_next_stage.turns WHERE account_id=p_account AND turn_id=p_turn FOR UPDATE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 t:=clock_timestamp();
 IF j.epoch<>g.epoch OR j.state<>'running' OR j.lease_id IS DISTINCT FROM p_lease OR j.lease_until<=t OR j.deadline_at<=t THEN RETURN NULL; END IF;
 IF p_result->'proposal'->>'kind'='memory_save' THEN
  IF g.scope#>'{sources,memory}' IS DISTINCT FROM 'true'::jsonb OR g.scope#>'{backgroundSources,memory}' IS DISTINCT FROM 'true'::jsonb OR j.payload#>'{ceiling,sources,memory}' IS DISTINCT FROM 'true'::jsonb OR j.payload#>'{ceiling,backgroundSources,memory}' IS DISTINCT FROM 'true'::jsonb THEN RETURN NULL; END IF;
 END IF;
 UPDATE flo_next_stage.turns SET state='complete',payload=NULL,result=p_result,finished_at=t,lease_id=NULL,lease_until=NULL,
 notification_state=CASE WHEN g.notify_enabled THEN 'pending' ELSE 'suppressed' END,notify_after=CASE WHEN g.notify_enabled THEN t+interval '10 seconds' ELSE NULL END
 WHERE account_id=p_account AND turn_id=p_turn;
 RETURN jsonb_build_object('accountId',p_account,'turnId',p_turn,'committed',true);
END $function$
)
   THEN RAISE EXCEPTION 'invalid_result';END IF;
  IF p_result#>>'{proposal,kind}'='reminder_cancel' AND
   (coalesce(p_result#>>'{proposal,reminderId}','') !~ '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12} WHERE account_id=p_account FOR UPDATE;
 IF NOT FOUND OR NOT g.enabled OR NOT g.background_enabled THEN RETURN NULL; END IF;
 SELECT * INTO j FROM flo_next_stage.turns WHERE account_id=p_account AND turn_id=p_turn FOR UPDATE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 t:=clock_timestamp();
 IF j.epoch<>g.epoch OR j.state<>'running' OR j.lease_id IS DISTINCT FROM p_lease OR j.lease_until<=t OR j.deadline_at<=t THEN RETURN NULL; END IF;
 IF p_result->'proposal'->>'kind'='memory_save' THEN
  IF g.scope#>'{sources,memory}' IS DISTINCT FROM 'true'::jsonb OR g.scope#>'{backgroundSources,memory}' IS DISTINCT FROM 'true'::jsonb OR j.payload#>'{ceiling,sources,memory}' IS DISTINCT FROM 'true'::jsonb OR j.payload#>'{ceiling,backgroundSources,memory}' IS DISTINCT FROM 'true'::jsonb THEN RETURN NULL; END IF;
 END IF;
 UPDATE flo_next_stage.turns SET state='complete',payload=NULL,result=p_result,finished_at=t,lease_id=NULL,lease_until=NULL,
 notification_state=CASE WHEN g.notify_enabled THEN 'pending' ELSE 'suppressed' END,notify_after=CASE WHEN g.notify_enabled THEN t+interval '10 seconds' ELSE NULL END
 WHERE account_id=p_account AND turn_id=p_turn;
 RETURN jsonb_build_object('accountId',p_account,'turnId',p_turn,'committed',true);
END $function$
 OR coalesce(p_result#>>'{proposal,runAt}','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T')
   THEN RAISE EXCEPTION 'invalid_result';END IF;
 END IF;
 SELECT * INTO g FROM flo_next_stage.account_gate WHERE account_id=p_account FOR UPDATE;
 IF NOT FOUND OR NOT g.enabled OR NOT g.background_enabled THEN RETURN NULL; END IF;
 SELECT * INTO j FROM flo_next_stage.turns WHERE account_id=p_account AND turn_id=p_turn FOR UPDATE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 t:=clock_timestamp();
 IF j.epoch<>g.epoch OR j.state<>'running' OR j.lease_id IS DISTINCT FROM p_lease OR j.lease_until<=t OR j.deadline_at<=t THEN RETURN NULL; END IF;
 IF p_result->'proposal'->>'kind'='memory_save' THEN
  IF g.scope#>'{sources,memory}' IS DISTINCT FROM 'true'::jsonb OR g.scope#>'{backgroundSources,memory}' IS DISTINCT FROM 'true'::jsonb OR j.payload#>'{ceiling,sources,memory}' IS DISTINCT FROM 'true'::jsonb OR j.payload#>'{ceiling,backgroundSources,memory}' IS DISTINCT FROM 'true'::jsonb THEN RETURN NULL; END IF;
 END IF;
 UPDATE flo_next_stage.turns SET state='complete',payload=NULL,result=p_result,finished_at=t,lease_id=NULL,lease_until=NULL,
 notification_state=CASE WHEN g.notify_enabled THEN 'pending' ELSE 'suppressed' END,notify_after=CASE WHEN g.notify_enabled THEN t+interval '10 seconds' ELSE NULL END
 WHERE account_id=p_account AND turn_id=p_turn;
 RETURN jsonb_build_object('accountId',p_account,'turnId',p_turn,'committed',true);
END $function$;

-- Additive history metadata, scoped to the existing authenticated account and epoch.
-- A matching stored record is evidence of current state, not a claim of an exact write receipt.
CREATE OR REPLACE FUNCTION flo_next_stage.read_context(p_account uuid, p_request jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'flo_next_stage'
AS $function$
DECLARE g flo_next_stage.account_gate%ROWTYPE; refs text[]; h jsonb;
BEGIN
 IF p_request IS NULL OR jsonb_typeof(p_request)<>'object' OR NOT (p_request ? 'refs') THEN RAISE EXCEPTION 'invalid_history'; END IF;
 IF (SELECT count(*) FROM jsonb_object_keys(p_request))<>1 THEN RAISE EXCEPTION 'invalid_history'; END IF;
 IF p_request->'refs'='null'::jsonb THEN
   refs:=NULL;
 ELSIF jsonb_typeof(p_request->'refs')='array' THEN
   IF jsonb_array_length(p_request->'refs')>4 OR EXISTS(SELECT 1 FROM jsonb_array_elements(p_request->'refs') x WHERE jsonb_typeof(x)<>'string' OR (x#>>'{}') !~ '^[A-Za-z0-9_-]{1,100}$') THEN RAISE EXCEPTION 'invalid_history'; END IF;
   SELECT coalesce(array_agg(x#>>'{}'),ARRAY[]::text[]) INTO refs FROM jsonb_array_elements(p_request->'refs') x;
   IF cardinality(refs)<>(SELECT count(DISTINCT x) FROM unnest(refs) x) THEN RAISE EXCEPTION 'invalid_history'; END IF;
 ELSE RAISE EXCEPTION 'invalid_history';
 END IF;
 SELECT * INTO g FROM flo_next_stage.account_gate WHERE account_id=p_account FOR SHARE;
 IF NOT FOUND OR NOT g.enabled THEN RETURN NULL; END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('turnId',v.turn_id,'question',v.context_question,'result',v.result,'createdAt',v.created_at,'proposalState',
   CASE
   WHEN v.result#>>'{proposal,kind}' IN ('assignment_create','assignment_update') AND g.scope#>'{sources,studio}'='true'::jsonb THEN
     CASE WHEN a.task_id IS NULL THEN jsonb_build_object('state',CASE WHEN v.result#>>'{proposal,kind}'='assignment_update' THEN 'record_missing' ELSE 'not_verified' END)
     WHEN v.result#>>'{proposal,kind}'='assignment_create' OR a.revision>(CASE WHEN coalesce(v.result#>>'{proposal,revision}','') ~ '^[1-9][0-9]{0,8}$' THEN (v.result#>>'{proposal,revision}')::integer ELSE NULL END) THEN
       jsonb_build_object('state','record_current','kind','assignment','title',a.title,'owner',a.owner_name,'dueDate',a.due_date,'status',a.status,'revision',a.revision)
     ELSE jsonb_build_object('state','not_verified') END
   WHEN v.result#>>'{proposal,kind}'='memory_save' AND g.scope#>'{sources,memory}'='true'::jsonb AND g.scope#>'{backgroundSources,memory}'='true'::jsonb THEN
     CASE WHEN n.note_id IS NOT NULL THEN jsonb_build_object('state','record_current','kind','memory') ELSE jsonb_build_object('state','not_verified') END
   WHEN v.result#>>'{proposal,kind}' IN ('reminder_create','reminder_cancel') AND g.scope#>'{sources,studio}'='true'::jsonb THEN
     CASE WHEN rm.reminder_id IS NULL THEN jsonb_build_object('state',CASE WHEN v.result#>>'{proposal,kind}'='reminder_cancel' THEN 'record_missing' ELSE 'not_verified' END)
     WHEN v.result#>>'{proposal,kind}'='reminder_create' OR rm.state<>'scheduled' THEN jsonb_build_object('state','record_current','kind','reminder','message',rm.message,'runAt',rm.run_at,'timezone',rm.timezone,'status',rm.state)
     ELSE jsonb_build_object('state','not_verified') END
   ELSE null END) ORDER BY v.created_at,v.turn_id),'[]'::jsonb) INTO h
 FROM (
   SELECT j.turn_id,j.context_question,j.result,j.created_at
   FROM flo_next_stage.turns j
   WHERE j.account_id=p_account AND j.epoch=g.epoch AND j.state='complete'
     AND j.seen_at IS NOT NULL AND j.expires_at>clock_timestamp() AND j.context_question IS NOT NULL
     AND (refs IS NULL OR j.turn_id=ANY(refs))
   ORDER BY j.created_at DESC,j.turn_id DESC LIMIT 4
 ) v
 LEFT JOIN flo_next_stage.assignments a ON a.account_id=p_account AND a.access_epoch=g.epoch AND g.scope#>'{sources,studio}'='true'::jsonb AND a.task_id::text=CASE v.result#>>'{proposal,kind}' WHEN 'assignment_create' THEN v.turn_id WHEN 'assignment_update' THEN v.result#>>'{proposal,taskId}' ELSE NULL END
 LEFT JOIN flo_next_stage.memory_notes n ON n.account_id=p_account AND g.scope#>'{sources,memory}'='true'::jsonb AND g.scope#>'{backgroundSources,memory}'='true'::jsonb AND v.result#>>'{proposal,kind}'='memory_save' AND n.note_id::text=v.turn_id
 LEFT JOIN flo_next_stage.reminders rm ON rm.account_id=p_account AND rm.access_epoch=g.epoch AND g.scope#>'{sources,studio}'='true'::jsonb AND rm.reminder_id::text=CASE v.result#>>'{proposal,kind}' WHEN 'reminder_create' THEN v.turn_id WHEN 'reminder_cancel' THEN v.result#>>'{proposal,reminderId}' ELSE NULL END;
 IF refs IS NOT NULL AND jsonb_array_length(h)<>cardinality(refs) THEN RETURN NULL; END IF;
 RETURN h;
END $function$;
