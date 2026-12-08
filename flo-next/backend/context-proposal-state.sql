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
 LEFT JOIN flo_next_stage.memory_notes n ON n.account_id=p_account AND g.scope#>'{sources,memory}'='true'::jsonb AND g.scope#>'{backgroundSources,memory}'='true'::jsonb AND v.result#>>'{proposal,kind}'='memory_save' AND n.note_id::text=v.turn_id;
 IF refs IS NOT NULL AND jsonb_array_length(h)<>cardinality(refs) THEN RETURN NULL; END IF;
 RETURN h;
END $function$;
