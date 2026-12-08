
create table flo_next_stage.assignments (
  account_id uuid not null references flo_next_stage.account_gate(account_id) on delete cascade,
  task_id uuid not null,
  access_epoch bigint not null check (access_epoch>0),
  title text not null check (char_length(btrim(title)) between 1 and 400 and title !~ '[[:cntrl:]]'),
  owner_name text not null check (owner_name in ('flo','devon')),
  due_date date,
  status text not null default 'open' check (status in ('open','in_progress','waiting','completed','canceled')),
  revision integer not null default 1 check (revision>0),
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  primary key (account_id,task_id)
);
alter table flo_next_stage.assignments enable row level security;
revoke all on flo_next_stage.assignments from public, anon, authenticated;
grant select,insert,update,delete on flo_next_stage.assignments to service_role;
create index flo_next_assignments_account_epoch on flo_next_stage.assignments(account_id,access_epoch,status,due_date);

create function public.flo_next_rpc_assignments(p_account uuid,p_request jsonb)
returns jsonb language plpgsql security invoker
set search_path = pg_catalog, flo_next_stage
as $$
declare
  g flo_next_stage.account_gate%rowtype;
  a flo_next_stage.assignments%rowtype;
  op text;
  id uuid;
  title_value text;
  owner_value text;
  due_value date;
  state_value text;
  expected integer;
  keys text[];
  result jsonb;
begin
  if p_account is null or p_request is null or jsonb_typeof(p_request) is distinct from 'object' then raise exception 'invalid_assignment'; end if;
  perform pg_advisory_xact_lock(hashtextextended('flo_next_assignments:'||p_account::text,0));
  select * into g from flo_next_stage.account_gate where account_id=p_account;
  if not found or not g.enabled or g.scope#>'{sources,studio}' is distinct from 'true'::jsonb then raise exception 'assignment_not_authorized'; end if;
  op:=p_request->>'action';
  select array_agg(k order by k) into keys from jsonb_object_keys(p_request) k;
  if op='list' and keys=array['action'] then
    select coalesce(jsonb_agg(to_jsonb(x) order by x.status in ('completed','canceled'), x.due_date nulls last, x.created_at desc),'[]'::jsonb)
    into result from (
      select task_id,title,owner_name,due_date,status,revision,created_at,updated_at
      from flo_next_stage.assignments where account_id=p_account and access_epoch=g.epoch
      order by status in ('completed','canceled'),due_date nulls last,created_at desc limit 100
    ) x;
    return jsonb_build_object('tasks',result,'today',(clock_timestamp() at time zone 'America/Chicago')::date);
  end if;
  if op is null or op not in ('create','update','delete') or p_request->'confirmed' is distinct from 'true'::jsonb then raise exception 'invalid_assignment'; end if;
  if jsonb_typeof(p_request->'taskId') is distinct from 'string' or (p_request->>'taskId') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then raise exception 'invalid_assignment'; end if;
  id:=(p_request->>'taskId')::uuid;
  if op='delete' then
    if keys is distinct from array['action','confirmed','revision','taskId'] then raise exception 'invalid_assignment'; end if;
  elsif op='create' then
    if keys is distinct from array['action','confirmed','dueDate','owner','taskId','title'] then raise exception 'invalid_assignment'; end if;
  else
    if keys is distinct from array['action','confirmed','dueDate','owner','revision','status','taskId','title'] then raise exception 'invalid_assignment'; end if;
  end if;
  if op in ('update','delete') then
    if jsonb_typeof(p_request->'revision') is distinct from 'number' or (p_request->>'revision') !~ '^[1-9][0-9]{0,8}$' then raise exception 'invalid_assignment'; end if;
    expected:=(p_request->>'revision')::integer;
  end if;
  if op<>'delete' then
    title_value:=btrim(p_request->>'title'); owner_value:=p_request->>'owner';
    if jsonb_typeof(p_request->'title') is distinct from 'string' or char_length(title_value) not between 1 and 400 or title_value ~ '[[:cntrl:]]'
      or jsonb_typeof(p_request->'owner') is distinct from 'string' or owner_value not in ('flo','devon') then raise exception 'invalid_assignment'; end if;
    if p_request->'dueDate'='null'::jsonb then due_value:=null;
    elsif jsonb_typeof(p_request->'dueDate')='string' and (p_request->>'dueDate') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
      begin due_value:=(p_request->>'dueDate')::date; exception when others then raise exception 'invalid_assignment'; end;
      if due_value < date '2000-01-01' or due_value > date '2100-12-31' then raise exception 'invalid_assignment'; end if;
    else raise exception 'invalid_assignment'; end if;
    state_value:=case when op='create' then 'open' else p_request->>'status' end;
    if state_value is null or state_value not in ('open','in_progress','waiting','completed','canceled') then raise exception 'invalid_assignment'; end if;
  end if;
  select * into a from flo_next_stage.assignments where account_id=p_account and task_id=id and access_epoch=g.epoch;
  if op='create' then
    if found then
      if a.title is distinct from title_value or a.owner_name is distinct from owner_value or a.due_date is distinct from due_value or a.revision<>1 then raise exception 'assignment_conflict'; end if;
    else
      if exists(select 1 from flo_next_stage.assignments where account_id=p_account and task_id=id) then raise exception 'assignment_conflict'; end if;
      if (select count(*) from flo_next_stage.assignments where account_id=p_account and access_epoch=g.epoch)>=100 then raise exception 'assignment_limit'; end if;
      insert into flo_next_stage.assignments(account_id,task_id,access_epoch,title,owner_name,due_date)
      values(p_account,id,g.epoch,title_value,owner_value,due_value) returning * into a;
    end if;
  elsif op='update' then
    if not found then raise exception 'assignment_not_found'; end if;
    if a.revision=expected+1 and a.title=title_value and a.owner_name=owner_value and a.due_date is not distinct from due_value and a.status=state_value then
      null;
    elsif a.revision<>expected then raise exception 'assignment_conflict';
    else
      update flo_next_stage.assignments set title=title_value,owner_name=owner_value,due_date=due_value,status=state_value,revision=revision+1,updated_at=clock_timestamp()
      where account_id=p_account and task_id=id and access_epoch=g.epoch returning * into a;
    end if;
  else
    if not found then return jsonb_build_object('deleted',true,'taskId',id); end if;
    if a.revision<>expected then raise exception 'assignment_conflict'; end if;
    delete from flo_next_stage.assignments where account_id=p_account and task_id=id and access_epoch=g.epoch;
    return jsonb_build_object('deleted',true,'taskId',id);
  end if;
  return jsonb_build_object('task',to_jsonb(a)-'account_id'-'access_epoch');
end $$;
revoke all on function public.flo_next_rpc_assignments(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.flo_next_rpc_assignments(uuid,jsonb) to service_role;
