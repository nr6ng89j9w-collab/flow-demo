-- Rollback-only coverage with synthetic accounts; never references an existing user's records.
BEGIN;
DO $test$
DECLARE
 a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); eligible bigint;
 scopes jsonb:='{"sources":{"studio":true,"email":false,"organizer":false,"memory":false},"backgroundSources":{"studio":true,"email":false,"organizer":false,"memory":false}}';
 file_id uuid:=gen_random_uuid(); row_json jsonb; page jsonb;
BEGIN
 PERFORM flo_next_stage.set_gate(a,true,true,true,scopes);
 PERFORM flo_next_stage.set_gate(b,true,true,true,scopes);
 SELECT epoch INTO eligible FROM flo_next_stage.account_gate WHERE account_id=a;
 INSERT INTO flo_next_stage.turns(account_id,turn_id,epoch,fingerprint,state,created_at,finished_at,seen_at,context_question,result)
 SELECT a,lpad(n::text,2,'0'),eligible,repeat('1',64),'complete',now(),now(),now(),'question '||n,
 '{"answer":"answer","drafts":[{"title":"Draft","body":"Do this","note":""}],"proposal":{"kind":"school_event"}}'::jsonb
 FROM generate_series(1,18) n;
 UPDATE flo_next_stage.turns SET expires_at=now()-interval '1 second' WHERE account_id=a AND turn_id='01';
 UPDATE flo_next_stage.turns SET seen_at=null WHERE account_id=a AND turn_id='02';
 UPDATE flo_next_stage.turns SET epoch=eligible+1 WHERE account_id=a AND turn_id='03';
 UPDATE flo_next_stage.turns SET user_reactions='{"user":"❤️"}',result=result||'{"reaction":{"author":"flo","target":"user","turnId":"16","emoji":"👍"}}'
 WHERE account_id=a AND turn_id='16';
 INSERT INTO flo_next_stage.chat_media(account_id,epoch,turn_id,id,name,mime,bytes,position,expires_at)
 VALUES(a,eligible,'16',file_id,'class.png','image/png',decode('1122','hex'),1,now()+interval '1 hour'),
  (a,eligible,'16',gen_random_uuid(),'unsent.jpg','image/jpeg',decode('22','hex'),null,now()+interval '1 hour');
 PERFORM set_config('request.jwt.claim.sub',a::text,true);
 page:=public.flo_next_earlier_messages('18',true);
 IF page IS DISTINCT FROM '{"hasMore":true,"turns":[]}'::jsonb THEN RAISE EXCEPTION 'invalid probe'; END IF;
 page:=public.flo_next_earlier_messages('18',false);
 IF page->>'hasMore' IS DISTINCT FROM 'true' OR jsonb_array_length(page->'turns')<>12 OR page#>>'{turns,0,turnId}' IS DISTINCT FROM '06' OR page#>>'{turns,11,turnId}' IS DISTINCT FROM '17' THEN RAISE EXCEPTION 'first page order'; END IF;
 row_json:=page#>'{turns,10}';
 IF row_json#>>'{attachments,0,id}' IS DISTINCT FROM file_id::text OR jsonb_array_length(row_json->'attachments')<>1 OR row_json#>>'{attachments,0,size}' IS DISTINCT FROM '2'
    OR row_json#>>'{result,drafts,0,title}' IS DISTINCT FROM 'Draft' OR row_json#>>'{result,reaction,author}' IS DISTINCT FROM 'flo' OR row_json#>>'{reactions,user}' IS DISTINCT FROM '❤️'
    OR row_json->'result'?'proposal' OR (row_json#>'{attachments,0}')?'bytes' THEN RAISE EXCEPTION 'older row projection'; END IF;
 page:=public.flo_next_earlier_messages('06',false);
 IF page->>'hasMore' IS DISTINCT FROM 'false' OR jsonb_array_length(page->'turns')<>2 OR page#>>'{turns,0,turnId}' IS DISTINCT FROM '04' THEN RAISE EXCEPTION 'unseen, expired or old epoch included'; END IF;
 IF public.flo_next_earlier_messages('04',true)->>'hasMore' IS DISTINCT FROM 'false' THEN RAISE EXCEPTION 'end of history'; END IF;
 PERFORM set_config('request.jwt.claim.sub',b::text,true);
 IF public.flo_next_earlier_messages('18',false) IS DISTINCT FROM '{"hasMore":false,"turns":[]}'::jsonb THEN RAISE EXCEPTION 'cross account access'; END IF;
 IF has_function_privilege('anon','public.flo_next_earlier_messages(text,boolean)','execute') OR NOT has_function_privilege('authenticated','public.flo_next_earlier_messages(text,boolean)','execute') THEN RAISE EXCEPTION 'unexpected grant'; END IF;
END $test$;
ROLLBACK;
