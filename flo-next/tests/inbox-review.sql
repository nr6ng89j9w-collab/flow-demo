begin;
do $$
declare a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); sid uuid; l uuid; offer jsonb; items jsonb; f uuid; args jsonb; e jsonb:=jsonb_build_object('kind','school_event','title','Test bill','day',to_char(now()+interval '5 day','YYYY-MM-DD'),'time',null,'messageKey',repeat('a',64),'quote','Test bill is due');
begin
 insert into flo_next_stage.account_gate(account_id,enabled,background_enabled,notify_enabled,scope) values(a,true,true,false,'{"sources":{},"backgroundSources":{}}');
 sid=vault.create_secret('{"email":"synthetic@example.invalid"}');
 insert into flo_next_stage.icloud_binding values(a,sid);perform public.flo_next_school(a,'enable_inbox');
 l=(public.flo_next_scan_work(a,'claim','{"slot":"test"}')#>>'{}')::uuid;
 assert l is not null;
 assert public.flo_next_scan_work(a,'claim','{"slot":"test"}') is null;
 args=jsonb_build_object('lease',l,'slot','test','items',jsonb_build_array(e,e),'keys',jsonb_build_array(repeat('a',64)));
 perform public.flo_next_scan_work(a,'finish',args);
 perform set_config('request.jwt.claim.sub',a::text,true);
 items=public.flo_next_inbox_today('list'); assert jsonb_array_length(items)=1;
 f=(items#>>'{0,id}')::uuid;
 offer=public.flo_next_inbox_today('discuss',array[f]);assert offer->>'answer' like '%Test bill%';
 perform public.flo_next_inbox_today('dismiss',array[f]);assert public.flo_next_inbox_today('list')='[]';
 l=(public.flo_next_scan_work(a,'claim','{"slot":"next"}')#>>'{}')::uuid;
 args=args||jsonb_build_object('slot','next','lease',l);
 assert jsonb_array_length(public.flo_next_scan_work(a,'context',args)->'seen')=1;
 perform public.flo_next_scan_work(a,'finish',args);assert public.flo_next_inbox_today('list')='[]';
 perform set_config('request.jwt.claim.sub',b::text,true);assert public.flo_next_inbox_today('list')='[]';
end $$;
rollback;
