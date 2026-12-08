create table if not exists flo_next_stage.icloud_binding(
 account_id uuid primary key references flo_next_stage.account_gate(account_id),
 secret_id uuid unique not null references vault.secrets(id)
);
alter table flo_next_stage.icloud_binding enable row level security;
revoke all on flo_next_stage.icloud_binding from public,anon,authenticated;

create or replace function public.flo_next_icloud(p_account uuid,p_op text,p_value jsonb default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare sid uuid;
begin
 if not exists(select 1 from flo_next_stage.account_gate where account_id=p_account and enabled) then raise exception 'denied'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_account::text,814));
 select secret_id into sid from flo_next_stage.icloud_binding where account_id=p_account;
 if p_op='status' then return jsonb_build_object('connected',sid is not null); end if;
 if p_op='read' then return (select decrypted_secret::jsonb from vault.decrypted_secrets where id=sid); end if;
 if p_op='disconnect' then
  delete from flo_next_stage.icloud_binding where account_id=p_account;
  delete from vault.secrets where id=sid;
  return '{"connected":false}'::jsonb;
 end if;
 if p_op<>'save' or p_value is null or not(p_value ?& array['email','password','calendar_id','mail_email']) then raise exception 'invalid'; end if;
 if sid is null then
  sid:=vault.create_secret(p_value::text);
  insert into flo_next_stage.icloud_binding values(p_account,sid);
 else perform vault.update_secret(sid,p_value::text);
 end if;
 return '{"connected":true}'::jsonb;
end $$;
revoke all on function public.flo_next_icloud(uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.flo_next_icloud(uuid,text,jsonb) to service_role;
