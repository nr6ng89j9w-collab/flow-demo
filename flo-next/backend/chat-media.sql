-- Short-lived, private chat files. Only the authenticated edge service calls this RPC.
CREATE TABLE flo_next_stage.chat_media (
 account_id uuid NOT NULL REFERENCES flo_next_stage.account_gate(account_id) ON DELETE CASCADE,
 epoch bigint NOT NULL, turn_id text NOT NULL, id uuid NOT NULL,
 name text NOT NULL, mime text NOT NULL, bytes bytea NOT NULL,
 position smallint, expires_at timestamptz NOT NULL,
 PRIMARY KEY(account_id,turn_id,id),
 CHECK(octet_length(bytes) BETWEEN 1 AND 4194304), CHECK(position BETWEEN 1 AND 3)
);
CREATE INDEX chat_media_expiry ON flo_next_stage.chat_media(expires_at);
CREATE TABLE flo_next_stage.chat_media_context (
 account_id uuid NOT NULL,turn_id text NOT NULL,source_turn text NOT NULL,
 PRIMARY KEY(account_id,turn_id),
 FOREIGN KEY(account_id,turn_id) REFERENCES flo_next_stage.turns(account_id,turn_id) ON DELETE CASCADE,
 FOREIGN KEY(account_id,source_turn) REFERENCES flo_next_stage.turns(account_id,turn_id) ON DELETE CASCADE
);
ALTER TABLE flo_next_stage.chat_media ENABLE ROW LEVEL SECURITY;
ALTER TABLE flo_next_stage.chat_media_context ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON flo_next_stage.chat_media,flo_next_stage.chat_media_context FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT,UPDATE,DELETE ON flo_next_stage.chat_media,flo_next_stage.chat_media_context TO service_role;

CREATE FUNCTION public.flo_next_chat_media(p_account uuid,p_turn text,p_action text,p_args jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,flo_next_stage AS $fn$
DECLARE
 gate flo_next_stage.account_gate%ROWTYPE; job flo_next_stage.turns%ROWTYPE;
 item flo_next_stage.chat_media%ROWTYPE;
 contents bytea; meta jsonb; receipt jsonb; wanted uuid[]; saved uuid[]; source text;
BEGIN
 IF p_turn IS NULL OR p_turn !~ '^[A-Za-z0-9_-]{1,100}$' OR jsonb_typeof(p_args) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'invalid_media'; END IF;
 -- This lock serializes staging, exact-set admission and per-account quotas.
 SELECT * INTO gate FROM flo_next_stage.account_gate WHERE account_id=p_account FOR UPDATE;
 IF NOT FOUND OR NOT gate.enabled THEN RAISE EXCEPTION 'media_denied'; END IF;
 SELECT * INTO job FROM flo_next_stage.turns WHERE account_id=p_account AND turn_id=p_turn;
 IF FOUND AND (job.epoch<>gate.epoch OR job.expires_at<=now()) THEN RAISE EXCEPTION 'media_expired'; END IF;
 IF p_action='claim' THEN
  IF NOT gate.background_enabled OR gate.epoch<>(p_args->>'epoch')::bigint OR
    jsonb_typeof(p_args->'ids') IS DISTINCT FROM 'array' OR jsonb_array_length(p_args->'ids')>3 OR
    jsonb_typeof(p_args->'refs') IS DISTINCT FROM 'array' OR jsonb_array_length(p_args->'refs')>4 THEN RAISE EXCEPTION 'invalid_media'; END IF;
  SELECT coalesce(array_agg(x::uuid ORDER BY n),ARRAY[]::uuid[]) INTO wanted FROM jsonb_array_elements_text(p_args->'ids') WITH ORDINALITY f(x,n);
  IF cardinality(wanted)<>(SELECT count(DISTINCT x) FROM unnest(wanted) x) THEN RAISE EXCEPTION 'invalid_media'; END IF;
  IF job.turn_id IS NOT NULL THEN
   SELECT coalesce(array_agg(id ORDER BY position),ARRAY[]::uuid[]) INTO saved FROM flo_next_stage.chat_media WHERE account_id=p_account AND turn_id=p_turn AND epoch=gate.epoch AND position IS NOT NULL;
   IF wanted IS DISTINCT FROM saved THEN RAISE EXCEPTION 'media_conflict'; END IF;
  ELSIF cardinality(wanted)<>(SELECT count(*) FROM flo_next_stage.chat_media WHERE account_id=p_account AND epoch=gate.epoch AND turn_id=p_turn AND id=ANY(wanted) AND expires_at>now()) THEN
   RAISE EXCEPTION 'media_missing';
  END IF;
  receipt:=flo_next_stage.claim_context_turn(p_account,p_turn,gate.epoch,p_args->'request');
  IF job.turn_id IS NULL THEN
   SELECT * INTO STRICT job FROM flo_next_stage.turns WHERE account_id=p_account AND turn_id=p_turn;
   DELETE FROM flo_next_stage.chat_media WHERE account_id=p_account AND turn_id=p_turn AND NOT(id=ANY(wanted));
   IF cardinality(wanted)>0 THEN
    UPDATE flo_next_stage.chat_media SET position=array_position(wanted,id),expires_at=job.expires_at WHERE account_id=p_account AND turn_id=p_turn AND epoch=gate.epoch;
    source:=p_turn;
   ELSE
    SELECT c.source_turn INTO source FROM jsonb_array_elements_text(p_args->'refs') f(ref)
    JOIN flo_next_stage.turns t ON t.account_id=p_account AND t.turn_id=f.ref AND t.epoch=gate.epoch AND t.seen_at IS NOT NULL AND t.expires_at>now()
    JOIN flo_next_stage.chat_media_context c ON c.account_id=t.account_id AND c.turn_id=t.turn_id AND c.source_turn=t.turn_id
    JOIN flo_next_stage.turns original ON original.account_id=c.account_id AND original.turn_id=c.source_turn AND original.epoch=gate.epoch AND original.expires_at>now()
    ORDER BY t.created_at DESC,t.turn_id DESC LIMIT 1;
   END IF;
   IF source IS NOT NULL THEN INSERT INTO flo_next_stage.chat_media_context VALUES(p_account,p_turn,source); END IF;
  END IF;
  RETURN receipt;
 END IF;
 IF p_action='model' THEN
  IF job.state IS DISTINCT FROM 'running' OR job.lease_id IS DISTINCT FROM (p_args->>'lease')::uuid OR job.lease_until<=now() OR job.deadline_at<=now() OR NOT gate.background_enabled THEN RAISE EXCEPTION 'media_denied'; END IF;
  SELECT c.source_turn INTO source FROM flo_next_stage.chat_media_context c WHERE c.account_id=p_account AND c.turn_id=p_turn;
  IF source IS NULL THEN RETURN jsonb_build_object('current',false,'files','[]'::jsonb); END IF;
  SELECT jsonb_agg(jsonb_build_object('name',name,'mime',mime,'base64',replace(encode(bytes,'base64'),E'\n','')) ORDER BY position) INTO meta FROM flo_next_stage.chat_media m
   WHERE m.account_id=p_account AND m.turn_id=source AND m.position IS NOT NULL AND m.epoch=gate.epoch AND m.expires_at>now() AND
   EXISTS(SELECT 1 FROM flo_next_stage.turns t WHERE t.account_id=m.account_id AND t.turn_id=m.turn_id AND t.epoch=gate.epoch AND t.expires_at>now());
  IF meta IS NULL THEN RAISE EXCEPTION 'media_expired'; END IF;
  RETURN jsonb_build_object('current',source=p_turn,'files',meta);
 END IF;
 IF p_action IN ('put','remove') AND job.turn_id IS NOT NULL THEN RAISE EXCEPTION 'media_sealed'; END IF;
 IF p_action='put' THEN
  IF p_args->>'mime' NOT IN ('image/jpeg','image/png','image/webp','application/pdf') OR coalesce(length(p_args->>'name'),0) NOT BETWEEN 1 AND 200 OR p_args->>'name' ~ '[[:cntrl:]]' OR length(p_args->>'base64')>5592408 THEN RAISE EXCEPTION 'invalid_media'; END IF;
  contents:=decode(p_args->>'base64','base64');
  SELECT * INTO item FROM flo_next_stage.chat_media WHERE account_id=p_account AND turn_id=p_turn AND id=(p_args->>'id')::uuid;
  IF FOUND THEN
   IF item.epoch<>gate.epoch OR item.bytes<>contents OR item.mime<>p_args->>'mime' OR item.name<>p_args->>'name' OR item.expires_at<=now() THEN RAISE EXCEPTION 'media_conflict'; END IF;
  ELSE
   IF (SELECT count(*) FROM flo_next_stage.chat_media WHERE account_id=p_account AND turn_id=p_turn AND expires_at>now())>=3 THEN RAISE EXCEPTION 'media_count'; END IF;
   IF (SELECT coalesce(sum(octet_length(bytes)),0) FROM flo_next_stage.chat_media WHERE account_id=p_account AND expires_at>now())+octet_length(contents)>67108864 THEN RAISE EXCEPTION 'media_quota'; END IF;
   INSERT INTO flo_next_stage.chat_media(account_id,epoch,turn_id,id,name,mime,bytes,expires_at) VALUES(p_account,gate.epoch,p_turn,(p_args->>'id')::uuid,p_args->>'name',p_args->>'mime',contents,now()+interval '24 hours') RETURNING * INTO item;
  END IF;
  RETURN jsonb_build_object('id',item.id,'name',item.name,'mime',item.mime,'size',octet_length(item.bytes));
 END IF;
 IF p_action='remove' THEN
  DELETE FROM flo_next_stage.chat_media WHERE account_id=p_account AND turn_id=p_turn AND epoch=gate.epoch AND id=(p_args->>'id')::uuid AND position IS NULL;
  RETURN jsonb_build_object('removed',true);
 END IF;
 IF p_action='read' THEN
  SELECT * INTO item FROM flo_next_stage.chat_media WHERE account_id=p_account AND turn_id=p_turn AND epoch=gate.epoch AND id=(p_args->>'id')::uuid AND expires_at>now() AND (position IS NULL OR job.turn_id IS NOT NULL);
  IF NOT FOUND THEN RAISE EXCEPTION 'media_missing'; END IF;
  RETURN jsonb_build_object('name',item.name,'mime',item.mime,'base64',replace(encode(item.bytes,'base64'),E'\n',''));
 END IF;
 IF p_action='list' THEN
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name,'mime',mime,'size',octet_length(bytes)) ORDER BY position,id),'[]'::jsonb)
  INTO meta FROM flo_next_stage.chat_media WHERE account_id=p_account AND turn_id=p_turn AND epoch=gate.epoch AND expires_at>now() AND (position IS NULL OR job.turn_id IS NOT NULL);
  RETURN meta;
 END IF;
 RAISE EXCEPTION 'invalid_media';
END $fn$;
REVOKE ALL ON FUNCTION public.flo_next_chat_media(uuid,text,text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.flo_next_chat_media(uuid,text,text,jsonb) TO service_role;
SELECT cron.schedule('flo-next-expire-chat-files','*/10 * * * *',$job$
 DELETE FROM flo_next_stage.chat_media f WHERE f.expires_at<=now() OR NOT EXISTS(
 SELECT 1 FROM flo_next_stage.account_gate g WHERE g.account_id=f.account_id AND g.epoch=f.epoch)
 OR (f.position IS NOT NULL AND NOT EXISTS(SELECT 1 FROM flo_next_stage.turns t WHERE t.account_id=f.account_id AND t.turn_id=f.turn_id));
$job$);
NOTIFY pgrst,'reload schema';
