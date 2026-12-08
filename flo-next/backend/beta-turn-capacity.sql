do $migration$
declare
 current_definition text:=pg_get_functiondef('flo_next_stage.claim_turn(uuid,text,bigint,jsonb)'::regprocedure);
 old_limit text:='expires_at>t)>=48';
 new_limit text:='expires_at>t)>=96';
begin
 if strpos(current_definition,new_limit)>0 then return; end if;
 if strpos(current_definition,old_limit)=0 then raise exception 'Unexpected claim_turn definition'; end if;
 execute replace(current_definition,old_limit,new_limit);
end $migration$;
