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
  IF octet_length((p_result->'proposal')::text)>2500 OR coalesce(p_result->'proposal'->>'kind','') NOT IN ('assignment_create','assignment_update','memory_save') OR p_result->>'status' NOT IN ('answered','partial') THEN RAISE EXCEPTION 'invalid_result'; END IF;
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
