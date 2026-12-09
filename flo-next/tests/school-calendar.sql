-- Roll back every fixture including the synthetic credential.
begin;
do $$
declare a uuid:=gen_random_uuid(); sid uuid; p text:=gen_random_uuid()::text; job text:=gen_random_uuid()::text;
 l uuid:=gen_random_uuid(); v jsonb; args jsonb; gate jsonb:='{"sources":{"studio":true,"email":false,"organizer":false,"memory":false},"backgroundSources":{"studio":true,"email":false,"organizer":false,"memory":false}}';
begin
 insert into flo_next_stage.account_gate(account_id,enabled,background_enabled,notify_enabled,scope) values(a,true,true,false,gate);
 sid:=vault.create_secret('{"email":"synthetic@example.invalid"}');
 insert into flo_next_stage.icloud_binding values(a,sid);
 assert public.flo_next_school(a,'status')->>'enabled'='false';
 insert into flo_next_stage.school_permission(account_id,binding_id) values(a,sid);
 assert public.flo_next_school(a,'status')->>'enabled'='false';
 perform public.flo_next_school(a,'enable_inbox');
 insert into flo_next_stage.turns(account_id,turn_id,epoch,fingerprint,state,result,finished_at)
 values(a,p,1,repeat('a',64),'complete','{"proposal":{"kind":"school_event","title":"School play"}}',clock_timestamp());
 insert into flo_next_stage.turns(account_id,turn_id,epoch,fingerprint,state,payload,lease_id,lease_until)
 values(a,job,1,repeat('b',64),'running',jsonb_build_object('ceiling','{"emailApproved":true}'::jsonb,'history',jsonb_build_array(jsonb_build_object('role','assistant','content','Add it? [Home event proposal '||p||']'))),l,clock_timestamp()+interval '2 minutes');
 args:=jsonb_build_object('turn',job,'lease',l,'proposal',p);
 v:=public.flo_next_school(a,'claim',args);assert v#>>'{event,title}'='School play';
 assert public.flo_next_school(a,'check',args)->>'ready'='true';
 begin perform public.flo_next_school(a,'claim',args);raise exception 'second claim accepted';exception when raise_exception then if sqlerrm<>'creation_unconfirmed' then raise;end if;end;
 perform public.flo_next_school(a,'finish',args);
 assert public.flo_next_school(a,'claim',args)->>'state'='created';
 update flo_next_stage.turns set result='{"proposal":{"kind":"school_event","events":[{"title":"One"},{"title":"Two"}]}}' where account_id=a and turn_id=p;
 assert public.flo_next_school(a,'items',args)->'titles'='["One","Two"]'::jsonb;
 for i in 0..1 loop
  args:=args||jsonb_build_object('index',i);
  v:=public.flo_next_school(a,'claim',args);
  assert v#>>'{event,title}'=(array['One','Two'])[i+1];
  perform public.flo_next_school(a,'finish',args);
  assert public.flo_next_school(a,'claim',args)->>'state'='created';
 end loop;
 perform public.flo_next_approved_mail_document(a,'store',jsonb_build_object('id',repeat('c',64),'key',repeat('d',64),'label','Westminster calendar','subject','Schedule','excerpt','December 18: concert'));
 assert public.flo_next_approved_mail_document(a,'lookup','{"name":"Westminster"}')->>'excerpt'='December 18: concert';
 assert public.flo_next_approved_mail_document(a,'lookup','{"name":"Other school"}') is null;
 perform public.flo_next_school(a,'disable');
 assert not exists(select from flo_next_stage.approved_mail_documents where account_id=a);
 perform public.flo_next_school(a,'enable_inbox');
 assert public.flo_next_approved_mail_document(a,'lookup','{"name":"Westminster"}') is null;
 perform public.flo_next_school(a,'disable');
 begin perform public.flo_next_school(a,'check',args);raise exception 'revoked write accepted';exception when raise_exception then if sqlerrm<>'denied' then raise;end if;end;
end $$;
rollback;
