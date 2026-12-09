create table flo_next_stage.approved_mail_documents (
 account_id uuid not null references flo_next_stage.school_permission(account_id) on delete cascade,
 binding_id uuid not null references flo_next_stage.icloud_binding(secret_id) on delete cascade,
 document_id text not null check(document_id ~ '^[a-f0-9]{64}$'),
 message_key text not null check(message_key ~ '^[a-f0-9]{64}$'),
 label text not null check(length(label) between 1 and 120),
 subject text not null check(length(subject)<=200),
 excerpt text not null check(length(excerpt) between 1 and 14000),
 primary key(account_id,document_id)
);
alter table flo_next_stage.approved_mail_documents enable row level security;
revoke all on flo_next_stage.approved_mail_documents from public,anon,authenticated;
create function public.flo_next_approved_mail_document(p_account uuid,p_op text,p_args jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare binding uuid; matched jsonb;
begin
 select b.secret_id into strict binding from flo_next_stage.icloud_binding b
 join flo_next_stage.school_permission p on p.account_id=b.account_id and p.binding_id=b.secret_id
 join flo_next_stage.account_gate g on g.account_id=b.account_id
 where b.account_id=p_account and g.enabled and p.inbox_review and g.scope#>'{sources,email}'='true'::jsonb
 for share of b,p,g;
 if p_op='store' then
  insert into flo_next_stage.approved_mail_documents values(p_account,binding,p_args->>'id',p_args->>'key',p_args->>'label',p_args->>'subject',p_args->>'excerpt')
  on conflict(account_id,document_id) do update set excerpt=excluded.excerpt where approved_mail_documents.binding_id=excluded.binding_id;
  return 'true'::jsonb;
 elsif p_op='lookup' then
  select case when count(*)=1 then (jsonb_agg(jsonb_build_object('key',message_key,'subject',subject,'document',label,'excerpt',excerpt))->0) end into matched
  from flo_next_stage.approved_mail_documents where account_id=p_account and binding_id=binding and
  (document_id=p_args->>'id' or (length(trim(p_args->>'name')) between 3 and 100 and
  strpos(lower(label||' '||subject),lower(trim(p_args->>'name')))>0));
  return matched;
 elsif p_op='known' then
  return coalesce((select jsonb_agg(document_id) from flo_next_stage.approved_mail_documents where account_id=p_account and binding_id=binding and document_id in (select jsonb_array_elements_text(p_args->'ids'))),'[]'::jsonb);
 end if;
 raise exception 'invalid_operation';
end $$;
revoke all on function public.flo_next_approved_mail_document(uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.flo_next_approved_mail_document(uuid,text,jsonb) to service_role;
