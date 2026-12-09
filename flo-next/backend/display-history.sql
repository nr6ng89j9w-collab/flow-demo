-- Display-only history. The bounded model-context RPC stays independent.
CREATE OR REPLACE FUNCTION public.flo_next_earlier_messages(p_before text,p_probe boolean)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 WITH gate AS (
   SELECT account_id,epoch FROM flo_next_stage.account_gate
   WHERE account_id=(SELECT auth.uid()) AND enabled AND scope#>'{sources,studio}'='true'::jsonb
 ), retained AS NOT MATERIALIZED (
   SELECT t.* FROM flo_next_stage.turns t JOIN gate g USING(account_id,epoch)
   WHERE t.state='complete' AND t.seen_at IS NOT NULL AND t.expires_at>now() AND t.context_question IS NOT NULL
 ), cursor_row AS (
   SELECT created_at,turn_id FROM retained WHERE turn_id=p_before
 ), prior AS MATERIALIZED (
   SELECT t.turn_id,t.created_at FROM retained t CROSS JOIN cursor_row c
   WHERE (t.created_at,t.turn_id)<(c.created_at,c.turn_id)
   ORDER BY t.created_at DESC,t.turn_id DESC LIMIT CASE WHEN p_probe THEN 1 ELSE 13 END
 ), page AS (
   SELECT t.* FROM (SELECT * FROM prior ORDER BY created_at DESC,turn_id DESC LIMIT 12) p
   JOIN retained t USING(turn_id) WHERE p_probe IS FALSE
 )
 SELECT jsonb_build_object('hasMore',(SELECT count(*) FROM prior)>CASE WHEN p_probe THEN 0 ELSE 12 END,
   'turns',coalesce((SELECT jsonb_agg(jsonb_build_object(
    'turnId',t.turn_id,'createdAt',t.created_at,'question',t.context_question,'reactions',t.user_reactions,
    'result',jsonb_strip_nulls(jsonb_build_object('answer',t.result->'answer','drafts',t.result->'drafts','reaction',t.result->'reaction')),
    'attachments',coalesce((SELECT jsonb_agg(jsonb_build_object('id',m.id,'name',m.name,'mime',m.mime,'size',octet_length(m.bytes)) ORDER BY m.position)
      FROM flo_next_stage.chat_media m WHERE m.account_id=t.account_id AND m.epoch=t.epoch AND m.turn_id=t.turn_id
       AND m.position IS NOT NULL AND m.expires_at>now()),'[]'::jsonb))
    ORDER BY t.created_at,t.turn_id) FROM page t),'[]'::jsonb))
$$;
REVOKE ALL ON FUNCTION public.flo_next_earlier_messages(text,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.flo_next_earlier_messages(text,boolean) TO authenticated;
