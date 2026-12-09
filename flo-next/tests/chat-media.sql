-- Contract test on synthetic accounts. The outer transaction rolls all rows back.
BEGIN;
DO $test$
DECLARE
 a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid();
 original text:=gen_random_uuid()::text; followup text:=gen_random_uuid()::text;
 file_id uuid:=gen_random_uuid(); scratch_id uuid:=gen_random_uuid(); lease uuid;
 scopes jsonb:='{"sources":{"studio":true,"email":false,"memory":false,"organizer":false},"backgroundSources":{"studio":true,"email":false,"memory":false,"organizer":false}}';
 g jsonb; payload jsonb; args jsonb; doc jsonb; descriptor jsonb; r jsonb; expected jsonb;
 answer jsonb:='{"status":"answered","answer":"The sample says December 18.","sources":[],"drafts":[]}';
 refs jsonb;
BEGIN
 PERFORM flo_next_stage.set_gate(a,true,true,true,scopes);
 PERFORM flo_next_stage.set_gate(b,true,true,true,scopes);
 g:=flo_next_stage.read_gate(a);
 doc:=jsonb_build_object('id',file_id,'name','schedule.pdf','mime','application/pdf','base64',encode(convert_to('%PDF-1.4 Synthetic December 18','utf8'),'base64'));
 descriptor:=(doc-'base64')||jsonb_build_object('size',octet_length(decode(doc->>'base64','base64')));
 expected:=doc-'id';
 IF public.flo_next_chat_media(a,original,'put',doc) IS DISTINCT FROM descriptor OR
    public.flo_next_chat_media(a,original,'put',doc) IS DISTINCT FROM descriptor OR
    public.flo_next_chat_media(a,original,'list','{}') IS DISTINCT FROM jsonb_build_array(descriptor)
 THEN RAISE EXCEPTION 'idempotent staging failed'; END IF;
 BEGIN
   PERFORM public.flo_next_chat_media(a,original,'put',doc||'{"base64":"b3RoZXI="}');
   RAISE EXCEPTION 'same file ID accepted different bytes';
 EXCEPTION WHEN raise_exception THEN IF sqlerrm<>'media_conflict' THEN RAISE; END IF; END;
 PERFORM public.flo_next_chat_media(a,original,'put',doc||jsonb_build_object('id',scratch_id));
 payload:=jsonb_build_object('version',1,'accountId',a,'turnId',original,'question','Read this sample schedule.',
   'history','[]'::jsonb,'background',true,'requestedAt',extract(epoch from now())*1000,'style','[]'::jsonb,
   'ceiling',jsonb_build_object('accountId',a,'enabled',true,'background',true,'sources',scopes->'sources','backgroundSources',scopes->'backgroundSources','emailApproved',false));
 args:=jsonb_build_object('epoch',g->'epoch','ids',jsonb_build_array(file_id),'refs','[]'::jsonb,
   'request',jsonb_build_object('revision',g->'revision','payload',payload));
 BEGIN
   PERFORM public.flo_next_chat_media(a,original,'claim',args||jsonb_build_object('ids',jsonb_build_array(gen_random_uuid())));
   RAISE EXCEPTION 'missing attachment accepted';
 EXCEPTION WHEN raise_exception THEN IF sqlerrm<>'media_missing' THEN RAISE; END IF; END;
 IF EXISTS(SELECT 1 FROM flo_next_stage.turns WHERE account_id=a AND turn_id=original) THEN RAISE EXCEPTION 'failed claim left a turn'; END IF;
 r:=public.flo_next_chat_media(a,original,'claim',args);
 IF r->>'state' IS DISTINCT FROM 'queued' THEN RAISE EXCEPTION 'claim failed: %',r; END IF;
 PERFORM public.flo_next_chat_media(a,original,'claim',args);
 IF public.flo_next_chat_media(a,original,'list','{}') IS DISTINCT FROM jsonb_build_array(descriptor) THEN RAISE EXCEPTION 'claim retained an unselected file'; END IF;
 BEGIN
   PERFORM public.flo_next_chat_media(a,original,'claim',args||'{"ids":[]}');
   RAISE EXCEPTION 'retry silently changed file set';
 EXCEPTION WHEN raise_exception THEN IF sqlerrm<>'media_conflict' THEN RAISE; END IF; END;
 BEGIN
   PERFORM public.flo_next_chat_media(b,original,'read',jsonb_build_object('id',file_id));
   RAISE EXCEPTION 'cross account read';
 EXCEPTION WHEN raise_exception THEN IF sqlerrm NOT IN ('media_missing','media_denied') THEN RAISE; END IF; END;
 IF public.flo_next_chat_media(b,original,'list','{}') IS DISTINCT FROM '[]'::jsonb THEN RAISE EXCEPTION 'cross account list'; END IF;
 BEGIN
   PERFORM public.flo_next_chat_media(a,original,'model',jsonb_build_object('lease',gen_random_uuid()));
   RAISE EXCEPTION 'worker read without lease';
 EXCEPTION WHEN raise_exception THEN IF sqlerrm<>'media_denied' THEN RAISE; END IF; END;
 lease:=(flo_next_stage.lease_turn(a,original)->>'leaseId')::uuid;
 r:=public.flo_next_chat_media(a,original,'model',jsonb_build_object('lease',lease));
 IF r IS DISTINCT FROM jsonb_build_object('current',true,'files',jsonb_build_array(expected)) THEN RAISE EXCEPTION 'worker input differed from uploaded bytes'; END IF;
 r:=public.flo_next_rpc_finish_turn(a,original,lease,answer);
 IF r->>'committed' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'finish failed'; END IF;
 PERFORM flo_next_stage.ack_seen(a,original);
 IF public.flo_next_chat_media(a,original,'read',jsonb_build_object('id',file_id)) IS DISTINCT FROM expected THEN RAISE EXCEPTION 'reopen attachment failed'; END IF;

 -- Three other retained text-only rows, then a real follow-up submitted with four refs.
 INSERT INTO flo_next_stage.turns(account_id,turn_id,epoch,fingerprint,state,created_at,finished_at,seen_at,context_question,result)
 SELECT a,'previous-'||n,(g->>'epoch')::bigint,repeat('1',64),'complete',now()-interval '5 minutes',now()-interval '5 minutes',
  now()-interval '5 minutes','Synthetic unrelated text',answer FROM generate_series(1,3) n;
 refs:=jsonb_build_array('previous-1',original,'previous-2','previous-3');
 payload:=payload||jsonb_build_object('turnId',followup,'question','What day was that?');
 args:=args||jsonb_build_object('ids','[]'::jsonb,'refs',refs,'request',jsonb_build_object('revision',g->'revision','payload',payload));
 r:=public.flo_next_chat_media(a,followup,'claim',args);
 IF r->>'state' IS DISTINCT FROM 'queued' THEN RAISE EXCEPTION 'follow-up claim failed: %',r; END IF;
 lease:=(flo_next_stage.lease_turn(a,followup)->>'leaseId')::uuid;
 r:=public.flo_next_chat_media(a,followup,'model',jsonb_build_object('lease',lease));
 IF r IS DISTINCT FROM jsonb_build_object('current',false,'files',jsonb_build_array(expected)) THEN RAISE EXCEPTION 'four-ref follow-up lost source bytes'; END IF;
 IF public.flo_next_chat_media(a,followup,'list','{}') IS DISTINCT FROM '[]'::jsonb THEN RAISE EXCEPTION 'source shown as a second upload'; END IF;
 UPDATE flo_next_stage.chat_media SET expires_at=now()-interval '1 minute' WHERE account_id=a AND turn_id=original;
 BEGIN
   PERFORM public.flo_next_chat_media(a,followup,'model',jsonb_build_object('lease',lease));
   RAISE EXCEPTION 'expired bytes reached worker';
 EXCEPTION WHEN raise_exception THEN IF sqlerrm<>'media_expired' THEN RAISE; END IF; END;
 BEGIN
   PERFORM public.flo_next_chat_media(a,original,'read',jsonb_build_object('id',file_id));
   RAISE EXCEPTION 'expired bytes reopened';
 EXCEPTION WHEN raise_exception THEN IF sqlerrm NOT IN ('media_expired','media_missing') THEN RAISE; END IF; END;
 IF has_function_privilege('authenticated','public.flo_next_chat_media(uuid,text,text,jsonb)','execute')
    OR has_function_privilege('anon','public.flo_next_chat_media(uuid,text,text,jsonb)','execute')
    OR NOT has_function_privilege('service_role','public.flo_next_chat_media(uuid,text,text,jsonb)','execute') THEN RAISE EXCEPTION 'unexpected grant'; END IF;
END $test$;
ROLLBACK;
