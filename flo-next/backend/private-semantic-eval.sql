-- Isolated staging-only infrastructure for finite synthetic semantic tests.
-- The test function never accepts free-form prompts or reads studio/account data.
create extension if not exists pg_net with schema extensions;
revoke usage on schema net from public, anon, authenticated;
revoke all on all tables in schema net from public, anon, authenticated;
revoke all on all sequences in schema net from public, anon, authenticated;
revoke execute on all functions in schema net from public, anon, authenticated;

create table flo_next_stage.semantic_eval_tickets (
 ticket_hash text primary key check (ticket_hash ~ '^[a-f0-9]{64}$'),
 case_index integer not null check (case_index between 0 and 17),
 expires_at timestamptz not null
);
alter table flo_next_stage.semantic_eval_tickets enable row level security;
revoke all on flo_next_stage.semantic_eval_tickets from public, anon, authenticated;
grant select,delete on flo_next_stage.semantic_eval_tickets to service_role;
create function public.flo_next_rpc_take_eval_ticket(p_hash text)
returns integer language plpgsql security invoker
set search_path = pg_catalog, flo_next_stage as $$
declare i integer;
begin
 if p_hash is null or p_hash !~ '^[a-f0-9]{64}$' then return null; end if;
 delete from flo_next_stage.semantic_eval_tickets where ticket_hash=p_hash and expires_at>clock_timestamp() returning case_index into i;
 return i;
end $$;
revoke all on function public.flo_next_rpc_take_eval_ticket(text) from public,anon,authenticated;
grant execute on function public.flo_next_rpc_take_eval_ticket(text) to service_role;
