-- Schema-only baseline for isolated CI. No studio rows, secrets, network extensions, or provider keys.
-- This intentionally includes only the gate, durable turn, and their reminder-relevant functions.
-- Never execute this bootstrap on the live Supabase project.
\set ON_ERROR_STOP on
do $$begin if current_database()<>'flo_routine_ci' or exists(select 1 from pg_namespace where nspname='flo_next_stage') then raise exception 'requires a new disposable CI database';end if;end$$;
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
create schema flo_next_stage;
revoke all on schema flo_next_stage from public;
grant usage on schema flo_next_stage to service_role;
create table flo_next_stage.account_gate(
 "account_id" uuid not null,
 "epoch" bigint default 1 not null,
 "enabled" boolean not null,
 "background_enabled" boolean not null,
 "notify_enabled" boolean not null,
 "scope" jsonb not null,
 "updated_at" timestamp with time zone default clock_timestamp() not null,
 "context_revision" bigint default 1 not null,
 constraint "account_gate_check" CHECK (((NOT background_enabled) OR enabled)),
 constraint "account_gate_check1" CHECK (((NOT notify_enabled) OR background_enabled)),
 constraint "account_gate_context_revision_check" CHECK ((context_revision > 0)),
 constraint "account_gate_epoch_check" CHECK ((epoch > 0)),
 constraint "account_gate_pkey" PRIMARY KEY (account_id),
 constraint "account_gate_scope_check" CHECK (((jsonb_typeof(scope) = 'object'::text) AND (octet_length((scope)::text) <= 4096)))
);
alter table flo_next_stage.account_gate enable row level security;
revoke all on flo_next_stage.account_gate from public,anon,authenticated;
grant select,insert,update,delete on flo_next_stage.account_gate to service_role;
create table flo_next_stage.turns(
 "account_id" uuid not null,
 "turn_id" text not null,
 "epoch" bigint not null,
 "fingerprint" text not null,
 "state" text default 'queued'::text not null,
 "payload" jsonb,
 "result" jsonb,
 "failure_code" text,
 "created_at" timestamp with time zone default clock_timestamp() not null,
 "deadline_at" timestamp with time zone default (clock_timestamp() + '00:15:00'::interval) not null,
 "expires_at" timestamp with time zone default (clock_timestamp() + '24:00:00'::interval) not null,
 "attempts" smallint default 0 not null,
 "lease_id" uuid,
 "lease_until" timestamp with time zone,
 "finished_at" timestamp with time zone,
 "seen_at" timestamp with time zone,
 "notification_state" text default 'not_ready'::text not null,
 "notify_after" timestamp with time zone,
 "notification_id" uuid,
 "notification_claimed_at" timestamp with time zone,
 "context_question" text,
 constraint "turns_account_id_fkey" FOREIGN KEY (account_id) REFERENCES flo_next_stage.account_gate(account_id) ON DELETE CASCADE,
 constraint "turns_attempts_check" CHECK (((attempts >= 0) AND (attempts <= 3))),
 constraint "turns_check" CHECK (((state = ANY (ARRAY['queued'::text, 'running'::text])) = (payload IS NOT NULL))),
 constraint "turns_check1" CHECK (((state = 'running'::text) = ((lease_id IS NOT NULL) AND (lease_until IS NOT NULL)))),
 constraint "turns_check2" CHECK (((state = 'complete'::text) = (result IS NOT NULL))),
 constraint "turns_check3" CHECK (((state = ANY (ARRAY['complete'::text, 'failed'::text])) = (finished_at IS NOT NULL))),
 constraint "turns_check4" CHECK (((state = 'failed'::text) = (failure_code IS NOT NULL))),
 constraint "turns_check5" CHECK (((seen_at IS NULL) OR (state = ANY (ARRAY['complete'::text, 'failed'::text])))),
 constraint "turns_check6" CHECK (((notification_state <> ALL (ARRAY['pending'::text, 'sending'::text, 'accepted'::text, 'not_accepted'::text, 'uncertain'::text])) OR (state = 'complete'::text))),
 constraint "turns_check7" CHECK (((notification_state <> 'pending'::text) OR (notify_after IS NOT NULL))),
 constraint "turns_check8" CHECK (((notification_state <> ALL (ARRAY['sending'::text, 'accepted'::text, 'not_accepted'::text, 'uncertain'::text])) OR (notification_id IS NOT NULL))),
 constraint "turns_check9" CHECK (((context_question IS NULL) OR ((state = 'complete'::text) AND ((char_length(btrim(context_question)) >= 1) AND (char_length(btrim(context_question)) <= 2000))))),
 constraint "turns_fingerprint_check" CHECK ((fingerprint ~ '^[0-9a-f]{64}$'::text)),
 constraint "turns_notification_state_check" CHECK ((notification_state = ANY (ARRAY['not_ready'::text, 'pending'::text, 'sending'::text, 'accepted'::text, 'not_accepted'::text, 'uncertain'::text, 'suppressed'::text]))),
 constraint "turns_payload_check" CHECK (((payload IS NULL) OR ((jsonb_typeof(payload) = 'object'::text) AND (octet_length((payload)::text) <= 24000)))),
 constraint "turns_pkey" PRIMARY KEY (account_id, turn_id),
 constraint "turns_result_check" CHECK (((result IS NULL) OR ((jsonb_typeof(result) = 'object'::text) AND (octet_length((result)::text) <= 16000)))),
 constraint "turns_state_check" CHECK ((state = ANY (ARRAY['queued'::text, 'running'::text, 'complete'::text, 'failed'::text]))),
 constraint "turns_turn_id_check" CHECK ((turn_id ~ '^[A-Za-z0-9_-]{1,100}$'::text))
);
alter table flo_next_stage.turns enable row level security;
revoke all on flo_next_stage.turns from public,anon,authenticated;
grant select,insert,update,delete on flo_next_stage.turns to service_role;
CREATE OR REPLACE FUNCTION flo_next_stage.valid_scope(p jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO 'pg_catalog', 'flo_next_stage'
AS $function$
DECLARE source text;
BEGIN
 IF p IS NULL OR jsonb_typeof(p)<>'object' OR (SELECT count(*) FROM jsonb_object_keys(p))<>2 OR NOT (p ?& ARRAY['sources','backgroundSources']) THEN RETURN false; END IF;
 IF jsonb_typeof(p->'sources') IS DISTINCT FROM 'object' OR jsonb_typeof(p->'backgroundSources') IS DISTINCT FROM 'object' THEN RETURN false; END IF;
 IF (SELECT count(*) FROM jsonb_object_keys(p->'sources'))<>4 OR (SELECT count(*) FROM jsonb_object_keys(p->'backgroundSources'))<>4 THEN RETURN false; END IF;
 FOREACH source IN ARRAY ARRAY['studio','organizer','email','memory'] LOOP
   IF jsonb_typeof(p->'sources'->source) IS DISTINCT FROM 'boolean' OR jsonb_typeof(p->'backgroundSources'->source) IS DISTINCT FROM 'boolean' THEN RETURN false; END IF;
   IF p->'backgroundSources'->source='true'::jsonb AND p->'sources'->source<>'true'::jsonb THEN RETURN false; END IF;
 END LOOP;
 RETURN true;
END $function$;
CREATE OR REPLACE FUNCTION flo_next_stage.set_gate(p_account uuid, p_enabled boolean, p_background boolean, p_notify boolean, p_scope jsonb)
 RETURNS bigint
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'flo_next_stage'
AS $function$
DECLARE g flo_next_stage.account_gate%ROWTYPE;
BEGIN
 IF p_account IS NULL OR p_enabled IS NULL OR p_background IS NULL OR p_notify IS NULL OR NOT flo_next_stage.valid_scope(p_scope) THEN RAISE EXCEPTION 'invalid_gate'; END IF;
 INSERT INTO flo_next_stage.account_gate(account_id,enabled,background_enabled,notify_enabled,scope)
 VALUES(p_account,p_enabled,p_background,p_notify,p_scope)
 ON CONFLICT(account_id) DO NOTHING;
 SELECT * INTO g FROM flo_next_stage.account_gate WHERE account_id=p_account FOR UPDATE;
 IF (g.enabled,g.background_enabled,g.notify_enabled,g.scope) IS DISTINCT FROM (p_enabled,p_background,p_notify,p_scope) THEN
   UPDATE flo_next_stage.account_gate SET enabled=p_enabled,background_enabled=p_background,notify_enabled=p_notify,scope=p_scope,epoch=epoch+1,updated_at=clock_timestamp() WHERE account_id=p_account RETURNING * INTO g;
   UPDATE flo_next_stage.turns SET state='failed',payload=NULL,result=NULL,lease_id=NULL,lease_until=NULL,finished_at=clock_timestamp(),failure_code='consent_changed',notification_state='suppressed',notification_id=NULL,notify_after=NULL,notification_claimed_at=NULL
   WHERE account_id=p_account AND epoch<>g.epoch AND (state<>'failed' OR failure_code<>'consent_changed');
 END IF;
 RETURN g.epoch;
END $function$;
CREATE OR REPLACE FUNCTION flo_next_stage.claim_turn(p_account uuid, p_turn text, p_epoch bigint, p_payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'flo_next_stage'
AS $function$
DECLARE g flo_next_stage.account_gate%ROWTYPE; j flo_next_stage.turns%ROWTYPE; fp text; t timestamptz:=clock_timestamp(); source text; ceiling_scope jsonb;
BEGIN
 IF p_turn IS NULL OR p_turn !~ '^[A-Za-z0-9_-]{1,100}$' OR p_payload IS NULL OR jsonb_typeof(p_payload)<>'object' OR octet_length(p_payload::text)>24000 THEN RAISE EXCEPTION 'invalid_turn'; END IF;
 IF (SELECT count(*) FROM jsonb_object_keys(p_payload))<>9 OR NOT (p_payload ?& ARRAY['version','accountId','turnId','question','history','background','requestedAt','style','ceiling'])
 OR p_payload->>'accountId' IS DISTINCT FROM p_account::text OR p_payload->>'turnId' IS DISTINCT FROM p_turn
 OR p_payload->'version' IS DISTINCT FROM '1'::jsonb OR p_payload->'background' IS DISTINCT FROM 'true'::jsonb
 OR jsonb_typeof(p_payload->'question') IS DISTINCT FROM 'string' OR length(btrim(p_payload->>'question')) NOT BETWEEN 1 AND 2000
 OR jsonb_typeof(p_payload->'history') IS DISTINCT FROM 'array' OR jsonb_typeof(p_payload->'style') IS DISTINCT FROM 'array'
 OR jsonb_typeof(p_payload->'requestedAt') IS DISTINCT FROM 'number' OR jsonb_typeof(p_payload->'ceiling') IS DISTINCT FROM 'object'
 OR p_payload->'ceiling'->>'accountId' IS DISTINCT FROM p_account::text
 OR p_payload->'ceiling'->'enabled' IS DISTINCT FROM 'true'::jsonb OR p_payload->'ceiling'->'background' IS DISTINCT FROM 'true'::jsonb
 OR jsonb_typeof(p_payload->'ceiling'->'emailApproved') IS DISTINCT FROM 'boolean'
 THEN RAISE EXCEPTION 'invalid_turn'; END IF;
 ceiling_scope:=jsonb_build_object('sources',p_payload->'ceiling'->'sources','backgroundSources',p_payload->'ceiling'->'backgroundSources');
 IF NOT flo_next_stage.valid_scope(ceiling_scope) THEN RAISE EXCEPTION 'invalid_turn_scope'; END IF;
 -- Canonical JSONB identity includes question, history, scope and style; retry time is not identity.
 fp:=encode(sha256(convert_to((p_payload-'requestedAt')::text,'UTF8')),'hex');
 SELECT * INTO g FROM flo_next_stage.account_gate WHERE account_id=p_account FOR UPDATE;
 IF NOT FOUND OR NOT g.enabled OR NOT g.background_enabled OR g.epoch IS DISTINCT FROM p_epoch THEN RAISE EXCEPTION 'background_not_authorized'; END IF;
 t:=clock_timestamp();
 FOREACH source IN ARRAY ARRAY['studio','organizer','email','memory'] LOOP
   IF ceiling_scope->'sources'->source='true'::jsonb AND g.scope->'sources'->source IS DISTINCT FROM 'true'::jsonb OR ceiling_scope->'backgroundSources'->source='true'::jsonb AND g.scope->'backgroundSources'->source IS DISTINCT FROM 'true'::jsonb THEN RAISE EXCEPTION 'source_scope_expanded'; END IF;
 END LOOP;
 SELECT * INTO j FROM flo_next_stage.turns WHERE account_id=p_account AND turn_id=p_turn FOR UPDATE;
 IF FOUND THEN
   IF j.epoch<>g.epoch OR j.fingerprint<>fp OR j.expires_at<=t THEN RAISE EXCEPTION 'turn_conflict'; END IF;
   RETURN jsonb_build_object('accountId',p_account,'turnId',p_turn,'state',j.state);
 END IF;
 IF (SELECT count(*) FROM flo_next_stage.turns WHERE account_id=p_account AND expires_at>t)>=48 THEN RAISE EXCEPTION 'retention_limit'; END IF;
 IF (SELECT count(*) FROM flo_next_stage.turns WHERE account_id=p_account AND state IN ('queued','running') AND deadline_at>t)>=2 THEN RAISE EXCEPTION 'active_limit'; END IF;
 INSERT INTO flo_next_stage.turns(account_id,turn_id,epoch,fingerprint,payload,created_at,deadline_at,expires_at)
 VALUES(p_account,p_turn,g.epoch,fp,p_payload,t,t+interval '15 minutes',t+interval '24 hours');
 RETURN jsonb_build_object('accountId',p_account,'turnId',p_turn,'state','queued');
END $function$;
CREATE OR REPLACE FUNCTION flo_next_stage.lease_turn(p_account uuid, p_turn text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'flo_next_stage'
AS $function$
DECLARE g flo_next_stage.account_gate%ROWTYPE; j flo_next_stage.turns%ROWTYPE; t timestamptz:=clock_timestamp(); lid uuid;
BEGIN
 SELECT * INTO g FROM flo_next_stage.account_gate WHERE account_id=p_account FOR UPDATE;
 IF NOT FOUND OR NOT g.enabled OR NOT g.background_enabled THEN RETURN NULL; END IF;
 SELECT * INTO j FROM flo_next_stage.turns WHERE account_id=p_account AND turn_id=p_turn FOR UPDATE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 t:=clock_timestamp();
 IF j.epoch<>g.epoch OR j.state NOT IN ('queued','running') OR j.deadline_at<=t OR j.attempts>=3 OR (j.state='running' AND j.lease_until>t) THEN RETURN NULL; END IF;
 lid:=gen_random_uuid();
 UPDATE flo_next_stage.turns SET state='running',attempts=attempts+1,lease_id=lid,lease_until=least(deadline_at,t+interval '150 seconds') WHERE account_id=p_account AND turn_id=p_turn;
 RETURN jsonb_build_object('turn',j.payload,'leaseId',lid);
END $function$;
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
 UPDATE flo_next_stage.turns SET state='complete',payload=NULL,result=p_result,finished_at=t,lease_id=NULL,lease_until=NULL,
 notification_state=CASE WHEN g.notify_enabled THEN 'pending' ELSE 'suppressed' END,notify_after=CASE WHEN g.notify_enabled THEN t+interval '10 seconds' ELSE NULL END
 WHERE account_id=p_account AND turn_id=p_turn;
 RETURN jsonb_build_object('accountId',p_account,'turnId',p_turn,'committed',true);
END $function$;
CREATE OR REPLACE FUNCTION flo_next_stage.capture_context_question()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'flo_next_stage'
AS $function$
BEGIN
 IF NEW.state='complete' AND OLD.state='running' THEN
   NEW.context_question:=OLD.payload->>'question';
 ELSIF NEW.state='complete' AND OLD.state='complete' THEN
   NEW.context_question:=OLD.context_question;
 ELSE
   NEW.context_question:=NULL;
 END IF;
 RETURN NEW;
END $function$;
create trigger capture_context_question before update on flo_next_stage.turns for each row execute function flo_next_stage.capture_context_question();
revoke execute on all functions in schema flo_next_stage from public,anon,authenticated;
grant execute on all functions in schema flo_next_stage to service_role;

-- Reproduce the existing restricted public transport; later migrations replace the function body, not its permissions.
create function public.flo_next_rpc_finish_turn(p_account uuid,p_turn text,p_lease uuid,p_result jsonb)
returns jsonb language sql security invoker set search_path=pg_catalog,flo_next_stage as $$
 select flo_next_stage.finish_turn(p_account,p_turn,p_lease,p_result)
$$;
revoke all on function public.flo_next_rpc_finish_turn(uuid,text,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.flo_next_rpc_finish_turn(uuid,text,uuid,jsonb) to service_role;
