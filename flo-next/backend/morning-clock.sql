-- Reuse the verified scheduler identity. Invoke the morning worker only for a due job.
do $migration$
declare dispatch text;
begin
 select trim(trailing ';' from btrim(command,E' \t\r\n')) into strict dispatch from cron.job where jobname='flo-next-reminders' and active;
 if position('https://imtxvyqiahgrnfjdnbma.supabase.co/functions/v1/flo-next-reminders' in dispatch)=0 or position('vault.decrypted_secrets' in dispatch)=0 then raise exception 'unexpected scheduler transport';end if;
 dispatch:=replace(dispatch,'/functions/v1/flo-next-reminders','/functions/v1/flo-next-morning');
 perform cron.schedule('flo-next-morning','* * * * *','select flo_next_stage.prep_sweep(); '||dispatch||' and exists (select 1 from flo_next_stage.prep_scan(20) s join flo_next_stage.preparations p using(account_id,job_id) where p.task_id=''a04115b5-f84b-447b-9044-6c1287bea3d6'');');
end $migration$;
