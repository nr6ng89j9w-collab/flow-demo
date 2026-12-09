-- A reaction is part of its original turn and expires with that turn.
alter table flo_next_stage.turns add column if not exists user_reactions jsonb not null default '{}'::jsonb;
alter table flo_next_stage.preparations add column if not exists user_reaction text;

-- SECURITY DEFINER only exposes the signed-in account's active-epoch retained messages.
-- Clients never specify an account ID or choose the author of a reaction.
create or replace function public.flo_next_set_chat_reaction(p_turn text,p_target text,p_emoji text)
returns boolean language plpgsql security definer set search_path=pg_catalog as $$
declare actor uuid:=auth.uid(); active_epoch bigint;
begin
 if actor is null or p_target is null or p_target not in ('user','flo') or p_turn is null or p_turn !~ '^[a-zA-Z0-9_-]{1,100}$'
  or (p_emoji is not null and p_emoji not in ('👍','❤️','😂','😮','😢','👎')) then return false; end if;
 select epoch into active_epoch from flo_next_stage.account_gate where account_id=actor and enabled for share;
 if not found then return false; end if;
 update flo_next_stage.turns
  set user_reactions=case when p_emoji is null then user_reactions-p_target else jsonb_set(user_reactions,array[p_target],to_jsonb(p_emoji),true) end
  where account_id=actor and epoch=active_epoch and turn_id=p_turn and expires_at>clock_timestamp()
   and (p_target='user' or (state='complete' and not (result ? 'reaction')));
 if found then return true; end if;
 -- A prepared morning brief appears in the same thread, as a Flo bubble.
 if p_target<>'flo' or p_turn !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then return false; end if;
 update flo_next_stage.preparations set user_reaction=p_emoji
  where account_id=actor and job_id=p_turn::uuid and access_epoch=active_epoch and state='prepared'
   and task_id='a04115b5-f84b-447b-9044-6c1287bea3d6' and flo_next_stage.prep_current(actor,job_id);
 return found;
end $$;

create or replace function public.flo_next_get_chat_reactions(p_turns text[])
returns jsonb language sql stable security definer set search_path=pg_catalog as $$
 select coalesce(jsonb_object_agg(messages.id,messages.reactions),'{}'::jsonb) from (
  select t.turn_id as id,t.user_reactions as reactions
  from flo_next_stage.turns t join flo_next_stage.account_gate g on g.account_id=t.account_id and g.epoch=t.epoch
  where t.account_id=(select auth.uid()) and g.enabled and cardinality(p_turns) between 1 and 100
   and t.turn_id=any(p_turns) and t.expires_at>now()
  union all
  select p.job_id::text,jsonb_strip_nulls(jsonb_build_object('flo',p.user_reaction))
  from flo_next_stage.preparations p where p.account_id=(select auth.uid()) and cardinality(p_turns) between 1 and 100
   and p.job_id::text=any(p_turns) and p.state='prepared' and p.task_id='a04115b5-f84b-447b-9044-6c1287bea3d6'
   and flo_next_stage.prep_current(p.account_id,p.job_id)
 ) messages
$$;
revoke all on function public.flo_next_set_chat_reaction(text,text,text),public.flo_next_get_chat_reactions(text[]) from public,anon,authenticated;
grant execute on function public.flo_next_set_chat_reaction(text,text,text),public.flo_next_get_chat_reactions(text[]) to authenticated;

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
  IF octet_length((p_result->'proposal')::text)>2500 OR coalesce(p_result->'proposal'->>'kind','') NOT IN ('assignment_create','assignment_update','memory_save','reminder_create','reminder_cancel','school_event') OR p_result->>'status' NOT IN ('answered','partial') THEN RAISE EXCEPTION 'invalid_result'; END IF;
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
END $function$
;

-- Cold launches can reconstruct the actual target bubble before acknowledging delivery.
create or replace function flo_next_stage.get_turn(p_account uuid,p_turn text) returns jsonb
 language plpgsql set search_path=pg_catalog,flo_next_stage as $$
declare g flo_next_stage.account_gate%rowtype; j flo_next_stage.turns%rowtype;
begin
 select * into g from flo_next_stage.account_gate where account_id=p_account for share;
 if not found or not g.enabled then return null; end if;
 select * into j from flo_next_stage.turns where account_id=p_account and turn_id=p_turn;
 if not found or j.epoch<>g.epoch or j.expires_at<=clock_timestamp() then return null; end if;
 return jsonb_build_object('accountId',p_account,'turnId',p_turn,'state',j.state,'question',j.context_question,
   'result',j.result,'failure',j.failure_code,'seen',j.seen_at is not null,'notificationState',j.notification_state);
end $$;
