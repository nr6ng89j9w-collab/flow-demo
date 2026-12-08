begin;
do $setup$
declare a uuid:=gen_random_uuid();s jsonb:='{"sources":{"studio":true,"organizer":false,"email":false,"memory":true},"backgroundSources":{"studio":true,"organizer":false,"email":false,"memory":true}}';
begin perform flo_next_stage.set_gate(a,true,true,false,s);perform set_config('flo_prep_test.memory_account',a::text,true);end $setup$;
set local role service_role;
do $test$
declare a uuid:=current_setting('flo_prep_test.memory_account')::uuid;n uuid:=gen_random_uuid();t uuid:=gen_random_uuid();t2 uuid:=gen_random_uuid();j uuid:=gen_random_uuid();j2 uuid:=gen_random_uuid();lid uuid;lid2 uuid;r jsonb;req jsonb;
begin
 perform flo_next_stage.confirm_memory_write(a,1,jsonb_build_object('revision',1,'action','save','note',jsonb_build_object('noteId',n,'category','business','content','Synthetic business policy')));
 perform flo_next_stage.confirm_memory_write(a,1,jsonb_build_object('revision',1,'action','save','note',jsonb_build_object('noteId',gen_random_uuid(),'category','preference','content','Synthetic preference')));
 perform flo_next_stage.confirm_memory_write(a,1,jsonb_build_object('revision',1,'action','save','note',jsonb_build_object('noteId',gen_random_uuid(),'category','identity','content','Synthetic identity not relevant to preparation')));
 perform public.flo_next_rpc_assignments(a,jsonb_build_object('action','create','confirmed',true,'taskId',t,'title','Synthetic memory-approved preparation','owner','flo','dueDate',null));
 perform public.flo_next_rpc_assignments(a,jsonb_build_object('action','create','confirmed',true,'taskId',t2,'title','Synthetic no-memory preparation','owner','flo','dueDate',null));
 req:=jsonb_build_object('jobId',j,'taskId',t,'taskRevision',1,'kind','studio_check','window','tomorrow','objective','Synthetic booking summary','includeMemory',true,'runAt',clock_timestamp()-interval '1 second','confirmed',true);
 perform flo_next_stage.prep_schedule(a,req);
 perform flo_next_stage.prep_schedule(a,req||jsonb_build_object('jobId',j2,'taskId',t2,'includeMemory',false));
 r:=flo_next_stage.prep_lease(a,j);lid:=(r->>'leaseId')::uuid;
 r:=flo_next_stage.prep_lease(a,j2);lid2:=(r->>'leaseId')::uuid;
 if lid is null or lid2 is null then raise exception 'lease_failed';end if;
 r:=flo_next_stage.prep_authorize(a,j,lid);
 if r->>'kind' is distinct from 'studio_check' or r->>'window' is distinct from 'tomorrow' then raise exception 'scope_metadata_missing';end if;
 r:=flo_next_stage.prep_memory(a,j,lid);
 if jsonb_array_length(r) is distinct from 2 or exists(select 1 from jsonb_array_elements(r) x where x->>'category' not in ('business','preference') or x?'note_id') then raise exception 'memory_projection_failed';end if;
 if flo_next_stage.prep_memory(a,j2,lid2) is not null then raise exception 'unapproved_memory_exposed';end if;
 if flo_next_stage.prep_memory(a,j,gen_random_uuid()) is not null then raise exception 'wrong_lease_memory_exposed';end if;
 perform flo_next_stage.confirm_memory_write(a,1,jsonb_build_object('revision',1,'action','forget','note',n));
 if flo_next_stage.prep_memory(a,j,lid) is not null or flo_next_stage.prep_authorize(a,j,lid) is not null then raise exception 'memory_revocation_not_enforced';end if;
end $test$;
rollback;
select '6 lease-bound memory assertions passed; no synthetic data retained' as result;