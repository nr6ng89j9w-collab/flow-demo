-- Fixed one-off morning brief. Only the signed-in account can approve its own run.
create function flo_next_stage.morning_brief(p_account uuid,p_action text,p_id uuid)
returns jsonb language plpgsql security invoker set search_path=pg_catalog,flo_next_stage as $$
declare
 task constant uuid:='a04115b5-f84b-447b-9044-6c1287bea3d6';
 title constant text:='Prepare the morning studio update';
 g flo_next_stage.account_gate; a flo_next_stage.assignments; j flo_next_stage.preparations;
 due timestamptz; use_memory boolean;
begin
 select * into g from flo_next_stage.account_gate where account_id=p_account;
 if not found or not g.enabled or not g.background_enabled or g.scope#>'{backgroundSources,studio}' is distinct from 'true'::jsonb then raise exception 'studio_access_required'; end if;
 if p_action='list' then
  return (select coalesce(jsonb_agg(rowdata order by rowdata->>'run_at' desc),'[]'::jsonb) from jsonb_array_elements(flo_next_stage.prep_list(p_account)) rowdata where rowdata->>'task_id'=task::text);
 end if;
 if p_id is null then raise exception 'missing_job'; end if;
 perform pg_advisory_xact_lock(hashtextextended('flo_next_assignments:'||p_account::text,0));
 select * into j from flo_next_stage.preparations where account_id=p_account and job_id=p_id and task_id=task;
 if p_action='cancel' then return to_jsonb(coalesce(j.job_id is not null and flo_next_stage.prep_cancel(p_account,p_id,true),false));end if;
 if p_action not in ('test','morning') or p_action is null then raise exception 'invalid_action';end if;
 if j.job_id is not null then return jsonb_build_object('jobId',j.job_id,'state',j.state,'runAt',j.run_at);end if;
 select * into a from flo_next_stage.assignments where account_id=p_account and task_id=task;
 if not found then
  perform public.flo_next_rpc_assignments(p_account,jsonb_build_object('action','create','confirmed',true,'taskId',task,'title',title,'owner','flo','dueDate',null));
  select * into strict a from flo_next_stage.assignments where account_id=p_account and task_id=task;
 end if;
 if a.title<>title or a.owner_name<>'flo' or a.access_epoch<>g.epoch then raise exception 'assignment_changed';end if;
 due:=case when p_action='test' then clock_timestamp()+interval '2 minutes'
 else (((clock_timestamp() at time zone 'America/Chicago')::date+1)+time '07:00') at time zone 'America/Chicago' end;
 use_memory:=g.scope#>'{sources,memory}'='true'::jsonb and g.scope#>'{backgroundSources,memory}'='true'::jsonb;
 return flo_next_stage.prep_schedule(p_account,jsonb_build_object('confirmed',true,'includeMemory',coalesce(use_memory,false),'jobId',p_id,'kind','studio_check','objective','Morning studio update in exactly three short bullets: bookings, the class needing attention, and a practical next action. Use verified studio bookings.','runAt',due,'taskId',task,'taskRevision',a.revision,'window','today'));
end$$;
revoke all on function flo_next_stage.morning_brief(uuid,text,uuid) from public,anon,authenticated;
grant execute on function flo_next_stage.morning_brief(uuid,text,uuid) to service_role;

create function public.flo_next_morning_brief(p_action text,p_id uuid default null)
returns jsonb language sql security definer set search_path=pg_catalog as $$
 select flo_next_stage.morning_brief(auth.uid(),p_action,p_id)
$$;
revoke all on function public.flo_next_morning_brief(text,uuid) from public,anon;
grant execute on function public.flo_next_morning_brief(text,uuid) to authenticated;

create function public.flo_next_morning_work(p_account uuid,p_action text,p_job uuid default null,p_lease uuid default null,p_body jsonb default null)
returns jsonb language plpgsql security invoker set search_path=pg_catalog,flo_next_stage as $$
declare task constant uuid:='a04115b5-f84b-447b-9044-6c1287bea3d6';
begin
 if p_action='scan' then
  return (select coalesce(jsonb_agg(jsonb_build_object('accountId',account_id,'jobId',job_id)),'[]'::jsonb) from (select account_id,job_id from flo_next_stage.preparations where account_id=p_account and task_id=task and run_at<=clock_timestamp() and deadline_at>clock_timestamp() and (state='scheduled' or (state='running' and lease_until<=clock_timestamp())) order by run_at limit 1) jobs);
 end if;
 if not exists(select 1 from flo_next_stage.preparations where account_id=p_account and job_id=p_job and task_id=task) then return null;end if;
 case p_action
 when 'lease' then return flo_next_stage.prep_lease(p_account,p_job);
 when 'authorize' then return flo_next_stage.prep_authorize(p_account,p_job,p_lease);
 when 'memory' then return flo_next_stage.prep_memory(p_account,p_job,p_lease);
 when 'finish' then return flo_next_stage.prep_finish(p_account,p_job,p_lease,p_body);
 when 'release' then return to_jsonb(flo_next_stage.prep_release(p_account,p_job,p_lease,(p_body->>'retry')::boolean));
 else raise exception 'invalid_action';
 end case;
end$$;
revoke all on function public.flo_next_morning_work(uuid,text,uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.flo_next_morning_work(uuid,text,uuid,uuid,jsonb) to service_role;
