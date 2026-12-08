create table if not exists flo_next_stage.classpass_monthly (
 account_id uuid not null references flo_next_stage.account_gate(account_id),
 report_month date not null check(extract(day from report_month)=1),
 earnings numeric(14,2) not null, reservations integer not null check(reservations>=0),
 utilization numeric(5,2) not null check(utilization between 0 and 100),
 primary key(account_id,report_month)
);
alter table flo_next_stage.classpass_monthly enable row level security;
revoke all on flo_next_stage.classpass_monthly from public,anon,authenticated;
create or replace function public.flo_next_latest_classpass(p_account uuid)
returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('month',r.report_month,'earnings',r.earnings,'reservations',r.reservations,'utilization',r.utilization)
 from flo_next_stage.classpass_monthly r join flo_next_stage.account_gate g using(account_id)
 where r.account_id=p_account and g.enabled order by r.report_month desc limit 1
$$;
revoke all on function public.flo_next_latest_classpass(uuid) from public,anon,authenticated;
grant execute on function public.flo_next_latest_classpass(uuid) to service_role;
