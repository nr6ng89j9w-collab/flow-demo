-- Synthetic users, a real worker lease and normal RPCs. The transaction always rolls back.
begin;
do $test$
declare
 a uuid:=gen_random_uuid(); other_account uuid:=gen_random_uuid(); tid text:=gen_random_uuid()::text;
 scopes jsonb:='{"sources":{"studio":true,"memory":false,"email":false,"organizer":false},"backgroundSources":{"studio":true,"memory":false,"email":false,"organizer":false}}';
 gate jsonb; payload jsonb; receipt jsonb; reaction jsonb; lease uuid;
begin
 perform flo_next_stage.set_gate(a,true,true,true,scopes);
 gate:=flo_next_stage.read_gate(a);
 payload:=jsonb_build_object('version',1,'accountId',a,'turnId',tid,'question','Perfect, thanks!',
  'history','[]'::jsonb,'background',true,'requestedAt',extract(epoch from now())*1000,'style','[]'::jsonb,
  'ceiling',jsonb_build_object('accountId',a,'enabled',true,'background',true,'sources',scopes->'sources','backgroundSources',scopes->'backgroundSources','emailApproved',false));
 receipt:=flo_next_stage.claim_context_turn(a,tid,(gate->>'epoch')::bigint,jsonb_build_object('revision',(gate->>'revision')::bigint,'payload',payload));
 if receipt->>'state' is distinct from 'queued' then raise exception 'admission failed'; end if;
 lease:=(flo_next_stage.lease_turn(a,tid)->>'leaseId')::uuid;
 reaction:=jsonb_build_object('status','answered','answer','Flo reacted 👍 to your message.','sources','[]'::jsonb,'drafts','[]'::jsonb,
   'reaction',jsonb_build_object('author','flo','target','user','turnId',tid,'emoji','👍'));
 begin
  perform public.flo_next_rpc_finish_turn(a,tid,lease,jsonb_set(reaction,'{reaction,turnId}',to_jsonb('an_unrelated_turn'::text)));
  raise exception 'cross-turn reaction accepted';
 exception when raise_exception then if sqlerrm<>'invalid_reaction' then raise; end if; end;
 receipt:=public.flo_next_rpc_finish_turn(a,tid,lease,reaction);
 if receipt->>'committed' is distinct from 'true' then raise exception 'commit failed'; end if;
 receipt:=flo_next_stage.get_turn(a,tid);
 if receipt->'result' is distinct from reaction or receipt->>'question' is distinct from 'Perfect, thanks!' or receipt->>'notificationState' is distinct from 'suppressed'
  then raise exception 'reaction, original question or quiet delivery lost'; end if;
 if flo_next_stage.claim_notification(a,tid) is not null then raise exception 'reaction push eligible'; end if;
 perform flo_next_stage.ack_seen(a,tid);
 if flo_next_stage.read_context(a,'{"refs":null}'::jsonb)#>'{0,result,reaction}' is distinct from reaction->'reaction' then raise exception 'history lost reaction'; end if;
 perform set_config('request.jwt.claim.sub',a::text,true);
 if auth.uid() is distinct from a then raise exception 'synthetic identity could not be set'; end if;
 if not public.flo_next_set_chat_reaction(tid,'user','❤️') then raise exception 'first reaction failed'; end if;
 if not public.flo_next_set_chat_reaction(tid,'user','❤️') then raise exception 'second reaction failed'; end if;
 if public.flo_next_get_chat_reactions(array[tid])->tid is distinct from '{"user":"❤️"}'::jsonb then raise exception 'retry duplicated or read failed'; end if;
 if not public.flo_next_set_chat_reaction(tid,'user','😮') then raise exception 'change failed'; end if;
 if public.flo_next_get_chat_reactions(array[tid])->tid is distinct from '{"user":"😮"}'::jsonb then raise exception 'change read failed'; end if;
 if public.flo_next_set_chat_reaction(tid,'flo','👍') then raise exception 'reaction created absent assistant bubble'; end if;
 if not public.flo_next_set_chat_reaction(tid,'user',null) then raise exception 'remove failed'; end if;
 if public.flo_next_get_chat_reactions(array[tid])->tid is distinct from '{}'::jsonb then raise exception 'remove read failed'; end if;
 perform set_config('request.jwt.claim.sub',other_account::text,true);
 if public.flo_next_set_chat_reaction(tid,'user','👎') or public.flo_next_get_chat_reactions(array[tid]) is distinct from '{}'::jsonb then raise exception 'cross-account reaction access'; end if;
end $test$;
rollback;
