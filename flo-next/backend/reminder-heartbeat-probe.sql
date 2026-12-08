-- A securely authenticated worker tick can prove connectivity while delivery stays off.
-- Returns false when inactive, preventing sweep/claim/send. Cannot enable the control.
create or replace function flo_next_stage.reminder_heartbeat()
returns boolean language plpgsql security invoker set search_path=pg_catalog,flo_next_stage as $$
declare active boolean;
begin
 update flo_next_stage.reminder_control set heartbeat_at=clock_timestamp() where singleton returning enabled into active;
 return coalesce(active,false);
end $$;