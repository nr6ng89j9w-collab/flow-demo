create table flo_next_stage.inbox_review_runs(
 account_id uuid references flo_next_stage.school_permission(account_id) on delete cascade,
 slot text, lease uuid not null, started timestamptz not null default now(), done boolean not null default false,
 primary key(account_id,slot));
create table flo_next_stage.reviewed_mail(
 account_id uuid references flo_next_stage.school_permission(account_id) on delete cascade,
 message_key text, primary key(account_id,message_key));
create table flo_next_stage.inbox_flags(
 account_id uuid references flo_next_stage.school_permission(account_id) on delete cascade,
 id uuid default gen_random_uuid(), event jsonb not null, identity text not null,
 state text not null default 'open', primary key(account_id,id), unique(account_id,identity));
create table flo_next_stage.inbox_offer_items(
 account_id uuid, flag uuid, receipt text, primary key(account_id,flag,receipt),
 foreign key(account_id,flag) references flo_next_stage.inbox_flags(account_id,id) on delete cascade);
alter table flo_next_stage.inbox_review_runs enable row level security;
alter table flo_next_stage.reviewed_mail enable row level security;
alter table flo_next_stage.inbox_flags enable row level security;
alter table flo_next_stage.inbox_offer_items enable row level security;
revoke all on flo_next_stage.inbox_review_runs,flo_next_stage.reviewed_mail,flo_next_stage.inbox_flags,flo_next_stage.inbox_offer_items from public,anon,authenticated;

create function flo_next_stage.sync_inbox_flags(a uuid) returns void language sql set search_path='' as $$
 update flo_next_stage.inbox_flags f set state='added' where account_id=a and state='open' and exists(
 select from flo_next_stage.inbox_offer_items i join flo_next_stage.school_event_receipt r on r.account_id=i.account_id and r.proposal=i.receipt
 where i.account_id=f.account_id and i.flag=f.id and r.state='created');
$$;
create function public.flo_next_scan_work(p_account uuid,p_action text,p_args jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare s text:=p_args->>'slot'; token uuid; item jsonb;
begin
 perform 1 from flo_next_stage.school_permission p join flo_next_stage.account_gate g using(account_id)
 join flo_next_stage.icloud_binding b on b.account_id=p.account_id and b.secret_id=p.binding_id
 where p.account_id=p_account and g.enabled and g.background_enabled and p.inbox_review
 and g.scope#>'{backgroundSources,email}'='true'::jsonb and g.scope#>'{backgroundSources,organizer}'='true'::jsonb for update of p;
 if not found then raise exception 'not_authorized'; end if;
 if p_action='claim' then
 insert into flo_next_stage.inbox_review_runs(account_id,slot,lease) values(p_account,s,gen_random_uuid())
 on conflict(account_id,slot) do update set lease=gen_random_uuid(),started=now()
 where not inbox_review_runs.done and inbox_review_runs.started<now()-interval '6 minutes' returning lease into token;
 return to_jsonb(token);
 end if;
 perform 1 from flo_next_stage.inbox_review_runs where account_id=p_account and slot=s and lease=(p_args->>'lease')::uuid and not done and started>now()-interval '6 minutes' for update;
 if not found then raise exception 'lease_expired'; end if;
 if p_action='context' then
 perform flo_next_stage.sync_inbox_flags(p_account);
 return jsonb_build_object('seen',coalesce((select jsonb_agg(message_key) from flo_next_stage.reviewed_mail where account_id=p_account and message_key in(select jsonb_array_elements_text(p_args->'keys'))),'[]'),
 'prior',coalesce((select jsonb_agg(jsonb_build_object('title',event->>'title','day',event->>'day','time',event->>'time','id',id)) from flo_next_stage.inbox_flags where account_id=p_account and event->>'day'>=to_char(now()-interval '60 days','YYYY-MM-DD')),'[]'));
 end if;
 if p_action<>'finish' then raise exception 'invalid_operation';end if;
 for item in select value from jsonb_array_elements(p_args->'items') loop
 insert into flo_next_stage.inbox_flags(account_id,event,identity) values(p_account,item,
 lower(regexp_replace(item->>'title','[^[:alnum:]]','','g'))||'/'||(item->>'day')||'/'||coalesce(item->>'time','')) on conflict do nothing;
 end loop;
 insert into flo_next_stage.reviewed_mail select p_account,value from jsonb_array_elements_text(p_args->'keys') on conflict do nothing;
 update flo_next_stage.inbox_review_runs set done=true where account_id=p_account and slot=s;
 return 'true';
end $$;
revoke all on function public.flo_next_scan_work(uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.flo_next_scan_work(uuid,text,jsonb) to service_role;

create function public.flo_next_inbox_today(p_action text,p_ids uuid[] default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare a uuid:=auth.uid();ep bigint; picked uuid[]; items jsonb; offer jsonb; msg text; t text:=gen_random_uuid()::text; n int;
begin
 select g.epoch into ep from flo_next_stage.school_permission p join flo_next_stage.account_gate g using(account_id)
 join flo_next_stage.icloud_binding b on b.account_id=p.account_id and b.secret_id=p.binding_id
 where p.account_id=a and g.enabled and p.inbox_review and g.scope#>'{sources,email}'='true'::jsonb for update of p;
 if ep is null then return '[]';end if;
 perform flo_next_stage.sync_inbox_flags(a);
 if p_action='list' then return coalesce((select jsonb_agg(x order by x.day,x.title) from(
 select id,event->>'title' title,event->>'day' as day,event->>'time' as time from flo_next_stage.inbox_flags where account_id=a and state='open' and event->>'day'>=to_char(now() at time zone 'America/Chicago','YYYY-MM-DD') order by day,title limit 8)x),'[]');end if;
 if cardinality(p_ids) not between 1 and 8 then raise exception 'invalid_selection';end if;
 select array_agg(id order by id),jsonb_agg(event order by id),string_agg((event->>'day')||' · '||(event->>'title')||coalesce(' at '||(event->>'time')||' CT',''),' · ' order by id)
 into picked,items,msg from flo_next_stage.inbox_flags where account_id=a and id=any(p_ids) and state='open';
 n=cardinality(picked);
 if n is distinct from cardinality(p_ids) then raise exception 'selection_changed';end if;
 if p_action='dismiss' then update flo_next_stage.inbox_flags set state='dismissed' where account_id=a and id=any(picked); return 'true';end if;
 if p_action<>'discuss' then raise exception 'invalid_operation';end if;
 offer=case when n=1 then items->0 else jsonb_build_object('kind','school_event','events',items) end;
 msg=msg||'. Add '||case when n=1 then 'it' else 'them all' end||' to Home?';
 insert into flo_next_stage.turns(account_id,turn_id,epoch,fingerprint,state,result,finished_at,seen_at,notification_state,context_question)
 values(a,t,ep,repeat('0',64),'complete',jsonb_build_object('answer',msg,'proposal',offer,'status','answered','sources','[{"tool":"email_review","status":"available","window":"recent"}]'::jsonb,'drafts','[]'::jsonb),now(),now(),'suppressed','Review my inbox dates.');
 for i in 1..n loop insert into flo_next_stage.inbox_offer_items values(a,picked[i],t||case when n=1 then '' else '/'||(i-1)::text end);end loop;
 return jsonb_build_object('id',t,'answer',msg);
end $$;
revoke all on function public.flo_next_inbox_today(text,uuid[]) from public,anon;
grant execute on function public.flo_next_inbox_today(text,uuid[]) to authenticated;

-- A calendar offer already shown in Ask Flo counts as flagged by a scan, too.
create function flo_next_stage.remember_chat_flags(a uuid, p jsonb) returns void language plpgsql set search_path='' as $$
declare e jsonb;
begin
 if p->>'kind' is distinct from 'school_event' or not exists(select from flo_next_stage.school_permission where account_id=a and inbox_review) then return;end if;
 for e in select value from jsonb_array_elements(coalesce(p->'events',jsonb_build_array(p))) loop
 if e->>'title' is null or e->>'day' is null then continue;end if;
 insert into flo_next_stage.inbox_flags(account_id,event,identity,state) values(a,e,
 lower(regexp_replace(e->>'title','[^[:alnum:]]','','g'))||'/'||(e->>'day')||'/'||coalesce(e->>'time',''),'chat') on conflict do nothing;
 end loop;
end $$;
create function flo_next_stage.track_chat_flags() returns trigger language plpgsql security definer set search_path='' as $$
begin perform flo_next_stage.remember_chat_flags(new.account_id,new.result->'proposal');return new;end $$;
create trigger remember_offered_dates after update of state on flo_next_stage.turns for each row when(new.state='complete' and new.result#>>'{proposal,kind}'='school_event') execute function flo_next_stage.track_chat_flags();
select flo_next_stage.remember_chat_flags(t.account_id,t.result->'proposal') from flo_next_stage.turns t join flo_next_stage.school_permission p using(account_id) where t.created_at>=p.enabled_at and t.result#>>'{proposal,kind}'='school_event';
revoke all on function flo_next_stage.remember_chat_flags(uuid,jsonb),flo_next_stage.sync_inbox_flags(uuid),flo_next_stage.track_chat_flags() from public,anon,authenticated;
